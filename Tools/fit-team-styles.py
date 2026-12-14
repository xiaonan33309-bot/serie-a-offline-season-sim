#!/usr/bin/env python3
"""Club style profiles from player data (model.styleModel).

A computer-run club plays to its own style: pressing, tempo, width, route and
delivery, each -1/0/1 like the manager's instructions. Real matches in the
replay set get their style from team event data (Tools/build-replay-set.py:
PPDA, seconds between passes, flank share, long-ball share, high crosses). For
the current season there is no free team event data, but every player carries
same-line percentiles of per-90 stats from the web evidence (passes, long
balls, crosses, cross accuracy, possession won in the final third, fouls,
tackles). This tool

  1. measures on Wyscout 2017/18 (five leagues, 98 clubs) how well the club
     totals of those seven counts predict each style metric (linear fit on
     within-league z-scores, checked leave-one-league-out), and
  2. calibrates the scale of the same features built from the current
     players' percentiles (mean probit of the outfield eleven), so the engine
     can turn the eleven it fields into a style at kickoff.

usage: python3 Tools/fit-team-styles.py WY_DIR [--write]
"""
import importlib.util
import json
import pathlib
import sys

import numpy as np
import pandas as pd
from statistics import NormalDist

ROOT = pathlib.Path(__file__).resolve().parent.parent
FEATURES = ['passes', 'long', 'crosses', 'crossAccuracy', 'possessionWonFinalThird', 'fouls', 'tackles']
STYLES = ['pressing', 'tempo', 'width', 'route', 'delivery']
LEAGUES = ['Italy', 'England', 'Spain', 'Germany', 'France']


def wyscout_table(wy):
    spec = importlib.util.spec_from_file_location('replay', ROOT / 'Tools/build-replay-set.py')
    b = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(b)
    out = []
    for lg in LEAGUES:
        e = pd.read_csv(f'{wy}/events_{lg}.csv.gz')
        m = pd.read_csv(f'{wy}/matches_{lg}.csv.gz')
        tag = b.tags(e)
        t = e.assign(t=b.clock(e))
        pas = t[t.event == 8]
        ok = tag('1801').loc[pas.index]
        length = np.hypot((pas.x2 - pas.x1) * 1.05, (pas.y2 - pas.y1) * .68)
        raw = pd.DataFrame(index=sorted(e.team.unique()))
        opp, act = {}, {}
        for _, g in t.groupby('match'):
            for team in g.team.unique():
                o = g[g.team != team]
                opp[team] = opp.get(team, 0) + ((o.event == 8) & (o.x1 < 60)).sum()
                d = g[(g.team == team) & (g.x1 > 40) & (((g.event == 1) & g['sub'].isin([12])) | (g.event == 2) | tag('1401').loc[g.index])]
                act[team] = act.get(team, 0) + len(d)
        raw['pressing'] = [-(opp[k] / max(1, act[k])) for k in raw.index]
        gaps = pas.sort_values(['match', 't']).groupby(['match', 'team']).t.diff()
        raw['tempo'] = -gaps[(gaps > 0) & (gaps < 20)].groupby(pas.team).mean()
        att = pas[pas.x1 > 50]
        raw['width'] = ((att.y1 < 20) | (att.y1 > 80)).groupby(att.team).mean()
        raw['route'] = (length >= 30).groupby(pas.team).mean()
        cross = pas[pas['sub'] == 80]
        raw['delivery'] = tag('801').loc[cross.index].groupby(cross.team).mean()
        n = e.groupby('team').match.nunique()
        good = pas[ok]
        # The player-data counterparts: successful passes, long balls among them,
        # crosses, cross accuracy, ball wins in the final third, fouls, tackles won.
        raw['passes'] = good.groupby('team').size() / n
        raw['long'] = (length[ok] >= 30).groupby(good.team).sum() / good.groupby('team').size()
        raw['crosses'] = cross.groupby('team').size() / n
        raw['crossAccuracy'] = tag('1801').loc[cross.index].groupby(cross.team).mean()
        won = t[((t.event == 1) & tag('703').loc[t.index]) | tag('1401').loc[t.index]]
        raw['possessionWonFinalThird'] = won[won.x1 >= 67].groupby('team').size() / n
        raw['fouls'] = t[t.event == 2].groupby('team').size() / n
        raw['tackles'] = t[(t.event == 1) & tag('703').loc[t.index]].groupby('team').size() / n
        out.append(((raw - raw.mean()) / raw.std()).assign(lg=lg))
    return pd.concat(out)


