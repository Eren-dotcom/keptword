'use strict';
const crypto = require('crypto');
/**
 * Context layer.
 * Production path: Meko (YugabyteDB context engine) over MCP at
 * https://mcp.mekodata.ai/mcp with MEKO_API_KEY (free plan available).
 * Local fallback: in-process datapack implementing the same tool names
 * (memory_add, memory_search, context_search, conversation_add_message,
 * artifact_put) so the demo runs with zero keys. The fallback is labeled
 * everywhere it surfaces; it is NOT Meko.
 */
const DEFAULT_MEKO_MCP_URL = 'https://mcp.mekodata.ai/mcp';
/** The API key is sent as a Bearer token to this URL, so its host is pinned to
 *  mekodata.ai. A custom host needs the explicit MEKO_MCP_ALLOW_CUSTOM=1 flag. */
function resolveMekoUrl(env = process.env) {
  const raw = env.MEKO_MCP_URL || DEFAULT_MEKO_MCP_URL;
  let url;
  try { url = new URL(raw); } catch { throw new Error('MEKO_MCP_URL is not a valid URL'); }
  const allowedHost = url.hostname === 'mekodata.ai' || url.hostname.endsWith('.mekodata.ai');
  if (url.protocol !== 'https:' || (!allowedHost && env.MEKO_MCP_ALLOW_CUSTOM !== '1')) {
    throw new Error('MEKO_MCP_URL must be https on mekodata.ai (set MEKO_MCP_ALLOW_CUSTOM=1 to override)');
  }
  return url.toString();
}

class LocalDatapack {
  constructor({ maxItems = 5000 } = {}) {
    this.mode = 'local-fallback';
    this.memories = []; this.conversations = []; this.artifacts = []; this.traces = [];
    this.seq = 0; this.maxItems = maxItems;
  }
  add(list, prefix, fields) {
    const item = { id: `${prefix}_${++this.seq}`, ...fields, at: new Date().toISOString() };
    list.push(item);
    if (list.length > this.maxItems) list.splice(0, list.length - this.maxItems); // bounded memory
    return item;
  }
  memory_add({ text, agent_id, tags = [] }) { return this.add(this.memories, 'mem', { text, agent_id, tags }); }
  memory_search({ query, limit = 5 }) {
    const words = query.toLowerCase().split(/\W+/).filter(w => w.length > 2);
    return this.memories
      .map(m => ({ ...m, score: words.filter(w => m.text.toLowerCase().includes(w)).length / Math.max(words.length, 1) }))
      .filter(m => m.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  }
  conversation_add_message(fields) { return this.add(this.conversations, 'msg', fields); }
  artifact_put(fields) { return this.add(this.artifacts, 'art', fields); }
  trace(fields) { return this.add(this.traces, 'trace', fields); }
  context_search({ query, limit = 5 }) {
    const words = query.toLowerCase().split(/\W+/).filter(w => w.length > 2);
    return {
      mode: this.mode,
      memory: this.memory_search({ query, limit }),
      conversation: this.conversations.filter(c => words.some(w => c.text.toLowerCase().includes(w))).slice(-limit),
      knowledge_base: this.artifacts.filter(a => words.some(w => JSON.stringify(a.content).toLowerCase().includes(w))).slice(-limit),
    };
  }
}

// MCP client patterns checked against modelcontextprotocol/servers +
// awesome-mcp-servers (2026-12-22): Streamable HTTP Accept header, SSE or
// JSON responses, session-id capture, tool isError, timeouts, and retries
// ONLY for read tools (writes are not idempotent — never auto-retry them).
const READ_TOOLS = new Set(['memory_search', 'context_search']);

function parseMcpBody(text, contentType = '') {
  if (contentType.includes('text/event-stream') || text.trimStart().startsWith('event:') || text.includes('\ndata:')) {
    const datas = text.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim());
    if (!datas.length) throw new Error('Meko MCP: empty SSE response');
    return JSON.parse(datas[datas.length - 1]);
  }
  return JSON.parse(text);
}

/** Live-verified 2026-12-22: Meko tool results carry the payload as JSON in a
 *  text content block, and failures come back the same way with isError:false
 *  (e.g. {"error":"conversation_id_required"}) — so the text must be parsed. */
function toolText(result) {
  return result?.content?.find(c => c.type === 'text')?.text || null;
}
function toolPayload(result) {
  if (result?.structuredContent) return result.structuredContent;
  const text = toolText(result);
  if (!text) return result;
  try { return JSON.parse(text); } catch { return result; }
}

