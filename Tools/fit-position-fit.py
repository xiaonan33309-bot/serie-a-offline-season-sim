#!/usr/bin/env python3
"""Fit how much a player loses when he plays away from his usual position.

Data: the Wyscout public events (branch `training-data`, CC BY 4.0), the five big
leagues 2017/18. For every player-match with at least 25 located actions we take the
centre of the player's actions (depth along the pitch, and distance from the middle
line, so left and right count the same). A player's usual position is the median of
those centres over the season. The distance between a match centre and the usual one
is how far he was moved that day.

Outcomes, each measured against what an average player achieves from the same zone
(10 x 10 bins of start location, by sub-type), so that playing higher up the pitch is
not mistaken for playing worse:
  pass  completion residual (event 8, tag 1801 accurate)
  duel  win residual (event 1, tag 703 won / 701 lost)
The player's own level is his residual in his other matches (leave one out), so the
curve is his change against himself. Bins of 3 m; monotone non-increasing (pooled
adjacent violators), level at 0 for the first 6 m.

The engine places players on formation slots, which are spread wider than action
centres, so the model also keeps the action-centre means of defenders and forwards and
the spread of usual widths. engine.js scales its slot distances by those.

  python3 Tools/fit-position-fit.py DATA_DIR [--write]
"""
import collections, csv, glob, gzip, json, math, os, statistics as st, sys

MIN_ACTIONS, MIN_MATCHES, STEP, BINS, MIN_BASE = 25, 8, 3.0, 8, 50


def read(data):
    cent = collections.defaultdict(lambda: [0, 0.0, 0.0])
    passes, duels, roles = [], [], {}
    for path in sorted(glob.glob(os.path.join(data, 'events_*.csv.gz'))):
        if 'World' in path or 'European' in path:
            continue
        with gzip.open(path, 'rt') as fh:
            for r in csv.DictReader(fh):
                p = r['player']
                if p == '0' or not r['x1'] or r['role'] == 'GK':
                    continue
                x, y = float(r['x1']), float(r['y1'])
                if x == 0 and y == 0:
                    continue
                pm = (r['match'], p)
                c = cent[pm]; c[0] += 1; c[1] += x; c[2] += abs(y - 50)
                roles[p] = r['role']
                tags = set(r['tags'].split())
                row = (pm, x, abs(y - 50), r['sub'])
                if r['event'] == '8':
                    passes.append(row + ('1801' in tags,))
                elif r['event'] == '1' and ('703' in tags or '701' in tags):
                    duels.append(row + ('703' in tags,))
    return cent, passes, duels, roles


def pava(values, weights):
    """Weighted pool-adjacent-violators for a non-increasing sequence."""
    blocks = [[v, w, 1] for v, w in zip(values, weights)]
    i = 0
    while i < len(blocks) - 1:
        if blocks[i][0] < blocks[i + 1][0]:
            a, b = blocks[i], blocks[i + 1]
            w = a[1] + b[1]
            blocks[i] = [(a[0] * a[1] + b[0] * b[1]) / w, w, a[2] + b[2]]
            del blocks[i + 1]
            i = max(0, i - 1)
        else:
            i += 1
    out = []
    for v, _, n in blocks:
        out += [v] * n
    return out


def main():
    data = sys.argv[1]
    cent, passes, duels, roles = read(data)
    centre = {pm: (c[1] / c[0] * 1.05, c[2] / c[0] * .68) for pm, c in cent.items() if c[0] >= MIN_ACTIONS}
    byp = collections.defaultdict(list)
    for (m, p), xy in centre.items():
        byp[p].append(xy)
    home = {p: (st.median(v[0] for v in l), st.median(v[1] for v in l)) for p, l in byp.items() if len(l) >= MIN_MATCHES}

    result = {'version': 1, 'step': STEP,
              'source': 'Wyscout public events 2017/18, five leagues (CC BY 4.0); Tools/fit-position-fit.py'}
    for name, rows in (('pass', passes), ('duel', duels)):
        table = collections.defaultdict(lambda: [0, 0])
        for pm, x, w, sub, ok in rows:
            t = table[(int(x // 10), int(w // 10), sub)]; t[0] += ok; t[1] += 1
        expected = {k: a / b for k, (a, b) in table.items()}
        resid = collections.defaultdict(lambda: [0.0, 0])
        for pm, x, w, sub, ok in rows:
            if pm in centre:
                r = resid[pm]; r[0] += ok - expected[(int(x // 10), int(w // 10), sub)]; r[1] += 1
        total = collections.defaultdict(lambda: [0.0, 0])
        for (m, p), (s, n) in resid.items():
            t = total[p]; t[0] += s; t[1] += n
        bins = [[0.0, 0.0] for _ in range(BINS)]
        for (m, p), (s, n) in resid.items():
            if p not in home or total[p][1] - n < MIN_BASE:
                continue
            base = (total[p][0] - s) / (total[p][1] - n)
            (hx, hw), (x, w) = home[p], centre[(m, p)]
            b = min(int(math.hypot(x - hx, w - hw) // STEP), BINS - 1)
            bins[b][0] += (s / n - base) * n; bins[b][1] += n
        # The last bin holds every larger move; keep only bins with enough actions.
        kept = [(s / n, n) for s, n in bins if n >= 2000]
        level = sum(v * n for v, n in kept[:2]) / sum(n for _, n in kept[:2])
        curve = pava([v - level for v, _ in kept], [n for _, n in kept])
        result[name] = [round(min(0.0, v), 5) for v in curve]
        result[name + 'Actions'] = [int(n) for _, n in kept]

    def mean(role, i):
        return st.mean(v[i] for p, v in home.items() if roles.get(p) == role)
    result['actionCentres'] = {'DF': round(mean('DF', 0), 2), 'FW': round(mean('FW', 0), 2),
                               'widthSpread': round(st.pstdev(v[1] for v in home.values()), 3)}
    result['players'] = len(home)
    print(json.dumps(result, indent=1))
    if '--write' in sys.argv:
        path = os.path.join(os.path.dirname(__file__), '..', 'Touchline', 'Resources', 'model.json')
        # Edit the text, so every other model entry keeps its exact bytes.
        text = open(path).read().rstrip('\n')
        cut = text.find(',"positionModel":')
        if cut >= 0:
            text = text[:cut] + '}'
        with open(path, 'w') as fh:
            fh.write(text[:-1] + ',"positionModel":' + json.dumps(result, separators=(',', ':')) + '}\n')
        assert json.load(open(path))['positionModel'] == result


if __name__ == '__main__':
    main()
