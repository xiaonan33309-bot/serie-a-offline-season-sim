#!/usr/bin/env python3
"""Real Serie A targets for the calibration card (Tools/card-core.mjs, Tools/card-train.mjs).

Two free sources are combined, each used for what it measures best:
  * football-data.co.uk match statistics as republished by datahub.io
    (github.com/datasets/football-datasets, ODC-PDDL 1.0): shots, shots on target,
    fouls, cards and scorelines of every Serie A match, 2017/18-2025/26.
  * Wyscout public match events (Pappalardo et al. 2019, CC BY 4.0), Serie A
    2017/18, all 380 matches: passing, crossing, carries, headers, offsides and
    which positions take the shots, score the goals and win the ball back.

    python3 Tools/build-selfplay-targets.py FOOTBALL_DATA_DIR WYSCOUT_DIR

FOOTBALL_DATA_DIR holds season-YYZZ.csv files (datasets/serie-a in that repo);
WYSCOUT_DIR holds the compacted CSVs of the training-data branch. The result is
written to Tools/selfplay-targets.json, which only the trainer reads.
"""
import glob, json, os, sys
import numpy as np, pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'Tools', 'selfplay-targets.json')

def tag(t, k):
    return t.str.contains(r'(?:^| )' + k + r'(?:$| )')

def football_data(folder):
    rows = []
    for f in sorted(glob.glob(os.path.join(folder, 'season-*.csv'))):
        d = pd.read_csv(f).dropna(subset=['FTHG', 'FTAG', 'HS', 'AS'])
        d['season'] = os.path.basename(f)[7:11]
        rows.append(d)
    d = pd.concat(rows, ignore_index=True)
    per = lambda h, a: round(float((d[h].sum() + d[a].sum()) / len(d) / 2), 3)
    total = (d.FTHG + d.FTAG).clip(upper=6).astype(int)
    margin = (d.FTHG - d.FTAG).abs().clip(upper=3).astype(int)
    return {
        'source': 'football-data.co.uk via datahub.io football-datasets (ODC-PDDL 1.0)',
        'seasons': sorted(d.season.unique().tolist()), 'matches': int(len(d)),
        'perTeam': {'shots': per('HS', 'AS'), 'onTarget': per('HST', 'AST'), 'fouls': per('HF', 'AF'),
                    'yellow': per('HY', 'AY'), 'red': per('HR', 'AR'), 'goals': per('FTHG', 'FTAG'), 'corners': per('HC', 'AC')},
        'goalsPerMatch': round(float((d.FTHG + d.FTAG).mean()), 3),
        'conversion': round(float((d.FTHG + d.FTAG).sum() / (d.HS + d.AS).sum()), 4),
        'onTargetShare': round(float((d.HST + d.AST).sum() / (d.HS + d.AS).sum()), 4),
        'totalGoals': (np.bincount(total, minlength=7) / len(d)).round(4).tolist(),
        'margin': (np.bincount(margin, minlength=4) / len(d)).round(4).tolist(),
        'bySeason': {s: {'shots': round(float((g.HS.sum() + g.AS.sum()) / len(g) / 2), 2),
                         'goalsPerMatch': round(float((g.FTHG + g.FTAG).mean()), 3),
                         'fouls': round(float((g.HF.sum() + g.AF.sum()) / len(g) / 2), 2),
                         'yellow': round(float((g.HY.sum() + g.AY.sum()) / len(g) / 2), 2)}
                     for s, g in d.groupby('season')}}

def wyscout(folder):
    e = pd.read_csv(os.path.join(folder, 'events_Italy.csv.gz'), dtype={'tags': str, 'role': str}).rename(columns={'sub': 'subev'})
    e['tags'] = e.tags.fillna('')
    games = e.match.nunique(); per = lambda n: round(float(n) / games / 2, 2)
    e['X'] = e.x1 * 1.05; e['Y'] = e.y1 * .68; e['X2'] = e.x2 * 1.05; e['Y2'] = e.y2 * .68
    e['role'] = e.role.replace({'MD': 'MF'})
    acc = tag(e.tags, '1801'); goal = tag(e.tags, '101'); head = tag(e.tags, '403')
    passes = e.event == 8; shots = e.event == 10
    plen = np.hypot(e.X2 - e.X, e.Y2 - e.Y)
    takeon = (e.event == 1) & (e.subev == 11) & e.tags.str.contains(r'(?:^| )(?:501|502|503|504)(?:$| )')
    carry = takeon | ((e.event == 7) & (e.subev == 70))
    # Ball won back: interceptions (tag 1401) and clearances (others on the ball, 71).
    regain = tag(e.tags, '1401') | ((e.event == 7) & (e.subev == 71))
    roles = ['GK', 'DF', 'MF', 'FW']
    share = lambda mask: {r: round(float((e.role[mask] == r).mean()), 4) for r in roles}
    return {
        'source': 'Wyscout public match events, Serie A 2017/18 (Pappalardo et al. 2019, CC BY 4.0)',
        'matches': int(games),
        'perTeam': {'passes': per(passes.sum()), 'crosses': per((passes & (e.subev == 80)).sum()),
                    'longPasses': per((passes & (plen >= 30)).sum()), 'shots': per(shots.sum()),
                    'headedShots': per((shots & head).sum()), 'offsides': per((e.event == 6).sum()),
                    'carries': per(carry.sum()), 'fouls': per((e.event == 2).sum()),
                    'penalties': per(((e.event == 3) & (e.subev == 35)).sum()),
                    'corners': per(((e.event == 3) & (e.subev == 30)).sum()),
                    'freeKickShots': per(((e.event == 3) & (e.subev == 33)).sum())},
        'passAccuracy': round(float(acc[passes].mean()), 4),
        'onTargetShare': round(float(tag(e.tags[shots], '1801').mean()), 4),
        'boxShotShare': round(float(((e.X >= 88.5) & ((e.Y - 34).abs() <= 20.16))[shots].mean()), 4),
        'positionShare': {'shots': share(shots), 'goals': share(shots & goal), 'passes': share(passes), 'regains': share(regain)}}

def main():
    fd, wy = sys.argv[1], sys.argv[2]
    out = {'footballData': football_data(fd), 'wyscout': wyscout(wy)}
    json.dump(out, open(OUT, 'w'), indent=1)
    print(json.dumps(out, indent=1))

if __name__ == '__main__':
    main()
