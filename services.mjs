// Stand-in CRM, SMS, email, team chat and calendar for the demo, plus a page that shows what the
// workflows did. The AI step is real (see ai.mjs); nothing else leaves this computer. All data is made up.
import http from 'node:http';
import { qualify, summarise, OFFLINE } from './ai.mjs';

const PORT = 4010;
let db, fail, aiDown;
const reset = () => {
  db = { contacts: [], messages: [], bookings: [], alerts: [], approvals: [], report: null };
  fail = {};
  aiDown = false;
};
reset();

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => new Date().toISOString();
const SLOTS = ['Tue 10:00', 'Tue 14:00', 'Wed 11:00', 'Thu 16:00'];
const log = (channel, to, text) => db.messages.push({ channel, to, text, at: now() });
const find = id => db.contacts.find(c => c.id === id);

// Fixed rules, used only when AI=rules (offline).
function score({ name = '', message = '', budget = 0 }) {
  const m = message.toLowerCase();
  const first = name.split(' ')[0] || 'there';
  if (/followers|casino|crypto|seo backlinks|click here/.test(m)) return { tier: 'junk', score: 3, reason: 'Unsolicited advertising', sms: '', subject: '', email: '' };
  let s = 35;
  if (/book|call|this week|urgent|quote|ready|asap/.test(m)) s += 35;
  if (Number(budget) >= 2000) s += 25;
  const tier = s >= 70 ? 'hot' : 'warm';
  return {
    tier, score: Math.min(s, 98),
    reason: tier === 'hot' ? 'Clear need with timing or budget' : 'Early interest, no timing given',
    sms: `Hi ${first}, thanks for your enquiry. Would you like a short call? Pick a time with the booking link.`,
    subject: 'Your enquiry',
    email: `Hi ${first},\n\nThank you for getting in touch. What would you like to fix first?\n\nThe demo team`,
  };
}

// If the model is down or returns something unreadable, the workflow's check hands the lead to a person.
async function aiScore(b) {
  if (aiDown) return { tier: 'unknown', reason: 'AI unavailable' };
  if (OFFLINE) return score(b);
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await qualify(b); } catch (err) { console.error('AI call failed:', err.message.split('\n')[0]); }
  }
  return { tier: 'unknown', reason: 'AI unavailable' };
}
async function aiSummary({ metrics: m }) {
  const plain = `${m.leads} leads this week, ${m.hot} hot and ${m.booked} booked. Most came from ${m.topSource}.`;
  if (OFFLINE || aiDown) return { summary: plain };
  try { return { summary: await summarise(m, plain) }; } catch { return { summary: plain }; }
}

const routes = {
  'POST /ai/score': aiScore,
  'POST /ai/summary': aiSummary,
  'POST /test/ai-down': ({ down }) => { aiDown = !!down; return { ok: true }; },
  'POST /crm/upsert': b => {
    let c = db.contacts.find(x => (b.email && x.email === b.email) || (b.phone && x.phone === b.phone));
    const created = !c;
    if (!c) { c = { id: 'C' + (db.contacts.length + 1), stage: 'New', enquiries: 0, history: [] }; db.contacts.push(c); }
    // a later, shorter message never lowers an existing lead score
    const keep = !created && Number(c.score) > Number(b.score);
    for (const k of ['name', 'email', 'phone', 'source', 'campaign', 'tier', 'score', 'reason']) if (b[k] !== undefined && b[k] !== '' && !(keep && ['tier', 'score', 'reason'].includes(k))) c[k] = b[k];
    c.enquiries++; c.history.push({ at: now(), text: created ? 'Contact created' : 'Enquired again: record updated, no duplicate' });
    return { id: c.id, created, stage: c.stage };
  },
  'POST /crm/stage': ({ id, stage, note }) => {
    const c = find(id);
    if (!c) return [404, { error: 'unknown contact' }];
    c.stage = stage; c.history.push({ at: now(), text: note || stage });
    return { id, stage };
  },
  'GET /crm/contact': (_, url) => find(url.searchParams.get('id')) || [404, { error: 'unknown contact' }],
  'POST /sms': b => { log('SMS', b.name, b.text); return { sent: true }; },
  'POST /email': b => { log('Email', b.name, b.text); return { sent: true }; },
  'POST /chat': b => {
    log('Team chat', b.channel || 'sales', b.text);
    if (b.approveUrl) db.approvals.push({ name: b.name, approveUrl: b.approveUrl, rejectUrl: b.rejectUrl });
    return { sent: true };
  },
  'POST /calendar/book': ({ contactId, slot }) => {
    const c = find(contactId);
    const free = SLOTS.filter(s => !db.bookings.some(b => b.slot === s));
    if (!c || !free.includes(slot)) return { booked: false, alternatives: free };
    db.bookings.push({ slot, contactId, name: c.name });
    return { booked: true, slot, name: c.name };
  },
  'GET /report/data': () => ({ contacts: db.contacts, bookings: db.bookings, messages: db.messages }),
  'POST /report/publish': b => { db.report = { ...b, at: now() }; return { saved: true }; },
  'POST /alerts': b => { db.alerts.push({ ...b, at: now() }); return { saved: true }; },
  // test controls
  'GET /test/state': () => db,
  'POST /test/reset': () => { reset(); return { ok: true }; },
  'POST /test/fail': ({ path, times }) => { fail[path] = times; return { ok: true }; },
};

