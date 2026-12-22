'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { extractCommitment, KeptWord } = require('../src/ledger');
const { LocalDatapack, resolveMekoUrl } = require('../src/context');
const { createServer, resolveAdmin, tokenMatches } = require('../src/server');

async function withServer(opts, fn) {
  const ctx = opts.ctx || new LocalDatapack();
  const kw = opts.kw || new KeptWord(ctx);
  const logs = [];
  const server = createServer({ kw, ctx, log: l => logs.push(l), ...opts.server });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body) });
  try { await fn({ base, post, kw, logs }); }
  finally { server.closeAllConnections(); await new Promise(r => server.close(r)); }
}
const SAY = { agent: 'aria', customer: 'priya', text: 'I promise we will refund ₹100 tomorrow.' };

// H1 — fail-closed admin token
test('H1: no token and no dev flag fails closed; old default token is dead', async () => {
  assert.deepEqual(resolveAdmin({}), { token: null, dev: false });
  assert.deepEqual(resolveAdmin({ KEPTWORD_DEV: '1' }), { token: null, dev: true });
  assert.equal(resolveAdmin({ KEPTWORD_ADMIN_TOKEN: 's3cret', KEPTWORD_DEV: '1' }).dev, false);
  assert.ok(tokenMatches('s3cret', 's3cret'));
  assert.ok(!tokenMatches('s3creu', 's3cret') && !tokenMatches('x', 's3cret') && !tokenMatches(undefined, 's3cret'));
  await withServer({ server: { admin: resolveAdmin({}) } }, async ({ post, logs }) => {
    const res = await post('/api/agent-says', SAY, { 'x-admin-token': 'dev-token-change-me' });
    assert.equal(res.status, 503);
    assert.match(logs.join(''), /auth_not_configured/);
  });
});
test('H1/L6: wrong token 401s, is logged, and the token never reaches the log', async () => {
  await withServer({ server: { admin: { token: 'right-token', dev: false } } }, async ({ post, logs }) => {
    assert.equal((await post('/api/agent-says', SAY, { 'x-admin-token': 'wrong-token' })).status, 401);
    assert.equal((await post('/api/agent-says', SAY)).status, 401);
    assert.equal((await post('/api/agent-says', SAY, { 'x-admin-token': 'right-token' })).status, 200);
    assert.match(logs.join(''), /auth_failure/);
    assert.ok(!logs.join('').includes('wrong-token') && !logs.join('').includes('right-token'));
  });
});
test('H1: explicit KEPTWORD_DEV=1 keeps the local demo working', async () => {
  await withServer({ server: { admin: resolveAdmin({ KEPTWORD_DEV: '1' }) } }, async ({ post }) => {
    assert.equal((await post('/api/agent-says', SAY)).status, 200);
  });
});

// H2/L3 — XSS-safe dashboard + security headers
test('H2: dashboard renders user data via textContent, no innerHTML, CSP + frame denial', async () => {
  const pub = path.join(__dirname, '..', 'public');
  const app = fs.readFileSync(path.join(pub, 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
  assert.ok(!app.includes('innerHTML') && app.includes('textContent'));
  assert.ok(!html.includes('<script>') && !html.includes('<style>')); // external files, CSP-compatible
  await withServer({ server: { admin: { token: 't', dev: false } } }, async ({ base, post }) => {
    await post('/api/agent-says', { ...SAY, agent: '<img src=x onerror=alert(1)>' }, { 'x-admin-token': 't' });
    const rows = await (await fetch(base + '/api/ledger')).json();
    assert.equal(rows[0].madeBy, '<img src=x onerror=alert(1)>'); // stored verbatim, rendered inert
    const res = await fetch(base + '/');
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await fetch(base + '/app.js')).status, 200);
    assert.equal((await fetch(base + '/../src/server.js')).status, 404);
  });
});

