#!/usr/bin/env python3
"""Train Touchline's match-process model from the public Wyscout event data.

Data: Pappalardo et al. (2019), "A public data set of spatio-temporal match events
in soccer competitions", Scientific Data 6:236, CC BY 4.0. Tools/compact-wyscout.mjs
turns the original JSON files into the CSV files read here (branch training-data).

    python3 Tools/train-match-model.py DATA_DIR [--write]

Every model is trained on Serie A 2017/18 gameweeks 1-30; gameweeks 31-38
which are held out for validation. --write stores the result in
Touchline/Resources/model.json under processModel.
"""
import json, sys, os
import numpy as np, pandas as pd
from scipy.optimize import minimize
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import log_loss, roc_auc_score

# Serie A only (decided 2026-12-09): the app simulates Serie A, so its players' habits are learned
# from Serie A matches alone. Gameweeks 1-30 train, 31-38 are held out.
COMPS = ['Italy']
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL = os.path.join(ROOT, 'Touchline', 'Resources', 'model.json')
TAKEON = r'(?:^| )(?:501|502|503|504)(?:$| )'

def tag(t, k):
    return t.str.contains(r'(?:^| )' + k + r'(?:$| )')

def load(data, name):
    e = pd.read_csv(f'{data}/events_{name}.csv.gz', dtype={'tags': str, 'role': str}).rename(columns={'sub': 'subev'})
    e['tags'] = e['tags'].fillna('')
    e = e.sort_values(['match', 'period', 'sec'], kind='stable').reset_index(drop=True)
    m = pd.read_csv(f'{data}/matches_{name}.csv.gz').set_index('match')
    e['gw'] = e.match.map(m.gameweek)
    e['acc'] = tag(e.tags, '1801')
    e['goal'] = tag(e.tags, '101')
    e['head'] = tag(e.tags, '403')
    # Score difference for the acting team before the event.
    scored = (((e.event == 10) | ((e.event == 3) & (e.subev == 35))) & e.goal).values
    own = tag(e.tags, '102').values
    sd = np.zeros(len(e)); goals = {}; last = None
    mt, tm = e.match.values, e.team.values
    teams = e.groupby('match').team.unique().to_dict()
    for i in range(len(e)):
        if mt[i] != last: goals = {}; last = mt[i]
        a = tm[i]; sd[i] = goals.get(a, 0) - sum(v for k, v in goals.items() if k != a)
        if scored[i]: goals[a] = goals.get(a, 0) + 1
        elif own[i]:
            other = [k for k in teams[mt[i]] if k != a]
            if other: goals[other[0]] = goals.get(other[0], 0) + 1
    e['sdiff'] = sd
    e['minute'] = np.where(e.period == '2H', 45, 0) + e.sec / 60
    e['X'] = e.x1 * 1.05; e['Y'] = e.y1 * .68; e['X2'] = e.x2 * 1.05; e['Y2'] = e.y2 * .68
    e['comp'] = name
    carry = ((e.event == 1) & (e.subev == 11) & e.tags.str.contains(TAKEON)) | ((e.event == 7) & (e.subev == 70))
    e['kind'] = np.select([e.event == 8, e.event == 10, carry], ['pass', 'shot', 'carry'], 'other')
    # How the actor got the ball, as the engine's shotOrigin() defines it.
    prev = e.groupby(['match', 'period']).shift(1)
    same = prev.team == e.team
    length = np.hypot((prev.x2 - prev.x1) * 1.05, (prev.y2 - prev.y1) * .68)
    received = same & (prev.event == 8) & prev.acc.astype(bool) & (prev.player.notna()) & ((e.sec - prev.sec) <= 8)
    e['origin'] = np.select([received & (prev.subev == 80), received & (length >= 30), received], ['cross', 'long', 'pass'], 'loose')
    prevcarry = ((prev.event == 1) & (prev.subev == 11)) | ((prev.event == 7) & (prev.subev == 70))
    e.loc[same & (prev.player == e.player) & prevcarry, 'origin'] = 'carry'
    e['dt'] = e.groupby(['match', 'period']).sec.shift(-1) - e.sec
    return e

