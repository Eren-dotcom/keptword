'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { makeExtractor, llmConfig, validateLlmCommitment } = require('../src/llm');
const { KeptWord } = require('../src/ledger');
const { LocalDatapack } = require('../src/context');
const { createServer, seedDemo } = require('../src/server');

const ENV = { LLM_BASE_URL: 'https://llm.example.test/v1', LLM_API_KEY: 'test-key', LLM_MODEL: 'test-model' };
const NOW = new Date('2027-01-11T12:00:00Z');
const stubFetch = content => async () => ({
  ok: true,
  json: async () => ({ choices: [{ message: { content } }] }),
});

test('LLM fallback: unset env = deterministic only, paraphrase stays null', async () => {
  assert.equal(llmConfig({}), null);
  assert.equal(llmConfig({ LLM_BASE_URL: 'http://evil.example.test', LLM_API_KEY: 'k', LLM_MODEL: 'm' }), null);
  const ex = makeExtractor({ env: {} });
  assert.equal(await ex('Expect the refund in your account within 3 days.', NOW), null);
  assert.equal((await ex('We will refund ₹500 tomorrow.', NOW)).kind, 'refund');
});

test('LLM fallback: only on rules miss, validated against schema', async () => {
  let calls = 0;
  const fetchImpl = async (...a) => { calls++; return stubFetch('{"kind":"refund","amount":750,"due":"within 3 days"}')(...a); };
  const ex = makeExtractor({ env: ENV, fetchImpl });
  const hit = await ex('Expect the refund in your account within 3 days.', NOW);
  assert.equal(hit.kind, 'refund'); assert.equal(hit.amount, 750); assert.equal(hit.via, 'llm-fallback');
  assert.equal(Math.floor((new Date(hit.dueAt) - NOW) / 86400000), 3);
  const rules = await ex('We will refund ₹500 tomorrow.', NOW); // rules hit: LLM not consulted
  assert.equal(rules.via, undefined); assert.equal(calls, 1);
});

test('LLM fallback: bad kind/amount/JSON/HTTP/network all degrade to null', async () => {
  const bad = [
    '{"kind":"bribe","amount":10,"due":"tomorrow"}',
    '{"kind":"refund","amount":-5,"due":"tomorrow"}',
    '{"kind":"refund","amount":"750","due":"tomorrow"}',
    '{"kind":null}',
    'not json at all',
  ];
  for (const content of bad) {
    const ex = makeExtractor({ env: ENV, fetchImpl: stubFetch(content) });
    assert.equal(await ex('Expect the refund soon.', NOW), null, content);
  }
  const httpFail = makeExtractor({ env: ENV, fetchImpl: async () => ({ ok: false, json: async () => ({}) }) });
  assert.equal(await httpFail('Expect the refund soon.', NOW), null);
  const netFail = makeExtractor({ env: ENV, fetchImpl: async () => { throw new Error('down'); } });
  assert.equal(await netFail('Expect the refund soon.', NOW), null);
  // due text is re-parsed by deterministic parseDue, never trusted raw
  const c = validateLlmCommitment({ kind: 'callback', amount: null, due: 'in 999999 days' }, 'x', NOW);
  assert.ok(new Date(c.dueAt) - NOW <= 365 * 86400000);
});

test('demo seed: env-gated helper fills empty ledger once, labelled', async () => {
  const kw = new KeptWord(new LocalDatapack());
  assert.equal(await seedDemo(kw, NOW), 8);
  assert.equal(kw.demoSeed, true);
  assert.equal(kw.ledger.filter(e => e.status === 'fulfilled').length, 2);
  assert.equal(await seedDemo(kw, NOW), 0); // never reseeds a non-empty ledger
});

test('public ledger: masked customer, timeline labels only, no quote/proof', async () => {
  const ctx = new LocalDatapack();
  const kw = new KeptWord(ctx);
  await seedDemo(kw, NOW);
  const server = createServer({ kw, ctx, admin: { token: 't', dev: false }, log: () => {} });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const rows = await (await fetch(base + '/api/ledger')).json();
    assert.equal(rows.length, 8);
    const raw = JSON.stringify(rows);
    assert.ok(!raw.includes('demo-priya') && !raw.includes('quote') && !raw.includes('AWB-DEMO'));
    assert.ok(rows[0].customer.includes('•••'));
    assert.deepEqual(rows[4].timeline.map(t => t.label), ['promised', 'fulfilled']);
    const health = await (await fetch(base + '/health')).json();
    assert.equal(health.demoSeed, true);
    // seed does not weaken auth: writes still need the token
    const res = await fetch(base + '/api/agent-says', { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agent: 'x', customer: 'y', text: 'We will refund ₹1 tomorrow.' }) });
    assert.equal(res.status, 401);
  } finally { server.close(); }
});
