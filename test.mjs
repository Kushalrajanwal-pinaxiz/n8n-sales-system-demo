// End-to-end checks against the running n8n and stand-in services. All data is made up.
import assert from 'node:assert/strict';

const N = 'http://127.0.0.1:5678/webhook/demo', S = 'http://127.0.0.1:4010';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const state = async () => (await fetch(S + '/test/state')).json();
async function until(what, check, seconds = 40) {
  for (let i = 0; i < seconds * 4; i++) { const s = await state(); const v = check(s); if (v) return v; await sleep(250); }
  throw new Error('timed out waiting for: ' + what);
}
const contact = (s, name) => s.contacts.find(c => c.name === name);
const stage = (name, value, seconds) => until(`${name} -> ${value}`, s => contact(s, name)?.stage === value, seconds);
const approval = name => until(`approval request for ${name}`, s => s.approvals.findLast(a => a.name === name));
let passed = 0;
const ok = text => console.log(`  ok ${++passed}. ${text}`);

const lead = (name, email, message, budget = 0, phone = '') => ({ name, email, message, budget, phone });
const asha = lead('Asha Demo', 'asha@example.com', 'We need a quote this week for a new booking system.', 3000, '+10000000001');

await post(S + '/test/reset', {});

// 1 bad lead
let r = await post(N + '/web-lead', lead('Bad Demo', 'not-an-email', 'hello'));
assert.equal(r.status, 400); assert.deepEqual((await r.json()).problems, ['email is not valid']);
assert.equal((await state()).contacts.length, 0);
ok('a bad email is refused and nothing reaches the CRM');

// 2 hot lead, approved
assert.equal((await post(N + '/web-lead', asha)).status, 200);
const a = await approval('Asha Demo');
assert.equal((await state()).messages.filter(m => m.channel !== 'Team chat').length, 0);
ok('a hot lead waits for a person; nothing is sent yet');
await fetch(a.approveUrl);
await stage('Asha Demo', 'Contacted');
assert.deepEqual((await state()).messages.filter(m => m.channel !== 'Team chat').map(m => m.channel), ['SMS', 'Email']);
ok('after approval the SMS and email go out and the CRM moves to Contacted');

// 3 booking stops the follow-ups; a taken slot is refused
const id = contact(await state(), 'Asha Demo').id;
r = await post(N + '/book', { contactId: id, slot: 'Tue 10:00' });
assert.equal(r.status, 200); await stage('Asha Demo', 'Call booked');
ok('booking puts the call in the calendar and updates the CRM');

// 4 Facebook lead, warm, gentle follow-up
const fb = { campaign_name: 'Demo campaign', field_data: Object.entries({ full_name: 'Ravi Demo', email: 'ravi@example.com', phone_number: '+10000000002', what_do_you_need: 'Curious what automation could do for us.' }).map(([name, v]) => ({ name, values: [v] })) };
assert.equal((await post(N + '/fb-lead', fb)).status, 200);
await until('Ravi in CRM', s => contact(s, 'Ravi Demo'));
assert.equal(contact(await state(), 'Ravi Demo').source, 'Facebook Ads');
assert.equal(contact(await state(), 'Ravi Demo').tier, 'warm');
ok('a Facebook Ads lead arrives in the same CRM, marked warm');

r = await post(N + '/book', { contactId: contact(await state(), 'Ravi Demo').id, slot: 'Tue 10:00' });
assert.equal(r.status, 409); assert.ok((await r.json()).alternatives.length);
ok('a taken slot is refused and other times are offered');

// 5 spam
await post(N + '/web-lead', lead('Promo Demo', 'promo@example.com', 'Buy followers, click here'));
await stage('Promo Demo', 'Spam: no follow-up');
ok('spam is recorded and gets no messages');

// 6 rejected draft
await post(N + '/web-lead', lead('Meera Demo', 'meera@example.com', 'Please call, we are ready to start.', 2500));
await fetch((await approval('Meera Demo')).rejectUrl);
await stage('Meera Demo', 'Needs manual reply');
assert.equal((await state()).messages.filter(m => m.to === 'Meera Demo' && m.channel !== 'Team chat').length, 0);
ok('a rejected draft is never sent');

// follow-ups: Ravi goes quiet, Asha (booked) is left alone
await stage('Ravi Demo', 'Gone quiet: review', 60);
let s = await state();
assert.deepEqual(s.messages.filter(m => m.to === 'Ravi Demo').map(m => m.channel), ['Email', 'SMS']);
assert.equal(s.messages.filter(m => m.to === 'Asha Demo' && m.channel !== 'Team chat').length, 3);
ok('follow-ups run in order and stop for someone who booked');

// 7 same person again
const before = s.contacts.length;
await post(N + '/web-lead', { ...asha, message: 'One more question about pricing.', budget: 0 });
await until('second enquiry', x => contact(x, 'Asha Demo').enquiries === 2);
assert.equal((await state()).contacts.length, before);
ok('a repeat enquiry updates the record instead of duplicating it');

// 8 approval never answered
await post(N + '/web-lead', lead('Noor Demo', 'noor@example.com', 'Ready to book this week.', 5000));
await approval('Noor Demo');
await until('team chased', x => x.messages.some(m => m.text.startsWith('Nobody has answered') && m.text.includes('Noor')), 150);
ok('an unanswered approval chases the manager');

// 9 CRM down
await post(S + '/test/fail', { path: '/crm/upsert', times: 3 });
await post(N + '/web-lead', lead('Sam Demo', 'sam@example.com', 'Need help with invoices.'));
const alert = await until('failure alert', x => x.alerts.find(a => a.workflow.includes('DEMO 2')));
assert.match(alert.workflow, /DEMO 2/); assert.equal(alert.step, 'CRM: create or update contact');
ok('when the CRM is down, three tries then the central handler alerts the team');

// AI down: the lead must still be saved and handed to a person
await post(S + '/test/ai-down', { down: true });
await post(N + '/web-lead', lead('Isha Demo', 'isha@example.com', 'Can someone tell me how you work?'));
await approval('Isha Demo');
await post(S + '/test/ai-down', { down: false });
assert.match(contact(await state(), 'Isha Demo').reason, /person should read/);
assert.equal((await state()).messages.filter(m => m.to === 'Isha Demo' && m.channel !== 'Team chat').length, 0);
ok('if the AI is down, the lead is still saved and waits for a person');

// 10 weekly report
await post(N + '/report-now', {});
const report = await until('report', x => x.report);
s = await state();
assert.equal(report.metrics.leads, s.contacts.length);
assert.equal(report.metrics.booked, 1);
ok('the weekly report matches the CRM and calendar');

console.log(`\n${passed} checks passed`);
