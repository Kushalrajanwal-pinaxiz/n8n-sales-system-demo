// Writes the seven linked workflows to workflows/*.json.
import { mkdirSync, writeFileSync } from 'node:fs';

const S = 'http://127.0.0.1:4010';
const ID = { intake: 'demoIntake000001', qualify: 'demoQualify00002', approve: 'demoApprove00003', follow: 'demoFollowUp0004', book: 'demoBooking00005', report: 'demoReport000006', errors: 'demoErrors000007' };
const FOLLOW_WAIT = 15; // seconds in the demo; days with a real client
const APPROVAL_WAIT = 90;

let uid = 0;
const node = (name, type, typeVersion, x, y, parameters = {}, extra = {}) =>
  ({ id: `n${++uid}`, name, type: `n8n-nodes-base.${type}`, typeVersion, position: [x * 220, y * 180], parameters, ...extra });

const retry = { retryOnFail: true, maxTries: 3, waitBetweenTries: 1000 };
const post = (name, x, y, path, body) => node(name, 'httpRequest', 4.2, x, y,
  { method: 'POST', url: S + path, sendBody: true, specifyBody: 'json', jsonBody: `={{ JSON.stringify(${body}) }}`, options: {} }, retry);
const get = (name, x, y, url) => node(name, 'httpRequest', 4.2, x, y, { url, options: {} }, retry);
const code = (name, x, y, jsCode) => node(name, 'code', 2, x, y, { jsCode });
const when = (name, x, y, left, right = true) => node(name, 'if', 2.2, x, y, {
  conditions: { options: { caseSensitive: true, typeValidation: 'loose', version: 2 }, combinator: 'and', conditions: [{ id: `c${uid}`, leftValue: left, rightValue: right,
    operator: right === true ? { type: 'boolean', operation: 'true', singleValue: true } : { type: 'string', operation: 'equals' } }] }, options: {},
});
const hook = (name, x, y, path) => node(name, 'webhook', 2, x, y, { httpMethod: 'POST', path, responseMode: 'responseNode', options: {} }, { webhookId: path.replace('/', '-') });
const respond = (name, x, y, status, body) => node(name, 'respondToWebhook', 1.1, x, y, { respondWith: 'json', responseBody: `={{ JSON.stringify(${body}) }}`, options: { responseCode: status } });
const start = (x, y) => node('Start', 'executeWorkflowTrigger', 1.1, x, y, { inputSource: 'passthrough' });
const run = (name, x, y, id, wait = false) => node(name, 'executeWorkflow', 1.2, x, y,
  { workflowId: { __rl: true, value: id, mode: 'id' }, options: { waitForSubWorkflow: wait } });
const pause = (name, x, y, parameters) => node(name, 'wait', 1.1, x, y, parameters, { webhookId: `wait-${uid}` });
const note = (x, y, w, h, color, content) => node(`Note ${uid}`, 'stickyNote', 1, x, y, { content, width: w, height: h, color });

// links: [from, to, output index]
function workflow(id, name, nodes, links) {
  const connections = {};
  for (const [from, to, out = 0] of links) {
    const main = ((connections[from] ??= { main: [] }).main);
    while (main.length <= out) main.push([]);
    main[out].push({ node: to, type: 'main', index: 0 });
  }
  const settings = { executionOrder: 'v1', ...(id === ID.errors ? {} : { errorWorkflow: ID.errors }) };
  return { id, name, nodes, connections, settings, pinData: {} };
}