// M1 — body cap, rate limit, length caps, bounded arrays
test('M1: 256KB body cap, per-IP rate limit, field length caps', async () => {
  await withServer({ server: { admin: { token: 't', dev: false } } }, async ({ post }) => {
    const big = JSON.stringify({ ...SAY, text: 'x'.repeat(300 * 1024) });
    assert.equal((await post('/api/agent-says', big, { 'x-admin-token': 't' })).status, 413);
    assert.equal((await post('/api/agent-says', { ...SAY, text: 'x'.repeat(4001) }, { 'x-admin-token': 't' })).status, 400);
    assert.equal((await post('/api/agent-says', { ...SAY, agent: 'a'.repeat(129) }, { 'x-admin-token': 't' })).status, 400);
    assert.equal((await post('/api/agent-says', { ...SAY, customer: 'c'.repeat(129) }, { 'x-admin-token': 't' })).status, 400);
  });
  await withServer({ server: { admin: { token: 't', dev: false }, rateLimitMax: 3 } }, async ({ post }) => {
    for (let i = 0; i < 3; i++)
      assert.equal((await post('/api/agent-says', SAY, { 'x-admin-token': 't' })).status, 200);
    assert.equal((await post('/api/agent-says', SAY, { 'x-admin-token': 't' })).status, 429);
  });
});
test('M1: in-memory arrays are capped', async () => {
  const dp = new LocalDatapack({ maxItems: 3 });
  for (let i = 0; i < 10; i++) dp.memory_add({ text: 'm' + i, agent_id: 'a' });
  assert.equal(dp.memories.length, 3);
  const kw = new KeptWord(new LocalDatapack(), { maxEntries: 1 });
  await kw.agentSays(SAY);
  await assert.rejects(() => kw.agentSays(SAY), /ledger full/);
});

// M2 — type validation, due bound, proof + fulfiller != maker
test('M2: type validation, parseDue bound, proof required, fulfiller differs from maker', async () => {
  const kw = new KeptWord(new LocalDatapack());
  await assert.rejects(() => kw.agentSays({ ...SAY, text: 42 }), /text must be/);
  await assert.rejects(() => kw.agentSays({ ...SAY, agent: null }), /agent must be/);
  await assert.rejects(() => kw.agentSays({ ...SAY, now: '2027-01-11' }), /now must be a numeric/);
  const ok = await kw.agentSays({ ...SAY, now: Date.UTC(2027, 0, 11) }); // numeric now works
  const id = ok.commitment.id;
  await assert.rejects(() => kw.fulfill(id, { agent: 'meera' }), /proof must be/);
  await assert.rejects(() => kw.fulfill(id, { agent: 'aria', proof: 'txn1' }), /must differ/);
  assert.equal((await kw.fulfill(id, { agent: 'meera', proof: 'txn1', now: Date.UTC(2027, 0, 12) })).status, 'fulfilled');
  const now = new Date('2027-01-11T10:00:00Z');
  const c = extractCommitment('We will refund you within 999999 days, I promise.', now);
  assert.ok(new Date(c.dueAt) - now <= 365 * 86400000, 'due date clamped to a year');
});

// M3 — generic client errors, Meko host allowlist
test('M3: upstream/internal error detail is logged, never returned', async () => {
  const kw = { ledger: [], atRisk: () => [],
    agentSays: async () => { throw new Error('Meko tool error: secret datapack detail'); } };
  await withServer({ kw, server: { admin: { token: 't', dev: false } } }, async ({ post, logs }) => {
    const res = await post('/api/agent-says', SAY, { 'x-admin-token': 't' });
    assert.equal(res.status, 500);
    assert.ok(!(await res.text()).includes('secret datapack detail'));
    assert.match(logs.join(''), /secret datapack detail/);
  });
});
test('M3: MEKO_MCP_URL host allowlist, explicit override flag only', () => {
  assert.equal(resolveMekoUrl({}), 'https://mcp.mekodata.ai/mcp');
  assert.equal(resolveMekoUrl({ MEKO_MCP_URL: 'https://mcp.mekodata.ai/mcp' }), 'https://mcp.mekodata.ai/mcp');
  assert.throws(() => resolveMekoUrl({ MEKO_MCP_URL: 'https://evil.example/mcp' }), /mekodata\.ai/);
  assert.throws(() => resolveMekoUrl({ MEKO_MCP_URL: 'https://mekodata.ai.evil.example/mcp' }), /mekodata\.ai/);
  assert.throws(() => resolveMekoUrl({ MEKO_MCP_URL: 'http://mcp.mekodata.ai/mcp' }), /mekodata\.ai/);
  assert.equal(resolveMekoUrl({ MEKO_MCP_URL: 'https://staging.example/mcp', MEKO_MCP_ALLOW_CUSTOM: '1' }),
    'https://staging.example/mcp');
});
