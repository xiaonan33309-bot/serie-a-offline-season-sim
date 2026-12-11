#!/usr/bin/env python3
"""Run a match-engine training job on Google Colab and push the results back.

Started from a Colab cell after the repository is cloned to /content/repo:

    python3 Tools/colab/run.py card-train [--generations=50] [--matches=380] [--sigma=0.04]
    python3 Tools/colab/run.py policy-net [--epochs=8] [--width=64]

Needs the environment variable GITHUB_TOKEN (from Colab's Secrets panel): a
fine-grained token for this repository only, with Contents read and write.

Everything goes to the branch colab-results/<job> (never main):
- card-train saves its CMA-ES state there every 10 minutes and at the end, and
  resumes from it when the job is started again (Colab sessions can disconnect);
- at the end it commits model.json (written only if the trained scales beat the
  start on the held-out seed), Tools/card-train-report.json and both cards.
"""
import os, subprocess, sys, threading, time, datetime, shutil

JOB = sys.argv[1] if len(sys.argv) > 1 else 'card-train'
ARGS = dict(a[2:].split('=', 1) for a in sys.argv[2:] if a.startswith('--') and '=' in a)
TOKEN = os.environ['GITHUB_TOKEN']
REPO = 'xiaonan33309-bot/serie-a-offline-season-sim'
URL = f'https://x-access-token:{TOKEN}@github.com/{REPO}.git'
OUT = f'colab-results/{JOB}'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# Google Drive (mounted by the notebook) keeps the state and log when the runtime is recycled;
# the branch colab-results/<job> keeps a second copy.
SAVE = '/content/drive/MyDrive/touchline-training' if os.path.isdir('/content/drive/MyDrive') else '/content/results'
STATE = f'{SAVE}/card-train-state.json'


def sh(cmd, check=True, quiet=False):
    if not quiet:
        print('$', cmd.replace(TOKEN, '***'), flush=True)
    return subprocess.run(cmd, shell=True, check=check, cwd=ROOT, capture_output=quiet, text=True)


def fetch_results():
    """Previous results of this job (the saved state), if the branch exists."""
    os.makedirs(SAVE, exist_ok=True)
    r = sh(f'git ls-remote {URL} refs/heads/{OUT}', quiet=True)
    if r.stdout.strip():
        shutil.rmtree('/content/prev', ignore_errors=True)
        sh(f'git clone -q --depth 1 -b {OUT} {URL} /content/prev', quiet=True)
        src = '/content/prev/colab-state/card-train-state.json'
        # Use the branch copy only when Drive has none, or an older one.
        gen = lambda f: __import__('json').load(open(f)).get('generation', -1) if os.path.exists(f) else -2
        if os.path.exists(src) and gen(src) > gen(STATE):
            shutil.copy(src, STATE)
            print('resuming from the saved state on', OUT, flush=True)


lock = threading.Lock()


def push(message, files=()):
    """Commit the state (and any result files) on top of the branch and push it."""
    with lock:
        work = '/content/push'
        shutil.rmtree(work, ignore_errors=True)
        sh(f'git clone -q --depth 1 {URL} {work} -b {BRANCH}', quiet=True)
        g = lambda c: subprocess.run(c, shell=True, check=True, cwd=work, capture_output=True, text=True)
        g('git config user.name "Touchline Colab" && git config user.email "colab@users.noreply.github.com"')
        g(f'git checkout -q -b {OUT}')
        os.makedirs(f'{work}/colab-state', exist_ok=True)
        if os.path.exists(STATE):
            shutil.copy(STATE, f'{work}/colab-state/card-train-state.json')
        for f in files:
            if os.path.exists(os.path.join(ROOT, f)):
                os.makedirs(os.path.dirname(os.path.join(work, f)), exist_ok=True)
                shutil.copy(os.path.join(ROOT, f), os.path.join(work, f))
        log = f'{SAVE}/log.txt'
        if os.path.exists(log):
            shutil.copy(log, f'{work}/colab-state/log.txt')
        g('git add -A')
        g(f'git commit -q -m "{message}" || true')
        g(f'git push -q -f {URL} {OUT}')
        print(f'[{datetime.datetime.utcnow():%H:%M} UTC] pushed {OUT}: {message}', flush=True)


BRANCH = subprocess.run('git rev-parse --abbrev-ref HEAD', shell=True, cwd=ROOT, capture_output=True, text=True).stdout.strip()


def card_train():
    if not shutil.which('node') or not subprocess.run('node --version', shell=True, capture_output=True, text=True).stdout.startswith('v22'):
        sh('curl -fsSL https://nodejs.org/dist/v22.12.0/node-v22.12.0-linux-x64.tar.xz | tar -xJ -C /usr/local --strip-components=1')
    fetch_results()
    stop = threading.Event()

    def saver():
        while not stop.wait(600):
            try:
                push('card-train state')
            except Exception as e:  # a failed push is retried at the next interval
                print('push failed:', e, flush=True)
    threading.Thread(target=saver, daemon=True).start()
    cmd = (f'node Tools/card-train.mjs --generations={ARGS.get("generations", 50)} --matches={ARGS.get("matches", 380)} '
           f'--sigma={ARGS.get("sigma", 0.04)} --workers={os.cpu_count()} --state={STATE} --write')
    print('$', cmd, flush=True)
    with open(f'{SAVE}/log.txt', 'a') as log:
        p = subprocess.Popen(cmd, shell=True, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        for line in p.stdout:
            print(line, end='', flush=True)
            log.write(line); log.flush()
        p.wait()
    stop.set()
    if p.returncode:
        push('card-train failed')
        sys.exit(p.returncode)
    for seed in (7, 11):
        sh(f'node Tools/calibration-card.mjs --seed={seed} --out=Tools/colab-card-seed{seed}.json | tail -1', check=False)
    for f in ['Touchline/Resources/model.json', 'Tools/card-train-report.json', 'Tools/colab-card-seed7.json', 'Tools/colab-card-seed11.json']:
        shutil.copy(os.path.join(ROOT, f), SAVE)
    push('card-train finished', ['Touchline/Resources/model.json', 'Tools/card-train-report.json',
                                 'Tools/colab-card-seed7.json', 'Tools/colab-card-seed11.json'])


def policy_net():
    sh('pip -q install "jax[cuda12]" optax pandas scikit-learn scipy')
    sh('python3 -c "import jax; print(jax.devices())"')
    shutil.rmtree('/content/wy', ignore_errors=True)
    os.makedirs('/content/wy')
    sh(f'git fetch -q --depth 1 {URL} training-data && git archive FETCH_HEAD | tar -x -C /content/wy')
    sh('python3 Tools/build-policy-data.py /content/wy /content/policy-data')
    sh(f'python3 Tools/train-policy-net.py /content/policy-data --epochs={ARGS.get("epochs", 8)} --width={ARGS.get("width", 64)} '
       '--export=Tools/policy-net-student.json')
    for f in ['Tools/policy-net-student.json', 'Tools/policy-net-report.json']:
        shutil.copy(os.path.join(ROOT, f), SAVE)
    push('policy-net finished', ['Tools/policy-net-student.json', 'Tools/policy-net-report.json', 'Tools/policy-data-summary.json'])


{'card-train': card_train, 'policy-net': policy_net}[JOB]()
