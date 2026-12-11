#!/usr/bin/env python3
"""Train the learned decision policy: a five-league teacher, distilled into a Serie A student.

Phase 2 of the self-trained match engine plan. Input: OUT_DIR/policy-data.npz from
Tools/build-policy-data.py. Needs jax and optax (CPU is enough).

    python3 Tools/train-policy-net.py DATA_DIR [--epochs=8] [--width=64] [--distil=all] [--student-epochs=N] [--export=FILE] [--quick]

The fine-tuned teacher is cached in DATA_DIR/teacher.pkl; delete it to retrain the teacher.

One network has three heads on a shared trunk:
- action: pass, carry/take-on or shot;
- destination: a score for any target point, from the trunk and the geometry of the
  pass to that point; trained as a choice among the 96 cells of the 12 x 8 grid, and
  evaluated by the engine at each teammate's receiving point;
- value: does the side score, or concede, within the next 10 events (VAEP labels).

Splits: Serie A gameweeks 1-25 train, 26-30 validate (early stopping), 31-38 are the
held-out test. The other four leagues use gameweeks 1-30 for the teacher only.

Three Serie A models of the same small size are compared on the test set:
1. direct: trained on Serie A only;
2. student: distilled from the teacher (trained on five leagues, then fine-tuned on
   Serie A), learning 70% from the teacher's probabilities and 30% from the real choice;
and the teacher itself, plus the current logistic models in model.json.
Distillation counts only if the student beats the direct model.
"""
import json, os, pickle, sys, time
import numpy as np
import jax, jax.numpy as jnp, optax

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
args = dict(a[2:].split('=', 1) if '=' in a else (a[2:], '1') for a in sys.argv[2:] if a.startswith('--'))
EPOCHS = int(args.get('epochs', 8)); QUICK = 'quick' in args
MODEL = json.load(open(os.path.join(ROOT, 'Touchline', 'Resources', 'model.json')))
XT = jnp.array(MODEL['xt'], dtype=jnp.float32)  # 8 rows x 12 columns, row-major
CX = jnp.tile((jnp.arange(12) + .5) * 105 / 12, 8); CY = jnp.repeat((jnp.arange(8) + .5) * 68 / 8, 12)
ALPHA = .7  # weight of the teacher's probabilities in distillation


def xt_at(X, Y):
    return XT[jnp.clip((Y / 68 * 8).astype(jnp.int32), 0, 7) * 12 + jnp.clip((X / 105 * 12).astype(jnp.int32), 0, 11)]


def pass_features(oX, oY, dX, dY):
    """Same 12 features as Tools/train-match-model.py pass_features (and the engine)."""
    dx = dX - oX; L = jnp.hypot(dx, dY - oY); oc = jnp.abs(oY - 34); dc = jnp.abs(dY - 34); ox = oX / 105
    inbox = ((dX >= 88.5) & (dc <= 20.16)).astype(jnp.float32)
    cross = ((oX >= 65) & (oc >= 18) & (dX >= 88.5) & (dc <= 14)).astype(jnp.float32)
    back = jnp.maximum(0, -dx) / 10
    parts = [dx / 10, dx / 10 * ox, jnp.abs(dY - oY) / 10, L / 10, (L / 10) ** 2, (L / 10) * ox,
                      (xt_at(dX, dY) - xt_at(oX, oY)) * 10, inbox, cross, dc / 34, back, back * ox]
    return jnp.stack(jnp.broadcast_arrays(*parts), -1)


def init(key, n_in, width, depth, dest):
    ks = jax.random.split(key, depth + 6); p = {'trunk': []}; d = n_in
    for i in range(depth):
        p['trunk'].append({'w': jax.random.normal(ks[i], (d, width)) * np.sqrt(2 / d), 'b': jnp.zeros(width)}); d = width
    p['action'] = {'w': jax.random.normal(ks[depth], (d, 3)) * .01, 'b': jnp.zeros(3)}
    p['value'] = {'w': jax.random.normal(ks[depth + 1], (d, 2)) * .01, 'b': jnp.array([-4., -6.])}
    p['dest'] = {'A': jax.random.normal(ks[depth + 2], (d, dest)) * np.sqrt(1 / d), 'B': jax.random.normal(ks[depth + 3], (12, dest)) * .3,
                 'b': jnp.zeros(dest), 'v': jax.random.normal(ks[depth + 4], (dest,)) * .01, 'lin': jnp.zeros(12)}
    return p


def trunk(p, x):
    for l in p['trunk']: x = jax.nn.relu(x @ l['w'] + l['b'])
    return x


def dest_scores(p, h, F):
    """h: (n, width); F: (n, cells, 12) -> (n, cells)."""
    q = h @ p['dest']['A'] + p['dest']['b']
    return jax.nn.relu(q[:, None, :] + F @ p['dest']['B']) @ p['dest']['v'] + F @ p['dest']['lin']


