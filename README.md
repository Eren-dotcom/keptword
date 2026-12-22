# KeptWord — agents that remember every promise

**Hackathon:** ContextCon: Remember Everything (YugabyteDB on HackerEarth)
**Deadline:** January 17, 2027, 11:59 PM PT · **Themes:** Best auditability + Agentic support / shared memory

Customers don't churn because an agent forgot a conversation. They churn because
a promise broke: "refund by Friday", "we'll call you back tomorrow", "price locked".
KeptWord turns every commitment any agent makes into a ledger entry in one shared
**Meko datapack** — with owner, amount, deadline and the exact quote. Days later a
different agent in a different role inherits the obligation, an at-risk scan flags
promises about to break, fulfillment requires proof, and an auditor can replay
exactly why money moved.

![KeptWord dashboard — local-fallback mode with labelled demo data](docs/shots/dashboard.png)

## The demo story
- **Monday** — sales agent Aria promises Priya a ₹2,499 refund by Friday. KeptWord
  extracts the commitment (kind, amount, due date, exact quote) and writes it to
  shared context as conversation + memory + decision trace.
- **Thursday** — support agent Dev, who never met Priya, opens a handover and
  recalls the open commitment from shared context. The at-risk scan flags it
  inside the 48h horizon — escalation before it breaks, not apology after.
- **Friday** — billing agent Meera fulfills it with UPI proof; a receipt artifact
  is stored; double-fulfill and self-fulfill are rejected.
- **Audit** — history + traces answer "why did we refund?" in seconds.

## Proof (reproduce it yourself)
| Claim | Number | Reproduce |
|---|---|---|
| Test suite | **29/29 pass** | `npm test` |
| Live Meko recall (2026-12-22, our datapack) | promise stored via `memory_add`, recalled by `memory_search` (**0.33**) + `context_search` (**0.27**) | [`docs/LIVE-MEKO-PROOF.md`](docs/LIVE-MEKO-PROOF.md) |
| Extraction precision / recall / F1 | **1.000 / 0.929 / 0.963** on a 119-case labelled corpus | `npm run eval` |
| Kind / amount / due-date accuracy (of detected) | **100% / 98.7% / 100%** | `npm run eval` |
| Cross-agent handover recall (12 customers, 4 agents) | **100%** (7/7 open commitments recalled) | `npm run eval` |
| Audit trace completeness | **100%** (12/12 entries, full history + trace) | `npm run eval` |
| At-risk flag precision / recall (48h horizon) | **100% / 100%** | `npm run eval` |
| Extraction latency p50 / p95 | ~0.004 ms / ~0.011 ms | `npm run eval` |
| Dependencies | **0** (Node ≥18 stdlib only) | `package.json` |

Full breakdown, per-category table and every miss: [`eval/RESULTS.md`](eval/RESULTS.md).
Honesty note: the corpus is author-labelled (a regression corpus, not a held-out
benchmark). Its paraphrase category is the deliberate miss set — 6 promises a
human catches that the rules don't — which is what the optional LLM fallback is for.
CI runs `npm test` + `npm run eval` on Node 20/22 (`.github/workflows/test.yml`).

## Judge path (2 minutes, zero keys)
```bash
npm test            # 29 tests
npm run eval        # extraction + cross-agent metrics, writes eval/RESULTS.md
npm run simulate    # Mon sales promises → Thu support recalls → Fri billing fulfills → audit
KEPTWORD_DEV=1 npm start   # dashboard on :3210 with labelled demo data (dev only, loudly logged)
```

## How Meko is used
- `conversation_create` — one conversation per client, created lazily and
  cached; live Meko requires its ID on every tool call (verified 2026-12-22,
  see [`docs/LIVE-MEKO-PROOF.md`](docs/LIVE-MEKO-PROOF.md))
