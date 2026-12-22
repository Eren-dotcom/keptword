'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createContext } = require('./context');
const { KeptWord } = require('./ledger');
const { makeExtractor, llmConfig } = require('./llm');

const BODY_LIMIT = 256 * 1024; // 256KB, same cap as Hevy Anywhere
const HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'self'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};
const STATIC = { // allowlist only — no user-controlled file paths
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};
const mask = s => (s && s.length > 4 ? s.slice(0, 2) + '•••' + s.slice(-2) : '•••');

/** Fail closed: no token and no explicit KEPTWORD_DEV=1 means POSTs are refused.
 *  There is deliberately no default token. */
function resolveAdmin(env = process.env) {
  const token = typeof env.KEPTWORD_ADMIN_TOKEN === 'string' && env.KEPTWORD_ADMIN_TOKEN
    ? env.KEPTWORD_ADMIN_TOKEN : null;
  return { token, dev: !token && env.KEPTWORD_DEV === '1' };
}
/** Constant-time compare (hash first so length does not leak either). */
function tokenMatches(given, expected) {
  if (typeof given !== 'string' || !expected) return false;
  const hash = s => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(hash(given), hash(expected));
}
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { ...HEADERS, 'content-type': type });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

function createServer({ kw, ctx, admin = resolveAdmin(), rateLimitMax = 60,
  rateWindowMs = 60000, log = line => console.warn(line) } = {}) {
  const hits = new Map(); // ip -> {count, resetAt}; pruned below, bounded by window
  const rateLimited = ip => {
    const now = Date.now();
    if (hits.size > 10000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    const entry = hits.get(ip);
    if (!entry || entry.resetAt <= now) { hits.set(ip, { count: 1, resetAt: now + rateWindowMs }); return false; }
    return ++entry.count > rateLimitMax;
  };
  // Minimal structured security log: event + path only, never tokens or PII.
  const securityLog = (event, pathname) =>
    log(JSON.stringify({ event, path: pathname, at: new Date().toISOString() }));

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && STATIC[url.pathname]) {
        const [file, type] = STATIC[url.pathname];
        return send(res, 200, fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8'), type);
      }
      if (req.method === 'GET' && url.pathname === '/health')
        return send(res, 200, { ok: true, contextMode: ctx.mode, commitments: kw.ledger.length,
          demoSeed: !!kw.demoSeed, llmFallback: !!llmConfig() });
      if (req.method === 'GET' && url.pathname === '/api/ledger') // public demo view: customers masked, no quotes/proof
        return send(res, 200, kw.ledger.map(e => ({ id: e.id, customer: mask(e.customer), kind: e.kind,
          amount: e.amount, dueAt: e.dueAt, status: e.status, madeBy: e.madeBy,
          fulfilledBy: e.fulfilledBy || null, createdAt: e.createdAt, via: e.via || 'rules',
          // Timeline labels only — history event text (incl. proof) stays private.
          timeline: e.history.map(h => ({ at: h.at,
            label: h.event.startsWith('fulfilled') ? 'fulfilled' : 'promised' })) })));
      if (req.method === 'GET' && url.pathname === '/api/at-risk')
        return send(res, 200, kw.atRisk().map(e => ({ id: e.id, kind: e.kind, dueAt: e.dueAt, overdue: e.overdue })));
      if (req.method === 'POST') {
        if (rateLimited(req.socket.remoteAddress || 'unknown')) {
          securityLog('rate_limited', url.pathname);
          return send(res, 429, { error: 'too many requests' });
        }
        if (!admin.token && !admin.dev) {
          securityLog('auth_not_configured', url.pathname);
          return send(res, 503, { error: 'admin token not configured' });
        }
        if (admin.token && !tokenMatches(req.headers['x-admin-token'], admin.token)) {
          securityLog('auth_failure', url.pathname);
          return send(res, 401, { error: 'unauthorized' });
        }
        if (!/^application\/json\b/.test(req.headers['content-type'] || ''))
          return send(res, 415, { error: 'content-type must be application/json' });
        let size = 0; const chunks = [];
        for await (const ch of req) {
          size += ch.length;
          if (size > BODY_LIMIT) { res.on('finish', () => req.destroy()); return send(res, 413, { error: 'body too large' }); }
          chunks.push(ch);
        }
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
        catch { return send(res, 400, { error: 'invalid JSON' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body))
          return send(res, 400, { error: 'body must be a JSON object' });
        if (url.pathname === '/api/agent-says') return send(res, 200, await kw.agentSays(body));
        if (url.pathname === '/api/handover') return send(res, 200, await kw.handover(body.customer));
        if (url.pathname === '/api/fulfill') return send(res, 200, await kw.fulfill(body.id, body));
        if (url.pathname === '/api/audit') return send(res, 200, kw.audit(body.id));
      }
      return send(res, 404, { error: 'not found' });
    } catch (e) {
      if (e && e.expose) return send(res, e.status || 400, { error: e.message });
      log(JSON.stringify({ event: 'internal_error', at: new Date().toISOString(),
        detail: String(e && e.message || e) })); // detail stays server-side
      return send(res, 500, { error: 'internal error' });
    }
  });
}

