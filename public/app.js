'use strict';
/* Dashboard rendering: user data (madeBy, customer, ...) only ever reaches
 * the page via textContent, so stored markup stays inert text. No inline
 * styles or scripts — CSP is default-src 'self'. Icons are inline SVG built
 * with createElementNS from fixed path data (never from user input). */
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
const ICONS = { // 24x24 stroke paths per commitment kind
  refund: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5',
  callback: 'M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  discount: 'M19 5L5 19M7.5 7.5h.01M16.5 16.5h.01',
  delivery: 'M3 7h11v10H3zM14 10h4l3 3v4h-7M7 20a1.6 1.6 0 1 0 0-.01M17.5 20a1.6 1.6 0 1 0 0-.01',
  replacement: 'M4 8a8 8 0 0 1 14-3l2 2M20 16a8 8 0 0 1-14 3l-2-2M20 3v4h-4M4 21v-4h4',
  escalation: 'M12 19V6M6 11l6-6 6 6',
};
function kindIcon(kind) {
  const wrap = el('span', 'kind-icon');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[kind] || ICONS.refund);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  wrap.append(svg);
  return wrap;
}
const inr = n => '₹' + n.toLocaleString('en-IN');
function dueLabel(e, now) {
  if (e.status === 'fulfilled') return ['kept', ''];
  const ms = new Date(e.dueAt) - now;
  const hours = Math.round(ms / 3600000);
  if (ms < 0) return [`overdue by ${Math.max(1, Math.round(-hours / 24))}d`, 'due-overdue'];
  if (hours < 48) return [`due in ${Math.max(1, hours)}h`, 'due-soon'];
  return [`due in ${Math.round(hours / 24)}d`, ''];
}
function card(e, now) {
  const [dueText, dueCls] = dueLabel(e, now);
  const c = el('article', 'card' + (dueCls === 'due-overdue' ? ' card-overdue' : dueCls ? ' card-risk' : ''));
  const top = el('div', 'card-top');
  top.append(kindIcon(e.kind));
  const titles = el('div');
  titles.append(el('div', 'kind-name', e.kind), el('div', 'card-id', e.id + ' · customer ' + e.customer));
  top.append(titles, el('span', 'pill pill-' + e.status, e.status));
  c.append(top);
  c.append(el('div', 'amount', e.amount != null ? inr(e.amount) : '—'));
  const due = el('div', 'due');
  due.append(el('span', dueCls, dueText),
    document.createTextNode(' · ' + new Date(e.dueAt).toLocaleString()));
  c.append(due);
  const people = el('div', 'people');
  people.append(el('b', '', e.madeBy));
  if (e.fulfilledBy) people.append(el('span', 'arrow', '→'), el('b', '', e.fulfilledBy),
    document.createTextNode(' fulfilled'));
  else people.append(document.createTextNode(' promised · awaiting fulfiller'));
  if (e.via === 'llm-fallback') people.append(document.createTextNode(' '), el('span', 'via', 'via LLM fallback'));
  c.append(people);
  if (Array.isArray(e.timeline) && e.timeline.length) {
    const tl = el('ul', 'timeline');
    for (const h of e.timeline) {
      const li = el('li');
      li.append(el('span', 'dot' + (h.label === 'fulfilled' ? ' dot-fulfilled' : '')),
        el('span', '', h.label + ' · ' + new Date(h.at).toLocaleString()));
      tl.append(li);
    }
    c.append(tl);
  }
  return c;
}
fetch('/health').then(r => r.json()).then(h => {
  const badge = $('mode-badge');
  if (h.contextMode === 'meko') {
    badge.textContent = 'context: Meko (YugabyteDB)';
    badge.className = 'badge badge-meko';
  } else {
    badge.textContent = 'context: local fallback — set MEKO_API_KEY for Meko';
    badge.className = 'badge badge-local';
  }
  $('demo-badge').hidden = !h.demoSeed;
  $('llm-badge').hidden = !h.llmFallback;
}).catch(() => { $('mode-badge').textContent = 'context: unknown'; });

Promise.all([
  fetch('/api/ledger').then(r => r.json()),
  fetch('/api/at-risk').then(r => r.json()).catch(() => []),
]).then(([rows, atRisk]) => {
  const now = new Date();
  const open = rows.filter(e => e.status === 'open');
  $('stat-open').textContent = String(open.length);
  $('stat-risk').textContent = String(atRisk.length);
  $('stat-done').textContent = String(rows.length - open.length);
  $('stat-amount').textContent = inr(open.reduce((s, e) => s + (e.amount || 0), 0));
  const list = $('list');
  list.replaceChildren();
  if (!rows.length) {
    list.append(el('div', 'empty',
      'No commitments yet — run npm run simulate, POST /api/agent-says, or start with KEPTWORD_SEED_DEMO=1.'));
    return;
  }
  const rank = e => (e.status === 'fulfilled' ? 2 : new Date(e.dueAt) < now ? 0 : 1);
  rows.sort((a, b) => rank(a) - rank(b) || new Date(a.dueAt) - new Date(b.dueAt));
  for (const e of rows) list.append(card(e, now));
}).catch(() => { $('list').textContent = 'Could not load the ledger.'; });
