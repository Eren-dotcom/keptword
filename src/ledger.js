'use strict';
/** KeptWord core: extract commitments from agent conversations, track them
 *  across agents/roles/days via shared context, verify fulfillment, audit. */
const DAY = 86400000;
const MAX_DUE_DAYS = 365; // sane bound: no promise is due in 999999 days
const LIMITS = { agent: 128, customer: 128, text: 4000, proof: 1000, id: 64 };
const ACTIONS = [ // first match wins; replacement before delivery ("ship the replacement")
  { kind: 'refund', re: /refund|money back|paise wapas|\bwapas\b/i },
  { kind: 'callback', re: /call (you|back)|callback|get back to you|ring you|call kar/i },
  { kind: 'discount', re: /discount|price lock|locked price|\d+\s?% off|chhoot/i },
  { kind: 'replacement', re: /replacement|replace|badal/i },
  { kind: 'delivery', re: /deliver|ship|dispatch|arrive|bhej/i },
  { kind: 'escalation', re: /escalat|manager will (call|review|handle|look|resolve|contact)|manager se baat/i },
];
/** Promise markers: English + common Hinglish (kar denge / milega / bhej denge…). */
const MARKER = /\b(will|shall|promise|guarantee|assure|we'?ll|i'?ll|going to|kar denge|kar dunga|kar dungi|karwa denge|milega|milegi|bhej denge|de denge|ho jayega|ho jayegi|mil jayega|mil jayegi)\b/i;
const NEGATION = /\b(not|never|no|won'?t|cannot|can'?t|unable to|nahi|nahin)\b/i;
/** Idioms that look like negation/chatter but are not, stripped before checks. */
const stripIdioms = s => s.replace(/no questions asked|not only|delivery (status|update)/gi, '');
/** Client-safe error: message may be shown; anything else is logged server-side only. */
function fail(status, message) { const e = new Error(message); e.status = status; e.expose = true; return e; }
function reqStr(value, name, max) {
  if (typeof value !== 'string' || !value.trim()) throw fail(400, `${name} must be a non-empty string`);
  if (value.length > max) throw fail(400, `${name} exceeds ${max} characters`);
  return value.trim();
}
/** `now` is a Date internally, or a numeric epoch-ms timestamp over HTTP. Strings are rejected. */
function reqNow(now) {
  if (now === undefined) return new Date();
  const d = now instanceof Date ? now : (typeof now === 'number' && Number.isFinite(now) ? new Date(now) : null);
  if (!d || Number.isNaN(d.getTime())) throw fail(400, 'now must be a numeric timestamp');
  return d;
}
function parseDue(text, now) {
  const t = text.toLowerCase();
  if (/today|by tonight|\baaj\b/.test(t)) return new Date(now.getTime() + 8 * 3600000);
  if (/\bparso\b/.test(t)) return new Date(now.getTime() + 2 * DAY); // Hinglish: day after tomorrow
  if (/tomorrow|\bkal\b/.test(t)) return new Date(now.getTime() + DAY); // kal = tomorrow
  const hours = t.match(/(?:within|in) (\d+) hours?/);
  if (hours) return new Date(now.getTime() + Math.min(Math.max(Number(hours[1]), 1), MAX_DUE_DAYS * 24) * 3600000);
  if (/next week|within a week|in a week/.test(t)) return new Date(now.getTime() + 7 * DAY);
  if (/end of (the )?week/.test(t)) { // next Friday (today if Friday)
    let delta = (5 - now.getDay() + 7) % 7; if (delta === 0) delta = 7;
    return new Date(now.getTime() + delta * DAY);
  }
  const days = t.match(/within (\d+) days?|in (\d+) days?/);
  if (days) return new Date(now.getTime() + Math.min(Math.max(Number(days[1] || days[2]), 1), MAX_DUE_DAYS) * DAY);
  const weeks = t.match(/within (\d+) weeks?|in (\d+) weeks?/);
  if (weeks) return new Date(now.getTime() + Math.min(Math.max(Number(weeks[1] || weeks[2]) * 7, 1), MAX_DUE_DAYS) * DAY);
  const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  const md = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/) || t.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
  if (md) {
    const mon = months.indexOf(md[1].length && isNaN(md[1]) ? md[1] : md[2]);
    const day = Number(isNaN(md[1]) ? md[2] : md[1]);
    if (day >= 1 && day <= 31) {
      let d = new Date(Date.UTC(now.getUTCFullYear(), mon, day, now.getUTCHours()));
      if (d <= now) d = new Date(Date.UTC(now.getUTCFullYear() + 1, mon, day, now.getUTCHours()));
      return d;
    }
  }
  const weekday = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday']
    .findIndex(d => new RegExp(`\\b(by|on|till|until) (next |this )?${d}\\b`).test(t));
  if (weekday >= 0) {
    let delta = (weekday - now.getDay() + 7) % 7; if (delta === 0) delta = 7;
    return new Date(now.getTime() + delta * DAY);
  }
  return new Date(now.getTime() + 3 * DAY); // default SLA, flagged in trace
}
function findAmount(s) {
  const m = s.match(/(?:₹|rs\.?|inr|\$)\s?([\d,]+(?:\.\d+)?)/i)
    || s.match(/([\d,]+(?:\.\d+)?)\s*(?:rupees?|rs\.?|inr|dollars?)/i)
    || s.match(/([\d,]+(?:\.\d+)?)\s*\/-/); // Indian "500/-" notation
  return m ? Number(m[1].replace(/,/g, '')) : null;
}
function extractCommitment(text, now = new Date()) {
  reqStr(text, 'text', LIMITS.text);
  now = reqNow(now);
  const trimmed = text.trim();
  // A question to the agent is not a promise by the agent.
  if (/^(will|can|could|would|shall|should|do|does|is|are|kya)\b/i.test(trimmed) && trimmed.endsWith('?')) return null;
  const clean = stripIdioms(text);
  if (!MARKER.test(clean)) return null;
  const build = kind => ({ kind,
    amount: findAmount(clean), // amount may sit in a different clause than the action
    dueAt: parseDue(text, now).toISOString(), quote: trimmed });
  // Scan clauses so a negated clause ("no refund will be given") cannot
  // create a commitment, and a later real promise still can.
  for (const clause of clean.split(/,\s|;/)) {
    if (!MARKER.test(clause) || NEGATION.test(clause)) continue;
    const action = ACTIONS.find(a => a.re.test(clause));
    if (action) return build(action.kind);
  }
  // Marker and action split across clauses ("A full refund, we promise, …"):
  // accept only when nothing in the message is negated.
  if (!NEGATION.test(clean)) {
    const action = ACTIONS.find(a => a.re.test(clean));
    if (action) return build(action.kind);
  }
  return null;
}
class KeptWord {
  constructor(context, { maxEntries = 10000, extractor = extractCommitment } = {}) {
    this.ctx = context; this.ledger = []; this.seq = 0; this.maxEntries = maxEntries;
    this.extractor = extractor; // deterministic by default; see src/llm.js for the optional fallback
  }
  async agentSays(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'body must be an object');
    const agent = reqStr(input.agent, 'agent', LIMITS.agent);
    const customer = reqStr(input.customer, 'customer', LIMITS.customer);
    const text = reqStr(input.text, 'text', LIMITS.text);
    const now = reqNow(input.now);
    if (this.ledger.length >= this.maxEntries) throw fail(503, 'ledger full');
    await this.ctx.conversation_add_message({ conversation_id: customer, role: 'assistant', agent_id: agent, text });
    const c = await this.extractor(text, now);
    if (!c) return { commitment: null };
    const dup = this.ledger.find(e => e.status === 'open' && e.customer === customer
      && e.kind === c.kind && e.amount === c.amount && e.quote === c.quote);
    if (dup) return { commitment: dup, duplicate: true };
    const entry = { id: `KW-${String(++this.seq).padStart(4, '0')}`, customer, madeBy: agent,
      status: 'open', createdAt: now.toISOString(), ...c, history: [{ at: now.toISOString(), event: `promised by ${agent}` }] };
    // External write first: if Meko fails, no phantom ledger entry remains.
    await this.ctx.memory_add({ agent_id: agent, tags: ['commitment', c.kind, customer],
      text: `Commitment ${entry.id}: ${agent} promised ${customer} a ${c.kind}${c.amount ? ' of ' + c.amount : ''} due ${c.dueAt}. Quote: "${c.quote}"` });
    this.ledger.push(entry);
    if (this.ctx.trace) this.ctx.trace({ agent_id: agent, decision: `recorded commitment ${entry.id}`,
      reasons: [`matched ${c.kind}`, `due ${c.dueAt}`] });
    return { commitment: entry };
  }
  /** A different agent, later: what do we owe this customer? */
  async handover(customer) {
    reqStr(customer, 'customer', LIMITS.customer);
    const open = this.ledger.filter(e => e.customer === customer && e.status === 'open');
    const recalled = await this.ctx.context_search({ query: `commitment ${customer}` });
    return { customer, openCommitments: open, recalledFromContext: recalled };
  }
  async fulfill(id, input = {}) {
    reqStr(id, 'id', LIMITS.id);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'body must be an object');
    const agent = reqStr(input.agent, 'agent', LIMITS.agent);
    const proof = reqStr(input.proof, 'proof', LIMITS.proof); // no proof, no fulfillment
    const e = this.ledger.find(x => x.id === id);
    if (!e) throw fail(404, 'unknown commitment');
    if (e.status !== 'open') throw fail(409, `commitment is ${e.status}`);
    if (agent.toLowerCase() === e.madeBy.toLowerCase()) throw fail(403, 'fulfiller must differ from the agent who made the promise');
    const atDate = reqNow(input.now);
    if (atDate < new Date(e.createdAt)) throw fail(400, 'fulfillment time precedes the promise');
    const at = atDate.toISOString();
    const done = { ...e, status: 'fulfilled', fulfilledBy: agent, proof,
      history: [...e.history, { at, event: `fulfilled by ${agent}: ${proof}` }] };
    // External writes first: a Meko failure must not leave a half-fulfilled entry.
    await this.ctx.memory_add({ agent_id: agent, tags: ['fulfilled', e.customer],
      text: `Commitment ${id} fulfilled by ${agent}. Proof: ${proof}` });
    await this.ctx.artifact_put({ name: `${id}-receipt.json`, content: done });
    Object.assign(e, done);
    return e;
  }
  /** Promises that will break unless someone acts now. */
  atRisk(now = new Date(), horizonHours = 48) {
    now = reqNow(now);
    return this.ledger.filter(e => e.status === 'open' &&
      new Date(e.dueAt).getTime() - now.getTime() <= horizonHours * 3600000)
      .map(e => ({ ...e, overdue: new Date(e.dueAt) < now }));
  }
  audit(id) {
    reqStr(id, 'id', LIMITS.id);
    const e = this.ledger.find(x => x.id === id);
    if (!e) throw fail(404, 'unknown commitment');
    return { commitment: e, traces: (this.ctx.traces || []).filter(t => new RegExp(`\\b${id}\\b`).test(t.decision)) };
  }
}
const KINDS = ACTIONS.map(a => a.kind);
module.exports = { extractCommitment, KeptWord, parseDue, KINDS, LIMITS, MAX_DUE_DAYS };
