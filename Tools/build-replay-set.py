"""Real matches to replay: Serie A 2017/18 with the players who really played and how
each team really played, so a simulated match can be compared with the real one.

Wyscout public events (Pappalardo et al. 2019, CC BY 4.0). For each of the 380 matches:
  * the starting eleven (the eleven players of a side seen first), the shape from their
    roles, and the substitutes who came on (bench);
  * each side's style for the season (team instructions, -1/0/1 by league tercile):
    pressing (PPDA), tempo (seconds between own passes), width (passes from the flanks),
    route (long-ball share) and delivery (high crosses among crosses);
  * a strength forecast that leaves the match out: a Poisson model of attack, defence
    and home advantage fitted on the other 379 results;
  * the real team statistics (goals, shots, passes, completion, crosses, corners, fouls,
    offsides, yellow cards, possession by pass share).
Every player gets attributes from his own season in the events (per 90 minutes, within
his position group, on the engine's attribute scale) and the engine values derived from
them, as Tools/player-ratings.mjs does for the current squads.

    python3 Tools/build-replay-set.py WYSCOUT_DIR [Tools/replay-set.json]
"""
import json, sys
import numpy as np, pandas as pd

HERE = __file__.rsplit('/', 1)[0]
MODEL = json.load(open(f'{HERE}/../Touchline/Resources/model.json'))
NORMS = MODEL['playTypes']['norms']
SHAPES = {(4, 3, 3): '4-3-3', (4, 4, 2): '4-4-2', (3, 5, 2): '3-5-2', (4, 5, 1): '4-2-3-1', (3, 4, 3): '3-4-3', (5, 3, 2): '5-3-2'}
ROLE = {'GK': 'GK', 'DF': 'DF', 'MD': 'MF', 'FW': 'FW'}


def tags(e):
    t = e.tags.fillna('')
    return lambda k: t.str.contains(r'(?:^| )' + k + r'(?:$| )')


def clock(e):
    return np.where(e.period == '2H', 45 * 60, 0) + e.sec


def lineups(e, m):
    """Starters, substitutes and minutes per player and match."""
    out, minutes = {}, {}
    for (match, team), g in e[e.role.notna() & (e.player > 0)].groupby(['match', 'team']):
        t = g.assign(t=clock(g))
        first = t.groupby('player').t.min().sort_values()
        last = t.groupby('player').t.max()
        role = t.groupby('player').role.first()
        gk = [p for p in first.index if role[p] == 'GK']
        starters = ([gk[0]] if gk else []) + [p for p in first.index if p not in gk[:1]][:10]
        subs = [p for p in first.index if p not in starters]
        out[(match, team)] = {'starters': starters, 'subs': subs}
        end = 95 * 60
        for p in first.index:
            on = 0 if p in starters else first[p]
            off = last[p] if (p in starters and last[p] < 80 * 60 and subs) else end
            minutes[(match, p)] = max(1.0, (off - on) / 60)
    return out, minutes


def shape_of(roles):
    n = tuple(sum(r == k for r in roles) for k in ('DF', 'MF', 'FW'))
    return SHAPES.get(n) or min(SHAPES.items(), key=lambda kv: sum(abs(a - b) for a, b in zip(kv[0], n)))[1]


def group_of(role, y, x):
    wide = abs(y - 50) > 22
    if role == 'GK': return 'GK'
    if role == 'DF': return 'FB' if wide else 'CB'
    if role == 'FW': return 'W' if wide else 'ST'
    return 'W' if wide and x > 55 else 'AM' if x > 62 else 'DM' if x < 45 else 'CM'


