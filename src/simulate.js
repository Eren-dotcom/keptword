'use strict';
/** Demo story: three agents, three days, one promise kept. */
const { LocalDatapack } = require('./context');
const { KeptWord } = require('./ledger');
(async () => {
  const kw = new KeptWord(new LocalDatapack());
  const mon = new Date('2027-01-11T10:00:00Z');
  console.log('MONDAY — sales agent Aria talks to customer Priya');
  const { commitment } = await kw.agentSays({ agent: 'aria-sales', customer: 'priya', now: mon,
    text: 'Sorry about the damaged mixer. I promise we will refund ₹2,499 by Friday, no questions asked.' });
  console.log('  recorded:', commitment.id, commitment.kind, commitment.amount, 'due', commitment.dueAt);
  console.log('\nTHURSDAY — support agent Dev (never met Priya) takes the chat');
  const h = await kw.handover('priya');
  console.log('  handover recalls open commitments:', h.openCommitments.map(e => `${e.id} ${e.kind} ₹${e.amount} due ${e.dueAt}`));
  console.log('  recalled from shared context:', h.recalledFromContext.memory.length, 'memories');
  console.log('\nTHURSDAY — at-risk scan (48h horizon):', kw.atRisk(new Date('2027-01-14T10:00:00Z')).map(e => e.id));
  console.log('\nFRIDAY — billing agent Meera fulfills it');
  const done = await kw.fulfill(commitment.id, { agent: 'meera-billing', proof: 'UPI refund txn UPI20270115KW1', now: new Date('2027-01-15T10:00:00Z') });
  console.log(' ', done.id, done.status, 'by', done.fulfilledBy);
  console.log('\nAUDIT — why did we refund?');
  console.log(' ', JSON.stringify(kw.audit(commitment.id).commitment.history, null, 1));
})();
