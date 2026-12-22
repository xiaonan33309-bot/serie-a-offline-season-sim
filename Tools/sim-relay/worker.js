// Sim relay: receives anonymous finished-match records from the iOS app and keeps them in a
// Cloudflare D1 database (binding DB) on the free plan. A daily GitHub Action
// (.github/workflows/sim-data-export.yml) reads new rows from /v1/export and commits them to
// the public `sim-data` branch. No GitHub or Cloudflare key exists anywhere: the records are
// public anyway, and the Action pushes with its own GITHUB_TOKEN.
// Free plan, no card: past the free limits requests fail; nothing is billed.
// Deploy: paste this file into the Worker "touchline-sim-relay" in the Cloudflare dashboard.

const MAX_BODY = 512 * 1024, MAX_RECORDS = 20, MAX_RECORD = 64 * 1024;
const KEYS = ['schema','app','policy','fixture','realKickoff','model','rulesVersion','seed','controlled','dataMode',
  'rosterAsOf','availabilityAsOf','usedCachedData','plan','score','kickoff','final','decisions','autoManaged','events','report'];

// The records end up in a public repository and anyone can post to this address, so a record
// may hold only numbers, flags and short codes (player, club and fixture ids, shapes, dates):
// no spaces or punctuation that free text, links or addresses need.
const CODE = /^[\w.:+-]{0,48}$/, APP = /^[\d.]{1,16} \(\d{1,8}\)$/;
export function plain(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return CODE.test(value);
  if (typeof value !== 'object' || depth > 7) return false;
  if (Array.isArray(value)) return value.every(v => plain(v, depth + 1));
  return Object.entries(value).every(([key, v]) => CODE.test(key) && plain(v, depth + 1));
}

export function clean(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  if (record.schema !== 1 || typeof record.fixture !== 'string' || !/^[\w.:-]{1,80}$/.test(record.fixture)) return null;
  if (!Array.isArray(record.score) || record.score.length !== 2 || !record.score.every(n => Number.isInteger(n) && n >= 0 && n < 30)) return null;
  // Keep only the known fields: nothing else the client might send reaches the public repo.
  const out = {};
  for (const key of KEYS) if (Object.hasOwn(record, key)) out[key] = record[key];
  const { app, ...rest } = out;
  if (app != null && !(typeof app === 'string' && APP.test(app)) || !plain(rest)) return null;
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

const DAILY_CAP = 2000, KEEP_DAYS = 7;
// Free plan limits this has to stay under: 500 MB per database (a record is about 33 KB, so
// a full week at the cap is about 460 MB) and 10 ms of CPU per request (so an export page is
// a few records, joined as text instead of parsed).
let ready = false;
async function setup(db) {
  if (ready) return;
  await db.prepare('CREATE TABLE IF NOT EXISTS records (id INTEGER PRIMARY KEY AUTOINCREMENT, received TEXT NOT NULL, body TEXT NOT NULL)').run();
  // The daily cap reads today's first and last row through this index (free plan: 5M rows read/day).
  await db.prepare('CREATE INDEX IF NOT EXISTS records_received ON records (received)').run();
  ready = true;
}

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!env.DB) return new Response('storage', { status: 503 });
    await setup(env.DB);
    if (request.method === 'GET' && url.pathname === '/health') return new Response('ok');
    if (request.method === 'GET' && url.pathname === '/v1/export') {
      const after = Math.max(0, Number.parseInt(url.searchParams.get('after') || '0', 10) || 0);
      const limit = Math.min(20, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '10', 10) || 10));
      const { results } = await env.DB.prepare('SELECT id, received, body FROM records WHERE id > ? ORDER BY id LIMIT ?').bind(after, limit).all();
      // The stored body is already JSON.
      const rows = results.map(r => `{"id":${r.id},"received":"${r.received}","record":${r.body}}`);
      return new Response(`{"records":[${rows.join(',')}]}`, { headers: { 'content-type': 'application/json' } });
    }
    if (request.method !== 'POST' || url.pathname !== '/v1/simulations') return new Response('not found', { status: 404 });
    const day = new Date().toISOString().slice(0, 10);
    const today = await env.DB.prepare(`SELECT (SELECT id FROM records WHERE received = ?1 ORDER BY id DESC LIMIT 1)
      - (SELECT id FROM records WHERE received = ?1 ORDER BY id LIMIT 1) + 1 AS n`).bind(day).first();
    if ((today?.n ?? 0) >= DAILY_CAP) return new Response('full', { status: 503 });
    const result = accept(await request.text());
    if (result.error) return new Response(result.error, { status: result.status });
    // Old rows were exported days ago. Deleted before the insert, so a full database recovers.
    if (Math.random() < 0.05) await env.DB.prepare(`DELETE FROM records WHERE received < date('now', '-${KEEP_DAYS} days')`).run();
    const insert = env.DB.prepare('INSERT INTO records (received, body) VALUES (?, ?)');
    await env.DB.batch(result.records.map(r => insert.bind(day, JSON.stringify(r))));
    return json({ stored: result.records.length });
  },
};
