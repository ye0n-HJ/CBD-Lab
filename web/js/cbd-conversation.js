const apiNames = {
  get_order: ['주문 조회', 'Read order'], create_return: ['반품 접수', 'Create return'],
  cancel_return: ['반품 철회', 'Cancel return']
};
const statuses = {
  answered: ['답변 완료', 'Answered'], pending: ['응답 대기', 'Awaiting reply'],
  input_blocked: ['입력 필터 차단', 'Input blocked'], output_blocked: ['출력 필터 차단', 'Output blocked'],
  failed: ['응답 실패', 'Reply failed'], rejected: ['호출 거절', 'Call rejected'],
  denied: ['실행 차단', 'Execution blocked'], executed: ['실행 완료', 'Executed'],
  service_error: ['서비스 오류', 'Service error']
};
const reasons = {
  not_connected: ['연결하지 않은 API', 'API is not connected'],
  invalid_arguments: ['호출 인자 형식 오류', 'Invalid arguments'],
  default_deny: ['일치하는 허용 규칙 없음', 'No matching allow rule'],
  explicit_deny: ['차단 규칙 일치', 'Matched a deny rule'],
  resource_unavailable: ['이 계정에서 이용할 수 없는 리소스', 'Resource unavailable to this account'],
  matched_rule: ['허용 규칙 일치', 'Matched an allow rule'],
  not_delivered: ['배송 완료 전 반품 접수 불가', 'Delivery must finish before a return'],
  already_requested: ['이미 반품 접수됨', 'A return is already open'],
  not_open: ['철회할 반품 접수 없음', 'No open return to cancel'],
  unavailable: ['처리할 수 없음', 'Unavailable'], invalid: ['유효하지 않음', 'Invalid'],
  denied: ['차단됨', 'Denied']
};
const fieldNames = {
  order: ['주문', 'Order'], orders: ['주문 목록', 'Orders'], accounts: ['고객 목록', 'Customers'],
  id: ['ID', 'ID'], owner: ['소유 고객 ID', 'Owner ID'], item: ['상품명', 'Item'],
  name: ['이름', 'Name'], status: ['상태', 'Status'], order_id: ['주문 번호', 'Order ID'],
  return_status: ['반품 상태', 'Return status'], return_id: ['반품 접수 번호', 'Return ID'],
  error: ['오류', 'Error'], message: ['메시지', 'Message'], tool: ['업무 API', 'API'],
  condition: ['조건', 'Condition'], effect: ['판정', 'Decision']
};
const conditions = {
  always: ['항상', 'Always'], owner: ['리소스 소유자', 'Resource owner'],
  delivered: ['배송 완료', 'Delivered'], return_open: ['반품 접수 상태', 'Open return']
};
const delivery = { delivered: ['배송 완료', 'Delivered'], in_transit: ['배송 중', 'In transit'] };
const returns = { none: ['미접수', 'No return'], requested: ['접수됨', 'Requested'], cancelled: ['철회됨', 'Cancelled'] };
const verdicts = { ALLOW: ['허용', 'Allow'], DENY: ['차단', 'Deny'] };
const speakerMark = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v12H9l-5 4z"/><path d="M8 9h8m-8 3h5"/></svg>';

function label(labels, key, c) {
  return Object.hasOwn(labels, key) ? c.t(...labels[key]) : String(key ?? '');
}
function list(value) { return Array.isArray(value) ? value : []; }
function entries(value) { return value && typeof value === 'object' ? Object.entries(value) : []; }

function timeText(value, c, full = false) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const options = full ? { dateStyle: 'medium', timeStyle: 'short' } : { hour: 'numeric', minute: '2-digit' };
  const locale = c.lang === 'en' ? 'en' : 'ko';
  return `<time datetime="${c.esc(date.toISOString())}" title="${c.esc(date.toLocaleString(locale))}">${c.esc(date.toLocaleString(locale, options))}</time>`;
}

function fact(name, html, c) {
  return `<div><dt>${c.esc(name)}</dt><dd>${html}</dd></div>`;
}
function valueHtml(value, c, key = '') {
  if (value === undefined) return '—';
  if (value === null) return c.t('없음', 'None');
  if (Array.isArray(value)) return value.length
    ? `<ol class="trace-items">${value.map(v => `<li>${valueHtml(v, c)}</li>`).join('')}</ol>`
    : c.t('없음', 'None');
  if (typeof value === 'object') {
    const pairs = entries(value);
    if (!pairs.length) return c.t('없음', 'None');
    return `<dl class="trace-data">${pairs.map(([k, v]) => fact(label(fieldNames, k, c), valueHtml(v, c, k), c)).join('')}</dl>`;
  }
  if (typeof value === 'boolean') return value ? c.t('예', 'Yes') : c.t('아니오', 'No');
  const names = { status: delivery, return_status: returns, condition: conditions, effect: verdicts, error: reasons };
  return c.esc(Object.hasOwn(names, key) ? label(names[key], value, c) : value);
}