def forward(p, x, ox, oy):
    h = trunk(p, x)
    F = pass_features(ox[:, None], oy[:, None], CX[None, :], CY[None, :])
    return h @ p['action']['w'] + p['action']['b'], dest_scores(p, h, F), h @ p['value']['w'] + p['value']['b']


def losses(p, b, soft=None):
    a, d, v = forward(p, b['x'], b['ox'], b['oy'])
    la, ld = jax.nn.log_softmax(a), jax.nn.log_softmax(d)
    ce_a = -jnp.take_along_axis(la, b['kind'][:, None], 1)[:, 0]
    has = b['cell'] >= 0
    ce_d = -jnp.where(has, jnp.take_along_axis(ld, jnp.maximum(b['cell'], 0)[:, None], 1)[:, 0], 0.)
    bce = optax.sigmoid_binary_cross_entropy(v, b['val']).sum(1)
    if soft is not None:  # distillation: teacher probabilities as targets
        ce_a = ALPHA * -(soft['a'] * la).sum(1) + (1 - ALPHA) * ce_a
        ce_d = jnp.where(has, ALPHA * -(soft['d'] * ld).sum(1), 0.) + (1 - ALPHA) * ce_d
        bce = ALPHA * optax.sigmoid_binary_cross_entropy(v, soft['v']).sum(1) + (1 - ALPHA) * bce
    return ce_a.mean(), ce_d.sum() / jnp.maximum(has.sum(), 1), bce.mean()


def batches(D, idx, size, rng):
    idx = rng.permutation(idx)
    for i in range(0, len(idx) - size + 1, size):
        j = idx[i:i + size]; yield {k: v[j] for k, v in D.items()}


