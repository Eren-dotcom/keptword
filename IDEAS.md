# Idea cross-check — ContextCon: Remember Everything (deadline Jan 17, 2027, 11:59 PM PT)

Verification (official HackerEarth page https://www.hackerearth.com/lp/challenges/contextcon, read 2026-12-22):
- Submissions due Jan 17, 2027, 11:59 PM PT; demo video <5 min + public GitHub repo.
- Developers anywhere in the world, 18+ (India included by "anywhere"), teams 1–4, free to enter.
- Every project must use Meko as context layer; "start on Meko for free"; free Meko access on registration.
- Prizes $10,000: grand $4,000, runner-up $2,500, second runner-up $1,500, best shared memory $1,000, people's choice $1,000.
- Judging: Use of Meko 30%, impact 25%, technical 20%, innovation 15%, presentation 10%.
- Meko docs (docs.mekodata.ai): MCP URL https://mcp.mekodata.ai/mcp, API key from Settings > API Keys, free-plan quotas (10k memory adds, 1k context searches). Tools: context_search, memory_add/search, conversation_*, datapack_*, artifact_*.

## Five+ ideas, compared against likely competitors
| # | Idea | Likely competitor version | Verdict |
|---|---|---|---|
| 1 | Support agent that searches past tickets ("never solve twice") | This IS the theme brief; dozens will build ticket-search bots | KILL — generic, directly suggested |
| 2 | Coding agents sharing project standards | Also the brief; many CLAUDE.md-in-Meko demos | KILL — generic |
| 3 | Fraud agents sharing attacker signals | Brief theme; needs synthetic fraud data, hard to prove | KILL — crowded + weak proof |
| 4 | Financial planner that remembers goals | Brief theme; advice quality unprovable in demo | KILL — generic chatbot risk |
| 5 | Medical record context with audit | Brief theme; sensitive, synthetic-only, compliance questions | KILL — risk > reward |
| 6 | Token-efficiency meter comparing stuffed vs Meko context | Measurable, but it's a benchmark harness, not a product; Meko's own page shows this chart | KILL — organizer already demos it |
| 7 | **KeptWord — commitment ledger across agents**: sales/support/billing agents share one Meko datapack; every promise made to a customer (refund by Friday, callback tomorrow, discount locked) is extracted into a ledger with owner + deadline; the next agent — even days later, different role — must honor it; auditor agent replays the decision trace; at-risk promises escalate before they break | Competitors remember *conversations*; nobody in the briefs tracks *obligations* with deadlines and fulfillment verification | **PICK — solid**: real pain (broken promises = churn/refunds), uses all Meko parts (memory, conversations, knowledge, traces, artifacts), demo proves itself in 3 minutes, auditability + shared-memory awards both in reach |

Cross-check vs submitted projects: not a reskin of SunoSeva (voice civic tickets), RepeatFault, or others — different domain (commitment tracking), different mechanism (obligation ledger + cross-role handover).
