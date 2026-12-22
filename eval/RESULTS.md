# KeptWord eval results

Reproduce: `npm run eval` (fixed dates, seeded scenario, Node v24.22.1).
Corpus: 119 labelled cases in `eval/corpus.js` (fixed now = Mon 2027-01-11 12:00 UTC).
This is an author-labelled regression corpus, not a held-out benchmark — treat
precision/recall as "rules behave as specified", with the paraphrase category
as the honest miss set.

## Commitment extraction (deterministic core, no LLM)
| Metric | Value |
|---|---|
| Precision | 1 (78 TP / 78 predicted) |
| Recall | 0.929 (78 TP / 84 labelled promises) |
| F1 | 0.963 |
| Kind accuracy (of detected) | 100% |
| Amount accuracy (of detected) | 98.7% |
| Due-date accuracy, exact day (of detected) | 100% |
| True negatives | 35 (negations/questions/chatter correctly ignored) |

| Category | Cases | TP | FP | FN | TN |
|---|---|---|---|---|---|
| refund | 11 | 11 | 0 | 0 | 0 |
| callback | 8 | 8 | 0 | 0 | 0 |
| discount | 7 | 7 | 0 | 0 | 0 |
| delivery | 8 | 8 | 0 | 0 | 0 |
| replacement | 6 | 6 | 0 | 0 | 0 |
| escalation | 6 | 6 | 0 | 0 | 0 |
| negation | 14 | 3 | 0 | 0 | 11 |
| question | 8 | 0 | 0 | 0 | 8 |
| chatter | 16 | 0 | 0 | 0 | 16 |
| amount | 8 | 8 | 0 | 0 | 0 |
| due | 10 | 10 | 0 | 0 | 0 |
| hinglish | 11 | 11 | 0 | 0 | 0 |
| paraphrase | 6 | 0 | 0 | 6 | 0 |

Misses (7):
- amount 500->null: We will refund five hundred rupees tomorrow.
- FN (refund): Expect the refund in your account within 3 days.
- FN (callback): A callback has been scheduled for tomorrow.
- FN (replacement): You can expect a replacement by Friday.
- FN (delivery): Hum aapka order kal tak pahuncha denge.
- FN (escalation): Senior team will take this up tomorrow.
- FN (delivery): Your new unit is on its way, arriving Thursday.

Known limits the corpus documents: word-number amounts ("five hundred rupees")
are not parsed; only the first promise in a multi-promise message is recorded;
paraphrases outside the rule vocabulary need the optional LLM fallback.

## Cross-agent scenario (12 customers, 4 agents, Mon promise -> Thu handover)
| Metric | Value |
|---|---|
| Commitments recorded | 12/12 scripted promises |
| Handover recall (open recalled / open total) | 100% (7/7) |
| Audit trace completeness (full history + trace) | 100% (12/12) |
| At-risk flag precision (48h horizon, Thu) | 100% (5 flagged, 5 truly due) |
| At-risk flag recall | 100% |
| Handover latency (avg, local datapack) | 0.108 ms |

## Latency
| Metric | Value |
|---|---|
| Extraction p50 / p95 (2380 runs over corpus) | 0.004 ms / 0.011 ms |