class MekoClient {
  constructor(apiKey, { fetchImpl = fetch, url = resolveMekoUrl(),
    datapackId = process.env.MEKO_DATAPACK_ID || null } = {}) {
    this.apiKey = apiKey; this.mode = 'meko'; this.id = 0; this.url = url;
    this.fetchImpl = fetchImpl; this.sessionId = null; this.datapackId = datapackId;
    this.initialized = null; this.conversationPromise = null; this.conversationId = null;
  }
  withDatapack(args) { return this.datapackId ? { ...args, datapack_id: this.datapackId } : args; }
  /** Every Meko tool requires conversation_id (live-verified 2026-12-22, even
   *  datapack_list). Create one conversation lazily, cache it for the client's
   *  lifetime, and inject it into every call. A failed create is not cached. */
  ensureConversation(agentId) {
    if (!this.conversationPromise) {
      this.conversationPromise = (async () => {
        const result = await this.rpc('tools/call', { name: 'conversation_create',
          arguments: this.withDatapack({ title: 'KeptWord commitment ledger',
            agent_id: agentId || 'keptword' }) });
        const payload = toolPayload(result);
        const id = payload?.id || payload?.conversation_id;
        if (!id) throw new Error('Meko MCP conversation_create returned no conversation id');
        this.conversationId = id;
        return id;
      })().catch(err => { this.conversationPromise = null; throw err; });
    }
    return this.conversationPromise;
  }
  /** MCP Streamable HTTP handshake, once, before the first tool call. */
  ensureInitialized() {
    if (!this.initialized) this.initialized = (async () => {
      await this.rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {},
        clientInfo: { name: 'keptword', version: '1.0.0' } });
      await this.notify('notifications/initialized');
    })();
    return this.initialized;
  }
  async notify(method) {
    const res = await this.fetchImpl(this.url, { method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: { 'content-type': 'application/json',
        accept: 'application/json, text/event-stream', 'user-agent': 'keptword/1.0.0',
        authorization: `Bearer ${this.apiKey}`, 'user-agent': 'keptword/1.0.0',
        ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', method }) });
    const sid = res.headers?.get?.('mcp-session-id'); if (sid) this.sessionId = sid;
    if (!res.ok && res.status !== 202) throw new Error(`Meko MCP ${method} failed: HTTP ${res.status}`);
  }
  async rpc(method, params, { retry = false } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= (retry ? 2 : 0); attempt++) {
      if (attempt) await new Promise(r => setTimeout(r, 250 * 2 ** attempt));
      try {
        const res = await this.fetchImpl(this.url, {
          method: 'POST',
          signal: AbortSignal.timeout(15000),
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream', 'user-agent': 'keptword/1.0.0',
            authorization: `Bearer ${this.apiKey}`,
            ...(this.sessionId ? { 'mcp-session-id': this.sessionId } : {}),
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method, params }),
        });
        const sid = res.headers?.get?.('mcp-session-id');
        if (sid) this.sessionId = sid;
        if (res.status === 429 || res.status >= 500) {
          lastErr = new Error(`Meko MCP ${method} failed: HTTP ${res.status}`);
          continue;
        }
        if (!res.ok) throw new Error(`Meko MCP ${method} failed: HTTP ${res.status}`);
        const body = parseMcpBody(await res.text(), res.headers?.get?.('content-type') || '');
        if (body.error) throw new Error(`Meko MCP ${method} error ${body.error.code ?? ''}: ${body.error.message ?? 'unknown'}`.trim());
        if (body.result?.isError) {
          throw new Error(`Meko MCP ${method} tool error: ${toolText(body.result) || 'tool error'}`);
        }
        // Meko reports tool failures as {"error": ...} in the text payload
        // with isError:false (live-verified 2026-12-22) — surface them.
        const payload = toolPayload(body.result);
        if (payload && typeof payload === 'object' && payload.error) {
          const e = payload.error;
          const detail = typeof e === 'string' ? e : (e.message || e.code || JSON.stringify(e));
          const tool = params?.name ? ` ${params.name}` : '';
          throw new Error(`Meko MCP${tool} tool error: ${detail}`);
        }
        return body.result;
      } catch (err) {
        lastErr = err.name === 'TimeoutError' || err.name === 'AbortError'
          ? new Error(`Meko MCP ${method} timed out after 15000ms`) : err;
        if (!retry || /HTTP 4(?!29)|error|tool error/.test(lastErr.message)) throw lastErr;
      }
    }
    throw lastErr;
  }
  async callTool(name, args = {}) {
    await this.ensureInitialized();
    // conversation_create is the one call that cannot carry a conversation_id;
    // every other tool gets the cached one, overriding any caller-supplied
    // value (callers pass a customer key, which Meko would reject).
    const withConversation = name === 'conversation_create' ? args
      : { ...args, conversation_id: await this.ensureConversation(args.agent_id) };
    return this.rpc('tools/call', { name, arguments: this.withDatapack(withConversation) },
      { retry: READ_TOOLS.has(name) });
  }
  conversation_create(a) { return this.callTool('conversation_create', a); }
  // Field names per docs.mekodata.ai/reference/mcp-server (verified 2026-12-22):
  // conversation turns are input/output, memories take metadata (not tags),
  // artifacts are filename + content_base64 + content_type.
  memory_add({ text, agent_id, tags, ...rest }) {
    return this.callTool('memory_add', { text, agent_id, ...rest,
      ...(tags ? { metadata: { tags } } : {}) });
  }
  memory_search(a) { return this.callTool('memory_search', a); }
  context_search(a) { return this.callTool('context_search', a); }
  conversation_add_message({ conversation_id, agent_id, text, role }) {
    const seed = crypto.createHash('sha256')
      .update(`${conversation_id}|${agent_id}|${text}`).digest('hex');
    // conversation_id here is the caller's customer key: kept in metadata and
    // the dedupe seed; callTool swaps in the real Meko conversation_id.
    return this.callTool('conversation_add_message', { conversation_id, agent_id, seed,
      input: '(agent turn)', output: text,
      metadata: { role: role || 'assistant', customer: conversation_id } });
  }
  artifact_put({ name, content }) {
    return this.callTool('artifact_put', { filename: name,
      content_base64: Buffer.from(JSON.stringify(content, null, 2)).toString('base64'),
      content_type: 'application/json' });
  }
}

function createContext() {
  if (process.env.MEKO_API_KEY) return new MekoClient(process.env.MEKO_API_KEY);
  return new LocalDatapack();
}
module.exports = { LocalDatapack, MekoClient, createContext, resolveMekoUrl };
