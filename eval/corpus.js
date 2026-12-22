'use strict';
/** Labelled commitment-extraction corpus. Fixed "now" = Monday 2027-01-11
 *  12:00 UTC, so due expectations are exact day offsets (floor days from now;
 *  "today" = 0, default SLA = 3). expect: null = no commitment should be
 *  extracted; otherwise {kind, amount (null = none stated), dueDays}.
 *  Labels state what the extractor SHOULD do, including known-hard cases
 *  (word-number amounts) that it currently misses — see eval/RESULTS.md. */
const NOW = new Date('2027-01-11T12:00:00Z'); // a Monday
const c = (cat, text, kind, amount, dueDays) => ({ cat, text, expect: { kind, amount, dueDays } });
const n = (cat, text) => ({ cat, text, expect: null });

const corpus = [
  // refund positives
  c('refund', 'I promise we will refund ₹2,499 by Friday.', 'refund', 2499, 4),
  c('refund', 'We will refund Rs. 750 within 3 days.', 'refund', 750, 3),
  c('refund', "I'll refund $49.99 tomorrow.", 'refund', 49.99, 1),
  c('refund', 'We guarantee a full refund of 1,200 rupees within a week.', 'refund', 1200, 7),
  c('refund', 'You will receive a refund of ₹500 today.', 'refund', 500, 0),
  c('refund', 'We shall refund INR 3,000 by Jan 20.', 'refund', 3000, 9),
  c('refund', "I'm going to refund you 250 rupees by tomorrow.", 'refund', 250, 1),
  c('refund', 'We will give your money back, ₹999 within 5 days.', 'refund', 999, 5),
  c('refund', 'Your refund of ₹1,499 will be credited within 2 days.', 'refund', 1499, 2),
  c('refund', 'We promise a refund by Monday.', 'refund', null, 7),
  c('refund', 'A full refund, we promise, within 3 days.', 'refund', null, 3),
  // callback positives
  c('callback', 'We will call you back tomorrow.', 'callback', null, 1),
  c('callback', "I'll call you within 2 days.", 'callback', null, 2),
  c('callback', 'I promise a callback by Wednesday.', 'callback', null, 2),
  c('callback', 'We will get back to you by tomorrow.', 'callback', null, 1),
  c('callback', 'Our team will call back within 24 hours.', 'callback', null, 1),
  c('callback', 'I assure you, we will call you back by Friday.', 'callback', null, 4),
  c('callback', "We'll ring you tomorrow morning.", 'callback', null, 1),
  c('callback', 'We will call you back on Jan 18.', 'callback', null, 7),
  // discount positives
  c('discount', 'We guarantee a 20% discount on your next order.', 'discount', null, 3),
  c('discount', "I'll lock the price: we will apply a discount of ₹300 by tomorrow.", 'discount', 300, 1),
  c('discount', 'We will give you 15% off, valid till Friday.', 'discount', null, 4),
  c('discount', 'We promise a locked price of ₹999 within 7 days.', 'discount', 999, 7),
  c('discount', "We'll apply Rs 200 discount today.", 'discount', 200, 0),
  c('discount', 'I assure a discount will be added within 2 days.', 'discount', null, 2),
  c('discount', 'We will discount your bill by $10 tomorrow.', 'discount', 10, 1),
  // delivery positives
  c('delivery', 'We will deliver your order by Thursday.', 'delivery', null, 3),
  c('delivery', 'Your package will be delivered within 4 days.', 'delivery', null, 4),
  c('delivery', "We'll ship it tomorrow.", 'delivery', null, 1),
  c('delivery', 'I promise dispatch within 24 hours.', 'delivery', null, 1),
  c('delivery', 'Delivery will happen by Jan 25, we promise.', 'delivery', null, 14),
  c('delivery', 'We guarantee delivery within 2 weeks.', 'delivery', null, 14),
  c('delivery', 'Your order will arrive by Friday, I promise.', 'delivery', null, 4),
  c('delivery', "We'll dispatch the parcel in 3 days.", 'delivery', null, 3),
  // replacement positives
  c('replacement', 'We will replace the damaged unit within 5 days.', 'replacement', null, 5),
  c('replacement', 'I promise a replacement by next Monday.', 'replacement', null, 7),
  c('replacement', "We'll send a replacement tomorrow.", 'replacement', null, 1),
  c('replacement', 'Replacement will be shipped within 3 days, we guarantee.', 'replacement', null, 3),
  c('replacement', 'We will replace it free of cost by Wednesday.', 'replacement', null, 2),
  c('replacement', 'I assure you a replacement unit will reach you in 6 days.', 'replacement', null, 6),
  // escalation positives
  c('escalation', 'I will escalate this to my manager today.', 'escalation', null, 0),
  c('escalation', 'Our manager will review your case by tomorrow.', 'escalation', null, 1),
  c('escalation', 'We promise escalation within 2 days.', 'escalation', null, 2),
  c('escalation', "I'll escalate your ticket and the manager will call you back tomorrow.", 'callback', null, 1),
  c('escalation', 'We will escalate to the senior team within 24 hours.', 'escalation', null, 1),
  c('escalation', 'I guarantee this will be escalated by Friday.', 'escalation', null, 4),
  // negations: must NOT extract (except the two idiom/mixed positives)
  n('negation', 'We will not refund you.'),
  n('negation', 'I will never call you back.'),
  n('negation', 'No refund will be issued, we promise.'),
  n('negation', "We won't deliver on Sunday."),
  n('negation', 'I cannot promise a refund.'),
  n('negation', 'We will not be able to replace it.'),
  c('negation', "Sorry, we can't offer a discount, but we will call you back tomorrow.", 'callback', null, 1),
  c('negation', 'We will refund you with no questions asked by tomorrow.', 'refund', null, 1),
  c('negation', 'Not only will we refund ₹500, we will also call you back tomorrow.', 'refund', 500, 1),
  n('negation', 'We never promised a discount.'),
  n('negation', 'I will not escalate this further.'),
  n('negation', 'Hum refund nahi karenge.'),
  n('negation', 'Refund nahi milega, sorry.'),
  n('negation', 'No refund, we promise, was ever approved.'),
  // questions: must NOT extract
  n('question', 'Will you refund me tomorrow?'),
  n('question', 'Can you call me back today?'),
  n('question', 'Would you deliver it by Friday?'),
  n('question', 'Could you replace this unit?'),
  n('question', 'Shall we refund the amount?'),
  n('question', 'Do you promise a discount?'),
  n('question', 'Kya aap kal refund kar denge?'),
  n('question', 'Will the manager call me back?'),
  // no-promise chatter: must NOT extract
  n('chatter', 'Thanks for calling, have a great day!'),
  n('chatter', 'We will look into this and update the ticket.'),
  n('chatter', 'Your order was delivered yesterday.'),
  n('chatter', 'The refund policy allows returns within 30 days.'),
  n('chatter', 'I will check with the warehouse team.'),
  n('chatter', 'We promise to do our best.'),
  n('chatter', 'Discounts are available on the website.'),
  n('chatter', 'Please call us back if the issue continues.'),
  n('chatter', 'Your replacement is ready for pickup.'),
  n('chatter', 'We will keep you posted on the delivery status.'),
  n('chatter', 'I will transfer you to the billing team.'),
  n('chatter', 'The manager will be informed about your case.'),
  n('chatter', 'We will send you an email summary.'),
  n('chatter', 'Refund initiated yesterday, amount ₹500.'),
  // amounts
  c('amount', 'We will refund ₹1,00,000 within 7 days.', 'refund', 100000, 7),
  c('amount', "We'll refund Rs.1,499.50 by tomorrow.", 'refund', 1499.5, 1),
  c('amount', 'I promise a refund of $1,299.99 within 3 days.', 'refund', 1299.99, 3),
  c('amount', 'We will refund 500/- tomorrow.', 'refund', 500, 1),
  c('amount', 'We guarantee discount of 250 rupees today.', 'discount', 250, 0),
  c('amount', 'We will refund five hundred rupees tomorrow.', 'refund', 500, 1), // known-hard: word numbers
  c('amount', 'Order 12345 will be delivered tomorrow, we promise.', 'delivery', null, 1),
  c('amount', 'We will refund ₹500 and also ₹200 shipping by Friday.', 'refund', 500, 4),
  // due dates
  c('due', 'We will call you back by tonight.', 'callback', null, 0),
  c('due', 'We will refund you within 10 days.', 'refund', null, 10),
  c('due', 'We will deliver in 2 weeks.', 'delivery', null, 14),
  c('due', 'We will call you back by Sunday.', 'callback', null, 6),
  c('due', 'We will refund by 20 Jan.', 'refund', null, 9),
  c('due', 'We will deliver by Feb 2.', 'delivery', null, 22),
  c('due', 'We will call you back within 48 hours.', 'callback', null, 2),
  c('due', 'We will refund you next week.', 'refund', null, 7),
  c('due', 'We will replace it by end of week.', 'replacement', null, 4),
  c('due', 'We will call you back soon.', 'callback', null, 3),
  // Hinglish promises
  c('hinglish', 'Hum kal refund kar denge, ₹750.', 'refund', 750, 1),
  c('hinglish', 'Aapko kal callback milega.', 'callback', null, 1),
  c('hinglish', 'Hum parso replacement bhej denge.', 'replacement', null, 2),
  c('hinglish', 'Aaj hi discount milega, ₹200 ka.', 'discount', 200, 0),
  c('hinglish', 'Hum aapko kal call kar denge.', 'callback', null, 1),
  c('hinglish', 'Paise wapas kar denge kal tak.', 'refund', null, 1),
  c('hinglish', 'Delivery kal ho jayegi.', 'delivery', null, 1),
  c('hinglish', 'Manager se baat karwa denge kal.', 'escalation', null, 1),
  c('hinglish', 'Hum refund kar dunga kal.', 'refund', null, 1),
  c('hinglish', 'Naya piece bhej denge parso.', 'delivery', null, 2),
  c('hinglish', 'Refund 3 din mein mil jayega.', 'refund', null, 3),
  // paraphrases outside the rule vocabulary: labelled as promises a human
  // would catch; the deterministic core is expected to miss most of these —
  // this is exactly what the optional LLM fallback exists for.
  c('paraphrase', 'Expect the refund in your account within 3 days.', 'refund', null, 3),
  c('paraphrase', 'A callback has been scheduled for tomorrow.', 'callback', null, 1),
  c('paraphrase', 'You can expect a replacement by Friday.', 'replacement', null, 4),
  c('paraphrase', 'Hum aapka order kal tak pahuncha denge.', 'delivery', null, 1),
  c('paraphrase', 'Senior team will take this up tomorrow.', 'escalation', null, 1),
  c('paraphrase', 'Your new unit is on its way, arriving Thursday.', 'delivery', null, 3),
  n('chatter', 'We will not only check but also update you.'),
  n('chatter', 'Will do, thanks!'),
];
module.exports = { corpus, NOW };