const all = [
  workflow(ID.intake, 'DEMO 1 - Lead intake (web form + Facebook Ads)', [
    note(-0.3, -1.45, 620, 180, 4, '## 1. Lead intake\nTwo sources, one clean format. A bad lead gets a clear answer and never reaches the CRM.\n**Demo with test data.**'),
    hook('Website form', 0, 0, 'demo/web-lead'),
    hook('Facebook Lead Ad', 0, 1.4, 'demo/fb-lead'),
    code('Read web form', 1, 0, `const b = $json.body || {};\nreturn [{ json: { source: 'Website form', campaign: '', name: b.name, email: b.email, phone: b.phone, message: b.message, budget: b.budget } }];`),
    code('Read Facebook fields', 1, 1.4, `const b = $json.body || {};\nconst f = Object.fromEntries((b.field_data || []).map(x => [x.name, x.values?.[0]]));\nreturn [{ json: { source: 'Facebook Ads', campaign: b.campaign_name || '', name: f.full_name, email: f.email, phone: f.phone_number, message: f.what_do_you_need, budget: f.budget } }];`),
    code('Clean and check lead', 2, 0.7, `const l = $json;\nconst clean = v => String(v ?? '').trim();\nconst lead = { source: l.source, campaign: clean(l.campaign), name: clean(l.name).slice(0, 80), email: clean(l.email).toLowerCase(), phone: clean(l.phone).replace(/[^\\d+]/g, ''), message: clean(l.message).slice(0, 2000), budget: Number(l.budget) || 0 };\nconst problems = [];\nif (!lead.name) problems.push('name is missing');\nif (!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(lead.email)) problems.push('email is not valid');\nif (!lead.message) problems.push('message is missing');\nreturn [{ json: { ...lead, valid: problems.length === 0, problems } }];`),
    when('Is the lead valid?', 3, 0.7, '={{ $json.valid }}'),
    respond('Reply: received', 4, 0, 200, `{ ok: true }`),
    respond('Reply: fix your details', 4, 1.4, 400, `{ ok: false, problems: $json.problems }`),
    run('Send to qualification', 5, 0, ID.qualify),
  ], [
    ['Website form', 'Read web form'], ['Facebook Lead Ad', 'Read Facebook fields'],
    ['Read web form', 'Clean and check lead'], ['Read Facebook fields', 'Clean and check lead'],
    ['Clean and check lead', 'Is the lead valid?'],
    ['Is the lead valid?', 'Reply: received', 0], ['Is the lead valid?', 'Reply: fix your details', 1],
    ['Reply: received', 'Send to qualification'],
  ].map(l => l)),

  workflow(ID.qualify, 'DEMO 2 - AI qualification and CRM', [
    note(-0.3, -1.9, 640, 180, 4, '## 2. Qualify and record\nA real AI model scores the lead and drafts the reply. Code checks its answer. The CRM is updated, never duplicated.'),
    start(0, 0),
    post('AI: score and draft', 1, 0, '/ai/score', `{ name: $json.name, message: $json.message, budget: $json.budget }`),
    code('Check the AI answer', 2, 0, `const lead = $('Start').first().json;\nconst ai = $json;\nconst text = [ai.sms, ai.subject, ai.email].join(' ');\nconst ok = ['hot', 'warm', 'junk'].includes(ai.tier) && Number.isFinite(ai.score)\n  && !/[$€£₹]|guarantee|discount|https?:|www[.]|\\[[^\\]]*\\]/i.test(text)\n  && (ai.tier !== 'hot' || (!!ai.sms && ai.sms.length <= 200 && !!ai.email));\nconst first = String(lead.name || '').split(' ')[0] || 'there';\n// An answer that fails these checks is replaced by a standard draft, and a person must approve it.\nreturn [{ json: { ...lead,\n  tier: ok ? ai.tier : 'hot',\n  score: ok ? ai.score : 0,\n  reason: ok ? ai.reason : 'No usable AI answer: a person should read this one',\n  sms: ok ? ai.sms : 'Hi ' + first + ', thanks for your enquiry. Can we arrange a short call?',\n  subject: ok ? ai.subject : 'Your enquiry',\n  draft: ok ? ai.email : 'Hi ' + first + ', thank you for getting in touch. When is a good time for a short call?' } }];`),
    post('CRM: create or update contact', 3, 0, '/crm/upsert', `{ name: $json.name, email: $json.email, phone: $json.phone, source: $json.source, campaign: $json.campaign, tier: $json.tier, score: $json.score, reason: $json.reason }`),
    code('Add CRM id', 4, 0, `const lead = $('Check the AI answer').first().json;\n// The AI can never write off someone already in the CRM as spam.\nconst tier = lead.tier === 'junk' && !$json.created ? 'warm' : lead.tier;\nreturn [{ json: { ...lead, tier, contactId: $json.id, isNew: $json.created } }];`),
    when('Hot lead?', 5, 0, '={{ $json.tier }}', 'hot'),
    when('Warm lead?', 6, 0.9, '={{ $json.tier }}', 'warm'),
    run('Ask a person to approve', 7, -0.6, ID.approve),
    run('Start gentle follow-up', 7, 0.6, ID.follow),
    post('CRM: mark as spam', 7, 1.8, '/crm/stage', `{ id: $json.contactId, stage: 'Spam: no follow-up', note: $json.reason }`),
  ], [
    ['Start', 'AI: score and draft'], ['AI: score and draft', 'Check the AI answer'], ['Check the AI answer', 'CRM: create or update contact'],
    ['CRM: create or update contact', 'Add CRM id'], ['Add CRM id', 'Hot lead?'],
    ['Hot lead?', 'Ask a person to approve', 0], ['Hot lead?', 'Warm lead?', 1],
    ['Warm lead?', 'Start gentle follow-up', 0], ['Warm lead?', 'CRM: mark as spam', 1],
  ]),

  workflow(ID.approve, 'DEMO 3 - Human approval and first contact', [
    note(-0.3, -1.9, 660, 180, 5, '## 3. A person approves\nNothing is sent until someone clicks approve. No answer in time? The team is chased.'),
    start(0, 0),
    post('Post draft to team chat', 1, 0, '/chat', `{ channel: 'sales', name: $json.name, text: 'Hot lead ' + $json.name + ' (score ' + $json.score + '). Approve this reply? SMS: ' + $json.sms + ' Email: ' + $json.draft, approveUrl: $execution.resumeUrl + (String($execution.resumeUrl).includes('?') ? '&' : '?') + 'decision=approve', rejectUrl: $execution.resumeUrl + (String($execution.resumeUrl).includes('?') ? '&' : '?') + 'decision=reject' }`),
    pause('Wait for a person', 2, 0, { resume: 'webhook', limitWaitTime: true, limitType: 'afterTimeInterval', resumeAmount: APPROVAL_WAIT, resumeUnit: 'seconds', options: {} }),
    code('Read the decision', 3, 0, `return [{ json: { ...$('Start').first().json, decision: $json.query?.decision || 'no answer' } }];`),
    when('Approved?', 4, 0, '={{ $json.decision }}', 'approve'),
    post('Send SMS', 5, -0.6, '/sms', `{ name: $json.name, text: $json.sms }`),
    post('Send email', 6, -0.6, '/email', `{ name: $('Read the decision').first().json.name, text: $('Read the decision').first().json.draft }`),
    post('CRM: contacted', 7, -0.6, '/crm/stage', `{ id: $('Read the decision').first().json.contactId, stage: 'Contacted', note: 'Approved reply sent by SMS and email' }`),
    code('Pass lead on', 8, -0.6, `return [{ json: $('Read the decision').first().json }];`),
    run('Start follow-up sequence', 9, -0.6, ID.follow),
    when('Rejected?', 5, 0.9, '={{ $json.decision }}', 'reject'),
    post('CRM: needs manual reply', 6, 0.5, '/crm/stage', `{ id: $json.contactId, stage: 'Needs manual reply', note: 'Draft rejected' }`),
    post('CRM: waiting on team', 7, 1.6, '/crm/stage', `{ id: $('Read the decision').first().json.contactId, stage: 'Waiting on team', note: 'No answer to the approval request' }`),
    post('Chase the team', 6, 1.6, '/chat', `{ channel: 'sales manager', text: 'Nobody has answered the hot lead ' + $json.name + '. Please check now.' }`),
  ], [
    ['Start', 'Post draft to team chat'], ['Post draft to team chat', 'Wait for a person'], ['Wait for a person', 'Read the decision'], ['Read the decision', 'Approved?'],
    ['Approved?', 'Send SMS', 0], ['Send SMS', 'Send email'], ['Send email', 'CRM: contacted'], ['CRM: contacted', 'Pass lead on'], ['Pass lead on', 'Start follow-up sequence'],
    ['Chase the team', 'CRM: waiting on team'],
    ['Approved?', 'Rejected?', 1], ['Rejected?', 'CRM: needs manual reply', 0], ['Rejected?', 'Chase the team', 1],
  ]),

  workflow(ID.follow, 'DEMO 4 - Follow-up sequence', [
    note(-0.3, -1.7, 640, 180, 6, `## 4. Follow up until they book\nEvery step checks the CRM first, so someone who has booked is left alone.\nWaits are ${FOLLOW_WAIT} seconds in this demo, days in real use.`),
    start(0, 0),
    pause('Wait 1 day', 1, 0, { resume: 'timeInterval', amount: FOLLOW_WAIT, unit: 'seconds' }),
    get('CRM: check again', 2, 0, `=${S}/crm/contact?id={{ $('Start').first().json.contactId }}`),
    when('Booked already?', 3, 0, '={{ $json.stage }}', 'Call booked'),
    post('Follow-up email', 4, 0.5, '/email', `{ name: $json.name, text: 'Just checking in. Is this still something you want help with?' }`),
    pause('Wait 3 days', 5, 0.5, { resume: 'timeInterval', amount: FOLLOW_WAIT, unit: 'seconds' }),
    get('CRM: check once more', 6, 0.5, `=${S}/crm/contact?id={{ $('Start').first().json.contactId }}`),
    when('Booked now?', 7, 0.5, '={{ $json.stage }}', 'Call booked'),
    post('Last reminder SMS', 8, 1, '/sms', `{ name: $json.name, text: 'Last note from us: reply any time if you would like a call.' }`),
    post('CRM: gone quiet', 9, 1, '/crm/stage', `{ id: $('Start').first().json.contactId, stage: 'Gone quiet: review', note: 'Sequence finished with no booking' }`),
    node('Stop: they booked', 'noOp', 1, 5, -0.7),
  ], [
    ['Start', 'Wait 1 day'], ['Wait 1 day', 'CRM: check again'], ['CRM: check again', 'Booked already?'],
    ['Booked already?', 'Stop: they booked', 0], ['Booked already?', 'Follow-up email', 1],
    ['Follow-up email', 'Wait 3 days'], ['Wait 3 days', 'CRM: check once more'], ['CRM: check once more', 'Booked now?'],
    ['Booked now?', 'Stop: they booked', 0], ['Booked now?', 'Last reminder SMS', 1], ['Last reminder SMS', 'CRM: gone quiet'],
  ]),

  workflow(ID.book, 'DEMO 5 - Booking into the sales calendar', [
    note(-0.3, -1.7, 640, 180, 4, '## 5. Booking\nA free time is booked, the CRM moves on and both sides are told. A taken time offers other slots.'),
    hook('Booking link clicked', 0, 0, 'demo/book'),
    post('Calendar: book the slot', 1, 0, '/calendar/book', `{ contactId: $json.body.contactId, slot: $json.body.slot }`),
    when('Was it free?', 2, 0, '={{ $json.booked }}'),
    post('CRM: call booked', 3, -0.5, '/crm/stage', `{ id: $('Booking link clicked').first().json.body.contactId, stage: 'Call booked', note: 'Booked ' + $json.slot }`),
    post('Confirm by SMS', 4, -0.5, '/sms', `{ name: $('Calendar: book the slot').first().json.name, text: 'Your call is booked for ' + $('Calendar: book the slot').first().json.slot + '.' }`),
    post('Tell the sales rep', 5, -0.5, '/chat', `{ channel: 'sales', text: 'New call booked: ' + $('Calendar: book the slot').first().json.name + ', ' + $('Calendar: book the slot').first().json.slot }`),
    respond('Reply: booked', 6, -0.5, 200, `{ booked: true }`),
    respond('Reply: pick another time', 3, 1, 409, `{ booked: false, alternatives: $json.alternatives }`),
  ], [
    ['Booking link clicked', 'Calendar: book the slot'], ['Calendar: book the slot', 'Was it free?'],
    ['Was it free?', 'CRM: call booked', 0], ['CRM: call booked', 'Confirm by SMS'], ['Confirm by SMS', 'Tell the sales rep'], ['Tell the sales rep', 'Reply: booked'],
    ['Was it free?', 'Reply: pick another time', 1],
  ]),

  workflow(ID.report, 'DEMO 6 - Weekly performance report', [
    note(-0.3, -1.7, 640, 180, 7, '## 6. Weekly report\nEvery Monday: counts from the CRM, worked out by code, with a short written summary.'),
    node('Every Monday 9:00', 'scheduleTrigger', 1.2, 0, 0, { rule: { interval: [{ field: 'weeks', triggerAtDay: [1], triggerAtHour: 9 }] } }),
    node('Run it now', 'webhook', 2, 0, 1.2, { httpMethod: 'POST', path: 'demo/report-now', responseMode: 'onReceived', options: {} }, { webhookId: 'demo-report-now' }),
    get('Read CRM and calendar', 1, 0.6, `${S}/report/data`),
    code('Work out the numbers', 2, 0.6, `const { contacts, bookings, messages } = $json;\nconst bySource = {};\nfor (const c of contacts) bySource[c.source] = (bySource[c.source] || 0) + 1;\nconst topSource = Object.entries(bySource).sort((a, b) => b[1] - a[1])[0]?.[0] || 'no source';\nreturn [{ json: { metrics: { leads: contacts.length, hot: contacts.filter(c => c.tier === 'hot').length, booked: bookings.length, messages: messages.filter(m => m.channel !== 'Team chat').length, bySource, topSource } } }];`),
    post('AI: write the summary', 3, 0.6, '/ai/summary', `{ metrics: $json.metrics }`),
    post('Save the report', 4, 0.6, '/report/publish', `{ metrics: $('Work out the numbers').first().json.metrics, summary: $json.summary }`),
    post('Send to the manager', 5, 0.6, '/chat', `{ channel: 'sales manager', text: 'Weekly report: ' + $('AI: write the summary').first().json.summary }`),
  ], [
    ['Every Monday 9:00', 'Read CRM and calendar'], ['Run it now', 'Read CRM and calendar'], ['Read CRM and calendar', 'Work out the numbers'],
    ['Work out the numbers', 'AI: write the summary'], ['AI: write the summary', 'Save the report'], ['Save the report', 'Send to the manager'],
  ]),

  workflow(ID.errors, 'DEMO 7 - Central error handler', [
    note(-0.3, -1.5, 640, 180, 3, '## 7. When something breaks\nEvery workflow reports here after three tries, so a failure is never silent.'),
    node('A workflow failed', 'errorTrigger', 1, 0, 0),
    code('Describe the failure', 1, 0, `const e = $json.execution || {};\nreturn [{ json: { workflow: $json.workflow?.name || 'unknown', step: e.lastNodeExecuted || 'unknown', error: String(e.error?.message || 'unknown error').split(' - ')[0].slice(0, 100) + ' (after retries)', url: e.url || '' } }];`),
    post('Save the alert', 2, 0, '/alerts', `$json`),
    post('Warn the team', 3, 0, '/chat', `{ channel: 'sales', text: 'Workflow failed: ' + $('Describe the failure').first().json.workflow + ' at ' + $('Describe the failure').first().json.step }`),
  ], [['A workflow failed', 'Describe the failure'], ['Describe the failure', 'Save the alert'], ['Save the alert', 'Warn the team']]),
];

mkdirSync(new URL('workflows/', import.meta.url), { recursive: true });
for (const w of all) {
  const names = new Set(w.nodes.map(n => n.name));
  for (const [from, c] of Object.entries(w.connections)) for (const t of [from, ...c.main.flat().map(x => x.node)]) if (!names.has(t)) throw new Error(`${w.name}: no node "${t}"`);
  writeFileSync(new URL(`workflows/${w.name.split(' - ')[0].replace('DEMO ', '')}.json`, import.meta.url), JSON.stringify(w, null, 2));
}
console.log(all.length, 'workflows,', all.reduce((n, w) => n + w.nodes.filter(x => !x.type.endsWith('stickyNote')).length, 0), 'steps');
