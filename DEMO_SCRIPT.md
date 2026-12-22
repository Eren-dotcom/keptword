# Demo script (<5 min) — ContextCon, deadline Jan 17 2027 11:59 PM PT

**Mode note:** live Meko is verified (2026-12-22, our own datapack — see
`docs/LIVE-MEKO-PROOF.md`). Record with `MEKO_API_KEY` + `MEKO_DATAPACK_ID`
set so the dashboard badge reads "context: Meko (YugabyteDB)", and show the
proof doc's recall scores (memory_search 0.33, context_search 0.27) in the
proof beat. Seeded rows are labelled "demo data" — say so on camera. If
recording without a key, the badge reads "context: local fallback" and the
live claim must be spoken as the verified 2026-12-22 run, not as on-screen.

0:00 Problem: agents forget promises; customers remember. Broken promise = churn.
0:30 Monday: sales agent Aria promises Priya ₹2,499 refund by Friday → KeptWord records KW-0001 in shared context (conversation + memory + trace). Show the Hinglish variant too: "Hum kal refund kar denge, ₹750" → extracted, due tomorrow.
1:30 Thursday: support agent Dev, who never met Priya, opens handover → context_search recalls the open commitment instantly.
2:30 At-risk scan flags KW-0001 inside 48h — escalation before it breaks, not apology after. Dashboard on screen: open / at-risk / fulfilled / ₹ promised tiles, overdue card in red.
3:15 Friday: billing agent Meera fulfills with UPI proof; receipt artifact stored; double-fulfill and self-fulfill rejected live.
4:00 Audit: replay history + traces — "why did we refund?" answered in seconds.
4:30 Proof beat: `npm test` 31/31, then `npm run eval` — precision 1.000, recall 0.929, F1 0.963 on 119 labelled cases; handover recall 100%, audit completeness 100%. Name the honest miss set (paraphrases) and the optional LLM fallback that covers it.
4:50 Close: competitors remember conversations; KeptWord remembers obligations.