def player_table(e, minutes):
    tag = tags(e)
    pass_ = e.event == 8
    acc = tag('1801')
    length = np.hypot((e.x2 - e.x1) * 1.05, (e.y2 - e.y1) * .68)
    shot = (e.event == 10) | ((e.event == 3) & e['sub'].isin([33, 35]))
    goal = shot & tag('101')
    df = pd.DataFrame({
        'player': e.player, 'team': e.team, 'role': e.role.map(ROLE), 'x': e.x1, 'y': e.y1,
        'passes': pass_, 'completed': pass_ & acc, 'keyPasses': pass_ & tag('302'),
        'longPasses': pass_ & (length >= 30), 'longCompleted': pass_ & (length >= 30) & acc,
        'crosses': pass_ & (e['sub'] == 80), 'crossesCompleted': pass_ & (e['sub'] == 80) & acc,
        'shots': shot, 'goals': goal, 'onTarget': shot & (tag('1801') | tag('101')),
        'longShots': shot & ((100 - e.x1) * 1.05 > 16.5), 'headers': shot & tag('403'),
        'dribbles': (e.event == 1) & (e['sub'] == 11), 'dribblesWon': (e.event == 1) & (e['sub'] == 11) & tag('703'),
        'tackles': (e.event == 1) & (e['sub'] == 12), 'tacklesWon': (e.event == 1) & (e['sub'] == 12) & tag('703'),
        'interceptions': tag('1401'), 'aerials': (e.event == 1) & (e['sub'] == 10), 'aerialsWon': (e.event == 1) & (e['sub'] == 10) & tag('703'),
        'clearances': (e.event == 7) & (e['sub'] == 71), 'fouls': e.event == 2, 'yellow': tag('1702'), 'red': tag('1701') | tag('1703'),
        'saves': (e.role == 'GK') & (e.event == 9), 'assists': tag('301'),
    })
    agg = df.groupby('player').agg({**{c: 'sum' for c in df.columns if c not in ('player', 'team', 'role', 'x', 'y')},
                                     'team': lambda s: s.mode().iat[0], 'role': lambda s: s.mode().iat[0] if s.notna().any() else None, 'x': 'mean', 'y': 'mean'})
    mins = pd.Series(minutes).groupby(level=1).sum()
    apps = pd.Series(minutes).groupby(level=1).size()
    agg['minutes'] = mins.reindex(agg.index).fillna(0)
    agg['appearances'] = apps.reindex(agg.index).fillna(0)
    agg = agg[agg.role.notna()]
    agg['group'] = [group_of(r, y, x) for r, y, x in zip(agg.role, agg.y, agg.x)]
    return agg


def attributes(t):
    """Attribute = group norm + 11 x (shrunk per-90 or rate z-score within the group)."""
    per90 = lambda c: t[c] * 90 / (t.minutes + 270)  # 3 matches of prior at zero rate
    rate = lambda a, b, k: (t[a] + k * (t[a].sum() / max(1, t[b].sum()))) / (t[b] + k)
    measures = {
        'passing': rate('completed', 'passes', 60), 'vision': per90('keyPasses') + .5 * per90('assists'),
        'longPassing': rate('longCompleted', 'longPasses', 20), 'crossing': rate('crossesCompleted', 'crosses', 15) + per90('crosses') / 20,
        'finishing': rate('goals', 'shots', 20) + per90('goals') / 4, 'longShots': per90('longShots'), 'heading': per90('headers'),
        'dribbling': rate('dribblesWon', 'dribbles', 15) + per90('dribblesWon') / 10, 'technique': rate('dribblesWon', 'dribbles', 15),
        'tackling': rate('tacklesWon', 'tackles', 15) + per90('tacklesWon') / 10, 'interceptions': per90('interceptions'),
        'aerial': rate('aerialsWon', 'aerials', 15), 'strength': rate('aerialsWon', 'aerials', 15) + rate('tacklesWon', 'tackles', 15),
        'blocking': per90('clearances'), 'discipline': -(per90('fouls') + 3 * per90('yellow') + 10 * per90('red')),
        'stamina': t.minutes / t.appearances.clip(lower=1), 'experience': t.minutes,
        'reflexes': per90('saves'), 'handling': per90('saves'),
    }
    out = {}
    for pid, row in t.iterrows():
        g, attrs = row.group, {}
        norm = NORMS.get(g, NORMS['CM'])
        for k, base in norm.items():
            attrs[k] = base
        out[pid] = attrs
    for k, s in measures.items():
        for g, idx in t.groupby('group').groups.items():
            v = s.loc[idx]
            z = ((v - v.mean()) / (v.std() or 1)).clip(-3, 3)
            for pid, zz in z.items():
                if k in out[pid]: out[pid][k] = round(float(np.clip(out[pid][k] + 11 * zz * min(1, t.minutes[pid] / 900), 1, 99)), 1)
    return out


def engine_values(group, a, overall):
    d = lambda v: (v - 65) / 11
    clamp = lambda v, lo, hi: max(lo, min(hi, v))
    if group == 'GK':
        return {'pass': round(clamp(.8 + .02 * d(a['distribution']), .72, .88), 4), 'keeper': round(clamp(.7 + .035 * (d(a['reflexes']) * .6 + d(a['handling']) * .4), .6, .8), 4),
                'rating': round(clamp(.5 + .03 * (overall - 70) / 6, .3, .8), 4)}
    return {'pass': round(clamp(.8 + .025 * (d(a['passing']) * .6 + d(a['vision']) * .4), .72, .88), 4),
            'finish': round(clamp(.1 * np.exp(.12 * d(a['finishing'])), .06, .16), 4),
            'work': round(clamp(.03 * (d(a['stamina']) * .5 + d(a['tackling']) * .3 + d(a['positioning']) * .2), -.08, .08), 4),
            'rating': round(clamp(.5 + .03 * (overall - 70) / 6, .3, .8), 4)}