def fit(table):
    X = np.c_[np.ones(len(table)), table[FEATURES].values]
    lg = table.lg.values
    weights, report = {}, {}
    cut = lambda v: np.digitize(v, np.quantile(v, [1 / 3, 2 / 3]))
    for s in STYLES:
        y = table[s].values
        pred = np.zeros(len(y))
        for league in LEAGUES:
            tr = lg != league
            pred[~tr] = X[~tr] @ np.linalg.lstsq(X[tr], y[tr], rcond=None)[0]
        b = np.linalg.lstsq(X, y, rcond=None)[0]
        weights[s] = {f: round(float(w), 3) for f, w in zip(FEATURES, b[1:])}
        agree = np.mean([np.mean(cut(pred[lg == L]) == cut(y[lg == L])) for L in LEAGUES])
        report[s] = {'looR': round(float(np.corrcoef(pred, y)[0, 1]), 3), 'tercileAgreement': round(float(agree), 3)}
    return weights, report


def probit(pct):
    q = min(max(pct / 100, .01), .99)
    return NormalDist().inv_cdf(q)


def club_features(ids, percentiles):
    """Mean probit of the outfield players' same-line percentiles (missing = median)."""
    rows = []
    for pid in ids:
        p = percentiles.get(pid) or {}
        rows.append({k: probit(p[k]) if isinstance(p.get(k), (int, float)) else 0.0
                     for k in ['passes', 'longBalls', 'crosses', 'crossAccuracy', 'possessionWonFinalThird', 'fouls', 'tackles']})
    m = pd.DataFrame(rows).mean()
    return {'passes': m.passes, 'long': m.longBalls - m.passes, 'crosses': m.crosses, 'crossAccuracy': m.crossAccuracy,
            'possessionWonFinalThird': m.possessionWonFinalThird, 'fouls': m.fouls, 'tackles': m.tackles}


def current_scale(weights):
    season = json.load(open(ROOT / 'Touchline/Resources/season.json'))
    ratings = json.load(open(ROOT / 'Models/player-ratings.json'))['players']
    evidence = json.load(open(ROOT / 'Tools/web-evidence.json'))['players']
    pct = {k: (v.get('profile') or {}).get('percentiles') for k, v in ratings.items()}
    clubs = {}
    for p in season['players']:
        if p['role'] == 'GK':
            continue
        clubs.setdefault(p['club'], []).append((evidence.get(p['id'], {}).get('minutes') or 0, p['id']))
    feats = {c: club_features([pid for _, pid in sorted(v, reverse=True)[:10]], pct) for c, v in clubs.items()}
    F = pd.DataFrame(feats).T[FEATURES]
    centre, spread = F.mean(), F.std()
    Z = (F - centre) / spread
    scores = pd.DataFrame({s: Z[FEATURES].values @ np.array([weights[s][f] for f in FEATURES]) for s in STYLES}, index=Z.index)
    score_sd = scores.std()
    q = NormalDist().inv_cdf(2 / 3)
    styles = {c: {s: int(np.sign(np.digitize(scores.at[c, s] / score_sd[s], [-q, q]) - 1)) for s in STYLES} for c in scores.index}
    return ({f: round(float(centre[f]), 4) for f in FEATURES}, {f: round(float(spread[f]), 4) for f in FEATURES},
            {s: round(float(score_sd[s]), 4) for s in STYLES}, round(q, 4), styles)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    table = wyscout_table(sys.argv[1])
    weights, report = fit(table)
    centre, spread, score_sd, cut, styles = current_scale(weights)
    model = {'version': 0,  # 1 turns club styles on (needs a card-train run with them)
              'features': FEATURES, 'weights': weights, 'centre': centre, 'spread': spread,
             'scoreSD': score_sd, 'cut': cut, 'eleven': 10,
             'calibration': {'source': 'Wyscout 2017/18 five leagues (98 clubs), leave-one-league-out', 'fit': report,
                             'note': 'Features are the outfield eleven\'s mean probit of same-line percentiles; long = long balls minus passes.'}}
    print(json.dumps(report, indent=1))
    for c in sorted(styles):
        print(c, styles[c])
    if '--write' in sys.argv:
        path = ROOT / 'Touchline/Resources/model.json'
        data = json.load(open(path))
        data['styleModel'] = model
        path.write_text(json.dumps(data, separators=(',', ':')))
        print('wrote styleModel to', path)


if __name__ == '__main__':
    main()