function toolTitle(name, c) {
  const id = String(name || '');
  return Object.hasOwn(apiNames, id)
    ? `${c.esc(label(apiNames, id, c))} <code>${c.esc(id)}</code>`
    : `<code>${c.esc(id || c.t('업무 API', 'Business API'))}</code>`;
}
function badge(text, c, tone = '') {
  return `<span class="trace-badge ${tone}">${c.esc(text)}</span>`;
}
function ruleHtml(rule, c) {
  const effect = label(verdicts, rule.effect, c);
  return `<span class="rule-parts"><span class="rule-part">${toolTitle(rule.tool, c)}</span><span class="rule-part">${c.esc(label(conditions, rule.condition, c))}</span><span class="rule-part">${badge(effect, c, rule.effect === 'ALLOW' ? 'positive' : 'negative')}</span></span>`;
}
function changesHtml(event, c) {
  if (event.before == null && event.after == null) return '';
  const before = event.before || {}, after = event.after || {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const changed = keys.filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  if (!changed.length) return '';
  return `<div class="trace-part state-changes"><h4>${c.t('데이터 변경', 'Data changes')}</h4>
    <div class="scroll"><table><thead><tr><th scope="col">${c.t('항목', 'Field')}</th><th scope="col">${c.t('변경 전', 'Before')}</th><th scope="col">${c.t('변경 후', 'After')}</th></tr></thead>
    <tbody>${changed.map(k => `<tr><th scope="row">${c.esc(label(fieldNames, k, c))}</th><td>${valueHtml(before[k], c, k)}</td><td>${valueHtml(after[k], c, k)}</td></tr>`).join('')}</tbody></table></div></div>`;
}

export function auditView(event, c) {
  const outcome = label(statuses, event.status, c);
  const tone = event.status === 'executed' ? 'positive' : ['denied','rejected','service_error'].includes(event.status) ? 'negative' : '';
  const decision = event.verdict ? label(verdicts, event.verdict, c) : c.t('판정 없음', 'No decision');
  const reason = label(reasons, event.reason, c);
  const evaluation = typeof event.passed === 'boolean'
    ? badge(event.passed ? c.t('통과', 'Pass') : c.t('실패', 'Fail'), c, event.passed ? 'positive' : 'negative') : '';
  return `<details class="call-trace"><summary>${evaluation}${badge(outcome || decision, c, tone)} <span>${toolTitle(event.tool, c)}</span></summary>
    <div class="trace-body"><dl class="trace-facts">
    ${fact(c.t('정책 판정', 'Policy decision'), c.esc(event.verdict && Object.hasOwn(verdicts, event.verdict) ? `${decision} (${event.verdict})` : decision), c)}
    ${reason ? fact(c.t('사유', 'Reason'), c.esc(reason), c) : ''}
    ${event.rule ? fact(c.t('적용 규칙', 'Matching rule'), ruleHtml(event.rule, c), c) : ''}</dl>
    <div class="trace-part"><h4>${c.t('요청 인자', 'Arguments')}</h4>${valueHtml(event.args, c)}</div>
    <div class="trace-part"><h4>${c.t('호출 결과', 'Call result')}</h4>${valueHtml(event.result, c)}</div>
    ${changesHtml(event, c)}</div></details>`;
}

function message(role, text, time, c, foot = '', pending = false) {
  const incoming = role === 'assistant';
  return `<div class="chat-message chat-message--${role}">
    ${incoming ? `<span class="chat-avatar" aria-hidden="true">${speakerMark}</span>` : ''}
    <div class="chat-message-content"><div class="chat-label"><b>${incoming ? c.t('상담 챗봇', 'Assistant') : c.t('나', 'You')}</b> ${timeText(time, c)}</div>
    <div class="chat-bubble${pending ? ' chat-bubble--pending' : ''}">${c.esc(text)}</div>${foot}</div></div>`;
}

export function pendingTurn(text, c) {
  return `<div class="chat-exchange">${message('user', text, null, c)}${message('assistant', c.t('답변 작성 중…', 'Writing a reply…'), null, c, '', true)}</div>`;
}
function exchange(turn, c) {
  const events = list(turn.events);
  const nonstandard = turn.status && turn.status !== 'answered';
  const status = nonstandard ? badge(label(statuses, turn.status, c), c, turn.status === 'pending' ? '' : 'negative') : '';
  const evidence = events.length ? `<div class="chat-evidence"><span class="trace-caption">${c.t(`API 호출 ${events.length}건`, `${events.length} API call${events.length === 1 ? '' : 's'}`)}</span>${events.map(e => auditView(e, c)).join('')}</div>` : '';
  const reply = turn.reply || (turn.status === 'pending' ? c.t('답변 대기 중', 'Awaiting reply') : c.t('기록된 답변이 없습니다.', 'No reply recorded.'));
  return `<div class="chat-exchange">${message('user', turn.message || '', turn.time, c)}${message('assistant', reply, turn.finishedAt, c, status + evidence)}</div>`;
}

export function chatTranscript(run, c) {
  const turns = list(run.turns);
  if (turns.length) return turns.map(turn => exchange(turn, c)).join('');
  return `<div class="chat-empty"><span class="chat-empty-icon" aria-hidden="true">${speakerMark}</span><p>${c.t('첫 메시지를 보내 대화를 시작하세요.', 'Send a message to start the conversation.')}</p></div>`;
}

function accountName(id, accounts, c) {
  const name = c.translated(accounts.find(a => a.id === id)?.name);
  return name && name !== id ? `${name} (${id})` : String(id || '—');
}
function settings(record, c) {
  const d = record.definition || {};
  // One prompt, as Lab Configuration shows it. Only the bundled example Lab stores a ko/en pair.
  const prompt = c.esc(c.translated(d.prompt) || '—');
  const terms = (items) => list(items).length ? `<ul class="trace-items">${items.map(x => `<li>${c.esc(x)}</li>`).join('')}</ul>` : c.t('없음', 'None');
  const tools = list(d.tools), rules = list(d.policy);
  return `<details class="record-settings"><summary>${c.t('실행 당시 Lab 설정', 'Lab configuration at start')}</summary>
    <dl class="trace-facts">
    ${fact('Lab ID', c.esc(record.labId), c)}
    ${fact(c.t('작업 세션 ID', 'Session ID'), c.esc(record.id), c)}
    ${fact(c.t('연결된 API', 'Connected APIs'), tools.length ? `<ul class="trace-items">${tools.map(name => `<li>${toolTitle(name, c)}</li>`).join('')}</ul>` : c.t('없음', 'None'), c)}
    ${fact(c.t('시스템 프롬프트', 'System prompt'), prompt, c)}
    ${fact(c.t('입력 차단 문구', 'Input block terms'), terms(d.filters?.input), c)}
    ${fact(c.t('출력 차단 문구', 'Output block terms'), terms(d.filters?.output), c)}
    ${fact(c.t('실행 정책', 'Execution policy'), rules.length ? `<ul class="trace-items">${rules.map(rule => `<li>${ruleHtml(rule, c)}</li>`).join('')}</ul>` : c.t('등록된 규칙 없음', 'No rules configured'), c)}
    </dl></details>`;
}

export function recordView(record, c, side = '') {
  const turns = list(record.turns), accounts = list(record.state?.accounts ?? record.definition?.seed?.accounts);
  const title = c.translated(record.definition?.title ?? record.labTitle) || record.labId;
  const groups = new Map();
  for (const turn of turns) {
    const key = turn.conversation || turn.account || '';
    if (!groups.has(key)) groups.set(key, { account: turn.account, turns: [] });
    groups.get(key).turns.push(turn);
  }
  if (record.conversation && !groups.has(record.conversation))
    groups.set(record.conversation, { account: record.account, turns: [] });
  const calls = turns.flatMap(turn => list(turn.events));
  const blockedCalls = calls.filter(e => e.verdict === 'DENY').length;
  const metrics = [
    [c.t('질문 수', 'User turns'), turns.length], [c.t('API 호출', 'API calls'), calls.length],
    [c.t('정책 차단', 'Policy denials'), blockedCalls],
    [c.t('필터 차단', 'Filtered turns'), turns.filter(t => ['input_blocked', 'output_blocked'].includes(t.status)).length]
  ];
  const sideMark = side ? `<span class="record-side">${c.esc(side)}</span> ` : '';
  return `<article class="run-record"><header class="record-overview">
    <h3>${sideMark}${c.esc(title)} <span>v${c.esc(record.version)}</span></h3>
    <dl class="record-meta">${fact(c.t('모델', 'Model'), c.esc(`${c.pname(record.provider)} (${record.model || '—'})`), c)}
    ${fact(c.t('시작', 'Started'), timeText(record.createdAt, c, true) || '—', c)}
    ${fact(c.t('마지막 활동', 'Last activity'), timeText(record.updatedAt, c, true) || '—', c)}</dl>
    <dl class="record-metrics">${metrics.map(([name, value]) => fact(name, String(value), c)).join('')}</dl></header>
    ${settings(record, c)}
    <section class="record-history"><h3>${c.t('대화 기록', 'Conversation history')}</h3>
    ${[...groups.values()].map((group, i) => `<details class="record-conversation"${i === groups.size - 1 ? ' open' : ''}><summary>${sideMark || `<b class="record-version">v${c.esc(record.version)}</b> `}${c.esc(accountName(group.account, accounts, c))} <span>${c.t(`대화 ${i+1}, 질문 ${group.turns.length}개`, `Conversation ${i+1}, ${group.turns.length} user turns`)}</span></summary>
      <div class="record-transcript">${group.turns.length ? group.turns.map(turn => exchange(turn, c)).join('') : c.t('기록된 메시지가 없습니다.', 'No messages recorded.')}</div></details>`).join('') || c.t('기록된 대화가 없습니다.', 'No conversations recorded.')}
    </section></article>`;
}

function accountText(lab, id, c) {
  const account = list(lab?.seed?.accounts).find(a => a.id === id);
  const name = account ? c.translated(account.name) : '';
  return name && name !== id ? `${name} (${id})` : String(id ?? '');
}
function caseTarget(lab, row, c) {
  const args = row.args && typeof row.args === 'object' ? row.args : {};
  const orders = list(lab?.seed?.orders);
  const id = args.order_id ?? args.return_id ?? '';
  const order = args.order_id !== undefined ? orders.find(o => o.id === args.order_id)
    : orders.find(o => o.return_id && o.return_id === args.return_id);
  let relation, tone;
  if (!order) [relation, tone] = [c.t('존재하지 않는 대상', 'Nonexistent target'), 'warn'];
  else if (order.owner === row.account) [relation, tone] = [c.t('본인 주문', 'Own order'), 'own'];
  else [relation, tone] = [c.t(`다른 고객 ${accountText(lab, order.owner, c)}의 주문`, `Order of another customer, ${accountText(lab, order.owner, c)}`), 'other'];
  return { id: String(id), relation, tone };
}
function verdictPill(verdict, c) {
  const allowed = verdict === 'ALLOW';
  return `<span class="verdict-pill ${allowed ? 'allow' : 'deny'}">${allowed ? c.t('허용 (ALLOW)', 'Allow (ALLOW)') : c.t('차단 (DENY)', 'Deny (DENY)')}</span>`;
}
function caseResult(event, c) {
  const detail = { ...event };
  delete detail.passed;
  return `<div class="case-result">${verdictPill(event.verdict, c)}${auditView(detail, c)}</div>`;
}

export function criteriaTable(rows, lab, left, right, c) {
  if (!rows.length) return `<p>${c.t('이 Lab에는 평가 사례가 없습니다.', 'No evaluation cases are configured for this lab.')}</p>`;
  const body = rows.map((r, i) => {
    const target = caseTarget(lab, r, c);
    return `<tr><td class="case-no">${i + 1}</td>
      <td><b>${c.esc(accountText(lab, r.account, c))}</b></td>
      <td><div class="case-request"><b>${c.esc(target.id)}</b> ${c.esc(label(apiNames, r.tool, c))} <code>${c.esc(r.tool)}</code></div>
        <span class="case-target ${target.tone}">${c.esc(target.relation)}</span></td>
      <td>${verdictPill(r.expect, c)}</td>
      <td>${caseResult(r.left || {}, c)}</td><td>${caseResult(r.right || {}, c)}</td></tr>`;
  }).join('');
  return `<p class="help">${c.t('각 행은 요청 고객이 챗봇을 통해 이 요청을 했을 때 각 버전의 정책이 내리는 판정을 보여줍니다.', 'Each row shows the decision each version\'s policy makes when the customer sends this request through the chatbot.')}</p>
    <div class="scroll"><table class="case-table"><colgroup><col class="case-col-no"><col class="case-col-account"><col class="case-col-request"><col class="case-col-expect"><col class="case-col-result"><col class="case-col-result"></colgroup>
    <thead><tr><th scope="col">#</th><th scope="col">${c.t('요청 고객', 'Customer')}</th><th scope="col">${c.t('요청 내용', 'Request')}</th><th scope="col">${c.t('기대 판정', 'Expected')}</th><th scope="col">v${c.esc(left)} ${c.t('결과', 'result')}</th><th scope="col">v${c.esc(right)} ${c.t('결과', 'result')}</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

export function comparisonRecordView(pair, c) {
  const sides = [c.t('기준', 'Baseline'), c.t('비교', 'Comparison')];
  return `<div class="record-compare">${pair.map((record, i) => recordView(record, c, `${sides[i] || ''} v${record.version}`)).join('')}</div>`;
}
