"""Who wins the ball back, and where: real targets for the engine's defensive roles.

Wyscout public events (Pappalardo et al. 2019, CC BY 4.0). Ball wins are ground
defending duels won (event 1, sub-event 12, tag 703) and interceptions (tag 1401),
located from the defender's own goal line. For each of five zones the share of wins
by each role is written to Tools/defence-targets.json: Serie A is the target, the
five leagues together are kept for comparison.

    python3 Tools/build-defence-targets.py DATA_DIR
"""
import json, os, sys
import numpy as np, pandas as pd

ZONES = [20, 40, 60, 80]  # metres from the defender's own goal line (pitch 105 m)
LEAGUES = ['Italy', 'England', 'Spain', 'Germany', 'France']
ROLE = {'DF': 'DF', 'MD': 'MF', 'FW': 'FW', 'GK': 'GK'}

def wins(data, league):
    e = pd.read_csv(f'{data}/events_{league}.csv.gz', dtype={'tags': str, 'role': str}).rename(columns={'sub': 'subev'})
    e['tags'] = e.tags.fillna('')
    tag = lambda k: e.tags.str.contains(r'(?:^| )' + k + r'(?:$| )')
    won = ((e.event == 1) & (e.subev == 12) & tag('703')) | tag('1401')
    d = e[won].copy()
    d['zone'] = np.searchsorted(ZONES, d.x1 * 1.05, side='right')
    d['role'] = d.role.map(ROLE)
    return d.dropna(subset=['role']), e.match.nunique()

def shares(d):
    out = {}
    for r in ['GK', 'DF', 'MF', 'FW']:
        out[r] = [round(float(((d.zone == z) & (d.role == r)).sum() / max(1, (d.zone == z).sum())), 4) for z in range(len(ZONES) + 1)]
    out['zoneShare'] = [round(float((d.zone == z).mean()), 4) for z in range(len(ZONES) + 1)]
    return out

def main(data):
    parts = {L: wins(data, L) for L in LEAGUES}
    allw = pd.concat([p[0] for p in parts.values()])
    res = {'source': 'Wyscout public match events 2017/18 (Pappalardo et al. 2019, CC BY 4.0)',
           'definition': 'ground defending duels won + interceptions, by zone from own goal line',
           'zones': ZONES, 'serieA': {**shares(parts['Italy'][0]), 'matches': int(parts['Italy'][1])},
           'fiveLeagues': {**shares(allw), 'matches': int(sum(p[1] for p in parts.values()))}}
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'defence-targets.json')
    with open(out, 'w') as f: json.dump(res, f, indent=1)
    print(json.dumps(res['serieA']))

if __name__ == '__main__':
    main(sys.argv[1])
