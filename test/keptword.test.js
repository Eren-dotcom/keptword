'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { extractCommitment, KeptWord } = require('../src/ledger');
const { LocalDatapack } = require('../src/context');

test('extracts refund promise with amount and weekday due date', () => {
  const c = extractCommitment('I promise we will refund ₹2,499 by Friday', new Date('2027-01-11T10:00:00Z')); // Monday
  assert.equal(c.kind, 'refund'); assert.equal(c.amount, 2499);
  assert.equal(new Date(c.dueAt).getUTCDay(), 5);
});
test('ignores non-promises and promise-free chatter', () => {
  assert.equal(extractCommitment('Thanks for calling, have a great day!'), null);
  assert.equal(extractCommitment('We will look into the weather for you'), null);
});
test('cross-agent handover: support recalls what sales promised', async () => {
  const kw = new KeptWord(new LocalDatapack());
  await kw.agentSays({ agent: 'aria-sales', customer: 'priya', text: 'We will call you back tomorrow with an update.' });
  const h = await kw.handover('priya');
  assert.equal(h.openCommitments.length, 1);
  assert.equal(h.openCommitments[0].kind, 'callback');
  assert.ok(h.recalledFromContext.memory.length >= 1);
});
test('fulfillment closes the loop and double-fulfill is rejected', async () => {
  const kw = new KeptWord(new LocalDatapack());
  const { commitment } = await kw.agentSays({ agent: 'aria', customer: 'raj', text: "We'll deliver the replacement within 2 days." });
  const done = await kw.fulfill(commitment.id, { agent: 'meera', proof: 'AWB123' });
  assert.equal(done.status, 'fulfilled');
  await assert.rejects(() => kw.fulfill(commitment.id, { agent: 'meera', proof: 'x' }), /fulfilled/);
});
test('at-risk flags promises due within horizon and overdue ones', async () => {
  const kw = new KeptWord(new LocalDatapack());
  await kw.agentSays({ agent: 'aria', customer: 'raj', now: new Date('2027-01-11T10:00:00Z'), text: 'I will refund $50 by tomorrow.' });
  const risk = kw.atRisk(new Date('2027-01-13T10:00:00Z'));
  assert.equal(risk.length, 1); assert.equal(risk[0].overdue, true);
});
test('audit returns full history for a commitment', async () => {
  const kw = new KeptWord(new LocalDatapack());
  const { commitment } = await kw.agentSays({ agent: 'aria', customer: 'raj', text: 'We guarantee a discount locked price for you.' });
  await kw.fulfill(commitment.id, { agent: 'meera', proof: 'coupon KEPT10' });
  const a = kw.audit(commitment.id);
  assert.equal(a.commitment.history.length, 2);
});

const { MekoClient } = require('../src/context');
const mockRes = (body, { status = 200, type = 'application/json', headers = {} } = {}) => ({
  ok: status < 300, status,
  headers: { get: (k) => (k === 'content-type' ? type : headers[k.toLowerCase()] ?? null) },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});
const handshake = o => { const m = JSON.parse(o.body).method;
  return m === 'initialize' ? mockRes({ result: { protocolVersion: '2024-11-05' } })
    : m === 'notifications/initialized' ? mockRes('', { status: 202 }) : null; };
// Every Meko tool needs conversation_id (live-verified 2026-12-22): the client
// lazily conversation_creates once; stubs answer it like the real server.
const convCreate = o => { const b = JSON.parse(o.body);
  return b.params?.name === 'conversation_create'
    ? mockRes({ result: { isError: false, content: [{ type: 'text', text: JSON.stringify({ id: 'conv1' }) }] } })
    : null; };
test('Meko client parses SSE responses and captures session id', async () => {
  let seen;
  const c = new MekoClient('k', { fetchImpl: async (u, o) => handshake(o) || convCreate(o) || (seen = o, mockRes('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":1}}\n', { type: 'text/event-stream', headers: { 'mcp-session-id': 's1' } })) });
  assert.deepEqual(await c.memory_search({ query: 'x' }), { ok: 1 });
  assert.match(seen.headers.accept, /text\/event-stream/);
  assert.equal(c.sessionId, 's1');
});
test('Meko client retries reads on 5xx but never retries writes', async () => {
  let n = 0;
  const flaky = async (u, o) => handshake(o) || convCreate(o) || (++n < 3 ? mockRes('err', { status: 503 }) : mockRes({ result: { ok: 1 } }));
  assert.deepEqual(await new MekoClient('k', { fetchImpl: flaky }).context_search({ query: 'x' }), { ok: 1 });
  n = 0;
  await assert.rejects(() => new MekoClient('k', { fetchImpl: flaky }).memory_add({ text: 'x' }), /503/);
  assert.equal(n, 1);
});
test('Meko client surfaces tool isError and JSON-RPC errors', async () => {
  const toolErr = async (u, o) => handshake(o) || convCreate(o) || mockRes({ result: { isError: true, content: [{ type: 'text', text: 'bad datapack' }] } });
  await assert.rejects(() => new MekoClient('k', { fetchImpl: toolErr }).memory_search({}), /bad datapack/);
  const rpcErr = async (u, o) => handshake(o) || convCreate(o) || mockRes({ error: { code: -32602, message: 'invalid params' } });
  await assert.rejects(() => new MekoClient('k', { fetchImpl: rpcErr }).memory_add({}), /invalid params/);
});

