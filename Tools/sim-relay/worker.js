// Sim relay: receives anonymous finished-match records from the iOS app and commits them,
// one file per upload, to the `sim-data` branch of this repository. The GitHub token lives
// only in this Worker's secrets (SIM_DATA_TOKEN), never in the app.
// No workflow runs on the sim-data branch, so uploads cost no Actions minutes.
// Deploy: .github/workflows/sim-relay.yml (workflow_dispatch).

const MAX_BODY = 512 * 1024, MAX_RECORDS = 20, MAX_RECORD = 64 * 1024;
const KEYS = ['schema','app','policy','fixture','realKickoff','model','rulesVersion','seed','controlled','dataMode',
  'rosterAsOf','availabilityAsOf','usedCachedData','plan','score','kickoff','final','decisions','autoManaged','events','report'];

export function clean(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  if (record.schema !== 1 || typeof record.fixture !== 'string' || !/^[\w.:-]{1,80}$/.test(record.fixture)) return null;
  if (!Array.isArray(record.score) || record.score.length !== 2 || !record.score.every(n => Number.isInteger(n) && n >= 0 && n < 30)) return null;
  // Keep only the known fields: nothing else the client might send reaches the public repo.
  const out = {};
  for (const key of KEYS) if (Object.hasOwn(record, key)) out[key] = record[key];
  return JSON.stringify(out).length <= MAX_RECORD ? out : null;
}

export function accept(text) {
  if (text.length > MAX_BODY) return { error: 'too-large', status: 413 };
  let body;
  try { body = JSON.parse(text) } catch { return { error: 'json', status: 400 } }
  const list = Array.isArray(body?.records) ? body.records : null;
  if (!list || !list.length || list.length > MAX_RECORDS) return { error: 'records', status: 400 };
  const records = list.map(clean).filter(Boolean);
  if (!records.length) return { error: 'schema', status: 422 };
  return { records };
}

function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function commit(env, records, received) {
  const day = received.toISOString().slice(0, 10);
  const id = crypto.randomUUID().slice(0, 12);
  const path = `sim-data/${day.slice(0, 7)}/${day}/${received.getTime()}-${id}.jsonl`;
  const content = records.map(r => JSON.stringify({ ...r, receivedDay: day })).join('\n') + '\n';
  const response = await fetch(`https://api.github.com/repos/${env.REPO}/contents/${path}`, {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${env.SIM_DATA_TOKEN}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'touchline-sim-relay',
      'x-github-api-version': '2022-11-28',
    },
    body: JSON.stringify({ message: `Add ${records.length} shared simulation(s)`, content: base64(content), branch: env.BRANCH || 'sim-data' }),
  });
  return response.ok;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') return new Response('ok');
    if (request.method !== 'POST' || url.pathname !== '/v1/simulations') return new Response('not found', { status: 404 });
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: request.headers.get('cf-connecting-ip') || 'anon' });
      if (!success) return new Response('rate', { status: 429 });
    }
    const result = accept(await request.text());
    if (result.error) return new Response(result.error, { status: result.status });
    const ok = await commit(env, result.records, new Date());
    return ok ? Response.json({ stored: result.records.length }) : new Response('storage', { status: 502 });
  },
};