def train(D, tr, va, p, lr, epochs, teacher=None, tag=''):
    sched = optax.cosine_decay_schedule(lr, epochs * (len(tr) // 2048))
    opt = optax.adamw(sched, weight_decay=1e-4); state = opt.init(p)

    def total(p, b, soft):
        a, d, v = losses(p, b, soft); return a + d + .5 * v

    @jax.jit
    def step(p, state, b, soft):
        g = jax.grad(total)(p, b, soft); u, state = opt.update(g, state, p); return optax.apply_updates(p, u), state
    rng = np.random.default_rng(1); best = (np.inf, p)
    for ep in range(epochs):
        t0 = time.time()
        for b in batches(D, tr, 2048, rng):
            soft = soft_targets(teacher, b) if teacher is not None else None
            p, state = step(p, state, b, soft)
        m = evaluate(p, D, va); score = m['action'] + m['dest']
        print(f'{tag} epoch {ep + 1}: valid action {m["action"]:.4f} dest {m["dest"]:.4f} value {m["value"]:.4f} ({time.time() - t0:.0f} s)', flush=True)
        if score < best[0]: best = (score, p)
    return best[1]


@jax.jit
def _soft(p, b):
    a, d, v = forward(p, b['x'], b['ox'], b['oy'])
    return {'a': jax.nn.softmax(a), 'd': jax.nn.softmax(d), 'v': jax.nn.sigmoid(v)}


def soft_targets(teacher, b):
    tp, cols = teacher
    return _soft(tp, {**b, 'x': b['xt']})


@jax.jit
def _eval_batch(p, b):
    a, d, v = losses(p, b); n = (b['cell'] >= 0).sum()
    return a * len(b['kind']), d * n, v * len(b['kind']), n


def evaluate(p, D, idx, key='x'):
    sa = sd = sv = nd = 0.; n = 0
    for i in range(0, len(idx), 8192):
        j = idx[i:i + 8192]; b = {k: v[j] for k, v in D.items()}; b['x'] = D[key][j]
        a, d, v, m = _eval_batch(p, b); sa += float(a); sd += float(d); sv += float(v); nd += float(m); n += len(j)
    return {'action': sa / n, 'dest': sd / nd, 'value': sv / n}


def baseline(D, idx):
    """Current logistic models in model.json on the same test rows."""
    pm = MODEL['processModel']; X = D['x_raw'][idx]
    la = jax.nn.log_softmax(X[:, :21] @ jnp.array(pm['action']['coef']).T)
    a = float(-jnp.take_along_axis(la, D['kind'][idx][:, None], 1).mean())
    has = idx[D['cell'][idx] >= 0]
    F = pass_features(D['ox'][has][:, None], D['oy'][has][:, None], CX[None, :], CY[None, :])
    ld = jax.nn.log_softmax(F @ jnp.array(pm['destination']['coef']))
    d = float(-jnp.take_along_axis(ld, D['cell'][has][:, None], 1).mean())
    return {'action': a, 'dest': d}


def export(p, names, path, metrics):
    f = lambda a: np.asarray(a, np.float32).round(5).tolist()
    out = {'format': 1, 'features': list(names), 'trunk': [{'w': f(l['w']), 'b': f(l['b'])} for l in p['trunk']],
           'action': {k: f(v) for k, v in p['action'].items()}, 'value': {k: f(v) for k, v in p['value'].items()},
           'dest': {k: f(v) for k, v in p['dest'].items()}, 'heads': {'action': ['pass', 'carry', 'shot'], 'value': ['scores', 'concedes']},
           'test': metrics, 'params': int(sum(np.size(x) for x in jax.tree_util.tree_leaves(p)))}
    json.dump(out, open(path, 'w'), separators=(',', ':'))
    print('wrote', path, out['params'], 'parameters')


def main():
    d = np.load(os.path.join(sys.argv[1], 'policy-data.npz'))
    lg = d['league'].argmax(1); gw = d['gw']; italy = lg == 0
    X = d['X'].astype(np.float32); names = [str(n) for n in d['names']]
    D = {'x': jnp.array(X), 'xt': jnp.array(np.hstack([X, d['league'].astype(np.float32)])), 'x_raw': jnp.array(X),
         'ox': jnp.array(d['originX']), 'oy': jnp.array(d['originY']), 'kind': jnp.array(d['kind'].astype(np.int32)),
         'cell': jnp.array(d['cell'].astype(np.int32)), 'val': jnp.array(np.stack([d['scores'], d['concedes']], 1).astype(np.float32))}
    it_tr = np.where(italy & (gw <= 25))[0]; it_va = np.where(italy & (gw > 25) & (gw <= 30))[0]; it_te = np.where(italy & (gw >= 31))[0]
    all_tr = np.where((~italy & (gw <= 30)) | (italy & (gw <= 25)))[0]
    if QUICK: it_tr, all_tr = it_tr[::8], all_tr[::8]
    print(f'Serie A train {len(it_tr)}, valid {len(it_va)}, test {len(it_te)}; teacher train {len(all_tr)}', flush=True)
    key = jax.random.PRNGKey(0); n = X.shape[1]
    report = {'current': baseline(D, it_te)}; print('current model.json', report['current'], flush=True)
    small = dict(width=int(args.get('width', 64)), depth=2, dest=32)

    direct = train(D, it_tr, it_va, init(key, n, **small), 3e-3, EPOCHS, tag='direct')
    report['direct'] = evaluate(direct, D, it_te); print('direct test', report['direct'], flush=True)

    Dt = {**D, 'x': D['xt']}; cache = os.path.join(sys.argv[1], 'teacher.pkl')
    if os.path.exists(cache) and not QUICK:
        teacher, report['teacher'] = pickle.load(open(cache, 'rb'))
    else:
        teacher = train(Dt, all_tr, it_va, init(key, n + 5, width=384, depth=3, dest=128), 1e-3, EPOCHS, tag='teacher')
        t0 = evaluate(teacher, Dt, it_te); print('teacher test', t0, flush=True)
        teacher = train(Dt, it_tr, it_va, teacher, 2e-4, max(2, EPOCHS // 3), tag='teacher-ft')
        report['teacher'] = {'beforeFineTuning': t0, **evaluate(teacher, Dt, it_te)}
        if not QUICK: pickle.dump((jax.device_get(teacher), report['teacher']), open(cache, 'wb'))
    print('teacher (fine-tuned) test', report['teacher'], flush=True)

    if args.get('distil') == 'all':
        # Distil on all five leagues: the teacher's probabilities carry its top-5-league knowledge into
        # the small net on 5x more rows, then a short Serie A pass with the teacher still guiding it.
        SE = int(args.get('student-epochs', EPOCHS))
        student = train(D, all_tr, it_va, init(key, n, **small), 3e-3, SE, teacher=(teacher, None), tag='student-all')
        student = train(D, it_tr, it_va, student, 5e-4, max(2, SE // 4), teacher=(teacher, None), tag='student-ft')
        report['studentMethod'] = f'distilled on all five leagues ({SE} epochs) then Serie A ({max(2, SE // 4)} epochs)'
    else:
        student = train(D, it_tr, it_va, init(key, n, **small), 3e-3, EPOCHS, teacher=(teacher, None), tag='student')
    report['student'] = evaluate(student, D, it_te); print('student test', report['student'], flush=True)
    report['studentParams'] = int(sum(np.size(x) for x in jax.tree_util.tree_leaves(student)))
    report['studentBeatsDirect'] = report['student']['action'] + report['student']['dest'] < report['direct']['action'] + report['direct']['dest']
    json.dump(report, open(os.path.join(ROOT, 'Tools', 'policy-net-report.json'), 'w'), indent=1)
    print(json.dumps(report, indent=1))
    if 'export' in args:
        best = student if report['studentBeatsDirect'] else direct
        export(best, names, args['export'], report['student' if report['studentBeatsDirect'] else 'direct'])


if __name__ == '__main__':
    main()
