'use strict';
/** Optional LLM recall-booster. The deterministic extractor is the core and
 *  runs first; only when it returns null AND LLM_BASE_URL + LLM_API_KEY +
 *  LLM_MODEL are set does this ask an OpenAI-compatible chat endpoint.
 *  Any failure (timeout, HTTP error, bad JSON, schema violation) degrades
 *  silently to null — the ledger never depends on the LLM being up.
 *  LLM output is validated against the same schema as the rules: kind must
 *  be in the enum, amount a finite non-negative number or null, and the due
 *  date is re-parsed by the deterministic parseDue, never trusted raw. */
const { extractCommitment, parseDue, KINDS } = require('./ledger');

function llmConfig(env = process.env) {
  const { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL } = env;
  if (!LLM_BASE_URL || !LLM_API_KEY || !LLM_MODEL) return null;
  let url;
  try { url = new URL(LLM_BASE_URL); } catch { return null; }
  if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return null;
  return { baseUrl: LLM_BASE_URL.replace(/\/$/, ''), apiKey: LLM_API_KEY, model: LLM_MODEL,
    timeoutMs: Math.min(Math.max(Number(env.LLM_TIMEOUT_MS) || 8000, 500), 30000) };
}

function validateLlmCommitment(obj, text, now) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  if (!KINDS.includes(obj.kind)) return null;
  let amount = null;
  if (obj.amount !== null && obj.amount !== undefined) {
    if (typeof obj.amount !== 'number' || !Number.isFinite(obj.amount) || obj.amount < 0) return null;
    amount = obj.amount;
  }
  const dueText = typeof obj.due === 'string' && obj.due.length <= 100 ? obj.due : '';
  return { kind: obj.kind, amount,
    dueAt: parseDue(dueText || text, now).toISOString(), quote: text.trim(), via: 'llm-fallback' };
}

async function llmExtract(text, now, { config, fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(config.timeoutMs),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model, temperature: 0,
        messages: [
          { role: 'system', content: `You extract commitments an agent makes to a customer. Reply with ONLY JSON: {"kind": one of ${KINDS.join('|')} or null, "amount": number or null, "due": short due phrase like "tomorrow" or "within 3 days" or null}. If the message makes no commitment, reply {"kind": null}.` },
          { role: 'user', content: text },
        ],
      }),
    });
    if (!res.ok) return null;
    const body = await res.json();
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') return null;
    const json = content.match(/\{[\s\S]*\}/);
    if (!json) return null;
    return validateLlmCommitment(JSON.parse(json[0]), text, now);
  } catch { return null; } // silent degrade: timeout / network / bad JSON
}

/** Extractor for KeptWord: deterministic first, LLM only on a rules miss.
 *  With no LLM env set this is exactly the deterministic extractor. */
function makeExtractor({ env = process.env, fetchImpl } = {}) {
  const config = llmConfig(env);
  if (!config) return extractCommitment;
  return async (text, now = new Date()) =>
    extractCommitment(text, now) ?? llmExtract(text, now, { config, fetchImpl });
}
module.exports = { makeExtractor, llmConfig, validateLlmCommitment };
