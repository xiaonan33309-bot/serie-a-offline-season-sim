#!/usr/bin/env python3
"""Run a match-engine training job on Google Colab, keeping everything on Google Drive.

Started from a Colab cell after Drive is mounted and the repository is cloned to
/content/repo (Tools/colab/touchline-training.ipynb does both):

    python3 Tools/colab/run.py card-train [--generations=50] [--matches=380] [--sigma=0.04]
    python3 Tools/colab/run.py policy-net [--epochs=8] [--width=64]

The repository is only read (a read-only GitHub token is enough). Everything the
job produces goes to MyDrive/touchline-training/<job>/:
- card-train writes its CMA-ES state there after every generation and resumes from
  it when started again (Colab runtimes disconnect and are recycled); at the end it
  writes result.json (trained scales, held-out check, both calibration cards),
  card-train-report.json and model.json;
- policy-net writes the exported student network and its report.
"""
import os, subprocess, sys, json, shutil

JOB = sys.argv[1] if len(sys.argv) > 1 else 'card-train'
ARGS = dict(a[2:].split('=', 1) for a in sys.argv[2:] if a.startswith('--') and '=' in a)
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DRIVE = '/content/drive/MyDrive'
if not os.path.isdir(DRIVE):
    sys.exit('Google Drive is not mounted: run drive.mount("/content/drive") first')
SAVE = f'{DRIVE}/touchline-training/{JOB}'
os.makedirs(SAVE, exist_ok=True)


def sh(cmd, check=True):
    print('$', cmd, flush=True)
    return subprocess.run(cmd, shell=True, check=check, cwd=ROOT)


def keep(*files):
    for f in files:
        if os.path.exists(os.path.join(ROOT, f)):
            shutil.copy(os.path.join(ROOT, f), SAVE)
    print('saved to', SAVE, ':', ', '.join(os.path.basename(f) for f in files), flush=True)


def card_train():
    v = subprocess.run('node --version', shell=True, capture_output=True, text=True).stdout
    if not v.startswith('v22'):
        sh('curl -fsSL https://nodejs.org/dist/v22.12.0/node-v22.12.0-linux-x64.tar.xz | tar -xJ -C /usr/local --strip-components=1')
    state = f'{SAVE}/card-train-state.json'
    if os.path.exists(state):
        print('resuming from', state, 'generation', json.load(open(state))['generation'] + 1, flush=True)
    cmd = (f'node Tools/card-train.mjs --generations={ARGS.get("generations", 50)} --matches={ARGS.get("matches", 380)} '
           f'--sigma={ARGS.get("sigma", 0.04)} --workers={os.cpu_count()} --state={state} --write')
    with open(f'{SAVE}/log.txt', 'a') as log:
        print('$', cmd, flush=True); log.write('$ ' + cmd + '\n')
        p = subprocess.Popen(cmd, shell=True, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        for line in p.stdout:
            print(line, end='', flush=True); log.write(line); log.flush()
        p.wait()
    if p.returncode:
        sys.exit(p.returncode)
    cards = {}
    for seed in (7, 11):
        sh(f'node Tools/calibration-card.mjs --seed={seed} --out=/content/card-{seed}.json | tail -1', check=False)
        if os.path.exists(f'/content/card-{seed}.json'):
            c = json.load(open(f'/content/card-{seed}.json'))
            cards[seed] = {'pass': sum(r['pass'] for r in c['card']), 'rows': len(c['card']),
                           'failing': [r['key'] for r in c['card'] if not r['pass']]}
    report = json.load(open(os.path.join(ROOT, 'Tools/card-train-report.json')))
    result = {'job': 'card-train', 'commit': subprocess.run('git rev-parse HEAD', shell=True, cwd=ROOT, capture_output=True, text=True).stdout.strip(),
              'heldOut': report['heldOut'], 'trained': report['trained'], 'cards': cards}
    json.dump(result, open(f'{SAVE}/result.json', 'w'), indent=1)
    keep('Tools/card-train-report.json', 'Touchline/Resources/model.json')
    print('RESULT', json.dumps(result), flush=True)


def policy_net():
    sh('pip -q install "jax[cuda12]" optax pandas scikit-learn scipy')
    sh('python3 -c "import jax; print(jax.devices())"')
    data = f'{SAVE}/policy-data'
    if not os.path.exists(f'{data}/policy-data.npz'):
        shutil.rmtree('/content/wy', ignore_errors=True); os.makedirs('/content/wy')
        sh('git fetch -q --depth 1 origin training-data && git archive FETCH_HEAD | tar -x -C /content/wy')
        sh(f'python3 Tools/build-policy-data.py /content/wy {data}')
    sh(f'python3 Tools/train-policy-net.py {data} --epochs={ARGS.get("epochs", 8)} --width={ARGS.get("width", 64)} '
       '--export=Tools/policy-net-student.json')
    keep('Tools/policy-net-student.json', 'Tools/policy-net-report.json')


{'card-train': card_train, 'policy-net': policy_net}[JOB]()