XB = [0, 15, 30, 45, 60, 70, 80, 88.5, 94, 105.01]
ORIG = ['pass', 'loose', 'long', 'carry', 'cross']

def action_features(X, Y, origin, sdiff, minute):
    c = np.abs(Y - 34); xb = np.clip(np.digitize(X, XB) - 1, 0, len(XB) - 2); F = []
    for k in range(len(XB) - 1): F.append((xb == k).astype(float))
    final = (X >= 70).astype(float)
    F.append(final * (c < 9.16)); F.append(final * ((c >= 9.16) & (c < 20.16)))
    inbox = ((X >= 88.5) & (c <= 20.16)).astype(float); F.append(inbox); F.append(inbox * (c < 9.16))
    for o in ORIG[1:]: F.append((origin == o).astype(float))
    F.append(inbox * (origin == 'cross'))
    s = np.clip(sdiff, -2, 2); late = np.clip((minute - 60) / 30, 0, 1)
    F += [s, s * late, minute / 90]
    return np.vstack(F).T
ACTION_NAMES = [f'x{k}' for k in range(len(XB) - 1)] + ['finalCentral', 'finalHalfspace', 'inBox', 'inBoxCentral'] + \
    [f'origin_{o}' for o in ORIG[1:]] + ['crossInBox', 'scoreDiff', 'scoreDiffLate', 'minute']

def xt_lookup(xt):
    xt = np.array(xt)
    return lambda X, Y: xt[np.clip((Y / 68 * 8).astype(int), 0, 7) * 12 + np.clip((X / 105 * 12).astype(int), 0, 11)]

def pass_features(xt, oX, oY, dX, dY):
    """Features of a pass from (oX,oY) to (dX,dY); used for destination and success."""
    dx = dX - oX; L = np.hypot(dx, dY - oY); oc = np.abs(oY - 34); dc = np.abs(dY - 34); ox = oX / 105
    inbox = ((dX >= 88.5) & (dc <= 20.16)).astype(float)
    cross = ((oX >= 65) & (oc >= 18) & (dX >= 88.5) & (dc <= 14)).astype(float)
    return np.stack(np.broadcast_arrays(
        dx / 10, dx / 10 * ox, np.abs(dY - oY) / 10, L / 10, (L / 10) ** 2, (L / 10) * ox,
        (xt(dX, dY) - xt(oX, oY)) * 10, inbox, cross, dc / 34, np.maximum(0, -dx) / 10, np.maximum(0, -dx) / 10 * ox), -1)
PASS_NAMES = ['forward', 'forwardByOriginX', 'lateral', 'length', 'lengthSq', 'lengthByOriginX',
    'threatGain', 'destInBox', 'cross', 'destCentrality', 'backward', 'backwardByOriginX']

