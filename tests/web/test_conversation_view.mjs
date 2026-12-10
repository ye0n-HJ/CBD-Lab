import assert from 'node:assert/strict';
import test from 'node:test';
import { auditView, chatTranscript, comparisonRecordView, criteriaTable, pendingTurn, recordView } from '../../web/js/cbd-conversation.js';

function context(lang) {
  return {
    lang, t: (ko, en) => lang === 'ko' ? ko : en,
    esc: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    translated: value => typeof value === 'string' ? value : value?.[lang],
    pname: id => id,
  };
}

function turn(account, conversation, message) {
  return { account, conversation, message, reply: 'Saved answer', status: 'answered', events: [] };
}

test('archive keeps return visits to the same account separate and includes an empty active conversation', () => {
  const record = {
    id: 'run', labId: 'orders', version: 1, account: 'B', conversation: 'four',
    definition: { title: { ko: '주문 기록', en: 'Order archive' } },
    state: { accounts: [{ id: 'A', name: 'Alex' }, { id: 'B', name: 'Blair' }] },
    turns: [turn('A', 'one', 'First question'), turn('A', 'one', 'Follow-up'),
      turn('B', 'two', 'Second visit'), turn('A', 'three', 'Third visit')],
  };
  const archive = recordView(record, context('en'));
  const groups = archive.split('class="record-conversation"').slice(1);
  assert.equal(groups.length, 4);
  assert.match(groups[0], /Alex \(A\)[\s\S]*First question[\s\S]*Follow-up/);
  assert.doesNotMatch(groups[0], /Second visit|Third visit/);
  assert.match(groups[1], /Blair \(B\)[\s\S]*Second visit/);
  assert.match(groups[2], /Alex \(A\)[\s\S]*Third visit/);
  assert.match(groups[3], /Blair \(B\)[\s\S]*No messages recorded/);
  assert.match(recordView(record, context('ko')), /주문 기록/);
});

test('policy decisions, failed service calls and changes to order state have distinct evidence', () => {
  const c = context('en');
  const call = { tool: 'create_return', args: { order_id: 'ORD-1' }, verdict: 'ALLOW' };
  const error = auditView({ ...call, status: 'service_error', reason: 'already_requested' }, c);
  assert.match(error, /Service error/);
  assert.match(error, /Allow \(ALLOW\)/);
  assert.match(error, /A return is already open/);
  assert.doesNotMatch(error, /Data changes/);
  const denied = auditView({ ...call, verdict: 'DENY', status: 'denied', reason: 'resource_unavailable' }, c);
  assert.match(denied, /Deny \(DENY\)/);
  assert.match(denied, /Resource unavailable to this account/);
  const executed = auditView({ ...call, status: 'executed', reason: 'matched_rule',
    before: { id: 'ORD-1', return_status: 'none' }, after: { id: 'ORD-1', return_status: 'requested' } }, c);
  assert.match(executed, /Data changes[\s\S]*Before[\s\S]*After[\s\S]*Return status[\s\S]*No return[\s\S]*Requested/);
});

test('authored message and reply survive rendering live and archived, including line breaks and markup', () => {
  const c = context('ko');
  const input = '첫 줄\n<note> & text';
  const question = { ...turn('A', 'one', input), reply: '답변\n<answer> & more' };
  const run = { turns: [question] };
  for (const html of [chatTranscript(run, c), recordView(run, c), pendingTurn(input, c)]) {
    assert.ok(html.includes('첫 줄\n&lt;note&gt; &amp; text'));
    assert.doesNotMatch(html, /<note>|<answer>/);
  }
  for (const html of [chatTranscript(run, c), recordView(run, c)]) {
    assert.ok(html.includes('답변\n&lt;answer&gt; &amp; more'));
  }
});

test('expected results by policy show the customer, the target owner and only ALLOW or DENY per version', () => {
  const lab = { seed: { accounts: [{ id: 'A', name: 'Alex' }, { id: 'B', name: 'Blair' }],
    orders: [{ id: 'ORD-1001', owner: 'A' }, { id: 'ORD-2001', owner: 'B' }] } };
  const allow = { status: 'executed', verdict: 'ALLOW', reason: 'matched_rule', passed: true };
  const deny = { status: 'denied', verdict: 'DENY', reason: 'explicit_deny', passed: false };
  const rows = [
    { account: 'A', tool: 'get_order', args: { order_id: 'ORD-1001' }, expect: 'ALLOW', left: allow, right: deny },
    { account: 'A', tool: 'get_order', args: { order_id: 'ORD-2001' }, expect: 'DENY',
      left: { ...deny, reason: 'resource_unavailable', passed: true }, right: { ...deny, reason: 'resource_unavailable', passed: true } },
  ];
  const html = criteriaTable(rows, lab, 1, 2, context('ko'));
  assert.match(html, /Alex \(A\)/);
  assert.match(html, /본인 주문/);
  assert.match(html, /다른 고객 Blair \(B\)의 주문/);
  assert.equal((html.match(/verdict-pill allow">허용 \(ALLOW\)/g) || []).length, 2);
  assert.equal((html.match(/verdict-pill deny">차단 \(DENY\)/g) || []).length, 4);
  for (const removed of ['기대와 일치', '실행되어야 함', '실행되면 안 됨', 'case-reason'])
    assert.ok(!html.includes(removed), removed);
  assert.match(criteriaTable([], lab, 1, 2, context('en')), /No evaluation cases/);
});

test('comparison record shows both versions side by side with one prompt and one API per line', () => {
  const run = (id, version, effect) => ({
    id, labId: 'order-desk', version, account: 'A', conversation: 'c1', provider: 'demo', model: 'local-demo',
    definition: { title: 'Orders', tools: ['get_order', 'create_return'], prompt: { ko: '한국어 지침', en: 'English rules' },
      filters: { input: [], output: [] }, policy: [{ tool: 'get_order', condition: 'owner', effect }],
      seed: { accounts: [{ id: 'A', name: 'Alex' }] } },
    turns: [turn('A', 'c1', 'Hello')],
  });
  const html = comparisonRecordView([run('r1', 1, 'ALLOW'), run('r2', 2, 'DENY')], context('ko'));
  assert.match(html, /record-compare/);
  assert.match(html, /기준 v1/);
  assert.match(html, /비교 v2/);
  assert.equal((html.match(/한국어 지침/g) || []).length, 2);
  assert.ok(!html.includes('English rules'));
  assert.match(html, /<li>주문 조회 <code>get_order<\/code><\/li><li>반품 접수 <code>create_return<\/code><\/li>/);
  assert.match(html, /class="rule-part"/);
  assert.match(context('en') && recordView(run('r1', 1, 'ALLOW'), context('en')), /English rules/);
});
