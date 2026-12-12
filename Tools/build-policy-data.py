#!/usr/bin/env python3
"""Build the training set for the learned decision policy (decision version 5).

Phase 1 of the self-trained match engine plan: a teacher network learns on-ball
choices from the five big leagues, then a small Serie A student is distilled from
it for the phone. This script only prepares data; it does not touch the engine.

Data: Pappalardo et al. (2019), "A public data set of spatio-temporal match events
in soccer competitions", Scientific Data 6:236, CC BY 4.0, compacted on branch
`training-data` by Tools/compact-wyscout.mjs.

    python3 Tools/build-policy-data.py DATA_DIR OUT_DIR [--absolute]

Writes OUT_DIR/policy-data.npz (one row per on-ball decision) and
OUT_DIR/player-abilities.csv, and Tools/policy-data-summary.json (counts and
shares per league, committed so changes to the data show up in review).

Every league uses gameweeks 1-30 for training; later gameweeks are held out.
Player abilities are estimated from training gameweeks only, so held-out
decisions never see their own outcomes.

What event data cannot give: the positions of the other 21 players. Pitch
control and interception risk therefore stay engine-side (as in decision
version 4); the network scores a destination point, and the engine evaluates it
at each teammate's receiving point.
"""
import importlib.util, json, os, sys
import numpy as np, pandas as pd
from scipy.stats import norm
from sklearn.linear_model import LogisticRegression

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location('tmm', os.path.join(ROOT, 'Tools', 'train-match-model.py'))
tmm = importlib.util.module_from_spec(spec); spec.loader.exec_module(tmm)

LEAGUES = ['Italy', 'England', 'Spain', 'Germany', 'France']  # World Cup and Euro excluded: national-team tempo differs.
ROLES = ['GK', 'DF', 'MD', 'FW']
HOLDOUT_GW = 31
# --absolute keeps league-wide abilities (decision network before 2026-12-11).
CENTRE = '--absolute' not in sys.argv
# Event-sequence context (as in LEM / EventGPT): the previous HISTORY on-ball actions of the match.
HISTORY = int(next((a.split('=')[1] for a in sys.argv if a.startswith('--history=')), 0))
VAEP_HORIZON = 10
ABILITIES = ['passing', 'finishing', 'dribbling', 'crossing', 'shootAppetite']


def possession_context(e):
    """Actions so far in the possession, seconds since it started, and a counter flag
    (ball won in the own half less than 10 s ago), as the engine's counterBalls define it."""
    n = len(e); poss_n = np.zeros(n); poss_t = np.zeros(n); counter = np.zeros(n)
    mt, pr, tm, sec, X = e.match.values, e.period.values, e.team.values, e.sec.values, e.X.values
    start = 0; start_t = 0.0; start_x = 50.0; cnt = 0
    for i in range(n):
        if i == 0 or mt[i] != mt[i - 1] or pr[i] != pr[i - 1] or tm[i] != tm[i - 1]:
            cnt = 0; start_t = sec[i]; start_x = X[i] if not np.isnan(X[i]) else 50.0
        poss_n[i] = cnt; poss_t[i] = sec[i] - start_t
        counter[i] = float(start_x < 52.5 and sec[i] - start_t <= 10)
        cnt += 1
    return np.minimum(poss_n, 10) / 10, np.minimum(poss_t, 30) / 30, counter


def history_features(a, k):
    """For each action, the k previous on-ball actions in the same match half, seen from the acting
    team: present, same team, kind (pass/carry/shot), x and distance from the centre line in the
    acting team's direction, seconds before (capped at 20) and whether it was accurate."""
    n = len(a); F = np.zeros((n, 7 * k), np.float32)
    mt, pr, tm, sec = a.match.values, a.period.values, a.team.values, a.sec.values
    X, Y, acc = a.X.values, a.Y.values, a.acc.values.astype(float)
    kd = a.kind.map({'pass': 0, 'carry': 1, 'shot': 2}).values
    for j in range(1, k + 1):
        idx = np.arange(n) - j; ok = idx >= 0; idx = np.maximum(idx, 0)
        ok &= (mt[idx] == mt) & (pr[idx] == pr)
        same = tm[idx] == tm
        x = np.where(same, X[idx], 105 - X[idx]) / 105
        c = np.abs(Y[idx] - 34) / 34
        dt = np.clip(sec - sec[idx], 0, 20) / 20
        cols = [ok, ok & same, ok & (kd[idx] == 0), ok & (kd[idx] == 1), np.where(ok, x, 0), np.where(ok, c, 0), np.where(ok, dt, 1)]
        F[:, 7 * (j - 1):7 * j] = np.stack(cols, 1).astype(np.float32)
    return F, [f'h{j}_{f}' for j in range(1, k + 1) for f in ['present', 'same', 'pass', 'carry', 'x', 'centrality', 'dt']]


