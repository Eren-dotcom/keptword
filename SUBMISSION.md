# Submission — ContextCon: Remember Everything
**Project:** KeptWord · **Deadline:** Jan 17, 2027, 11:59 PM PT · **Repo:** <public GitHub URL> · **Demo:** <video URL, under 5 min>

## What it does
Multi-agent commitment ledger. Sales, support, billing and auditor agents share one
Meko datapack. Every promise an agent makes to a customer is extracted into a ledger
(owner, amount, deadline, exact quote), recalled by the next agent at handover,
flagged when at risk of breaking, closed only with proof, and fully auditable.

## How we use Meko
Conversations stored verbatim; commitments/fulfillments as shared memory;
context_search for cross-agent handover recall; artifacts for receipts; decision
traces for every extraction in local mode (in Meko mode the memories + receipt
artifact are the audit trail). One governed datapack = collective memory across roles.

## Measured (local fallback, same tool contract)
31/31 tests pass; eval P1.000/R0.929/F1 0.963 (119 cases); simulate run proves
Mon→Thu→Fri cross-agent recall + fulfillment + audit. Live Meko verified
2026-12-22 (docs/LIVE-MEKO-PROOF.md): stored promise recalled, scores 0.33/0.27.
