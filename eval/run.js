'use strict';
/** KeptWord eval harness: extraction quality on the labelled corpus,
 *  cross-agent handover/audit/at-risk metrics on a scripted scenario, and
 *  latency. Fixed dates throughout — numbers are reproducible.
 *  Run: npm run eval  (prints a table, writes eval/RESULTS.md) */
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const { extractCommitment, KeptWord } = require('../src/ledger');
const { LocalDatapack } = require('../src/context');
const { corpus, NOW } = require('./corpus');
const DAY = 86400000;
const pct = (a, b) => (b ? +(100 * a / b).toFixed(1) : 100);
const f3 = x => +x.toFixed(3);

function extractionEval() {
  let tp = 0, fp = 0, fn = 0, tn = 0, kindOk = 0, amountOk = 0, dueOk = 0, detected = 0;
  const perCat = {}; const misses = [];
  for (const { cat, text, expect } of corpus) {
    const got = extractCommitment(text, NOW);
    const s = perCat[cat] ??= { n: 0, tp: 0, fp: 0, fn: 0, tn: 0 };
    s.n++;
    if (expect && got) {
      tp++; s.tp++; detected++;
      const dueDays = Math.floor((new Date(got.dueAt) - NOW) / DAY);
      if (got.kind === expect.kind) kindOk++; else misses.push(`kind ${expect.kind}->${got.kind}: ${text}`);
      if (got.amount === expect.amount) amountOk++; else misses.push(`amount ${expect.amount}->${got.amount}: ${text}`);
      if (dueDays === expect.dueDays) dueOk++; else misses.push(`due +${expect.dueDays}d->+${dueDays}d: ${text}`);
    } else if (expect && !got) { fn++; s.fn++; misses.push(`FN (${expect.kind}): ${text}`); }
    else if (!expect && got) { fp++; s.fp++; misses.push(`FP (${got.kind}): ${text}`); }
    else { tn++; s.tn++; }
  }
  const precision = tp / (tp + fp || 1), recall = tp / (tp + fn || 1);
  return { n: corpus.length, tp, fp, fn, tn, precision: f3(precision), recall: f3(recall),
    f1: f3(2 * precision * recall / (precision + recall || 1)),
    kindAcc: pct(kindOk, detected), amountAcc: pct(amountOk, detected), dueAcc: pct(dueOk, detected),
    detected, perCat, misses };
}

async function scenarioEval() {
  // 12 customers, 4 agents, promises Mon-Wed, some fulfilled, handover Thu.
  const kw = new KeptWord(new LocalDatapack());
  const mon = new Date('2027-01-11T10:00:00Z');
  const script = [
    ['aria-sales', 'priya', 'I promise we will refund ₹2,499 by Friday.'],
    ['aria-sales', 'raj', 'We will call you back tomorrow.'],
    ['dev-support', 'meena', 'We will replace the damaged unit within 5 days.'],
    ['dev-support', 'arjun', 'We guarantee a discount of ₹300 within 2 days.'],
    ['aria-sales', 'sana', 'We will deliver your order by Thursday.'],
    ['kabir-sales', 'vikram', 'Hum kal refund kar denge, ₹750.'],
    ['kabir-sales', 'isha', 'I will escalate this to my manager today.'],
    ['dev-support', 'rohit', 'We will refund Rs. 500 within 10 days.'],
    ['aria-sales', 'neha', 'Aapko kal callback milega.'],
    ['kabir-sales', 'aman', 'We promise a locked price of ₹999 within 7 days.'],
    ['dev-support', 'kavya', 'We will ship the replacement within 3 days.'],
    ['aria-sales', 'devika', 'We will call you back within 48 hours.'],
  ];
  const ids = [];
  for (const [agent, customer, text] of script)
    ids.push((await kw.agentSays({ agent, customer, text, now: mon })).commitment?.id);
  // Fulfill 5 of 12 by a different agent, with proof.
  let fulfilled = 0;
  for (const i of [1, 3, 6, 8, 11]) if (ids[i]) {
    await kw.fulfill(ids[i], { agent: 'meera-billing', proof: `receipt-${ids[i]}`, now: new Date(mon.getTime() + DAY) });
    fulfilled++;
  }
  const thu = new Date('2027-01-14T10:00:00Z');
  let openTotal = 0, openRecalled = 0;
  const handoverMs = [];
  for (const [, customer] of script) {
    const t0 = performance.now();
    const h = await kw.handover(customer);
    handoverMs.push(performance.now() - t0);
    openTotal += kw.ledger.filter(e => e.customer === customer && e.status === 'open').length;
    openRecalled += h.openCommitments.length;
  }
  let auditComplete = 0;
  for (const e of kw.ledger) {
    const a = kw.audit(e.id);
    const fullHistory = a.commitment.history.length >= (e.status === 'fulfilled' ? 2 : 1);
    if (fullHistory && a.traces.length >= 1) auditComplete++;
  }
  const flagged = kw.atRisk(thu, 48);
  const trulyAtRisk = kw.ledger.filter(e => e.status === 'open' && new Date(e.dueAt) - thu <= 48 * 3600000);
  const flagTp = flagged.filter(f => trulyAtRisk.some(e => e.id === f.id)).length;
  return { customers: 12, agents: 4, recorded: ids.filter(Boolean).length, fulfilled,
    openTotal, openRecalled, handoverRecall: pct(openRecalled, openTotal),
    auditComplete, auditTotal: kw.ledger.length, auditPct: pct(auditComplete, kw.ledger.length),
    atRiskFlagged: flagged.length, atRiskTrue: trulyAtRisk.length,
    atRiskPrecision: pct(flagTp, flagged.length), atRiskRecall: pct(flagTp, trulyAtRisk.length),
    handoverAvgMs: +(handoverMs.reduce((a, b) => a + b, 0) / handoverMs.length).toFixed(3) };
}