def vaep_labels(e):
    """Does the acting team score (or concede) within the next VAEP_HORIZON events of the same match?"""
    goal = ((((e.event == 10) | ((e.event == 3) & (e.subev == 35))) & e.goal)).values
    own = tmm.tag(e.tags, '102').values
    scorer = np.where(goal, e.team.values, np.where(own, -e.team.values, 0))  # negative: own goal, credit the other side
    mt, tm = e.match.values, e.team.values; n = len(e)
    scores = np.zeros(n, bool); concedes = np.zeros(n, bool)
    for k in range(0, VAEP_HORIZON + 1):
        j = np.arange(n) + k; ok = j < n; jj = np.where(ok, j, n - 1)
        same = ok & (mt[jj] == mt)
        s = scorer[jj]
        for_team = same & (((s > 0) & (s == tm)) | ((s < 0) & (-s != tm)))
        against = same & (((s > 0) & (s != tm)) | ((s < 0) & (-s == tm)))
        scores |= for_team; concedes |= against
    return scores, concedes


def load_league(data, name):
    e = tmm.load(data, name)
    m = pd.read_csv(f'{data}/matches_{name}.csv.gz').set_index('match')
    e['home'] = (e.team.values == e.match.map(m.home).values).astype(float)
    e['pn'], e['pt'], e['counter'] = possession_context(e)
    e['scores'], e['concedes'] = vaep_labels(e)
    return e


def abilities(e, xg_coef):
    """Per player: residual skill against geometry, shrunk, then ranked within role onto Touchline's scale (mean 65, sd 10)."""
    tr = e[e.gw < HOLDOUT_GW]
    ps = tr[(tr.event == 8) & tr.X2.notna()]
    S = np.hstack([tmm.pass_features(XT, ps.X.values, ps.Y.values, ps.X2.values, ps.Y2.values), ps.X.values[:, None] / 105])
    lr = LogisticRegression(C=1.0, max_iter=2000).fit(S, ps.acc.values.astype(int))
    ps = ps.assign(res=ps.acc.values - lr.predict_proba(S)[:, 1])
    sh = tr[(tr.event == 10) & tr.X.notna()]
    dx = np.maximum(.15, 105 - sh.X.values); dy = np.abs(sh.Y.values - 34)
    z = xg_coef[0] + xg_coef[1] * np.hypot(dx, dy) / 15 + xg_coef[2] * np.arctan2(7.32 * dx, dx * dx + dy * dy - 3.66 ** 2) + xg_coef[3] * sh['head'].values
    sh = sh.assign(res=sh.goal.values - 1 / (1 + np.exp(-z)))
    to = tr[(tr.event == 1) & (tr.subev == 11)]
    cr = ps[ps.subev == 80]
    onball = tr[tr.kind != 'other']
    g = lambda d, col: d.groupby('player')[col]
    raw = pd.DataFrame({
        'passing': g(ps, 'res').sum() / (g(ps, 'res').count() + 100),
        'finishing': g(sh, 'res').sum() / (g(sh, 'res').count() + 60),  # ~60 shots of prior: finishing is noisy
        'dribbling': (g(to, 'acc').sum() + 5) / (g(to, 'acc').count() + 10),
        'crossing': (g(cr, 'acc').sum() + 3) / (g(cr, 'acc').count() + 10),
        'shootAppetite': (onball.groupby('player').kind.apply(lambda k: (k == 'shot').sum()) + 1) / (onball.groupby('player').size() + 60),
    })
    role = tr.groupby('player').role.agg(lambda r: r.mode().iat[0] if len(r.mode()) else 'MD')
    raw['role'] = role.reindex(raw.index).fillna('MD')
    for k in ABILITIES:
        raw[k] = raw[k].fillna(raw.groupby('role')[k].transform('median'))
        # Rank within role mapped to a normal score: heavy tails (a defender's two lucky goals) stay bounded.
        q = raw.groupby('role')[k].rank(pct=True, method='average') - .5 / raw.groupby('role')[k].transform('count')
        raw[k] = np.clip(65 + 10 * norm.ppf(q.clip(.001, .999)), 35, 95).round(1)
    raw['actions'] = onball.groupby('player').size().reindex(raw.index).fillna(0).astype(int)
    return raw


