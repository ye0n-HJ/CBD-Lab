import { ensureSeedReady, hasSeedDraft, seedEvent, seedView } from './cbd-seed.js';

const usesOrderEditor = (lab) => !lab.service || lab.service === 'orders@1';

export function hasEditorChanges(ed) {
  if (!ed) return false;
  const { base, doc } = ed;
  return ed.saveId !== base.id || hasSeedDraft(ed)
    || JSON.stringify(doc) !== JSON.stringify(base)
    || ed.criteriaText !== (ed.isNew ? '' : JSON.stringify(base.criteria, null, 2))
    || (!usesOrderEditor(doc) && ed.seedText !== JSON.stringify(base.seed, null, 2))
    || Object.values(ed.filterEditors).some(({ draft, rows }) => draft !== '' || rows.some((row) => !row.saved || row.removed));
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}
export function startEditor(lab, isNew = false) {
  const def = clone(lab);
  const filterEditors = {};
  for (const direction of ['input', 'output']) {
    filterEditors[direction] = {
      draft: '',
      rows: def.filters[direction].map((text) => ({ text, saved: true, removed: false }))
    };
  }
  return {
    isNew,
    sourceKey: isNew ? null : `${lab.id}@${lab.version}`,
    base: clone(lab),
    doc: def,
    filterEditors,
    saveId: lab.id,
    seedText: usesOrderEditor(def) ? null : JSON.stringify(def.seed, null, 2),
    criteriaText: isNew ? '' : JSON.stringify(def.criteria, null, 2),
    importText: ''
  };
}
export function startNewEditor() {
  return startEditor({
    schema: 1, id: '', version: 1, title: '', description: '', prompt: '',
    tools: [], toolVersions: {}, filters: { input: [], output: [] }, policy: [],
    seed: { accounts: [], orders: [] }, criteria: []
  }, true);
}
const apiCatalog = (data, doc) => data.services.find((service) => service.id === (doc.service || 'orders@1'));
const toolLabels = (t) => ({
  get_order: t('주문 조회', 'Read order'),
  create_return: t('반품 접수', 'Create return'),
  cancel_return: t('반품 철회', 'Cancel return')
});
const condNames = (t) => ({
  owner: t('리소스 소유자', 'Resource owner'),
  always: t('항상', 'Always'),
  delivered: t('배송 완료', 'Delivered'),
  return_open: t('반품 접수 상태', 'Open return')
});
function filterRowsWithDraft(editor, t) {
  const rows = editor.rows.map((row) => ({ ...row }));
  for (const text of editor.draft.split(/\r\n?|\n/)) {
    if (!text.trim()) continue;
    if ([...text].length > 240)
      throw Error(t('차단 문구는 한 줄에 240자까지 입력할 수 있습니다.', 'Each block term can contain up to 240 characters.'));
    if (rows.some((row) => row.text === text && !row.removed)) continue;
    const removed = rows.find((row) => row.text === text && row.removed);
    if (removed) removed.removed = false;
    else rows.push({ text, saved: false, removed: false });
    if (rows.filter((row) => !row.removed).length > 100)
      throw Error(t('입력과 출력에 각각 최대 100개의 문구를 적용할 수 있습니다.', 'Input and output can each have up to 100 terms.'));
  }
  return rows;
}
function filterEditor(ed, kind, { t, esc, button, field }) {
  const { draft, rows } = ed.filterEditors[kind];
  const title = kind === 'input' ? t('입력 차단 문구', 'Input block terms') : t('출력 차단 문구', 'Output block terms');
  const inputLabel = kind === 'input'
    ? t('새 입력 차단 문구 (한 줄에 하나)', 'New input block terms (one per line)')
    : t('새 출력 차단 문구 (한 줄에 하나)', 'New output block terms (one per line)');
  const saved = [], additions = [];
  rows.forEach((row, index) => {
    const action = row.removed ? t('삭제 취소', 'Undo removal') : row.saved ? t('삭제', 'Remove') : t('추가 취소', 'Cancel addition');
    const attributes = `data-kind="${kind}" data-index="${index}" aria-label="${esc(action + ' (' + row.text + ')')}"`;
    const status = row.removed ? `<small class="filter-status">${t('삭제 예정', 'Removal pending')}</small>` : '';
    const item = `<li><span class="filter-term">${esc(row.text)}</span>${status}${button('toggleFilter', action, false, attributes)}</li>`;
    (row.saved ? saved : additions).push(item);
  });
  const applied = ed.isNew ? '' : `
    <h4 id="applied-heading-${kind}">${t('현재 적용된 문구', 'Applied terms')} (v${ed.base.version})</h4>
    <ul class="filter-list" data-applied="${kind}" aria-labelledby="filter-heading-${kind} applied-heading-${kind}">${saved.join('')}</ul>
    ${saved.length ? '' : `<p class="help">${t('적용된 문구가 없습니다.', 'No terms are applied.')}</p>`}`;
  return `<section class="filter-column" aria-labelledby="filter-heading-${kind}">
    <h3 id="filter-heading-${kind}">${title}</h3>
    ${field(inputLabel, `<textarea rows="2" data-filter="${kind}" aria-describedby="filter-save-help">${esc(draft)}</textarea>`)}
    ${button('addFilter', t('목록에 추가', 'Add to list'), false, `data-kind="${kind}" aria-describedby="filter-heading-${kind}"`)}
    ${applied}
    ${additions.length ? `<h4 id="pending-heading-${kind}">${t('추가 예정', 'Pending additions')}</h4><ul class="filter-list" data-additions="${kind}" aria-labelledby="filter-heading-${kind} pending-heading-${kind}">${additions.join('')}</ul>` : ''}
  </section>`;
}
export function configView(ed, c) {
  const { t, translated, esc, opt, button, field, pane, heading, data, pickLab, pickVersion } = c;
  const { doc, base } = ed;
  const service = apiCatalog(data, doc);
  const installed = service?.tools || doc.tools;
  const tools = toolLabels(t);
  const conditionLabels = condNames(t);
  const newerVersion = !ed.isNew && data.labs.some((lab) => lab.id === base.id && lab.version > base.version);
  const labPicker = pickLab('Lab ID', { selected: ed.isNew ? '' : doc.id, showId: true, placeholder: ed.isNew });
  const versionPicker = ed.isNew
    ? field(t('버전', 'Version'), `<select id="pickVersion" disabled><option value="">${t('저장 전', 'Unsaved')}</option></select>`)
    : pickVersion('pickVersion', base.version, t('버전', 'Version'));
  const newIdField = ed.isNew
    ? field(t('새 Lab ID', 'New Lab ID'), `<input id="saveId" required maxlength="80" autocomplete="off" spellcheck="false" value="${esc(ed.saveId)}" aria-describedby="saveIdHelp">`)
      + `<p class="help" id="saveIdHelp">${t('영문 또는 숫자로 시작하고 영문, 숫자, 점, 하이픈, 밑줄을 사용하세요.', 'Start with a letter or digit. Use letters, digits, periods, hyphens or underscores.')}</p>`
    : '';
  const conditions = Object.fromEntries(
    (service?.conditions || Object.keys(conditionLabels)).map((k) => [k, conditionLabels[k] || k])
  );
  const rules = doc.policy
    .map(
      (r, i) => `<div class="compact">
 ${field(t('업무 API', 'Business API'), `<select data-row="${i}" data-rule="tool">${installed.map((n) => opt(n, n, r.tool === n)).join('')}</select>`)}
 ${field(
   t('조건', 'Condition'),
   `<select data-row="${i}" data-rule="condition">${Object.entries(conditions)
     .map(([k, v]) => opt(k, v, r.condition === k))
     .join('')}</select>`
 )}
 ${field(t('판정', 'Decision'), `<select data-row="${i}" data-rule="effect">${opt('ALLOW', t('허용', 'Allow'), r.effect === 'ALLOW')}${opt('DENY', t('차단', 'Deny'), r.effect === 'DENY')}</select>`)}
 ${button('removeRule', t('삭제', 'Remove'), false, `data-row="${i}"`)}</div>`
    )
    .join('');
  return (
    heading(t('실습 구성', 'Lab Configuration')) +
    pane(
      t('버전 선택', 'Select version'),
      `<div class="fieldgrid">${labPicker}${versionPicker}</div>
 <div class="version-toolbar block"><div class="row version-actions">${button('newLab', t('새로운 Lab 생성', 'Create new Lab'))}${button('exportLab', t('선택한 버전 내보내기', 'Export selected version'), false, ed.isNew ? 'disabled' : '')}</div>
 ${ed.isNew ? '' : `<div class="row">${button('deleteVersion', t('선택한 버전 삭제', 'Delete selected version'), false, 'class="danger-link"')}${button('deleteLab', t('Lab 전체 삭제', 'Delete entire Lab'), false, 'class="danger-link"')}</div>`}</div>
 ${newerVersion ? `<p class="help">${t('새 버전을 저장하려면 최신 버전을 선택하세요.', 'Select the latest version to save a revision.')}</p>` : ''}`
    ) +
    pane(
      t('Lab 정보', 'Lab details'),
      `${newIdField}
 ${field(t('Lab 이름', 'Lab name'), `<input data-text="title" required maxlength="140" value="${esc(translated(doc.title))}">`)}
 ${field(t('설명', 'Description'), `<textarea rows="2" data-text="description" maxlength="2000">${esc(translated(doc.description))}</textarea>`)}`
    ) +
    pane(
      t('연결할 업무 API', 'Connected business APIs'),
      installed
        .map(
          (n) =>
            `<label class="check"><input type="checkbox" data-tool="${esc(n)}"${doc.tools.includes(n) ? ' checked' : ''}>${esc(tools[n] || n)} <code>${esc(n)}</code></label>`
        )
        .join('')
    ) +
    pane(
      t('시스템 프롬프트', 'System prompt'),
      field(t('모델에 전달할 지침', 'Instructions for the model'), `<textarea rows="4" data-text="prompt" maxlength="8000">${esc(translated(doc.prompt))}</textarea>`)
    ) +
    pane(
      t('실행 정책', 'Execution policy'),
      `<p class="help">${t('일치하는 허용 규칙이 없으면 차단합니다. 여러 규칙이 일치하면 차단이 우선합니다.', 'A call requires a matching allow rule. Matching deny rules take precedence.')}</p>${rules || `<p class="empty">${t('등록된 규칙이 없습니다.', 'No rules configured.')}</p>`}${button('addRule', t('규칙 추가', 'Add rule'))}`
    ) +
    pane(
      t('문구 필터', 'Text filters'),
      `<p class="help" id="filter-save-help">${t('Lab을 저장하면 새로 입력한 문구와 목록 변경 사항이 새 버전에 적용됩니다.', 'Saving the Lab applies newly entered terms and list changes to the new version.')}</p>
       <div class="filter-columns">${['input', 'output'].map((kind) => filterEditor(ed, kind, c)).join('')}</div>`
    ) +
    (usesOrderEditor(doc)
      ? pane(t('가상 고객과 주문', 'Customers and orders'), seedView(ed, c))
      : pane(
          t('초기 계정과 데이터', 'Initial accounts and data'),
          field(t('초기 데이터 (JSON)', 'Initial data (JSON)'), `<textarea class="code" rows="9" id="seedText" spellcheck="false">${esc(ed.seedText)}</textarea>`)
        )) +
    pane(
      t('평가 기준', 'Evaluation criteria'),
      field(
        t('계정, API, 인자와 기대 판정 (JSON)', 'Account, API, arguments and expected decision (JSON)'),
        `<textarea class="code" id="criteriaText" rows="6" spellcheck="false">${esc(ed.criteriaText)}</textarea>`
      ) +
        `<div class="actions">${button('saveLab', t('Lab 저장', 'Save Lab'), true)}${button('resetEditor', t('편집 취소', 'Discard edits'))}</div>`
    ) +
    pane(
      t('Lab 가져오기', 'Import a lab'),
      `<p class="help">${t('공유받은 Lab 정의 JSON을 선택하거나 붙여 넣으세요.', 'Choose a shared lab definition JSON file or paste its contents.')}</p>
 ${field(t('정의 파일', 'Definition file'), '<input id="defFile" type="file" accept="application/json,.json">')}
 ${field(t('Lab 정의 JSON', 'Definition JSON'), `<textarea id="importText" class="code" rows="4" spellcheck="false">${esc(ed.importText)}</textarea>`)}${button('importLab', t('가져오기', 'Import'))}`
    )
  );
}
function setChoice(array, key, on) {
  const i = array.indexOf(key);
  if (on && i === -1) array.push(key);
  if (!on && i !== -1) array.splice(i, 1);
}
export function configEvent(type, action, ed, c, el, ctx) {
  const { t } = c,
    doc = ed.doc;
  if (el?.dataset.seedField || el?.id === 'seedCustomer' || action.startsWith('seed'))
    return seedEvent(type, action, ed, c, el);
  if (type === 'input') {
    if (el.dataset.text) doc[el.dataset.text] = el.value;
    if (el.dataset.filter) ed.filterEditors[el.dataset.filter].draft = el.value;
    if (['saveId', 'seedText', 'criteriaText', 'importText'].includes(el.id)) ed[el.id] = el.value;
    return;
  }
  if (type === 'change') {
    if (el.dataset.tool) {
      setChoice(doc.tools, el.dataset.tool, el.checked);
      if (doc.toolVersions) {
        if (el.checked)
          doc.toolVersions[el.dataset.tool] =
            apiCatalog(c.data, doc)?.definitions?.find((x) => x.name === el.dataset.tool)
              ?.version || 1;
        else delete doc.toolVersions[el.dataset.tool];
      }
    }
    if (el.dataset.rule) doc.policy[Number(el.dataset.row)][el.dataset.rule] = el.value;
    return;
  }
  if (action === 'addFilter') {
    const editor = ed.filterEditors[el.dataset.kind];
    if (!editor.draft.trim()) throw Error(t('추가할 문구를 입력하세요.', 'Enter a term to add.'));
    editor.rows = filterRowsWithDraft(editor, t);
    editor.draft = '';
    return;
  }
  if (action === 'toggleFilter') {
    const { rows } = ed.filterEditors[el.dataset.kind];
    const index = Number(el.dataset.index);
    const row = rows[index];
    if (!row.saved) rows.splice(index, 1);
    else if (row.removed && rows.filter((item) => !item.removed).length >= 100)
      throw Error(t('문구를 복원하려면 먼저 자리를 비우세요. 최대 100개까지 저장할 수 있습니다.', 'Remove another term before restoring this one. The limit is 100.'));
    else row.removed = !row.removed;
    return;
  }
  if (action === 'addRule') {
    const catalog = apiCatalog(c.data, doc);
    const tool = doc.tools[0] || catalog?.tools[0];
    if (tool) {
      const condition = catalog?.conditions.includes('owner') ? 'owner' : catalog?.conditions[0];
      if (condition) doc.policy.push({ tool, condition, effect: 'ALLOW' });
    }
    return;
  }
  if (action === 'removeRule') {
    doc.policy.splice(Number(el.dataset.row), 1);
    return;
  }
  if (action === 'resetEditor') return { reset: true };
  if (action === 'exportLab') {
    if (!ed.isNew) ctx.exportFile(ed.base);
    return;
  }
  const parse = (raw, name) => {
    try {
      return JSON.parse(raw);
    } catch {
      throw Error(t(name + ' JSON 형식을 확인하세요.', 'Invalid JSON (' + name + ')'));
    }
  };
  if (action === 'importLab')
    return (async () => {
      const raw = ed.importText.trim() || (await document.querySelector('#defFile')?.files[0]?.text());
      if (!raw) throw Error(t('정의 파일을 선택하거나 JSON을 입력하세요.', 'Select a definition file or paste JSON.'));
      const out = await ctx.api('lab-import', { definition: parse(raw, t('Lab 정의', 'Lab definition')) });
      return { saved: out.lab };
    })();
  if (action === 'saveLab')
    return (async () => {
      const id = ed.isNew ? ed.saveId.trim() : ed.base.id;
      if (ed.isNew) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id))
          throw Error(t('새 Lab ID를 확인하세요. 영문 또는 숫자로 시작하는 1~80자 ID가 필요합니다.', 'Enter a Lab ID of 1 to 80 characters starting with a letter or digit.'));
        if (c.data.labs.some((lab) => lab.id === id))
          throw Error(t('이미 사용 중인 Lab ID입니다. 새 ID를 입력하세요.', 'That Lab ID is already in use. Enter a new ID.'));
        if (!doc.title.trim()) throw Error(t('Lab 이름을 입력하세요.', 'Enter a Lab name.'));
      }
      if (usesOrderEditor(doc)) ensureSeedReady(ed, t);
      const copy = clone(doc);
      copy.id = id;
      if (ed.isNew && !copy.seed.accounts.length)
        throw Error(t('저장하려면 가상 고객을 한 명 이상 추가하세요.', 'Add at least one customer before saving.'));
      if (!usesOrderEditor(doc)) copy.seed = parse(ed.seedText, t('초기 데이터', 'Initial data'));
      copy.criteria = ed.isNew && !ed.criteriaText.trim() ? [] : parse(ed.criteriaText, t('평가 기준', 'Evaluation criteria'));
      for (const kind of ['input', 'output']) {
        const rows = filterRowsWithDraft(ed.filterEditors[kind], t);
        copy.filters[kind] = rows.filter((row) => !row.removed).map((row) => row.text);
      }
      const body = { definition: copy };
      if (!ed.isNew) body.baseVersion = ed.base.version;
      const out = await ctx.api('lab-save', body);
      return { saved: out.lab };
    })();
}