function dashboard() {
  const table = (head, rows) => rows.length ? `<table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.join('')}</table>` : '<p class="none">Nothing yet</p>';
  const contacts = db.contacts.map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.source)}</td><td><span class="t ${esc(c.tier)}">${esc(c.tier)} ${esc(c.score)}</span></td><td>${esc(c.reason)}</td><td>${esc(c.stage)}</td><td>${c.enquiries}</td></tr>`);
  const msgs = db.messages.slice(-7).reverse().map(m => `<tr><td><span class="t">${esc(m.channel)}</span></td><td>${esc(m.to)}</td><td>${esc(m.text.split('\n').join(' ').slice(0, 130))}</td></tr>`);
  const books = db.bookings.map(b => `<tr><td><b>${esc(b.slot)}</b></td><td>${esc(b.name)}</td></tr>`);
  const alerts = db.alerts.slice(-4).map(a => `<tr><td><b>${esc(a.workflow)}</b></td><td>${esc(a.step)}</td><td>${esc(a.error)}</td></tr>`);
  const r = db.report;
  return `<!doctype html><meta charset="utf-8"><title>Demo dashboard</title><style>
body{font:17px/1.45 system-ui;background:#f4f5f7;color:#1d2025;margin:0;padding:28px 34px}
h1{font-size:26px;margin:0 0 4px}p.sub{margin:0 0 18px;color:#6a7079}
.grid{display:grid;grid-template-columns:1.25fr 1fr;gap:18px}section{background:#fff;border-radius:14px;padding:16px 20px;box-shadow:0 1px 4px #0001}
h2{font-size:17px;margin:0 0 8px}table{width:100%;border-collapse:collapse;font-size:15px}td,th{text-align:left;padding:7px 8px;border-bottom:1px solid #eef0f2;vertical-align:top}th{color:#7b818a;font-weight:600;font-size:13px}
.t{background:#eef0f4;border-radius:6px;padding:2px 9px;font-size:13px;white-space:nowrap}.hot{background:#fde6e6;color:#b42318}.warm{background:#fff2d6;color:#8a5a00}.junk{background:#e9e9ec;color:#666}
.none{color:#999;margin:4px 0}.kpis{display:flex;gap:26px;margin:4px 0 8px}.kpis b{display:block;font-size:28px}.kpis span{color:#6a7079;font-size:13px}</style>
<h1>Sales system: what the workflows did</h1><p class="sub">Demo with test data. Leads are scored by a real AI model. The CRM, messages and calendar are stand-ins.</p>
<div class="grid"><section style="grid-column:1/-1"><h2>CRM pipeline</h2>${table(['Contact', 'Source', 'Lead score', 'Why the AI scored it', 'Stage', 'Enquiries'], contacts)}</section>
<section><h2>Sales calendar</h2>${table(['Time', 'Booked by'], books)}<h2 style="margin-top:18px">Weekly report</h2>${r ? `<div class="kpis">${[['Leads', r.metrics.leads], ['Hot', r.metrics.hot], ['Booked', r.metrics.booked], ['Messages', r.metrics.messages]].map(([k, v]) => `<div><b>${esc(v)}</b><span>${k}</span></div>`).join('')}</div><p>${esc(r.summary)}</p>` : '<p class="none">Not run yet</p>'}</section>
<section><h2>Latest messages</h2>${table(['Channel', 'To', 'Text'], msgs)}</section>
<section><h2>Failure alerts</h2>${table(['Workflow', 'Step', 'Error'], alerts)}</section></div>`;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'content-type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (req.method === 'GET' && url.pathname === '/dashboard') return send(200, dashboard(), 'text/html; charset=utf-8');
  // Only JSON posts are accepted, so another web page cannot drive the stand-ins.
  if (req.method === 'POST' && !String(req.headers['content-type']).startsWith('application/json')) return send(415, { error: 'JSON only' });
  const route = routes[`${req.method} ${url.pathname}`];
  if (!route) return send(404, { error: 'not found' });
  if (fail[url.pathname] > 0) { fail[url.pathname]--; return send(503, { error: 'Service unavailable (made to fail for the demo)' }); }
  let text = '';
  for await (const chunk of req) text += chunk;
  let body = {};
  try { body = text ? JSON.parse(text) : {}; } catch { return send(400, { error: 'bad JSON' }); }
  const out = await route(body, url);
  Array.isArray(out) ? send(...out) : send(200, out);
}).listen(PORT, '127.0.0.1', () => console.log(`stand-in services on http://127.0.0.1:${PORT}`));