def main():
    data, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    base = json.load(open(os.path.join(ROOT, 'Touchline', 'Resources', 'model.json')))
    global XT; XT = tmm.xt_lookup(base['xt'])
    frames = []
    for i, name in enumerate(LEAGUES):
        e = load_league(data, name); e['league'] = i; frames.append(e)
        print(name, len(e), 'events', flush=True)
    e = pd.concat(frames, ignore_index=True)
    ab = abilities(e, base['xg'])
    ab.to_csv(os.path.join(out, 'player-abilities.csv'))

    a = e[(e.kind != 'other') & e.X.notna() & e.player.notna()].copy()
    A = tmm.action_features(a.X.values, a.Y.values, a.origin.values, a.sdiff.values, a.minute.values)
    ctx = np.stack([a.X.values / 105, np.abs(a.Y.values - 34) / 34, (a.period.values == '2H').astype(float),
                    a.home.values, a.pn.values, a.pt.values, a.counter.values], 1)
    role = np.stack([(a.role.values == r).astype(float) for r in ROLES], 1)
    raw_skill = ab.reindex(a.player.values)[ABILITIES].fillna(65).values
    if CENTRE:
        # Team-centred abilities, as the engine plays them (model.abilityModel): each player's
        # ability minus the mean of his side's players in that match, so the network learns who
        # does what inside a team and leaves club strength to the team ratings.
        side = e[e.player.notna()].groupby(['match', 'team']).player.unique()
        means = {k: ab.reindex(v)[ABILITIES].fillna(65).values.mean(0) for k, v in side.items()}
        team_mean = np.stack([means[(m, t)] for m, t in zip(a.match.values, a.team.values)])
        raw_skill = raw_skill - team_mean + 65
    skill = (raw_skill - 65) / 10
    league = np.eye(len(LEAGUES))[a.league.values]
    X = np.hstack([A, ctx, role, skill]).astype(np.float32)
    names = tmm.ACTION_NAMES + ['x', 'centrality', 'secondHalf', 'home', 'possessionActions', 'possessionSeconds', 'counter'] + \
        [f'role_{r}' for r in ROLES] + [f'skill_{k}' for k in ABILITIES]
    if HISTORY:
        H, hn = history_features(a, HISTORY); X = np.hstack([X, H]); names += hn
    kind = a.kind.map({'pass': 0, 'carry': 1, 'shot': 2}).values.astype(np.int8)
    ispass = (a.event.values == 8) & a.X2.notna().values & ~((a.x2.values == 0) & (a.y2.values == 0)) & ~((a.x2.values == 100) & (a.y2.values == 100))
    cell = np.where(ispass, np.clip((a.Y2.fillna(0).values / 68 * 8).astype(int), 0, 7) * 12 + np.clip((a.X2.fillna(0).values / 105 * 12).astype(int), 0, 11), -1).astype(np.int16)
    np.savez_compressed(os.path.join(out, 'policy-data.npz'), X=X, names=np.array(names), league=league.astype(np.int8),
        kind=kind, cell=cell, originX=a.X.values.astype(np.float32), originY=a.Y.values.astype(np.float32), destX=a.X2.fillna(-1).values.astype(np.float32), destY=a.Y2.fillna(-1).values.astype(np.float32),
        success=a.acc.values.astype(np.int8), scores=a.scores.values.astype(np.int8), concedes=a.concedes.values.astype(np.int8),
        holdout=(a.gw.values >= HOLDOUT_GW), gw=a.gw.values.astype(np.int8), match=a.match.values.astype(np.int64), player=a.player.values.astype(np.int64))

    summary = {'abilityInputs': 'team-centred' if CENTRE else 'league-wide', 'source': 'Wyscout public match events 2017/18 (Pappalardo et al. 2019, CC BY 4.0)', 'leagues': {},
               'features': names, 'abilities': ABILITIES, 'holdoutFromGameweek': HOLDOUT_GW, 'vaepHorizon': VAEP_HORIZON}
    for i, name in enumerate(LEAGUES):
        s = a.league.values == i; k = kind[s]
        summary['leagues'][name] = {'matches': int(a.match[s].nunique()), 'decisions': int(s.sum()),
            'heldOut': int((s & (a.gw.values >= HOLDOUT_GW)).sum()),
            'shares': {c: round(float((k == j).mean()), 4) for j, c in enumerate(['pass', 'carry', 'shot'])},
            'passCompletion': round(float(a.acc.values[s & ispass].mean()), 4),
            'scoresWithin10': round(float(a.scores.values[s].mean()), 4), 'concedesWithin10': round(float(a.concedes.values[s].mean()), 4)}
    summary['players'] = int(len(ab)); summary['decisions'] = int(len(a))
    json.dump(summary, open(os.path.join(ROOT, 'Tools', 'policy-data-summary.json'), 'w'), indent=1)
    print(json.dumps(summary['leagues'], indent=1))


if __name__ == '__main__':
    main()