- `conversation_add_message` — every agent turn stored verbatim
- `memory_add` / `memory_search` — commitments + fulfillments as durable shared memory
- `context_search` — handover recall across memory/conversation/knowledge buckets
- `artifact_put` — fulfillment receipt per commitment
- Decision traces recorded for every extraction (local mode; Meko traces in cloud mode)
- One datapack shared by sales, support, billing and auditor agents = collective memory

Run on real Meko (free plan): sign up, create a datapack, copy the API key from
Settings > API Keys, then
`MEKO_API_KEY=... MEKO_DATAPACK_ID=... KEPTWORD_ADMIN_TOKEN=<long-random-secret> npm start`.
MCP endpoint: https://mcp.mekodata.ai/mcp. `MEKO_MCP_URL` is pinned to https on
`mekodata.ai`; a custom host requires `MEKO_MCP_ALLOW_CUSTOM=1`.

## Extraction: deterministic core, optional LLM recall-booster
Promise extraction is deterministic rules first — refund/callback/discount/
delivery/replacement/escalation, amounts (₹/Rs/$/rupees/`500/-`), due dates
(today/tomorrow/within N hours-days-weeks/weekday/month-day/end-of-week),
negation and question guards, and Hinglish promises ("hum kal refund kar denge",
"aapko callback milega"). Predictable, testable, ~0.01 ms.

Optionally, set `LLM_BASE_URL` + `LLM_API_KEY` + `LLM_MODEL` (any
OpenAI-compatible endpoint) and messages the rules miss get one LLM attempt.
The result is validated against the same schema (kind enum, numeric amount,
due date re-parsed by the deterministic parser) and any failure — timeout,
HTTP error, bad JSON — degrades silently to no-commitment. Unset env =
deterministic-only, byte-for-byte the old behaviour. Entries recorded via the
fallback are tagged `via: llm-fallback` in the ledger and dashboard.

## Honest limits
- **Live Meko is verified** (2026-12-22, single datapack on our own account):
  a stored promise was recalled by both search tools — full run, scores and
  reproduce steps in [`docs/LIVE-MEKO-PROOF.md`](docs/LIVE-MEKO-PROOF.md).
  Without `MEKO_API_KEY` the context layer is a local in-process datapack
  implementing the same tool names — labelled `local-fallback` in `/health`
  and as an amber badge on the dashboard. It is not Meko, and the screenshot
  above shows that label. Recall quality at scale and Meko token/latency
  numbers are not yet measured; eval metrics are local-mode.
- Word-number amounts ("five hundred rupees") are not parsed; only the first
  promise in a multi-promise message is recorded; paraphrases outside the rule
  vocabulary need the LLM fallback (see the corpus miss list).
- Demo data is seeded only via `KEPTWORD_SEED_DEMO=1` (or dev mode) into an
  empty ledger and is labelled "demo data" on the dashboard.

## Security
- **Fail closed:** there is no default admin token. Without
  `KEPTWORD_ADMIN_TOKEN`, write endpoints return 503; the only exception is
  explicit `KEPTWORD_DEV=1` for a local demo. Token compare is constant-time.
  **Deploy gate: never deploy without setting `KEPTWORD_ADMIN_TOKEN`.**
- Dashboard renders agent/customer data via `textContent` only (no HTML
  injection), with CSP `default-src 'self'`, `x-frame-options: DENY`,
  `referrer-policy: no-referrer`, `nosniff` on every response. No external
  assets or fonts.
- 256KB body cap, per-IP rate limit on POSTs (60/min), field length caps,
  bounded in-memory stores, type validation, due dates clamped to ≤365 days.
- Fulfillment requires proof and a fulfiller different from the promise maker.
- Clients get generic errors; detail (incl. upstream Meko errors) is logged
  server-side only. Auth failures are logged as structured JSON without
  tokens or personal data.
- Public ledger is a demo view: customer IDs masked, quotes and proofs hidden,
  timeline reduced to promised/fulfilled labels; amounts, maker and status are
  visible by design. Secrets only via env (see `.env.example`).

## License
MIT — see [LICENSE](LICENSE).
