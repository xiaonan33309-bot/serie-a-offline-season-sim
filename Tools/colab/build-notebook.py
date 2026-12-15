#!/usr/bin/env python3
"""Build Tools/colab/touchline-card-train.ipynb: a self-contained Colab notebook for card-train.

The notebook carries the engine, the bundled data and the training tools as one
compressed archive, so the Colab runtime needs no access to the repository (no
GitHub token): open the notebook from GitHub in Colab and run all cells.

    python3 Tools/colab/build-notebook.py

Rebuild it whenever the engine, model.json or the card tools change, and commit it.
Everything the run produces goes to Google Drive, MyDrive/touchline-training/card-train/.
"""
import base64, io, json, os, subprocess, tarfile

SETTINGS = {'GENERATIONS': '30', 'SIGMA': '0.03', 'POPULATION': '24', 'VALIDATE': '3', 'GATE': '6', 'RUNS': '8', 'KNOBS': ''}
SETTINGS.update({k: os.environ['NB_' + k] for k in SETTINGS if 'NB_' + k in os.environ})

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FILES = ['Touchline/Resources/' + f for f in ['engine.js', 'ratings.js', 'model.json', 'season.json', 'ratings-history.json', 'player-ratings.json']] + \
        ['Tools/' + f for f in ['card-core.mjs', 'card-train.mjs', 'replay-core.mjs', 'season-replay-core.mjs', 'season-replay-2026.json', 'replay-card.mjs', 'replay-set.json', 'calibration-card.mjs', 'selfplay-targets.json', 'set-piece-targets.json', 'defence-targets.json']]

buf = io.BytesIO()
with tarfile.open(fileobj=buf, mode='w:xz') as tar:
    for f in FILES:
        tar.add(os.path.join(ROOT, f), arcname=f)
    pkg = b'{"type":"module"}\n'
    info = tarfile.TarInfo('package.json'); info.size = len(pkg); tar.addfile(info, io.BytesIO(pkg))
bundle = base64.b64encode(buf.getvalue()).decode()
commit = subprocess.run('git rev-parse --short HEAD', shell=True, cwd=ROOT, capture_output=True, text=True).stdout.strip()

cells = []
md = lambda s: cells.append({'cell_type': 'markdown', 'metadata': {}, 'source': s.strip('\n').splitlines(True)})
code = lambda s, **meta: cells.append({'cell_type': 'code', 'metadata': meta, 'execution_count': None, 'outputs': [], 'source': s.strip('\n').splitlines(True)})

