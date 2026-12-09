#!/usr/bin/env python3
"""Train the possession-value grid the match engine uses to judge passing options.

The labels follow VAEP (Decroos et al., "Actions Speak Louder Than Goals", KDD 2019;
reference implementation socceraction, MIT): for every on-ball action, does the
acting team score, and does it concede, within the next 10 actions? A gradient
boosted model of both probabilities on the location of the ball is evaluated on
a 24x16 grid. The engine combines it with its pitch-control pass risk the way
EPV models do (Fernandez et al. 2019): a pass is worth
    (1 - risk) * V(destination) - risk * V_opponent(destination) - V(origin),
so unlike Expected Threat (Singh 2018) losing the ball has a cost.

Data: Wyscout public events (Pappalardo et al. 2019, CC BY 4.0), Serie A 2017/18,
gameweeks 1-30 for training and 31-38 held out.

    python3 Tools/train-value-model.py WYSCOUT_DIR [--write]
"""
import json, os, sys
import numpy as np, pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score

# Serie A only (decided 2026-12-09): the app simulates Serie A, so its players' habits are learned
# from Serie A matches alone. Gameweeks 1-30 train, 31-38 are held out.
COMPS = ['Italy']
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL = os.path.join(ROOT, 'Touchline', 'Resources', 'model.json')
COLS, ROWS, HORIZON = 24, 16, 10

def tag(t, k):
    return t.str.contains(r'(?:^| )' + k + r'(?:$| )')

def load(data, name):
    e = pd.read_csv(f'{data}/events_{name}.csv.gz', dtype={'tags': str, 'role': str}).rename(columns={'sub': 'subev'})
    e['tags'] = e.tags.fillna('')
    e = e.sort_values(['match', 'period', 'sec'], kind='stable').reset_index(drop=True)
    m = pd.read_csv(f'{data}/matches_{name}.csv.gz').set_index('match')
    e['gw'] = e.match.map(m.gameweek); e['comp'] = name
    # On-ball actions only (duels and fouls are not possession states).
    onball = e.event.isin([1, 3, 7, 8, 10]) & ~((e.event == 1) & (e.subev != 11))
    e = e[onball & e.x1.notna()].reset_index(drop=True)
    goal = tag(e.tags, '101') & (e.event.isin([3, 10]))
    own = tag(e.tags, '102')
    # Per action: did this team (scores) or the other team (concedes) score within the next HORIZON actions?
    team = e.team.values; key = (e.match.astype(str) + e.period.astype(str)).values
    n = len(e); scores = np.zeros(n, bool); concedes = np.zeros(n, bool); done = np.zeros(n, bool)
    g = goal.values; o = own.values
    for k in range(HORIZON):
        j = np.arange(n) + k; ok = (j < n) & ~done; j = np.minimum(j, n - 1)
        ok &= key[j] == key
        same = team[j] == team
        hit_g = ok & g[j]; hit_o = ok & o[j] & ~g[j]
        scores |= hit_g & same | hit_o & ~same
        concedes |= hit_g & ~same | hit_o & same
        done |= hit_g | hit_o | ~ok
    e['scores'] = scores; e['concedes'] = concedes
    e['X'] = e.x1 * 1.05; e['Y'] = e.y1 * .68
    return e

def features(X, Y):
    dx = np.maximum(.15, 105 - X); dy = np.abs(Y - 34)
    return np.stack([X, np.abs(Y - 34), np.hypot(dx, dy), np.arctan2(7.32 * dx, dx * dx + dy * dy - 3.66 ** 2)], 1)

def main():
    data = sys.argv[1]; write = '--write' in sys.argv
    e = pd.concat([load(data, c) for c in COMPS], ignore_index=True)
    hold = ((e.comp == 'Italy') & (e.gw >= 31)).values
    F = features(e.X.values, e.Y.values)
    cx = np.tile((np.arange(COLS) + .5) * 105 / COLS, ROWS); cy = np.repeat((np.arange(ROWS) + .5) * 68 / ROWS, COLS)
    G = features(cx, cy); base = json.load(open(MODEL)); xt = np.array(base['xt'])
    xt_at = lambda X, Y: xt[np.clip((Y / 68 * 8).astype(int), 0, 7) * 12 + np.clip((X / 105 * 12).astype(int), 0, 11)]
    out = {'version': 1, 'source': 'Wyscout public match events 2017/18 (Pappalardo et al. 2019, CC BY 4.0)',
           'method': f'VAEP labels (score/concede within {HORIZON} actions, Decroos et al. 2019), gradient boosting on ball location',
           'cols': COLS, 'rows': ROWS}
    for label in ['scores', 'concedes']:
        y = e[label].values.astype(int)
        m = HistGradientBoostingClassifier(max_iter=300, learning_rate=.05, max_leaf_nodes=15, min_samples_leaf=400,
                                           l2_regularization=1.0, random_state=1).fit(F[~hold], y[~hold])
        p = m.predict_proba(F[hold])[:, 1]
        stats = {'n': int(hold.sum()), 'rate': round(float(y[hold].mean()), 5), 'brier': round(brier_score_loss(y[hold], p), 6),
                 'constantBrier': round(brier_score_loss(y[hold], np.full(hold.sum(), y[~hold].mean())), 6),
                 'logLoss': round(log_loss(y[hold], p), 5), 'auc': round(roc_auc_score(y[hold], p), 4)}
        if label == 'scores':
            # Expected Threat ranks the same states by location alone; compare discrimination.
            stats['xTAuc'] = round(roc_auc_score(y[hold], xt_at(e.X.values[hold], e.Y.values[hold])), 4)
        out[label] = m.predict_proba(G)[:, 1].round(5).tolist(); out[label + 'Holdout'] = stats
        print(label, stats)
    if write:
        base['processModel']['value'] = out
        json.dump(base, open(MODEL, 'w'), separators=(',', ':'))
        print('wrote processModel.value to', MODEL)

if __name__ == '__main__':
    main()
