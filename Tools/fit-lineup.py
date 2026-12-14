#!/usr/bin/env python3
"""Fit model.lineupModel: how much a rated eleven weaker or stronger than usual moves goals.

Serie A 2017/18 replayed with the real elevens (Tools/replay-set.json). For each side, the
eleven's mean rating against the club's season-average eleven, in standard deviations of the
club's outfield ratings, is regressed against log((goals + .5) / (forecast + .5)), with the
forecast leaving the match out. Prints the own and opponent coefficients with bootstrap se.
    python3 Tools/fit-lineup.py
"""
import json, os
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
R = json.load(open(os.path.join(ROOT, 'Tools', 'replay-set.json')))
P = {p['id']: p for p in R['players']}
ov = lambda i: P[i]['ratings']['overall']
squad = {}
for p in R['players']:
    if p.get('ratings', {}).get('overall') is not None and p['role'] != 'GK':
        squad.setdefault(p['club'], []).append(p['ratings']['overall'])
sd = {k: np.std(v) for k, v in squad.items()}
xi = lambda s: np.mean([ov(i) for i in s['ids']])
season = {}
for m in R['matches']:
    for s in (m['home'], m['away']):
        season.setdefault(s['club'], []).append(xi(s))
mean = {k: np.mean(v) for k, v in season.items()}
X, Z = [], []
for m in R['matches']:
    (eh, ea), h, a = m['expected'], m['home'], m['away']
    dh, da = (xi(h) - mean[h['club']]) / sd[h['club']], (xi(a) - mean[a['club']]) / sd[a['club']]
    X += [[dh, da], [da, dh]]
    Z += [np.log((h['real']['goals'] + .5) / (eh + .5)), np.log((a['real']['goals'] + .5) / (ea + .5))]
X, Z = np.array(X), np.array(Z)
A = np.c_[X, np.ones(len(X))]
coef = np.linalg.lstsq(A, Z, rcond=None)[0]
rng = np.random.default_rng(1)
boot = [np.linalg.lstsq(A[k], Z[k], rcond=None)[0] for k in (rng.integers(0, len(Z), len(Z)) for _ in range(500))]
se = np.std(boot, 0)
print(json.dumps({'own': round(coef[0], 3), 'ownSe': round(se[0], 3), 'opponent': round(coef[1], 3), 'opponentSe': round(se[1], 3),
                  'symmetric': round((coef[0] - coef[1]) / 2, 3), 'deviationSd': round(X[:, 0].std(), 3)}))