test('negations and questions never create commitments; later clause can', () => {
  const now = new Date('2026-12-22T10:00:00Z');
  assert.equal(extractCommitment('We will not refund you.', now), null);
  assert.equal(extractCommitment('I will never call you back.', now), null);
  assert.equal(extractCommitment('Will you refund me tomorrow?', now), null);
  assert.equal(extractCommitment('No refund will be given, we will escalate this tomorrow', now).kind, 'escalation');
  assert.equal(extractCommitment('We will refund 500 rupees within 2 weeks', now).amount, 500);
  assert.equal(extractCommitment('We will deliver by Jan 15', now).dueAt.slice(0, 10), '2027-01-15');
});
test('duplicate promise deduped; maker cannot fulfill under case/space variant', async () => {
  const kw = new KeptWord(new LocalDatapack());
  const say = { agent: 'Aria', customer: 'priya', text: 'We will refund Rs 500 tomorrow' };
  const a = await kw.agentSays(say); const b = await kw.agentSays(say);
  assert.equal(b.duplicate, true); assert.equal(kw.ledger.length, 1);
  await assert.rejects(() => kw.fulfill(a.commitment.id, { agent: ' aria ', proof: 'x' }), /differ/);
});
test('Meko wrappers send documented field names + datapack_id + handshake', async () => {
  const calls = [];
  const c = new MekoClient('k', { datapackId: 'dp1', fetchImpl: async (u, o) => {
    calls.push(JSON.parse(o.body)); return handshake(o) || convCreate(o) || mockRes({ result: { ok: 1 } }); } });
  await c.conversation_add_message({ conversation_id: 'priya', agent_id: 'aria', role: 'assistant', text: 'hi' });
  await c.memory_add({ text: 'fact', agent_id: 'aria', tags: ['commitment'] });
  await c.artifact_put({ name: 'KW-0001-receipt.json', content: { id: 'KW-0001' } });
  assert.equal(calls[0].method, 'initialize');
  const tools = calls.filter(x => x.method === 'tools/call').map(x => x.params);
  // One lazy conversation_create first, then the three calls, all scoped.
  assert.equal(tools.length, 4);
  assert.equal(tools[0].name, 'conversation_create');
  assert.equal(tools[0].arguments.title, 'KeptWord commitment ledger');
  assert.equal(tools[0].arguments.agent_id, 'aria');
  assert.equal(tools[0].arguments.conversation_id, undefined);
  assert.equal(tools[1].arguments.output, 'hi'); assert.ok(tools[1].arguments.seed);
  assert.equal(tools[1].arguments.metadata.customer, 'priya'); // caller key kept
  assert.deepEqual(tools[2].arguments.metadata, { tags: ['commitment'] });
  assert.equal(tools[3].arguments.filename, 'KW-0001-receipt.json');
  assert.ok(tools.every(t => t.arguments.datapack_id === 'dp1'));
  // Cached conversation_id injected into every later tool, overriding 'priya'.
  assert.ok(tools.slice(1).every(t => t.arguments.conversation_id === 'conv1'));
  assert.equal(c.conversationId, 'conv1');
});
test('Meko error-in-text with isError:false throws and is not retried', async () => {
  let n = 0;
  const errText = async (u, o) => handshake(o) || convCreate(o) || (n++,
    mockRes({ result: { isError: false, content: [{ type: 'text',
      text: JSON.stringify({ error: 'conversation_id_required' }) }] } }));
  await assert.rejects(() => new MekoClient('k', { fetchImpl: errText })
    .memory_search({ query: 'x' }), /memory_search tool error: conversation_id_required/);
  assert.equal(n, 1); // read tool, but a tool error is not a transient failure
});
test('conversation_create is lazy, once under concurrency, and failures are not cached', async () => {
  let creates = 0;
  const ok = async (u, o) => handshake(o) || (JSON.parse(o.body).params?.name === 'conversation_create'
    ? (creates++, convCreate(o)) : mockRes({ result: { ok: 1 } }));
  const c = new MekoClient('k', { datapackId: 'dp1', fetchImpl: ok });
  await Promise.all([c.memory_search({ query: 'a' }), c.context_search({ query: 'b' }),
    c.memory_add({ text: 't', agent_id: 'aria' })]);
  assert.equal(creates, 1);
  // First create fails (error-in-text), next call retries instead of reusing it.
  let attempts = 0;
  const flakyCreate = async (u, o) => handshake(o)
    || (JSON.parse(o.body).params?.name === 'conversation_create'
      ? (++attempts === 1
        ? mockRes({ result: { isError: false, content: [{ type: 'text', text: '{"error":"boom"}' }] } })
        : convCreate(o))
      : mockRes({ result: { ok: 1 } }));
  const c2 = new MekoClient('k', { fetchImpl: flakyCreate });
  await assert.rejects(() => c2.memory_add({ text: 't' }), /conversation_create tool error: boom/);
  assert.deepEqual(await c2.memory_add({ text: 't' }), { ok: 1 });
  assert.equal(attempts, 2);
});