def main():
    data = sys.argv[1]; write = '--write' in sys.argv
    base = json.load(open(MODEL)); xt = xt_lookup(base['xt'])
    e = pd.concat([load(data, c) for c in COMPS], ignore_index=True)
    hold_all = ((e.comp == 'Italy') & (e.gw >= 31)).values
    out = {'version': 1, 'source': 'Wyscout public match events 2017/18 (Pappalardo et al. 2019, CC BY 4.0)',
           'training': 'Serie A 2017/18 gameweeks 1-30 (31-38 held out)'}
    rng = np.random.default_rng(1)

    # 1. On-ball action choice: pass, carry/take-on or shot.
    a = e[(e.kind != 'other') & e.X.notna()]; hold = ((a.comp == 'Italy') & (a.gw >= 31)).values
    F = action_features(a.X.values, a.Y.values, a.origin.values, a.sdiff.values, a.minute.values)
    classes = ['pass', 'carry', 'shot']; y = a.kind.map({k: i for i, k in enumerate(classes)}).values
    m = LogisticRegression(C=1.0, max_iter=3000, fit_intercept=False).fit(F[~hold], y[~hold])
    p = m.predict_proba(F[hold]); prior = np.bincount(y[~hold], minlength=3) / (~hold).sum()
    out['action'] = {'classes': classes, 'features': ACTION_NAMES, 'xBins': XB[:-1], 'coef': m.coef_.round(4).tolist(),
        'holdout': {'n': int(hold.sum()), 'logLoss': round(log_loss(y[hold], p), 4),
                    'constantLogLoss': round(log_loss(y[hold], np.tile(prior, (hold.sum(), 1))), 4),
                    'predictedShares': p.mean(0).round(4).tolist(), 'realShares': (np.bincount(y[hold], minlength=3) / hold.sum()).round(4).tolist()}}
    print('action', out['action']['holdout'])

    # 2. Pass destination: conditional logit over the 12x8 grid of cells.
    ps = e[(e.event == 8) & e.X2.notna() & ~((e.x2 == 0) & (e.y2 == 0)) & ~((e.x2 == 100) & (e.y2 == 100))]
    hold = ((ps.comp == 'Italy') & (ps.gw >= 31)).values
    cx = np.tile((np.arange(12) + .5) * 105 / 12, 8); cy = np.repeat((np.arange(8) + .5) * 68 / 8, 12)
    cell = np.clip((ps.Y2.values / 68 * 8).astype(int), 0, 7) * 12 + np.clip((ps.X2.values / 105 * 12).astype(int), 0, 11)
    tensor = lambda idx: pass_features(xt, ps.X.values[idx][:, None], ps.Y.values[idx][:, None], cx[None, :], cy[None, :])
    tr = rng.choice(np.where(~hold)[0], 200000, replace=False); ho = np.where(hold)[0]
    Ft, yt = tensor(tr), cell[tr]; r = np.arange(len(yt))
    def nll(w):
        u = Ft @ w; u -= u.max(1, keepdims=True); lse = np.log(np.exp(u).sum(1)); pr = np.exp(u - lse[:, None])
        g = Ft[r, yt] - np.einsum('nc,nck->nk', pr, Ft)
        return -(u[r, yt] - lse).mean() + 1e-4 * w @ w, -g.mean(0) + 2e-4 * w
    w = minimize(nll, np.zeros(len(PASS_NAMES)), jac=True, method='L-BFGS-B').x
    Fh = tensor(ho); u = Fh @ w; u -= u.max(1, keepdims=True); hn = -(u[np.arange(len(ho)), cell[ho]] - np.log(np.exp(u).sum(1))).mean()
    out['destination'] = {'features': PASS_NAMES, 'coef': w.round(4).tolist(),
        'holdout': {'n': int(len(ho)), 'perCellNLL': round(float(hn), 4), 'uniformNLL': round(float(np.log(96)), 4)}}
    print('destination', out['destination']['holdout'], dict(zip(PASS_NAMES, w.round(3))))

    # 3. Pass success from geometry, delivery and how the passer got the ball.
    S = np.hstack([pass_features(xt, ps.X.values, ps.Y.values, ps.X2.values, ps.Y2.values),
                   np.stack([ps.X.values / 105, (ps.origin.values == 'loose')], 1).astype(float)])
    names = PASS_NAMES + ['originX', 'looseBall']; ys = ps.acc.values.astype(int)
    lr = LogisticRegression(C=1.0, max_iter=3000).fit(S[~hold], ys[~hold]); pp = lr.predict_proba(S[hold])[:, 1]
    out['success'] = {'features': names, 'coef': lr.coef_[0].round(4).tolist(), 'intercept': round(float(lr.intercept_[0]), 4),
        'holdout': {'n': int(hold.sum()), 'logLoss': round(log_loss(ys[hold], pp), 4), 'auc': round(roc_auc_score(ys[hold], pp), 4),
                    'constantLogLoss': round(log_loss(ys[hold], np.full(hold.sum(), ys[~hold].mean())), 4),
                    'predicted': round(float(pp.mean()), 4), 'real': round(float(ys[hold].mean()), 4)}}
    print('success', out['success']['holdout'])

    # 4. Tempo: seconds from an on-ball action to the next event, by kind.
    ob = e[(e.kind != 'other') & e.dt.notna() & ~hold_all]
    out['tempo'] = {}
    for k in classes:
        d = np.clip(np.round(ob.dt[ob.kind == k].values), 1, 12).astype(int)
        out['tempo'][k] = (np.bincount(d, minlength=13)[1:] / len(d)).round(4).tolist()
    print('tempo (P of 1..12 s)', out['tempo'])

    # 5. xG: refit the engine's logistic shot model on all competitions.
    sh = e[(e.event == 10) & e.X.notna()]; hold = ((sh.comp == 'Italy') & (sh.gw >= 31)).values
    dx = np.maximum(.15, 105 - sh.X.values); dy = np.abs(sh.Y.values - 34)
    G = np.stack([np.hypot(dx, dy) / 15, np.arctan2(7.32 * dx, dx * dx + dy * dy - 3.66 ** 2), sh['head'].values.astype(float)], 1)
    yg = sh.goal.values.astype(int)
    xg = LogisticRegression(C=100, max_iter=2000).fit(G[~hold], yg[~hold]); pg = xg.predict_proba(G[hold])[:, 1]
    old = np.array(base['xg']); po = 1 / (1 + np.exp(-(old[0] + G[hold] @ old[1:])))
    out['xg'] = {'coef': [round(float(xg.intercept_[0]), 4)] + xg.coef_[0].round(4).tolist(),
        'holdout': {'n': int(hold.sum()), 'logLoss': round(log_loss(yg[hold], pg), 4), 'currentLogLoss': round(log_loss(yg[hold], po), 4),
                    'auc': round(roc_auc_score(yg[hold], pg), 4), 'goals': int(yg[hold].sum()), 'xg': round(float(pg.sum()), 1)}}
    print('xg', out['xg'])

    # Share of shots that are headers, by zone and how the shooter got the ball.
    tr = sh[~hold]; zone = np.where((tr.X >= 88.5) & (np.abs(tr.Y - 34) <= 20.16), 'box', 'outside')
    out['header'] = {z: {o: round(float(tr['head'][(zone == z) & (tr.origin == o)].mean()), 4) for o in ORIG} for z in ['box', 'outside']}
    print('header', out['header'])

    # Real per-team-per-match reference from the held-out Serie A matches.
    it = e[hold_all]; games = it.match.nunique(); per = lambda n: round(float(n) / games / 2, 2)
    pz = it[it.event == 8]; plen = np.hypot(pz.X2 - pz.X, pz.Y2 - pz.Y)
    out['reference'] = {'matches': int(games), 'passes': per(len(pz)), 'passAccuracy': round(float(pz.acc.mean()), 3),
        'crosses': per((pz.subev == 80).sum()), 'longPasses': per((plen >= 30).sum()), 'shots': per((it.event == 10).sum()),
        'onTargetShare': round(float(tag(it.tags[it.event == 10], '1801').mean()), 3), 'headedShots': per(((it.event == 10) & it['head']).sum()),
        'fouls': per((it.event == 2).sum()), 'offsides': per((it.event == 6).sum()),
        'carries': per((it.kind == 'carry').sum())}
    print('reference', out['reference'])
    if write:
        # Engine-side scales are set by Tools/calibrate-process.mjs and survive a refit.
        out['engine'] = base.get('processModel', {}).get('engine', {'tempoOffset': 2, 'shotScale': 1, 'carryScale': 1,
            'riskWeight': 2.4, 'successSkill': 5, 'successRisk': 1.5})
        base['processModel'] = out
        json.dump(base, open(MODEL, 'w'), separators=(',', ':'))
        print('wrote processModel to', MODEL)

if __name__ == '__main__':
    main()