def styles(e, m):
    """Team style for the season, -1/0/1 by tercile across the 20 clubs."""
    tag = tags(e)
    t = e.assign(t=clock(e))
    pas = t[t.event == 8]
    length = np.hypot((pas.x2 - pas.x1) * 1.05, (pas.y2 - pas.y1) * .68)
    raw = pd.DataFrame(index=sorted(e.team.unique()))
    # PPDA: opponent passes in their own 60% per our defensive action there (lower = more pressing).
    opp_pass = {}
    def_act = {}
    for match, g in t.groupby('match'):
        teams = g.team.unique()
        for team in teams:
            o = g[(g.team != team)]
            opp_pass[team] = opp_pass.get(team, 0) + ((o.event == 8) & (o.x1 < 60)).sum()
            d = g[(g.team == team) & (g.x1 > 40) & (((g.event == 1) & g['sub'].isin([12])) | (g.event == 2) | tag('1401').loc[g.index])]
            def_act[team] = def_act.get(team, 0) + len(d)
    raw['pressing'] = [-(opp_pass[k] / max(1, def_act[k])) for k in raw.index]
    gaps = pas.sort_values(['match', 't']).groupby(['match', 'team']).t.diff()
    raw['tempo'] = -gaps[(gaps > 0) & (gaps < 20)].groupby(pas.team).mean()
    attack = pas[pas.x1 > 50]
    raw['width'] = ((attack.y1 < 20) | (attack.y1 > 80)).groupby(attack.team).mean()
    raw['route'] = (length >= 30).groupby(pas.team).mean()
    cross = pas[pas['sub'] == 80]
    high = tag('801').loc[cross.index]
    raw['delivery'] = high.groupby(cross.team).mean()
    out = {}
    for team in raw.index:
        out[team] = {k: int(np.sign(np.searchsorted(np.quantile(raw[k], [1 / 3, 2 / 3]), raw.at[team, k]) - 1)) for k in raw.columns}
        out[team]['mentality'] = 0
    return out, raw


def forecasts(m):
    """Leave-one-out Poisson model: log mu = base + home + attack - defence."""
    teams = sorted(set(m.home) | set(m.away))
    ix = {t: i for i, t in enumerate(teams)}
    out = {}
    for k in range(len(m)):
        d = m.drop(m.index[k])
        att, dfn, base, home = np.zeros(len(teams)), np.zeros(len(teams)), np.log(1.35), .15
        for _ in range(60):
            h, a = d.home.map(ix).values, d.away.map(ix).values
            mh, ma = np.exp(base + home + att[h] - dfn[a]), np.exp(base + att[a] - dfn[h])
            for i in range(len(teams)):
                gs = d.homeScore[h == i].sum() + d.awayScore[a == i].sum(); es = mh[h == i].sum() + ma[a == i].sum()
                ga = d.awayScore[h == i].sum() + d.homeScore[a == i].sum(); ea = ma[h == i].sum() + mh[a == i].sum()
                att[i] += .5 * np.log(gs / es); dfn[i] -= .5 * np.log(ga / ea)
            att -= att.mean(); dfn -= dfn.mean()
            mh, ma = np.exp(base + home + att[h] - dfn[a]), np.exp(base + att[a] - dfn[h])
            base += .5 * np.log((d.homeScore.sum() + d.awayScore.sum()) / (mh.sum() + ma.sum()))
            home += .5 * np.log(d.homeScore.sum() / d.awayScore.sum() * ma.sum() / mh.sum())
        r = m.iloc[k]
        hi, ai = ix[r.home], ix[r.away]
        out[r.match] = [round(float(np.exp(base + home + att[hi] - dfn[ai])), 4), round(float(np.exp(base + att[ai] - dfn[hi])), 4)]
    return out


def team_stats(e):
    tag = tags(e)
    shot = (e.event == 10) | ((e.event == 3) & e['sub'].isin([33, 35]))
    s = pd.DataFrame({'match': e.match, 'team': e.team, 'shots': shot, 'onTarget': shot & (tag('1801') | tag('101')),
                      'passes': e.event == 8, 'completed': (e.event == 8) & tag('1801'), 'crosses': (e.event == 8) & (e['sub'] == 80),
                      'corners': (e.event == 3) & (e['sub'] == 30), 'fouls': e.event == 2, 'offsides': e.event == 6, 'yellow': tag('1702')})
    g = s.groupby(['match', 'team']).sum()
    tot = g.passes.groupby(level=0).transform('sum')
    g['possession'] = g.passes / tot
    return g


