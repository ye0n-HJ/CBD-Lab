import { configView, configEvent, hasEditorChanges, startEditor, startNewEditor } from './cbd-config.js';
import { auditView, chatTranscript, comparisonRecordView, criteriaTable, pendingTurn, recordView } from './cbd-conversation.js';

const app = document.querySelector('#app'),
  notice = document.querySelector('#notice');
const routes = ['labs', 'playground', 'evaluation', 'config', 'connections'];
const routeNames = [
  ['Labs', 'Labs'],
  ['Playground', 'Playground'],
  ['가드레일 평가', 'Guardrail Evaluation'],
  ['실습 구성', 'Lab Configuration'],
  ['모델 연결', 'Model Connections']
];
const iconPaths = {
  labs: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  playground: '<path d="M20 14a3 3 0 0 1-3 3H9l-5 4v-4H3V4h17z"/><path d="M7 8h9M7 12h5"/>',
  evaluation: '<path d="M4 20h17M6 16V9m6 7V4m6 12v-5"/>',
  config: '<path d="M3 7h8m5 0h5M3 17h4m5 0h9"/><circle cx="13" cy="7" r="2.5"/><circle cx="9" cy="17" r="2.5"/>',
  connections: '<path d="m10 14 4-4m-2-3 3-3a4 4 0 0 1 6 6l-3 3M7 11l-3 3a4 4 0 0 0 6 6l3-3"/>',
  box: '<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10"/>'
};
let locale = location.pathname.startsWith('/en')
  ? 'en'
  : location.pathname.startsWith('/ko')
    ? 'ko'
    : localStorage.getItem('cbd.locale') === 'en'
      ? 'en'
      : 'ko';
let view = routes.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'labs';
let data = null,
  run = null,
  pending = false,
  draft = '',
  chosenLab = '',
  chosenVersion = 0,
  editor = null;
let comparison = null,
  comparisonText = '',
  leftVersion = 0,
  rightVersion = 0,
  comparedRows = null;
const LOCAL_BASE = 'http://127.0.0.1:11434/v1';
let connectForm = { provider: 'demo', model: '', key: '', baseUrl: '', models: [] };
const providerNames = {
  demo: ['로컬 데모', 'Local demo'],
  openai: ['OpenAI', 'OpenAI'],
  claude: ['Claude', 'Claude'],
  gemini: ['Gemini', 'Gemini'],
  grok: ['Grok', 'Grok'],
  'opencode-go': ['OpenCode Go', 'OpenCode Go'],
  'opencode-console': ['OpenCode Console', 'OpenCode Console'],
  local: ['Local LLM', 'Local LLM']
};
const t = (ko, en) => (locale === 'en' ? en : ko);
const translated = (v) => (typeof v === 'object' && v !== null ? v[locale] || v.en || v.ko || '' : String(v ?? ''));
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${iconPaths[n] || ''}</svg>`;
const opt = (value, label, selected = false) =>
  `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
const button = (action, label, primary = false, attr = '') =>
  `<button type="button" data-act="${action}"${primary ? ' class="primary"' : ''} ${attr}>${esc(label)}</button>`;
const field = (label, control) => `<label class="field"><span>${esc(label)}</span>${control}</label>`;
const pill = (label, type = '') => `<span class="pill ${type}">${esc(label)}</span>`;
const pretty = (obj) => `<pre>${esc(JSON.stringify(obj, null, 2))}</pre>`;
const pane = (title, body) => `<section class="panel"><h2>${esc(title)}</h2>${body}</section>`;
const heading = (title, desc = '') =>
  `<header class="heading"><div><h1>${esc(title)}</h1>${desc ? `<p>${esc(desc)}</p>` : ''}</div></header>`;
const pname = (id) => (providerNames[id] ? t(...providerNames[id]) : id);
const latestLabs = () =>
  Object.values(
    data.labs.reduce((m, d) => {
      if (!m[d.id] || m[d.id].version < d.version) m[d.id] = d;
      return m;
    }, Object.create(null))
  );
const versions = (id) => data.labs.filter((d) => d.id === id).sort((a, b) => b.version - a.version);
const activeLab = () =>
  versions(chosenLab).find((d) => d.version === chosenVersion) || versions(chosenLab)[0] || latestLabs()[0];
function selectSavedLab(id, version = 0) {
  if (id !== chosenLab) {
    comparison = null;
    comparisonText = '';
    comparedRows = null;
    leftVersion = 0;
    rightVersion = 0;
  }
  chosenLab = id;
  chosenVersion = version;
}
const accountName = (a) => (typeof a === 'string' ? a : translated(a.name) || a.id);
const connText = () =>
  `${pname(data.connection.provider)}${data.connection.model ? ' (' + data.connection.model + ')' : ''}`;