/** Clearly-labelled demo data so judges don't land on an empty dashboard.
 *  Only ever seeded from env at startup (KEPTWORD_SEED_DEMO=1 or dev mode),
 *  only into an empty ledger; write endpoints stay token-gated as before. */
async function seedDemo(kw, now = new Date()) {
  if (kw.ledger.length) return 0;
  const day = 86400000, ago = d => new Date(now.getTime() - d * day);
  const rows = [
    ['aria-sales', 'demo-priya', 'I promise we will refund ₹2,499 within 4 days.', ago(3)],
    ['dev-support', 'demo-raj', 'We will call you back tomorrow.', ago(2)],
    ['kabir-sales', 'demo-vikram', 'Hum kal refund kar denge, ₹750.', ago(0)],
    ['aria-sales', 'demo-sana', 'We will deliver your order within 6 days.', ago(1)],
    ['dev-support', 'demo-meena', 'We will replace the damaged unit within 5 days.', ago(4)],
    ['kabir-sales', 'demo-aman', 'We promise a locked price of ₹999 within 7 days.', ago(0)],
    ['aria-sales', 'demo-isha', 'Our manager will review your case by tomorrow.', ago(0)],
    ['dev-support', 'demo-neha', 'We guarantee a discount of ₹300 within 2 days.', ago(3)],
  ];
  const ids = [];
  for (const [agent, customer, text, at] of rows)
    ids.push((await kw.agentSays({ agent, customer, text, now: at })).commitment.id);
  await kw.fulfill(ids[4], { agent: 'meera-billing', proof: 'demo receipt AWB-DEMO-1', now: ago(1) });
  await kw.fulfill(ids[7], { agent: 'meera-billing', proof: 'demo coupon KEPT300', now: ago(2) });
  kw.demoSeed = true;
  return ids.length;
}

const ctx = createContext();
const kw = new KeptWord(ctx, { extractor: makeExtractor() });
const admin = resolveAdmin();
const server = createServer({ kw, ctx, admin });
if (require.main === module) (async () => {
  if (process.env.KEPTWORD_SEED_DEMO === '1' || admin.dev) {
    const n = await seedDemo(kw);
    if (n) console.warn(`WARNING: seeded ${n} DEMO commitments (labelled demo data, not real customers)`);
  }
  server.listen(process.env.PORT || 3210, () => {
    console.log(`KeptWord on :${process.env.PORT || 3210} context=${ctx.mode}`);
    if (admin.dev) console.warn('WARNING: KEPTWORD_DEV=1 — write endpoints are UNAUTHENTICATED (local demo only)');
    else if (!admin.token) console.warn('WARNING: KEPTWORD_ADMIN_TOKEN unset — write endpoints disabled (503). Set it, or KEPTWORD_DEV=1 for a local demo.');
  });
})();
module.exports = { server, kw, ctx, createServer, resolveAdmin, tokenMatches, seedDemo, BODY_LIMIT };