// Eval-corpus regressions (eval/corpus.js): each fix the corpus exposed.
test('eval fixes: Hinglish promises, idioms, paraphrase markers, due forms', () => {
  const now = new Date('2027-01-11T12:00:00Z'); // Monday
  const h = extractCommitment('Hum kal refund kar denge, ₹750.', now);
  assert.equal(h.kind, 'refund'); assert.equal(h.amount, 750);
  assert.equal(Math.floor((new Date(h.dueAt) - now) / 86400000), 1);
  assert.equal(extractCommitment('Aapko kal callback milega.', now).kind, 'callback');
  assert.equal(extractCommitment('Refund nahi milega, sorry.', now), null);
  assert.equal(extractCommitment('Kya aap kal refund kar denge?', now), null);
  assert.equal(extractCommitment('We will refund you with no questions asked by tomorrow.', now).kind, 'refund');
  assert.equal(extractCommitment('Not only will we refund ₹500, we will also call you back tomorrow.', now).amount, 500);
  assert.equal(extractCommitment('Do you promise a discount?', now), null);
  assert.equal(extractCommitment('We will keep you posted on the delivery status.', now), null);
  assert.equal(extractCommitment('The manager will be informed about your case.', now), null);
  assert.equal(extractCommitment('We shall refund INR 3,000 by Jan 20.', now).amount, 3000);
  assert.equal(extractCommitment("I'm going to refund you 250 rupees by tomorrow.", now).kind, 'refund');
  assert.equal(extractCommitment('We will give your money back, ₹999 within 5 days.', now).amount, 999);
  assert.equal(extractCommitment('A full refund, we promise, within 3 days.', now).kind, 'refund');
  assert.equal(extractCommitment('No refund, we promise, was ever approved.', now), null);
  assert.equal(extractCommitment('Replacement will be shipped within 3 days, we guarantee.', now).kind, 'replacement');
  assert.equal(extractCommitment('We will refund 500/- tomorrow.', now).amount, 500);
  const hrs = extractCommitment('We will call you back within 48 hours.', now);
  assert.equal(Math.floor((new Date(hrs.dueAt) - now) / 86400000), 2);
  const eow = extractCommitment('We will replace it by end of week.', now);
  assert.equal(new Date(eow.dueAt).getUTCDay(), 5); // Friday
});
test('Long Long QA: fulfillment timestamp cannot precede the promise', async () => {
  const kw = new KeptWord(new LocalDatapack());
  const { commitment } = await kw.agentSays({ agent: 'aria', customer: 'raj',
    now: new Date('2027-01-11T10:00:00Z'), text: 'I promise we will refund ₹100 by Friday.' });
  await assert.rejects(() => kw.fulfill(commitment.id,
    { agent: 'meera', proof: 'txn', now: new Date('2027-01-10T10:00:00Z') }), /precedes/);
  const done = await kw.fulfill(commitment.id,
    { agent: 'meera', proof: 'txn', now: new Date('2027-01-15T10:00:00Z') });
  assert.equal(done.history[1].at, '2027-01-15T10:00:00.000Z');
});
test('Long Long QA: failed shared-memory write leaves no phantom commitment', async () => {
  const ctx = new LocalDatapack(); const kw = new KeptWord(ctx);
  const realAdd = ctx.memory_add.bind(ctx);
  ctx.memory_add = () => { throw new Error('upstream down'); };
  await assert.rejects(() => kw.agentSays({ agent: 'aria', customer: 'raj',
    text: 'I promise we will refund ₹100 tomorrow.' }), /upstream down/);
  assert.equal(kw.ledger.length, 0);
  ctx.memory_add = realAdd;
  const { commitment } = await kw.agentSays({ agent: 'aria', customer: 'raj',
    text: 'I promise we will refund ₹100 tomorrow.' });
  ctx.artifact_put = () => { throw new Error('receipt store down'); };
  await assert.rejects(() => kw.fulfill(commitment.id, { agent: 'meera', proof: 'txn' }), /receipt/);
  assert.equal(kw.ledger[0].status, 'open');
});