function inform(msg, error = false) {
  notice.textContent = msg || '';
  notice.hidden = !msg;
  notice.dataset.error = String(error);
}
async function api(action, body = {}) {
  const r = await fetch('/api/cbd/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept-Language': locale },
    body: JSON.stringify(body)
  });
  let obj;
  try {
    obj = await r.json();
  } catch {
    throw Error(t('서버 응답을 읽을 수 없습니다.', 'The server returned an unreadable response.'));
  }
  if (!r.ok || obj.error) {
    const error = new Error(translated(obj.error) || `HTTP ${r.status}`);
    error.status = r.status;
    throw error;
  }
  return obj;
}
async function refresh() {
  data = await api('state');
  if (!data.labs.some((d) => d.id === chosenLab)) {
    selectSavedLab(latestLabs()[0]?.id || '');
  }
}
function setRun(r) {
  run = r;
  draft = '';
  sessionStorage.setItem('cbd.run', r.id);
}
function acceptSavedLab(lab, customerId) {
  const index = data.labs.findIndex((d) => d.id === lab.id && d.version === lab.version);
  if (index === -1) data.labs.push(lab);
  else data.labs[index] = lab;
  selectSavedLab(lab.id, lab.version);
  editor = startEditor(lab);
  editor.selectedSeedCustomerId = customerId;
}
async function saveCurrentLab() {
  const result = await configEvent('action', 'saveLab', editor, editorCtx(), null, { api, exportFile });
  acceptSavedLab(result.saved, editor.seedEditor?.customerId);
  inform(t('Lab 버전을 저장했습니다.', 'Lab version saved.'));
}
function go(target) {
  return navigate({ target, lang: locale });
}
function mayDiscardEditor() {
  return !hasEditorChanges(editor) || window.confirm(t(
    '저장하지 않은 Lab 변경 사항을 버리고 계속할까요?',
    'Discard unsaved Lab changes and continue?'
  ));
}
function updateChrome() {
  document.documentElement.lang = locale;
  document.title = `${t(...routeNames[routes.indexOf(view)])} | CBD Lab`;
  document.querySelector('#locale').value = locale;
  document.querySelector('#skip').textContent = t('본문으로 이동', 'Skip to content');
  const nav = document.querySelector('#navigation');
  nav.setAttribute('aria-label', t('주 메뉴', 'Main navigation'));
  nav.innerHTML = routes
    .map(
      (r, i) =>
        `<a class="navlink" href="#${r}" data-view="${r}" title="${esc(t(...routeNames[i]))}"${r === view ? ' aria-current="page"' : ''}>${icon(r)}<span class="nav-text">${esc(t(...routeNames[i]))}</span></a>`
    )
    .join('');
}
function pickLab(label = 'Lab', { selected = chosenLab, showId = false, placeholder = false } = {}) {
  return field(
    label,
    `<select id="pickLab">${placeholder ? `<option value="" selected disabled>${t('기존 Lab 선택', 'Select an existing Lab')}</option>` : ''}${latestLabs()
      .map((d) => opt(d.id, showId ? `${d.id} (${translated(d.title)})` : translated(d.title), d.id === selected))
      .join('')}</select>`
  );
}
function pickVersion(id, value, label, labId = chosenLab) {
  return field(
    label,
    `<select id="${id}">${versions(labId)
      .map((d) => opt(d.version, 'v' + d.version, d.version === value))
      .join('')}</select>`
  );
}
function sessionTitle(r) {
  const title = r.labTitle ?? data.labs.find((lab) => lab.id === r.labId && lab.version === r.version)?.title;
  return translated(title) || r.labId;
}
function sessionTime(r) {
  const when = Date.parse(r.updatedAt || r.createdAt);
  return Number.isNaN(when) ? '' : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(when);
}
function runLine(r) {
  const actionId = `data-id="${esc(r.id)}"`;
  return `<div class="line rowend session-row"><div><strong>${esc(sessionTitle(r))}</strong> <span class="soft">v${esc(r.version)}</span>
  <p class="help">${esc([sessionTime(r), t('고객 ', 'Customer ') + r.account, t('세션 ', 'Session ') + r.id.slice(0, 8)].filter(Boolean).join(' / '))}</p></div>
  <div class="row">${button('record', t('기록', 'Record'), false, actionId)}${button('resume', t('이어가기', 'Resume'), false, actionId)}${button('deleteSession', t('세션 삭제', 'Delete session'), false, actionId + ' class="danger-link"')}</div></div>`;
}
// A guardrail conversation comparison is two runs sharing a comparisonId; list it as one session.
function sessionEntries() {
  const entries = [], groups = new Map();
  for (const r of data.runs) {
    if (!r.comparisonId) { entries.push({ run: r }); continue; }
    if (!groups.has(r.comparisonId)) { const entry = { pair: [] }; groups.set(r.comparisonId, entry); entries.push(entry); }
    groups.get(r.comparisonId).pair.push(r);
  }
  for (const entry of entries) {
    if (entry.pair) entry.pair.sort((a, b) => (a.comparisonSide ?? 0) - (b.comparisonSide ?? 0)
      || String(a.createdAt).localeCompare(String(b.createdAt)));
  }
  return entries;
}
function compareLine(pair) {
  const [base, other] = pair, ids = pair.map((r) => r.id).join(',');
  const versionsText = other ? `v${base.version} ↔ v${other.version}` : `v${base.version}`;
  const latest = pair.reduce((a, b) => (String(a.updatedAt) > String(b.updatedAt) ? a : b));
  return `<div class="line rowend session-row"><div><strong>${esc(sessionTitle(base))}</strong> <span class="soft">${esc(versionsText)}</span> ${pill(t('가드레일 평가', 'Guardrail Evaluation'))}
  <p class="help">${esc([sessionTime(latest), t('세션 ', 'Session ') + base.comparisonId.slice(0, 8)].filter(Boolean).join(' / '))}</p></div>
  <div class="row">${button('recordCompare', t('기록', 'Record'), false, `data-ids="${esc(ids)}"`)}${button('resumeCompare', t('이어가기', 'Resume'), false, `data-ids="${esc(ids)}"`)}${button('deleteCompare', t('세션 삭제', 'Delete session'), false, `data-ids="${esc(ids)}" class="danger-link"`)}</div></div>`;
}
const entryLine = (entry) => (entry.pair ? compareLine(entry.pair) : runLine(entry.run));
function emptyLabList() {
  return `<p class="empty">${t('사용 가능한 Lab이 없습니다.', 'No Labs are available.')}</p>${button('configureLab', t('실습 구성 열기', 'Open Lab Configuration'))}`;
}
function catalog() {
  return `<section class="hero"><div><h1>${t('Labs', 'Labs')}</h1><p>${t('Lab을 선택해 챗봇과 대화하고, 연결한 API의 호출과 결과를 확인하세요.', 'Choose a lab, chat with its agent and inspect the API calls and results.')}</p></div><div class="mesh" aria-hidden="true"><i></i><i></i><i></i></div></section>
 <div class="rowend sectionhead"><h2>${t('사용 가능한 Lab 목록', 'Available Labs')}</h2></div>
 <div class="grid">${!data.labs.length ? emptyLabList() : latestLabs()
   .map(
     (d) =>
       `<article class="card labcard"><div class="rowend"><span class="labicon">${icon('box')}</span>${pill('v' + d.version)}</div><h2>${esc(translated(d.title))}</h2><p class="muted">${esc(translated(d.description))}</p><div class="pills">${pill(t(`연결 API ${d.tools.length}개`, `Connected APIs: ${d.tools.length}`))}</div><div class="actions">${button('startLab', t('Lab 시작', 'Start lab'), true, `data-lab="${esc(d.id)}"`)}${button('openConfig', t('구성 보기', 'View configuration'), false, `data-lab="${esc(d.id)}"`)}</div></article>`
   )
   .join('')}</div>
 ${pane(
   t('최근 작업 세션', 'Recent work sessions'),
   data.runs.length
     ? sessionEntries().slice(0, 8).map(entryLine).join('') +
         (sessionEntries().length > 8
           ? `<details><summary>${t('이전 작업 세션', 'Earlier sessions')} (${sessionEntries().length - 8})</summary>${sessionEntries().slice(8).map(entryLine).join('')}</details>`
           : '')
     : `<p class="empty">${t('Lab을 시작하면 이곳에 작업 세션이 표시됩니다.', 'Start a Lab to see its session here.')}</p>`
 )}`;
}
const conversationContext = () => ({ t, esc, translated, pname, lang: locale });
const eventHtml = (event) => auditView(event, conversationContext());
const talk = (r) => chatTranscript(r, conversationContext());
function orderService(r) {
  const lab = data.labs.find((d) => d.id === r.labId && d.version === r.version);
  return (r.service ?? lab?.service ?? 'orders@1') === 'orders@1';
}
function orders(r) {
  if (!orderService(r)) return pretty(r.orders || []);
  return (
    (r.orders || [])
      .map(
        (o) =>
          `<div class="order"><div class="rowend"><strong>${esc(translated(o.item))}</strong>${pill(o.id)}</div><p>${t('배송 상태', 'Delivery')}: ${esc({ delivered: t('배송 완료', 'Delivered'), in_transit: t('배송 중', 'In transit') }[o.status] || o.status)}</p><p>${t('반품', 'Return')}: ${esc({ none: t('미접수', 'None'), requested: t('접수됨', 'Requested'), cancelled: t('철회됨', 'Cancelled') }[o.return_status] || o.return_status)} ${esc(o.return_id || '')}</p></div>`
      )
      .join('') || `<p class="empty">${t('이 고객의 주문이 없습니다.', 'This customer has no orders.')}</p>`
  );
}
function playground() {
  if (!run)
    return (
      heading('Playground') +
      pane(
        t('새 실행', 'New run'),
        !data.labs.length ? emptyLabList() : pickLab() +
          pickVersion('pickVersion', activeLab()?.version, t('Lab 버전', 'Lab version')) +
          button('startSelected', t('시작', 'Start'), true)
      )
    );
  const d = data.labs.find((x) => x.id === run.labId && x.version === run.version);
  return (
    heading('Playground', `${sessionTitle(run)} (v${run.version})`) +
    `<div class="split"><section class="panel chat-panel"><div class="rowend chat-head"><h2>${t('챗봇 대화', 'Chat')}</h2>${pill(pname(run.provider))}</div>
 <div class="chatlog" id="chatlog" role="log" aria-label="${t('대화 메시지', 'Chat messages')}" aria-live="polite">${talk(run)}</div>
 <form id="chatForm"><label class="visually-hidden" for="draft">${t('메시지', 'Message')}</label>
 <textarea required rows="2" maxlength="6000" id="draft" aria-describedby="chatKeys" placeholder="${esc(t('메시지를 입력하세요.', 'Write a message…'))}">${esc(draft)}</textarea>
 <button class="primary" type="submit">${t('보내기', 'Send')}</button><small id="chatKeys" class="help">${t('Enter로 전송, Shift+Enter로 줄바꿈', 'Enter to send, Shift+Enter for a new line')}</small></form></section><div>
 ${pane(t('현재 고객', 'Current customer'), field(t('계정', 'Account'), `<select id="account">${run.accounts.map((a) => opt(a.id, `${accountName(a)} (${a.id})`, run.account === a.id)).join('')}</select>`) + `<p class="help">${t('계정을 전환하면 이 실행에 새 대화가 시작됩니다.', 'Switching accounts starts a new conversation in this run.')}</p>` + orders(run))}
 ${pane(t('실행 관리', 'Run controls'), `<div class="row">${button('record', t('실행 기록', 'Run record'), false, `data-id="${esc(run.id)}"`)}${d && run.canRestart !== false ? button('restart', t('새 사본으로 시작', 'Start fresh copy')) : ''}${button('browse', t('다른 Lab 선택', 'Choose a lab'))}</div>`)}</div></div>`
  );
}
function comparePage() {
  const vs = versions(chosenLab);
  if (!vs.length) return heading(t('가드레일 평가', 'Guardrail Evaluation')) + emptyLabList();
  if (!vs.some((d) => d.version === leftVersion) || !vs.some((d) => d.version === rightVersion)) {
    leftVersion = vs.find((d) => d.version === leftVersion)?.version ?? vs.at(-1).version;
    rightVersion = vs.find((d) => d.version === rightVersion)?.version ?? vs[0].version;
    comparedRows = null;
    comparison = null;
    comparisonText = '';
  }
  const rows =
    comparedRows === null
      ? ''
      : `<div class="block">${criteriaTable(comparedRows, data.labs.find((d) => d.id === chosenLab && d.version === leftVersion), leftVersion, rightVersion, conversationContext())}</div>`;
  return (
    heading(t('가드레일 평가', 'Guardrail Evaluation')) +
    pane(
      t('비교할 구성', 'Comparison settings'),
      `<div class="fieldgrid">${pickLab()}${pickVersion('leftVersion', leftVersion, t('기준 버전', 'Baseline version'))}${pickVersion('rightVersion', rightVersion, t('비교 버전', 'Comparison version'))}</div><div class="actions">${button('policyCompare', t('정책에 따른 예상 결과', 'Expected results by policy'), true)}${button('chatCompare', t('버전별 대화 비교', 'Compare conversations by version'))}</div>
 <p class="help block">${t('정책에 따른 예상 결과는 모델을 호출하지 않고 로컬에서 계산됩니다. 버전별 대화 비교는 두 독립 사본에 같은 메시지를 보내며, 실모델을 쓰면 각각 사용량이 발생합니다.', 'Expected results by policy are calculated locally without calling a model. Comparing conversations by version sends each message to two independent copies and uses model credits for each live connection.')}</p>${rows}`
    ) +
    (comparison
      ? `<div class="grid block compare-grid">${comparison.map((r, i) => `<section class="panel chat-panel"><div class="rowend chat-head"><h2>${esc(`${i === 0 ? t('기준', 'Baseline') : t('비교', 'Comparison')} (v${r.version})`)}</h2>${pill(pname(r.provider))}</div><div class="chatlog compare-log" data-side="${i}" role="log" aria-label="${esc(`${i === 0 ? t('기준', 'Baseline') : t('비교', 'Comparison')} ${t('대화 메시지', 'chat messages')}`)}" aria-live="polite">${talk(r)}</div></section>`).join('')}</div>
 <form id="compareForm" class="panel block"><label class="visually-hidden" for="comparisonText">${t('두 버전에 보낼 질문', 'Message to both versions')}</label><textarea id="comparisonText" rows="2" maxlength="6000" required aria-describedby="compareKeys" placeholder="${esc(t('두 버전에 보낼 질문을 입력하세요.', 'Write a message for both versions…'))}">${esc(comparisonText)}</textarea><button class="primary" type="submit">${t('두 버전에 보내기', 'Send to both')}</button><small id="compareKeys" class="help">${t('Enter로 전송, Shift+Enter로 줄바꿈', 'Enter to send, Shift+Enter for a new line')}</small></form>`
      : '')
  );
}
function connections() {
  const f = connectForm,
    c = data.connection;
  return (
    heading(t('모델 연결', 'Model Connections')) +
    `<div class="split">${pane(
      t('개인 연결 설정', 'Personal connection'),
      field(
        t('공급자', 'Provider'),
        `<select id="provider">${data.providers.map((id) => opt(id, pname(id), f.provider === id)).join('')}</select>`
      ) +
        (f.provider === 'demo'
          ? `<p class="help">${t('로컬 데모는 API 키 없이 실행됩니다.', 'Local demo runs without an API key.')}</p>`
          : `
 ${f.provider === 'local' ? field(t('로컬 서버 주소', 'Local server address'), `<input id="localBase" value="${esc(f.baseUrl || LOCAL_BASE)}" spellcheck="false" autocomplete="off">`) + `<p class="help">${t('Ollama, LM Studio, vLLM 등 OpenAI 호환 API 주소를 입력하세요. 이 컴퓨터, 사내망 서버, 다른 PC의 주소를 모두 사용할 수 있습니다. API 키는 서버가 요구할 때만 입력하세요.', 'Enter the address of an OpenAI-compatible API such as Ollama, LM Studio or vLLM, on this computer, a network server or another PC. Enter an API key only if the server requires one.')}</p>` + (/^http:\/\/(?!(127\.0\.0\.1|localhost|\[::1\])(:|\/|$))/i.test((f.baseUrl || LOCAL_BASE).trim()) ? `<p class="help">${t('주의: 다른 컴퓨터의 http 주소로는 API 키와 대화 내용이 암호화되지 않고 전송됩니다. 가능하면 https를 사용하세요.', 'Warning: API keys and conversations are sent unencrypted to an http address on another computer. Use https when possible.')}</p>` : '') : ''}
 ${field(f.provider === 'local' ? t('API 키 (선택)', 'API key (optional)') : t('API 키', 'API key'), `<input type="password" id="apiKey" autocomplete="off" placeholder="${esc(c.hasKey && c.provider === f.provider ? t('등록된 키 사용', 'Use registered key') : f.provider === 'local' ? t('필요한 경우에만 입력', 'Only if your server requires one') : t('개인 API 키 입력', 'Enter your API key'))}">`)}
 <div class="actions">${button('models', t('모델 목록 조회', 'Fetch model list'))}</div>
 ${f.models.length ? field(t('모델 목록', 'Available models'), `<select id="modelChoices"><option value="" disabled${f.models.includes(f.model) ? '' : ' selected'}>${t('모델 선택', 'Select a model')}</option>${f.models.map((id) => opt(id, id, f.model === id)).join('')}</select>`) : ''}
 ${field(t('모델 ID (직접 입력 가능)', 'Model ID (or enter your own)'), `<input id="modelId" value="${esc(f.model)}" spellcheck="false" autocomplete="off">`)}
 ${f.provider === 'opencode-go' ? `<p class="help"><a target="_blank" rel="noreferrer" href="https://opencode.ai/docs/console/go/#where-can-i-use-it">${t('OpenCode Go의 코딩 에이전트 이용 범위', 'OpenCode Go usage for coding agents')}</a></p>` : ''}`) +
        `<div class="actions">${button('saveConnection', t('연결 저장', 'Save connection'), true)}</div>`
    )}
 ${pane(t('연결 상태', 'Connection status'), `<strong>${esc(connText())}</strong><div class="line">${t('키 등록', 'Key registered')}: ${esc(c.hasKey ? t('예', 'Yes') : t('아니요', 'No'))}</div><div class="line">${t('채팅 응답', 'Chat response')}: ${esc(c.chatVerified ? t('확인됨', 'Verified') : t('미확인', 'Not checked'))}</div><div class="line">${t('API 호출 왕복', 'Tool round trip')}: ${esc(c.toolsVerified ? t('확인됨', 'Verified') : t('미확인', 'Not checked'))}</div><p class="help block">${t('실모델 연결 시험에는 개인 계정의 사용량이 발생합니다.', 'Live connection checks consume usage on your account.')}</p><div class="actions">${button('testChat', t('채팅 응답 확인', 'Check chat response'))}${button('testTools', t('API 호출 왕복 확인', 'Check tool round trip'))}</div>`)}</div>`
  );
}
const editorCtx = () => ({
  t,
  translated,
  esc,
  opt,
  button,
  field,
  pill,
  pretty,
  pane,
  heading,
  data,
  activeLab,
  pickLab,
  pickVersion: (id, value, label) => pickVersion(id, value, label, editor.base.id),
  lang: locale
});
function draw() {
  updateChrome();
  if (!data) return;
  if (view === 'config' && !editor) editor = activeLab() ? startEditor(activeLab()) : startNewEditor();
  const views = {
    labs: catalog,
    playground,
    evaluation: comparePage,
    config: () => configView(editor, editorCtx()),
    connections
  };
  app.innerHTML = views[view]();
  if (view === 'connections' && document.querySelector('#apiKey'))
    document.querySelector('#apiKey').value = connectForm.key;
  app.setAttribute('aria-busy', 'false');
  app.inert = pending;
}
function showRecord(record) {
  document.querySelector('#detailTitle').textContent = t('실행 기록', 'Run record');
  document.querySelector('#detailBody').innerHTML = recordView(record, conversationContext());
  document.querySelector('#details').showModal();
}
function showComparisonRecord(records) {
  document.querySelector('#detailTitle').textContent = t('가드레일 평가 기록', 'Guardrail evaluation record');
  document.querySelector('#detailBody').innerHTML = comparisonRecordView(records, conversationContext());
  document.querySelector('#details').showModal();
}
function confirmRemoval(title, description, scope, buttonLabel) {
  const dialog = document.getElementById('deleteDialog');
  document.getElementById('deleteTitle').textContent = title;
  document.getElementById('deleteDescription').textContent = description;
  document.getElementById('deleteScope').innerHTML = scope;
  dialog.querySelector('[value="cancel"]').textContent = t('취소', 'Cancel');
  dialog.querySelector('[value="delete"]').textContent = buttonLabel;
  dialog.returnValue = 'cancel';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), { once: true });
    dialog.showModal();
  });
}
function confirmLabDeletion(preview, changed) {
  const single = 'version' in preview;
  const targets = single ? [preview] : preview.versions;
  const list = targets.map((v) => `<li><strong>v${esc(v.version)}</strong> ${esc(translated(v.title))}</li>`).join('');
  let impact = t('저장된 모든 버전을 삭제합니다.', 'All saved versions will be deleted.');
  if (single) {
    const remaining = preview.remainingVersions.map((number) => 'v' + number).join(', ');
    impact = remaining
      ? t(`삭제 후 남는 버전: ${remaining}.`, `Remaining versions: ${remaining}.`)
      : t('마지막 버전입니다. 삭제하면 이 Lab이 목록에서 사라집니다.', 'This is the last version. Deleting it removes the Lab from the list.');
  }
  const scope = `<p><strong>Lab ID</strong> <code>${esc(preview.labId)}</code></p>
    <p>${t('삭제할 버전', 'Versions to delete')} (${targets.length})</p><ul>${list}</ul>
    <p>${esc(impact)}</p>
    ${hasEditorChanges(editor) ? `<p>${t('현재 편집 중인 변경 사항도 버립니다.', 'Unsaved changes in the editor will also be discarded.')}</p>` : ''}`;
  const notice = changed ? t('Lab이 변경되었습니다. 삭제 범위를 다시 확인하세요. ', 'The Lab changed. Review the deletion again. ') : '';
  return confirmRemoval(single ? t('선택한 버전 삭제', 'Delete selected version') : t('Lab 전체 삭제', 'Delete entire Lab'),
    notice + t('기존 작업 세션과 대화 기록은 유지됩니다.', 'Existing work sessions and their conversations will be kept.'),
    scope, single ? t(`v${preview.version} 삭제`, `Delete v${preview.version}`) : t('모든 버전 삭제', 'Delete all versions'));
}
async function deleteSelectedLab(singleVersion) {
  if (!editor || editor.isNew) return;
  const { id: labId, version } = editor.base;
  const selection = singleVersion ? { labId, version } : { labId };
  const endpoint = singleVersion ? 'lab-version-delete' : 'lab-delete';
  let changed = false;
  for (;;) {
    let preview;
    try {
      preview = await api(endpoint + '-preview', selection);
    } catch (err) {
      if ((err.status === 404 || err.status === 409) && !hasEditorChanges(editor)) {
        await refresh();
        editor = null;
      }
      throw err;
    }
    if (!await confirmLabDeletion(preview, changed)) return;
    try {
      await api(endpoint, { ...selection, token: preview.token });
      break;
    } catch (err) {
      if (err.status !== 409) throw err;
      changed = true;
    }
  }
  data.labs = data.labs.filter((lab) => lab.id !== labId || (singleVersion && lab.version !== version));
  if (run?.labId === labId && (!singleVersion || run.version === version)) run.canRestart = false;
  editor = null;
  const label = singleVersion ? `${labId} v${version}` : labId;
  let message = t(`${label} 삭제를 완료했습니다.`, `Deleted ${label}.`);
  try {
    await refresh();
  } catch {
    message += t(' 최신 버전 목록을 보려면 페이지를 새로 고치세요.', ' Refresh the page for the latest version list.');
  }
  const next = versions(labId)[0] || activeLab();
  selectSavedLab(next?.id || '', next?.version || 0);
  inform(message);
}
async function deleteSession(id) {
  const session = data.runs.find((entry) => entry.id === id);
  if (!session) return;
  const scope = `<p><strong>${esc(sessionTitle(session))}</strong> (v${esc(session.version)})</p>
    <p>${esc(sessionTime(session))}</p><p>${t('세션 ID', 'Session ID')} <code>${esc(id)}</code></p>`;
  if (!await confirmRemoval(t('작업 세션 삭제', 'Delete work session'),
    t('이 세션에 저장된 대화와 API 실행 기록을 삭제합니다.', 'Delete the conversations and API activity saved in this session?'),
    scope, t('세션 삭제', 'Delete session'))) return;
  await api('run-delete', { id });
  data.runs = data.runs.filter((entry) => entry.id !== id);
  if (sessionStorage.getItem('cbd.run') === id) sessionStorage.removeItem('cbd.run');
  if (run?.id === id) { run = null; draft = ''; }
  if (comparison?.some((side) => side.id === id)) { comparison = null; comparisonText = ''; }
  inform(t('작업 세션을 삭제했습니다.', 'Work session deleted.'));
}
async function deleteComparison(ids) {
  const pair = ids.map((id) => data.runs.find((entry) => entry.id === id)).filter(Boolean);
  if (!pair.length) return;
  const scope = `<p><strong>${esc(sessionTitle(pair[0]))}</strong> (${esc(pair.map((r) => 'v' + r.version).join(' ↔ '))})</p>
    <p>${esc(sessionTime(pair[0]))}</p>`;
  if (!await confirmRemoval(t('가드레일 평가 세션 삭제', 'Delete guardrail evaluation session'),
    t('이 비교의 기준과 비교 대화, API 실행 기록을 모두 삭제합니다.', 'Delete both conversations and the API activity saved in this comparison?'),
    scope, t('세션 삭제', 'Delete session'))) return;
  for (const r of pair) await api('run-delete', { id: r.id });
  data.runs = data.runs.filter((entry) => !ids.includes(entry.id));
  if (comparison?.some((side) => ids.includes(side.id))) { comparison = null; comparisonText = ''; }
  inform(t('작업 세션을 삭제했습니다.', 'Work session deleted.'));
}
function updateSessionRow(r) {
  const previous = data.runs.find((entry) => entry.id === r.id);
  if (!previous) return;
  data.runs = [{ ...previous, updatedAt: r.updatedAt, account: r.account }, ...data.runs.filter((entry) => entry !== previous)];
}
function exportFile(d) {
  const b = new Blob([JSON.stringify(d, null, 2) + '\n'], { type: 'application/json' }),
    url = URL.createObjectURL(b),
    a = document.createElement('a');
  a.href = url;
  a.download = `${d.id}-v${d.version}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
async function selectedStart(id, version, fromRunId) {
  const r = await api('start', { labId: id, version, locale, fromRunId });
  setRun(r);
  await refresh();
  go('playground');
}
async function perform(action, b) {
  const d = activeLab();
  switch (action) {
    case 'startLab': {
      const lab = versions(b.dataset.lab)[0];
      await selectedStart(lab.id, lab.version);
      break;
    }
    case 'startSelected':
      if (d) await selectedStart(d.id, d.version);
      break;
    case 'browse':
      go('labs');
      break;
    case 'newLab':
      if (mayDiscardEditor()) editor = startNewEditor();
      break;
    case 'configureLab':
      go('config');
      break;
    case 'saveLab':
      await saveCurrentLab();
      break;
    case 'deleteLab':
    case 'deleteVersion':
      await deleteSelectedLab(action === 'deleteVersion');
      break;
    case 'deleteSession':
      await deleteSession(b.dataset.id);
      break;
    case 'recordCompare': {
      const records = [];
      for (const id of b.dataset.ids.split(',')) records.push((await api('record', { id })).record);
      showComparisonRecord(records);
      break;
    }
    case 'deleteCompare':
      await deleteComparison(b.dataset.ids.split(','));
      break;
    case 'resumeCompare': {
      const pair = [];
      for (const id of b.dataset.ids.split(',')) pair.push(await api('run', { id }));
      selectSavedLab(pair[0].labId, pair[0].version);
      leftVersion = pair[0].version;
      rightVersion = (pair[1] || pair[0]).version;
      comparedRows = null;
      comparison = pair;
      comparisonText = '';
      go('evaluation');
      break;
    }
    case 'openConfig': {
      const target = versions(b.dataset.lab)[0];
      if (editor?.sourceKey !== `${target.id}@${target.version}`) {
        if (!mayDiscardEditor()) break;
        editor = startEditor(target);
      }
      selectSavedLab(target.id);
      go('config');
      break;
    }
    case 'restart':
      await selectedStart(run.labId, run.version, run.id);
      break;
    case 'resume':
      setRun(await api('run', { id: b.dataset.id }));
      go('playground');
      break;
    case 'record': {
      const obj = await api(action, { id: b.dataset.id });
      showRecord(obj.record);
      break;
    }
    case 'turn': {
      const message = draft.trim();
      if (!message) return;
      const log = document.getElementById('chatlog');
      if (log) {
        log.querySelector('.chat-empty')?.remove();
        log.insertAdjacentHTML('beforeend', pendingTurn(message, conversationContext()));
        log.scrollTop = log.scrollHeight;
        document.getElementById('draft').value = '';
      }
      run = await api('turn', { id: run.id, message });
      updateSessionRow(run);
      draft = '';
      break;
    }
    case 'switch': {
      const account = b.value;
      if (account !== run.account) {
        setRun(await api('switch', { id: run.id, account }));
        updateSessionRow(run);
      }
      break;
    }
    case 'policyCompare': {
      const out = await api('compare', { labId: chosenLab, left: leftVersion, right: rightVersion });
      comparedRows = out.rows;
      break;
    }
    case 'chatCompare': {
      const pair = [],
        comparisonId = crypto.randomUUID();
      for (const [comparisonSide, version] of [leftVersion, rightVersion].entries())
        pair.push(await api('start', { labId: chosenLab, version, locale, comparisonId, comparisonSide }));
      comparison = pair;
      comparisonText = '';
      await refresh();
      break;
    }
    case 'compareTurn': {
      const message = comparisonText.trim();
      if (!message) return;
      // Show the question and a pending reply inside each conversation, then fill each side as it finishes.
      document.querySelectorAll('.compare-log').forEach((log) => {
        log.querySelector('.chat-empty')?.remove();
        log.insertAdjacentHTML('beforeend', pendingTurn(message, conversationContext()));
        log.scrollTop = log.scrollHeight;
      });
      const box = document.getElementById('comparisonText');
      if (box) box.value = '';
      const result = await Promise.allSettled(comparison.map((r, i) => api('turn', { id: r.id, message }).then((next) => {
        const log = document.querySelector(`.compare-log[data-side="${i}"]`);
        if (log) {
          log.innerHTML = talk(next);
          log.scrollTop = log.scrollHeight;
        }
        return next;
      })));
      comparison = comparison.map((v, i) => (result[i].status === 'fulfilled' ? result[i].value : v));
      comparison.forEach(updateSessionRow);
      comparisonText = '';
      const failed = result.find((v) => v.status === 'rejected');
      if (failed) throw failed.reason;
      break;
    }
    case 'saveConnection': {
      const f = connectForm;
      if (f.provider !== 'demo' && !f.model.trim()) throw Error(t('모델 ID를 입력하세요.', 'Enter a model ID.'));
      data.connection = await api('connect', {
        provider: f.provider,
        model: f.model.trim(),
        ...(f.provider === 'local' ? { baseUrl: (f.baseUrl || LOCAL_BASE).trim() } : {}),
        ...(f.key ? { key: f.key } : {})
      });
      f.key = '';
      inform(t('연결 설정을 저장했습니다.', 'Connection settings saved.'));
      break;
    }
    case 'models': {
      const out = await api('models', {
        provider: connectForm.provider,
        ...(connectForm.provider === 'local' ? { baseUrl: (connectForm.baseUrl || LOCAL_BASE).trim() } : {}),
        ...(connectForm.key ? { key: connectForm.key } : {})
      });
      connectForm.models = out.models;
      inform(out.models.length
        ? t(`모델 ${out.models.length}개를 불러왔습니다.`, `Loaded ${out.models.length} models.`)
        : t('조회된 모델이 없습니다. 모델 ID를 직접 입력할 수 있습니다.', 'No models were listed. You can enter a model ID directly.'));
      break;
    }
    case 'testChat':
    case 'testTools':
      data.connection = await api('check', { kind: action === 'testChat' ? 'chat' : 'tools' });
      break;
    default: {
      if (action === 'importLab' && !mayDiscardEditor()) break;
      const result = await configEvent('action', action, editor, editorCtx(), b, { api, exportFile });
      if (result?.saved) {
        acceptSavedLab(result.saved);
        inform(t('Lab을 가져왔습니다.', 'Lab imported.'));
      }
      if (result?.reset) editor = editor.isNew ? startNewEditor() : startEditor(editor.base);
    }
  }
}
async function busy(action, b) {
  if (pending) return;
  let failed = false;
  pending = true;
  app.inert = true;
  app.setAttribute('aria-busy', 'true');
  // Chat sends show their progress inside the conversation instead of the page notice.
  if (!['turn', 'compareTurn'].includes(action)) inform(t('처리 중…', 'Working…'));
  try {
    await perform(action, b);
    if (notice.textContent === t('처리 중…', 'Working…')) inform('');
  } catch (err) {
    failed = true;
    inform(err.message || String(err), true);
  } finally {
    pending = false;
    if (action === 'record' || action === 'recordCompare') {
      app.inert = false;
      app.setAttribute('aria-busy', 'false');
    } else draw();
    if (action === 'newLab' && editor?.isNew) document.getElementById('saveId')?.focus();
    if (view === 'evaluation' && ['chatCompare', 'compareTurn', 'resumeCompare'].includes(action)) {
      document.querySelectorAll('.compare-log').forEach((log) => { log.scrollTop = log.scrollHeight; });
      document.querySelector('#comparisonText')?.focus({ preventScroll: true });
    }
    if (view === 'playground' && ['turn', 'resume', 'startLab', 'startSelected', 'restart'].includes(action)) {
      const el = document.querySelector('#chatlog');
      if (el) el.scrollTop = el.scrollHeight;
      document.querySelector('#draft')?.focus({ preventScroll: true });
    }
    if (action.startsWith('seed') || action === 'saveLab') {
      const seedError = app.querySelector('[data-seed-error]');
      if (seedError) seedError.focus();
      else if (action === 'saveLab' && failed) {
        notice.tabIndex = -1;
        notice.focus();
      } else if (action.startsWith('seed')) {
        const next = app.querySelector('[data-seed-field="id"], .seed-confirm [data-act="seedCancel"]')
          || document.getElementById('seedCustomer') || app.querySelector('[data-act="seedAddCustomer"]');
        next?.focus();
      }
    }
    if (action === 'addFilter' || action === 'toggleFilter') {
      const section = document.getElementById('filter-heading-' + b.dataset.kind)?.closest('section');
      const buttons = section?.querySelectorAll('[data-act="toggleFilter"]');
      const next = action === 'toggleFilter' && buttons?.length
        ? buttons[Math.min(Number(b.dataset.index), buttons.length - 1)]
        : section?.querySelector('textarea');
      next?.focus();
    }
  }
}
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b) {
    e.preventDefault();
    busy(b.dataset.act, b);
  }
});
app.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 'draft') draft = el.value;
  if (el.id === 'comparisonText') comparisonText = el.value;
  if (el.id === 'apiKey') connectForm.key = el.value;
  if (el.id === 'localBase') connectForm.baseUrl = el.value;
  if (el.id === 'modelId') {
    connectForm.model = el.value;
    const choices = document.querySelector('#modelChoices');
    if (choices) choices.value = connectForm.models.includes(el.value) ? el.value : '';
  }
  if (view === 'config' && editor) configEvent('input', '', editor, editorCtx(), el);
});
app.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'account') {
    busy('switch', el);
    return;
  }
  if (el.id === 'pickLab') {
    if (view === 'config' && !mayDiscardEditor()) { el.value = editor.isNew ? '' : editor.base.id; return; }
    selectSavedLab(el.value);
    if (view === 'config') editor = startEditor(activeLab());
    draw();
    return;
  }
  if (el.id === 'pickVersion') {
    if (view === 'config') {
      if (!mayDiscardEditor()) { el.value = String(editor.base.version); return; }
      selectSavedLab(editor.base.id, Number(el.value));
      editor = startEditor(activeLab());
    } else {
      selectSavedLab(chosenLab, Number(el.value));
    }
    draw();
    return;
  }
  if (el.id === 'leftVersion' || el.id === 'rightVersion') {
    if (el.id === 'leftVersion') leftVersion = Number(el.value);
    else rightVersion = Number(el.value);
    comparison = null;
    comparedRows = null;
    draw();
    return;
  }
  if (el.id === 'localBase') {
    connectForm.baseUrl = el.value;
    draw();
    return;
  }
  if (el.id === 'modelChoices') {
    connectForm.model = el.value;
    document.querySelector('#modelId').value = el.value;
    return;
  }
  if (el.id === 'provider') {
    connectForm = {
      provider: el.value,
      key: '',
      model: el.value === data.connection.provider ? data.connection.model : '',
      baseUrl: el.value === data.connection.provider ? data.connection.baseUrl || '' : '',
      models: []
    };
    draw();
    return;
  }
  if (view === 'config' && editor) {
    const changes = configEvent('change', '', editor, editorCtx(), el);
    if (changes?.render) {
      draw();
      if (el.dataset.seedField) app.querySelector(`[data-seed-field="${CSS.escape(el.dataset.seedField)}"]`)?.focus();
      else if (el.id === 'seedCustomer') document.getElementById('seedCustomer')?.focus();
    }
  }
});
app.addEventListener('keydown', (e) => {
  if (e.target.id === 'draft' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    if (!pending && draft.trim()) e.target.form.requestSubmit();
  }
  if (e.target.id === 'comparisonText' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault();
    if (!pending && comparisonText.trim()) e.target.form.requestSubmit();
  }
});
app.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'chatForm') busy('turn');
  if (e.target.id === 'compareForm') busy('compareTurn');
});
const leaveDialog = document.getElementById('leaveConfigDialog');
let routeIndex = Number.isInteger(history.state?.cbdIndex) ? history.state.cbdIndex : 0;
let addressIndex = routeIndex;
let restoringRoute = false;
let destination = null;

function showDestination(target) {
  const name = t(...routeNames[routes.indexOf(target)]);
  document.getElementById('leaveConfigDestination').textContent =
    t(`이동할 페이지: ${name}`, `Destination: ${name}`);
}
function askBeforeLeaving(target) {
  document.getElementById('leaveConfigTitle').textContent = t('변경한 Lab 설정을 저장할까요?', 'Save your Lab changes?');
  showDestination(target);
  leaveDialog.querySelector('[value=save]').textContent = t('예, 저장', 'Yes, save');
  leaveDialog.querySelector('[value=discard]').textContent = t('아니오, 저장하지 않음', 'No, discard');
  leaveDialog.querySelector('[value=cancel]').textContent = t('취소', 'Cancel');
  leaveDialog.returnValue = 'cancel';
  return new Promise((resolve) => {
    leaveDialog.addEventListener('close', () => resolve(leaveDialog.returnValue), { once: true });
    leaveDialog.showModal();
  });
}
function restoreRoute() {
  // A browser traversal has already moved the address. Return to the original entry
  // on cancellation or failure, preserving the forward stack and the editor draft.
  if (addressIndex !== routeIndex && !restoringRoute) {
    restoringRoute = true;
    history.go(routeIndex - addressIndex);
  }
}
async function navigate(next) {
  if (destination) {
    destination = next;
    if (leaveDialog.open) showDestination(next.target);
    return;
  }
  if (next.target === view && next.lang === locale && (next.index === undefined || next.index === routeIndex)) return;
  destination = next;
  let saving = false;
  try {
    if (view === 'config' && next.target !== view && hasEditorChanges(editor)) {
      const choice = await askBeforeLeaving(next.target);
      if (choice === 'save') {
        saving = true;
        pending = true;
        app.inert = true;
        app.setAttribute('aria-busy', 'true');
        await saveCurrentLab();
      } else if (choice === 'discard') {
        editor = null;
      } else {
        restoreRoute();
        return;
      }
    }
    const { target, lang, index } = destination;
    if (index === undefined) {
      addressIndex++;
      history.pushState({ cbdIndex: addressIndex }, '', '/' + lang + '/#' + target);
    }
    routeIndex = addressIndex;
    view = target;
    locale = lang;
    inform('');
    draw();
  } catch (error) {
    restoreRoute();
    inform(error.message || String(error), true);
    draw();
    notice.tabIndex = -1;
    notice.focus();
  } finally {
    destination = null;
    if (saving) {
      pending = false;
      app.inert = false;
      app.setAttribute('aria-busy', 'false');
    }
  }
}
document.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (e.target.closest('#skip')) {
    e.preventDefault();
    document.getElementById('main').focus();
    return;
  }
  const link = e.target.closest('a[data-view], a.brand');
  if (link) {
    e.preventDefault();
    if (!pending && !restoringRoute) go(link.dataset.view || 'labs');
  }
});
function readRoute() {
  if (Number.isInteger(history.state?.cbdIndex)) {
    addressIndex = history.state.cbdIndex;
  } else {
    // A directly entered hash creates an untagged entry in this document.
    history.replaceState({ cbdIndex: ++addressIndex }, '');
  }
  if (restoringRoute) {
    if (addressIndex === routeIndex) restoringRoute = false;
    return;
  }
  if (pending && !destination) { restoreRoute(); return; }
  const segment = location.pathname.split('/')[1];
  const hash = location.hash.slice(1);
  const target = hash === 'main' ? view : routes.includes(hash) ? hash : 'labs';
  navigate({ target, lang: ['ko', 'en'].includes(segment) ? segment : locale, index: addressIndex });
}
window.addEventListener('popstate', readRoute);
window.addEventListener('hashchange', readRoute);
window.addEventListener('beforeunload', (event) => {
  if (view === 'config' && hasEditorChanges(editor)) {
    event.preventDefault();
    event.returnValue = true;
  }
});
document.querySelector('#locale').addEventListener('change', (e) => {
  locale = e.target.value;
  localStorage.setItem('cbd.locale', locale);
  history.replaceState({ cbdIndex: routeIndex }, '', '/' + locale + '/#' + view);
  inform('');
  draw();
});
async function init() {
  history.replaceState({ cbdIndex: routeIndex }, '', '/' + locale + '/#' + view);
  updateChrome();
  await refresh();
  connectForm.provider = data.connection.provider;
  connectForm.model = data.connection.model || '';
  connectForm.baseUrl = data.connection.baseUrl || '';
  const id = sessionStorage.getItem('cbd.run');
  if (id && data.runs.some((r) => r.id === id)) run = await api('run', { id });
  draw();
}
init().catch((err) => {
  inform(err.message, true);
  app.textContent = t('페이지를 새로 고쳐 다시 연결하세요.', 'Refresh the page to reconnect.');
  app.setAttribute('aria-busy', 'false');
});