function latencyEval() {
  const samples = [];
  for (let round = 0; round < 20; round++)
    for (const { text } of corpus) {
      const t0 = performance.now();
      extractCommitment(text, NOW);
      samples.push(performance.now() - t0);
    }
  samples.sort((a, b) => a - b);
  const at = q => +samples[Math.min(samples.length - 1, Math.floor(q * samples.length))].toFixed(3);
  return { runs: samples.length, p50: at(0.5), p95: at(0.95) };
}

(async () => {
  const ex = extractionEval();
  const sc = await scenarioEval();
  const lat = latencyEval();
  const catRows = Object.entries(ex.perCat).map(([cat, s]) =>
    `| ${cat} | ${s.n} | ${s.tp} | ${s.fp} | ${s.fn} | ${s.tn} |`).join('\n');
  const md = `# KeptWord eval results

Reproduce: \`npm run eval\` (fixed dates, seeded scenario, Node ${process.version}).
Corpus: ${ex.n} labelled cases in \`eval/corpus.js\` (fixed now = Mon 2027-01-11 12:00 UTC).
This is an author-labelled regression corpus, not a held-out benchmark — treat
precision/recall as "rules behave as specified", with the paraphrase category
as the honest miss set.

## Commitment extraction (deterministic core, no LLM)
| Metric | Value |
|---|---|
| Precision | ${ex.precision} (${ex.tp} TP / ${ex.tp + ex.fp} predicted) |
| Recall | ${ex.recall} (${ex.tp} TP / ${ex.tp + ex.fn} labelled promises) |
| F1 | ${ex.f1} |
| Kind accuracy (of detected) | ${ex.kindAcc}% |
| Amount accuracy (of detected) | ${ex.amountAcc}% |
| Due-date accuracy, exact day (of detected) | ${ex.dueAcc}% |
| True negatives | ${ex.tn} (negations/questions/chatter correctly ignored) |

| Category | Cases | TP | FP | FN | TN |
|---|---|---|---|---|---|
${catRows}

Misses (${ex.misses.length}):
${ex.misses.map(m => `- ${m}`).join('\n') || '- none'}

Known limits the corpus documents: word-number amounts ("five hundred rupees")
are not parsed; only the first promise in a multi-promise message is recorded;
paraphrases outside the rule vocabulary need the optional LLM fallback.

## Cross-agent scenario (12 customers, 4 agents, Mon promise -> Thu handover)
| Metric | Value |
|---|---|
| Commitments recorded | ${sc.recorded}/12 scripted promises |
| Handover recall (open recalled / open total) | ${sc.handoverRecall}% (${sc.openRecalled}/${sc.openTotal}) |
| Audit trace completeness (full history + trace) | ${sc.auditPct}% (${sc.auditComplete}/${sc.auditTotal}) |
| At-risk flag precision (48h horizon, Thu) | ${sc.atRiskPrecision}% (${sc.atRiskFlagged} flagged, ${sc.atRiskTrue} truly due) |
| At-risk flag recall | ${sc.atRiskRecall}% |
| Handover latency (avg, local datapack) | ${sc.handoverAvgMs} ms |

## Latency
| Metric | Value |
|---|---|
| Extraction p50 / p95 (${lat.runs} runs over corpus) | ${lat.p50} ms / ${lat.p95} ms |
`;
  fs.writeFileSync(path.join(__dirname, 'RESULTS.md'), md);
  console.log(md);
})();
