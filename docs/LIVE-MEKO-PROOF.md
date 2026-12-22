# Live Meko proof — verified 2026-12-22

KeptWord's context layer was exercised against the real Meko MCP server
(`https://mcp.mekodata.ai/mcp`) on our own free-plan account, in a single
datapack. This is a live-platform verification, not a mock: a promise stored
via `memory_add` was recalled by both `memory_search` and `context_search`.

- **Date:** 2026-12-22
- **Datapack:** `keptword` — ID `0beb1a71-6167-43d6-a601-a0283257dd28`
  (non-secret identifier; the API key is never committed to this repo)
- **Stored memory ID:** `fc29aba8`
- **Recall scores:** `memory_search` **0.33**, `context_search` **0.27**
  (the stored promise was the recalled result in both)

## Exact tool sequence

1. `datapack_list` (no `conversation_id`) → error `conversation_id_required`,
   returned as `{"error": ...}` in the text payload with **`isError: false`**.
   Finding: *every* Meko tool requires `conversation_id`, and failures must be
   detected by parsing the text payload — `isError` alone misses them.
2. `conversation_create` with `{title, datapack_id, agent_id}` →
   `{id: <conversation_id>}`.
3. `memory_add` with `{text, conversation_id, datapack_id, agent_id}` →
   stored; memory ID `fc29aba8`.
4. `memory_search` with `{query, conversation_id, datapack_id, limit}` →
   recalled the stored promise, score **0.33**.
5. `context_search` with `{query, conversation_id, datapack_id, limit}` →
   recalled the stored promise, score **0.27**.

## What changed in the client because of this run

`src/context.js` (`MekoClient`) now:

- lazily calls `conversation_create` once (title `KeptWord commitment ledger`),
  caches the returned `conversation_id` for the client's lifetime, and injects
  it into every subsequent tool call alongside `datapack_id` — overriding any
  caller-supplied customer key, which is preserved in message metadata;
- parses the text payload of every tool result and throws on an `error` field,
  since Meko reports failures with `isError: false`;
- does not cache a failed `conversation_create`, so the next call retries.

Covered by stubbed-fetch tests in `test/keptword.test.js` (single create under
concurrency, injection into every tool, error-in-text throws without retry,
failed create not cached). Suite: **29/29** via `npm test`.

## Reproduce it

You need your own Meko API key (free plan: sign up at cloud.mekodata.ai,
create a datapack, copy the key from Settings > API Keys). The key is read
from the environment only — never commit it.

```bash
export MEKO_API_KEY=<your-key>
export MEKO_DATAPACK_ID=0beb1a71-6167-43d6-a601-a0283257dd28  # or your own datapack
node -e "
const { MekoClient } = require('./src/context');
(async () => {
  const meko = new MekoClient(process.env.MEKO_API_KEY);
  await meko.memory_add({ agent_id: 'aria-sales', tags: ['commitment'],
    text: 'Commitment: aria-sales promised priya a refund of 2499 due Friday.' });
  console.log('conversation:', meko.conversationId);
  console.log(await meko.memory_search({ query: 'refund priya', limit: 5 }));
  console.log(await meko.context_search({ query: 'refund priya', limit: 5 }));
})();
"
```

Or run the full app on live Meko:

```bash
MEKO_API_KEY=<your-key> MEKO_DATAPACK_ID=<your-datapack-id> \
  KEPTWORD_ADMIN_TOKEN=<long-random-secret> npm start
```

The dashboard badge then reads "context: Meko (YugabyteDB)" instead of the
amber local-fallback label.

## Honest scope

Verified on one datapack on our own account, one stored promise, recalled by
both search tools. Not yet measured: recall quality at scale, token usage, or
latency against Meko — the eval numbers in `eval/RESULTS.md` are local-mode
extraction/handover metrics and are labelled as such.
