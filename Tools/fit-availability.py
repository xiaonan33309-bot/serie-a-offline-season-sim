#!/usr/bin/env python3
"""Fit model.availabilityModel: how much missing regulars move a side's goals.

Data: the five 2017/18 Wyscout leagues (branch training-data; WY_DIR holds events_*.csv.gz and
matches_*.csv.gz). Starters are the first eleven players seen for each side (keeper forced in).
A club's regulars are its eleven players with the most league minutes; each carries his share of
the club's minutes x 11. "Missing" is the share of regulars not in this match's eleven.
The baseline forecast is a per-league Poisson attack/defence/home fit that leaves the match out.
Poisson regression of each side's goals on its own and its opponent's missing share, offset by
the log forecast; validated leave-one-league-out on 1X2 log loss and RPS.
    python3 Tools/fit-availability.py WY_DIR
"""
import sys, json
from math import exp, lgamma, log
import numpy as np, pandas as pd

WY = sys.argv[1] if len(sys.argv) > 1 else '/tmp/wy'
LEAGUES = ['Italy', 'England', 'Spain', 'Germany', 'France']


def starters(lg):
    e = pd.read_csv(f'{WY}/events_{lg}.csv.gz', usecols=['match', 'period', 'sec', 'team', 'player', 'role'], dtype={'role': str})
    e = e[e.player > 0]
    e['t'] = e.sec + np.where(e.period == '2H', 2700, 0)
    g = e.groupby(['match', 'team', 'player']).agg(first=('t', 'min'), last=('t', 'max'), role=('role', 'first')).reset_index()
    rows = []
    for (mt, tm), d in g.groupby(['match', 'team']):
        d = d.sort_values('first')
        gk = list(d[d.role == 'GK'].player[:1])
        xi = set(gk + [p for p in d.player if p not in gk][:11 - len(gk)])
        for r in d.itertuples():
            start = r.player in xi
            rows.append((mt, tm, r.player, start, max(1, (min(r.last, 5700) - (0 if start else r.first)) / 60)))
    return pd.DataFrame(rows, columns=['match', 'team', 'player', 'start', 'mins'])


def forecasts(ml):
    teams = sorted(set(ml.home) | set(ml.away)); ix = {t: i for i, t in enumerate(teams)}; n = len(teams)
    X, y = [], []
    for r in ml.itertuples():
        for att, dfn, home, goals in ((r.home, r.away, 1, r.homeScore), (r.away, r.home, 0, r.awayScore)):
            x = np.zeros(2 * n + 2); x[0] = 1; x[1] = home; x[2 + ix[att]] = 1; x[2 + n + ix[dfn]] = 1
            X.append(x); y.append(goals)
    X, y = np.array(X), np.array(y, float)
    R = np.eye(X.shape[1]); R[0, 0] = R[1, 1] = 0

    def fit(mask, b):
        b = b.copy()
        for _ in range(8):
            mu = np.exp(X[mask] @ b)
            b += np.linalg.solve(X[mask].T @ (X[mask] * mu[:, None]) + R, X[mask].T @ (y[mask] - mu) - R @ b)
        return b
    full = fit(np.ones(len(y), bool), np.zeros(X.shape[1]))
    out = {}
    for k, r in enumerate(ml.itertuples()):
        mask = np.ones(len(y), bool); mask[2 * k:2 * k + 2] = False
        b = fit(mask, full); out[r.match] = (exp(X[2 * k] @ b), exp(X[2 * k + 1] @ b))
    return out


def poisson(Z, y, off):
    A = np.c_[np.ones(len(Z)), Z]; b = np.zeros(A.shape[1]); R = np.eye(len(b)); R[0, 0] = 0
    for _ in range(25):
        mu = np.exp(off + A @ b); H = A.T @ (A * mu[:, None]) + R; b += np.linalg.solve(H, A.T @ (y - mu) - R @ b)
    return b, np.sqrt(np.diag(np.linalg.inv(H)))


def outcome(lh, la):
    ph = [exp(-lh) * lh ** k / exp(lgamma(k + 1)) for k in range(11)]; pa = [exp(-la) * la ** k / exp(lgamma(k + 1)) for k in range(11)]
    h = sum(ph[i] * pa[j] for i in range(11) for j in range(i)); d = sum(ph[i] * pa[i] for i in range(11)); return [h, d, 1 - h - d]


def rps(p, r):
    return sum((sum(p[:k + 1]) - (1 if r <= k else 0)) ** 2 for k in range(2)) / 2


rows = []
for lg in LEAGUES:
    m = pd.read_csv(f'{WY}/matches_{lg}.csv.gz'); P = starters(lg); fc = forecasts(m)
    mins = P.groupby(['team', 'player']).mins.sum().reset_index()
    mins['share'] = mins.mins / mins.groupby('team').mins.transform('sum') * 11
    reg = {t: dict(zip(d.player, d.share)) for t, d in mins.sort_values('mins', ascending=False).groupby('team').head(11).groupby('team')}
    xi = P[P.start].groupby(['match', 'team']).player.apply(set).to_dict()
    for r in m.itertuples():
        if (r.match, r.home) not in xi or (r.match, r.away) not in xi: continue
        miss = [sum(s for p, s in reg[t].items() if p not in xi[(r.match, t)]) for t in (r.home, r.away)]
        rows.append((lg, *fc[r.match], r.homeScore, r.awayScore, *miss))
D = pd.DataFrame(rows, columns=['lg', 'eh', 'ea', 'hg', 'ag', 'mh', 'ma'])
Z = np.r_[np.c_[D.mh, D.ma], np.c_[D.ma, D.mh]]; y = np.r_[D.hg, D.ag].astype(float); off = np.log(np.r_[D.eh, D.ea]); L = np.r_[D.lg, D.lg]
centre = float(Z[:, 0].mean()); Z = Z - centre
n = len(D); base = np.exp(off).copy(); pred = base.copy()
for lg in LEAGUES:
    tr, te = L != lg, L == lg
    b, _ = poisson(Z[tr], y[tr], off[tr]); b0, _ = poisson(np.zeros((tr.sum(), 0)), y[tr], off[tr])
    pred[te] = np.exp(off[te] + b[0] + Z[te] @ b[1:]); base[te] = np.exp(off[te] + b0[0])
score = {'base': [0, 0], 'model': [0, 0]}
for i in range(n):
    res = 0 if D.hg[i] > D.ag[i] else 1 if D.hg[i] == D.ag[i] else 2
    for k, v in (('base', base), ('model', pred)):
        p = outcome(v[i], v[i + n]); score[k][0] -= log(p[res]); score[k][1] += rps(p, res)
b, se = poisson(Z, y, off)
print(json.dumps({'matches': n, 'centre': round(centre, 3), 'own': round(b[1], 3), 'ownSe': round(se[1], 3),
                  'opponent': round(b[2], 3), 'opponentSe': round(se[2], 3),
                  'leaveOneLeagueOut': {k: {'logLoss': round(v[0] / n, 4), 'rps': round(v[1] / n, 4)} for k, v in score.items()}}))
