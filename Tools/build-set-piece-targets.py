"""Set-piece references for the engine (model.setPieces) and the calibration card.

Wyscout public events (Pappalardo et al. 2019, CC BY 4.0), top five leagues 2017/18
(Serie A also kept separately). Writes Tools/set-piece-targets.json with:
  corner: shots by the attacking side within 10 s of a corner (per corner), the header
          share and the shooters' roles, goals per corner;
  freeKick: share of free kicks in shooting range (x >= 74 m, |y - 34| <= 20 m) struck
          directly, by distance band; a logistic model of direct free-kick goals on
          distance to goal; direct free-kick goals per match.

    python3 Tools/build-set-piece-targets.py DATA_DIR
"""
import json, os, sys
import numpy as np, pandas as pd
from sklearn.linear_model import LogisticRegression

LEAGUES = ['Italy', 'England', 'Spain', 'Germany', 'France']
BANDS = [74, 80, 85, 90]
ROLE = {'DF': 'DF', 'MD': 'MF', 'FW': 'FW', 'GK': 'GK'}

def load(data, lg):
    e = pd.read_csv(f'{data}/events_{lg}.csv.gz', dtype={'tags': str, 'role': str}).rename(columns={'sub': 'subev'})
    e['tags'] = e.tags.fillna('')
    e = e.sort_values(['match', 'period', 'sec'], kind='stable').reset_index(drop=True)
    t = lambda k: e.tags.str.contains(r'(?:^| )' + k + r'(?:$| )')
    e['goal'] = t('101'); e['head'] = t('403'); e['lg'] = lg
    return e

def summary(e):
    m = e.groupby(['lg', 'match']).ngroups
    corner = ((e.event == 3) & (e.subev == 30)).values
    sec, team, mt, per, ev = e.sec.values, e.team.values, e.match.values, e.period.values, e.event.values
    shots = []
    for i in np.where(corner)[0]:
        j = i + 1
        while j < len(e) and mt[j] == mt[i] and per[j] == per[i] and sec[j] - sec[i] <= 10:
            if ev[j] == 10 and team[j] == team[i]:
                shots.append((ROLE.get(e.role.values[j]), bool(e['head'].values[j]), bool(e.goal.values[j]))); break
            j += 1
    s = pd.DataFrame(shots, columns=['role', 'head', 'goal'])
    fk = e[(e.event == 3) & e.subev.isin([31, 32, 33])].copy()
    fk['X'] = fk.x1 * 1.05; fk['Y'] = fk.y1 * .68
    inr = fk[(fk.X >= BANDS[0]) & ((fk.Y - 34).abs() <= 20)]
    band = np.searchsorted(BANDS, inr.X, side='right') - 1
    direct = [round(float((inr.subev[band == b] == 33).mean()), 3) for b in range(len(BANDS))]
    d = e[(e.event == 3) & (e.subev == 33)].copy()
    d['dist'] = np.hypot(105 - d.x1 * 1.05, 34 - d.y1 * .68)
    lr = LogisticRegression(C=1e6).fit(d[['dist']], d.goal)
    return {'matches': int(m),
            'corner': {'perTeam': round(float(corner.sum() / (2 * m)), 3), 'shotPerCorner': round(len(s) / corner.sum(), 4),
                       'goalPerCorner': round(float(s.goal.sum() / corner.sum()), 4), 'headerShare': round(float(s['head'].mean()), 4),
                       'shotRoles': {r: round(float((s.role == r).mean()), 4) for r in ['DF', 'MF', 'FW']},
                       # How much better than average each role converts these chances (goal share / shot share).
                       'finish': {r: round(float(s.goal[s.role == r].mean() / s.goal.mean()), 3) for r in ['DF', 'MF', 'FW']}},
            'freeKick': {'bands': BANDS, 'direct': direct, 'shots': int(len(d)), 'goals': int(d.goal.sum()),
                         'xg': {'intercept': round(float(lr.intercept_[0]), 4), 'dist': round(float(lr.coef_[0][0]), 5)},
                         'goalsPerMatch': round(float(d.goal.sum() / m), 4)}}

def main(data):
    frames = {lg: load(data, lg) for lg in LEAGUES}
    res = {'source': 'Wyscout public match events 2017/18 (Pappalardo et al. 2019, CC BY 4.0)',
           'fiveLeagues': summary(pd.concat(frames.values(), ignore_index=True)), 'serieA': summary(frames['Italy'])}
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'set-piece-targets.json')
    with open(out, 'w') as f: json.dump(res, f, indent=1)
    print(json.dumps(res))

if __name__ == '__main__':
    main(sys.argv[1])