md(f"""
# Touchline: train the match engine scales (card-train)

Self-contained: the engine, data and tools (built from commit `{commit}`) are inside this notebook.

**Method.** CMA-ES (an evolution strategy) searches the engine settings listed in `KNOBS` (all of them when empty).
The loss puts results first: this season's played fixtures replayed with their real elevens (`SEASON_RUNS` runs
each; 1X2 log loss of the mean simulated goals, shrunk towards each side's plan) and the forecast result rows count
double, and with `OBJECTIVE = "season"` the process rows of the calibration card (Serie A fixtures and the 380 real
2017/18 matches replayed with their real lineups) only cost outside their tolerance. Rounds after `SEASON_SPLIT` are
held out. Every `VALIDATE` generations the search mean is played on a fixed validation seed and the best validated point
is kept; with `GATE` the run stops early if no validated point beats the start by that generation. The result is
accepted only if, on three test seeds (11, 12, 13), the held-out rounds' log loss and the training rounds' log loss both
fall, no more result rows fail and the card loses at most one passing row.

**Nothing is lost.** The search state is written to Google Drive after every generation
(`MyDrive/touchline-training/card-train/` with USE_DRIVE, otherwise on the runtime's disk and printed as
`CHECKPOINT` lines). If the runtime disconnects, run all cells again: it resumes from the saved state.
""")
code("""
#@title Settings
GENERATIONS = __GENERATIONS__  #@param {type:"integer"}
MATCHES_PER_GENERATION = 760  #@param {type:"integer"}
SIGMA = __SIGMA__  #@param {type:"number"}
POPULATION = __POPULATION__  #@param {type:"integer"}
VALIDATE = __VALIDATE__  #@param {type:"integer"}
GATE = __GATE__  #@param {type:"integer"}
OBJECTIVE = "season"  #@param {type:"string"}
SEASON_RUNS = __RUNS__  #@param {type:"integer"}
SEASON_SPLIT = 10  #@param {type:"integer"}
KNOBS = "__KNOBS__"  #@param {type:"string"}
USE_DRIVE = False  #@param {type:"boolean"}
""")
code("""
#@title Google Drive and the engine bundle
from google.colab import drive
import base64, io, json, os, subprocess, tarfile
# With USE_DRIVE the state survives a recycled runtime (needs a one-time Google sign-in
# pop-up); without it the state stays on the runtime's disk and every generation's
# checkpoint is also printed (CHECKPOINT lines) so it can be copied out of the page.
if USE_DRIVE:
    drive.mount('/content/drive')
SAVE = '/content/drive/MyDrive/touchline-training/card-train' if USE_DRIVE else '/content/touchline-training/card-train'
os.makedirs(SAVE, exist_ok=True)
tarfile.open(fileobj=io.BytesIO(base64.b64decode(BUNDLE)), mode='r:xz').extractall('/content/touchline')
if not subprocess.run('node --version', shell=True, capture_output=True, text=True).stdout.startswith('v22'):
    subprocess.run('curl -fsSL https://nodejs.org/dist/v22.12.0/node-v22.12.0-linux-x64.tar.xz | tar -xJ -C /usr/local --strip-components=1', shell=True, check=True)
os.environ.update({'CARD_OBJECTIVE': OBJECTIVE, 'CARD_SEASON': str(SEASON_RUNS), 'CARD_SEASON_SPLIT': str(SEASON_SPLIT), 'CARD_KNOBS': KNOBS})
print(subprocess.run('node --version', shell=True, capture_output=True, text=True).stdout.strip(), '| CPUs:', os.cpu_count(), '| saving to', SAVE)
""")
code("""
#@title Train (resumes from Drive)
state = f'{SAVE}/card-train-state.json'
if os.path.exists(state):
    print('resuming after generation', json.load(open(state))['generation'])
cmd = (f'node Tools/card-train.mjs --generations={GENERATIONS} --matches={MATCHES_PER_GENERATION} --sigma={SIGMA} --population={POPULATION} '
       f'--workers={os.cpu_count()} --validate={VALIDATE} --gate={GATE} --state={state} --write')
with open(f'{SAVE}/log.txt', 'a') as log:
    log.write('$ ' + cmd + '\\n')
    p = subprocess.Popen(cmd, shell=True, cwd='/content/touchline', stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    for line in p.stdout:
        print(line, end='', flush=True); log.write(line); log.flush()
        if line.startswith('gen ') and os.path.exists(state):
            S = json.load(open(state))  # small checkpoint in the page: current mean and best validated point
            print('CHECKPOINT ' + json.dumps({'generation': S['generation'], 'current': S['current'], 'best': S.get('best')}), flush=True)
    p.wait()
assert p.returncode == 0, 'card-train failed'
""")
code("""
#@title Check on two seeds and save the result
cards = {}
for seed in (7, 11):
    out = subprocess.run(f'node Tools/calibration-card.mjs --seed={seed} --out=/content/card-{seed}.json', shell=True, cwd='/content/touchline', capture_output=True, text=True).stdout
    print(out.strip().splitlines()[-1])
    c = json.load(open(f'/content/card-{seed}.json'))
    cards[seed] = {'pass': sum(r['pass'] for r in c['card']), 'rows': len(c['card']), 'failing': [r['key'] for r in c['card'] if not r['pass']]}
report = json.load(open('/content/touchline/Tools/card-train-report.json'))
result = {'heldOut': report['heldOut'], 'trained': report['trained'], 'cards': cards}
json.dump(result, open(f'{SAVE}/result.json', 'w'), indent=1)
for f in ['Tools/card-train-report.json', 'Touchline/Resources/model.json']:
    subprocess.run(f'cp /content/touchline/{f} {SAVE}/', shell=True, check=True)
print('RESULT ' + json.dumps(result))
""")
code(f'BUNDLE = "{bundle}"', cellView='form')
# The bundle cell is defined last in the file but must run first: move it to the top.
cells.insert(1, cells.pop())
for c in cells:
    c['source'] = [l for l in c['source']]
    for k, v in SETTINGS.items():
        c['source'] = [l.replace('__' + k + '__', v) for l in c['source']]

nb = {'nbformat': 4, 'nbformat_minor': 0, 'metadata': {'colab': {'provenance': [], 'machine_shape': 'hm'}, 'kernelspec': {'name': 'python3', 'display_name': 'Python 3'}}, 'cells': cells}
out = os.path.join(ROOT, 'Tools/colab/touchline-card-train.ipynb')
json.dump(nb, open(out, 'w'), indent=1)
print(out, os.path.getsize(out), 'bytes')