def main(data, out, league='Italy'):
    e = pd.read_csv(f'{data}/events_{league}.csv.gz', dtype={'tags': str, 'role': str})
    m = pd.read_csv(f'{data}/matches_{league}.csv.gz')
    lu, minutes = lineups(e, m)
    players = player_table(e, minutes)
    attrs = attributes(players)
    style, raw = styles(e, m)
    fc = forecasts(m)
    ts = team_stats(e)
    weights = {'GK': ['reflexes', 'handling', 'positioning', 'aerial'], 'CB': ['tackling', 'aerial', 'interceptions', 'passing'],
               'FB': ['tackling', 'crossing', 'passing', 'stamina'], 'DM': ['tackling', 'interceptions', 'passing'],
               'CM': ['passing', 'vision', 'tackling'], 'AM': ['vision', 'dribbling', 'finishing'], 'W': ['dribbling', 'crossing', 'finishing'],
               'ST': ['finishing', 'heading', 'dribbling']}
    P = {}
    for pid, r in players.iterrows():
        a = attrs[pid]
        g = r.group
        level = np.mean([a[k] - NORMS[g][k] for k in weights[g]]) / 11
        overall = round(float(np.clip(70 + 6 * level + 4 * (min(r.minutes, 3000) / 3000 - .5), 45, 94)))
        stats = {k: int(r[k]) for k in ('passes', 'completed', 'shots', 'goals', 'onTarget', 'assists', 'yellow', 'red', 'fouls', 'crosses', 'tackles', 'interceptions', 'saves')}
        stats.update(minutes=int(r.minutes), appearances=int(r.appearances))
        P[str(pid)] = {'id': f'w{pid}', 'club': f'w{int(r.team)}', 'role': r.role, 'group': g, 'stats': stats,
                       'ratings': {'group': g, 'attrs': a, 'overall': overall, 'engine': engine_values(g, a, overall)}}
    matches = []
    for _, r in m.sort_values('date').iterrows():
        side = []
        for team in (r.home, r.away):
            L = lu.get((r.match, team))
            if not L: break
            pool = [str(p) for p in L['starters'] + L['subs'] if str(p) in P]
            xi = [str(p) for p in L['starters'] if str(p) in P]
            # The engine's keeper slot takes a keeper and only a keeper.
            gk = [p for p in xi if P[p]['role'] == 'GK'][:1] or [p for p in pool if P[p]['role'] == 'GK'][:1]
            out_ = [p for p in xi if P[p]['role'] != 'GK']
            out_ += [p for p in pool if P[p]['role'] != 'GK' and p not in out_][:10 - len(out_)]
            if len(gk) != 1 or len(out_) != 10: break
            order = {'DF': 0, 'MF': 1, 'FW': 2}
            out_.sort(key=lambda p: (order.get(P[p]['role'], 1), float(players.at[int(p), 'y'])))
            shape = shape_of([P[p]['role'] for p in out_])
            st = ts.loc[(r.match, team)]
            side.append({'club': f'w{int(team)}', 'shape': shape, 'ids': ['w' + p for p in gk + out_],
                         'bench': ['w' + p for p in pool if p not in gk + out_],
                         'instructions': style[team],
                         'real': {k: (round(float(st[k]), 4) if k == 'possession' else int(st[k])) for k in st.index}})
        if len(side) != 2: continue
        side[0]['real']['goals'], side[1]['real']['goals'] = int(r.homeScore), int(r.awayScore)
        matches.append({'id': int(r.match), 'day': r.date[:10], 'round': int(r.gameweek), 'home': side[0], 'away': side[1], 'expected': fc[r.match]})
    squads = {}
    for p in P.values():
        squads.setdefault(p['club'], []).append(p)
    res = {'source': 'Wyscout public match events, Serie A 2017/18 (Pappalardo et al. 2019, CC BY 4.0)',
           'note': 'Lineups, shapes and substitutes as played; team style by season tercile; strength from a leave-one-out Poisson model; player attributes from the same season.',
           'styleRaw': {f'w{int(k)}': {c: round(float(v), 4) for c, v in row.items()} for k, row in raw.iterrows()},
           'clubs': sorted(squads), 'players': [{k: v for k, v in p.items() if k != 'group'} for p in P.values()], 'matches': matches}
    json.dump(res, open(out, 'w'), separators=(',', ':'))
    print(f'{len(matches)} matches, {len(P)} players -> {out}')


if __name__ == '__main__':
    # Optional third argument: another 2017/18 league (England, Spain, Germany, France) for validation sets.
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else f'{HERE}/replay-set.json', sys.argv[3] if len(sys.argv) > 3 else 'Italy')
