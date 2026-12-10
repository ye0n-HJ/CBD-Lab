import { saveCustomer, saveOrder, deletionImpact, deleteSeedItem } from './cbd-seed-data.js';

function editorState(ed) {
  if (!ed.seedEditor) {
    const accounts = ed.doc.seed.accounts;
    const selected = accounts.find((account) => account.id === ed.selectedSeedCustomerId) || accounts[0];
    ed.seedEditor = { customerId: selected?.id ?? null, draft: null, error: '' };
  }
  return ed.seedEditor;
}

export const hasSeedDraft = (ed) => Boolean(ed?.seedEditor?.draft);

function availableId(records, key, prefix) {
  const used = new Set(records.map((record) => record[key]));
  let n = 1;
  while (used.has(prefix + n)) n += 1;
  return prefix + n;
}

function statusNames(t) {
  return {
    in_transit: t('배송 중', 'In transit'),
    delivered: t('배송 완료', 'Delivered'),
    none: t('미접수', 'No return'),
    requested: t('접수됨', 'Requested'),
    cancelled: t('철회됨', 'Cancelled')
  };
}

function editFields(ed, c) {
  const { t, translated, field, esc, opt, button } = c;
  const { draft, customerId } = editorState(ed);
  const { kind, originalId, values } = draft;
  const input = (key, label, value, isId = false) => field(label,
    `<input data-seed-field="${key}" value="${esc(value)}" required${isId ? ' spellcheck="false" autocapitalize="off"' : ''}>`);
  const status = statusNames(t);
  const select = (key, label, choices) => field(label,
    `<select data-seed-field="${key}">${choices.map((v) => opt(v, status[v], v === values[key])).join('')}</select>`);
  let title, fields;
  if (kind === 'customer') {
    title = originalId ? t('고객 수정', 'Edit customer') : t('고객 추가', 'Add customer');
    const name = values.name ?? ed.doc.seed.accounts.find((a) => a.id === originalId)?.name;
    fields = input('id', t('고객 ID', 'Customer ID'), values.id, true) +
      input('name', t('고객 이름', 'Customer name'), translated(name));
  } else {
    const customer = ed.doc.seed.accounts.find((a) => a.id === customerId);
    title = originalId ? t('주문 수정', 'Edit order') : t('주문 추가', 'Add order');
    fields = originalId ? field(t('주문 고객', 'Order customer'), `<select data-seed-field="owner">
      ${ed.doc.seed.accounts.map((a) => opt(a.id, `${translated(a.name)} (${a.id})`, a.id === values.owner)).join('')}</select>`) : '';
    fields += input('id', t('주문 번호', 'Order ID'), values.id, true) +
      input('item', t('상품명', 'Product name'), values.item) +
      select('status', t('배송 상태', 'Delivery status'), ['in_transit', 'delivered']) +
      select('return_status', t('반품 상태', 'Return status'), ['none', 'requested', 'cancelled']);
    if (values.return_status !== 'none') fields += input('return_id', t('반품 접수 번호', 'Return ID'), values.return_id, true);
    if (!originalId) title += ` (${translated(customer.name)})`;
  }
  return `<section class="seed-form" aria-labelledby="seed-form-title"><h4 id="seed-form-title">${esc(title)}</h4>
    <div class="fieldgrid">${fields}</div><div class="actions">${button('seedApply', t('변경 반영', 'Apply changes'), true)}${button('seedCancel', t('취소', 'Cancel'))}</div></section>`;
}

function confirmDeletion(draft, c) {
  const { t, esc, button } = c;
  const { originalId, impact, kind } = draft;
  const details = kind === 'customer'
    ? t(`이 고객과 소유한 주문 ${impact.orders}건을 초기 데이터에서 삭제합니다.`,
        `This removes the customer and their orders (${impact.orders}) from the starting data.`)
    : t('이 주문을 고객의 초기 데이터에서 삭제합니다.', 'This removes the order from the customer’s starting data.');
  const cases = impact.criteria ? t(`연결된 평가 사례 ${impact.criteria}건도 삭제합니다.`, `Linked evaluation cases to remove: ${impact.criteria}.`) : '';
  return `<section class="seed-form seed-confirm" aria-labelledby="seed-form-title">
    <h4 id="seed-form-title">${esc(kind === 'customer' ? t('고객 삭제', 'Delete customer') : t('주문 삭제', 'Delete order'))} (${esc(originalId)})</h4>
    <p>${esc(details)} ${esc(cases)}</p><div class="actions">${button('seedConfirmDelete', t('삭제 확인', 'Confirm deletion'))}${button('seedCancel', t('취소', 'Cancel'))}</div></section>`;
}

export function seedView(ed, c) {
  const { t, translated, esc, field, opt, button } = c;
  const { accounts, orders } = ed.doc.seed;
  const { customerId, draft, error } = editorState(ed);
  const customer = accounts.find((a) => a.id === customerId);
  const locked = draft ? ' disabled' : '';
  const addCustomer = button('seedAddCustomer', t('고객 추가', 'Add customer'), false, locked);
  const warning = error ? `<p class="seed-error" data-seed-error role="alert" tabindex="-1">${esc(error)}</p>` : '';
  if (!customer) {
    return `<div class="seed-editor"><p class="empty">${t('등록된 고객이 없습니다. 첫 고객을 추가하면 주문을 등록할 수 있습니다.', 'No customers yet. Add a customer to start adding orders.')}</p>
      ${addCustomer}${draft ? editFields(ed, c) : ''}${warning}</div>`;
  }
  const owned = orders.filter((o) => o.owner === customerId);
  const status = statusNames(t);
  const subject = `${translated(customer.name)} (${customer.id})`;
  const picker = field(t('고객 선택', 'Select customer'), `<select id="seedCustomer"${locked}>
    ${accounts.map((a) => opt(a.id, `${translated(a.name)} (${a.id})`, a.id === customerId)).join('')}</select>`);
  const keepLastCustomer = accounts.length === 1 && !ed.isNew;
  const customerDelete = keepLastCustomer ? ' disabled aria-describedby="seed-customer-minimum"' : locked;
  const customerControls = `<div class="actions">${addCustomer}
    ${button('seedEditCustomer', t('고객 수정', 'Edit customer'), false, locked)}
    ${button('seedDeleteCustomer', t('고객 삭제', 'Delete customer'), false, customerDelete)}</div>`;
  const rows = owned.map((o) => {
    const reference = `data-id="${esc(o.id)}"${locked}`;
    return `<li class="seed-order" data-order-id="${esc(o.id)}"><div><strong>${esc(o.item)}</strong> <code>${esc(o.id)}</code>
      <p class="help">${t('배송 상태', 'Delivery')}: ${esc(status[o.status])}<br>${t('반품 상태', 'Return')}: ${esc(status[o.return_status || 'none'])}${o.return_id ? ' (' + esc(o.return_id) + ')' : ''}</p></div>
      <div class="row">${button('seedEditOrder', t('수정', 'Edit'), false, reference + ` aria-label="${esc(t('주문 수정', 'Edit order') + ' (' + o.id + ')')}"`)}
      ${button('seedDeleteOrder', t('삭제', 'Delete'), false, reference + ` aria-label="${esc(t('주문 삭제', 'Delete order') + ' (' + o.id + ')')}"`)}</div></li>`;
  }).join('');
  const form = draft ? (draft.remove ? confirmDeletion(draft, c) : editFields(ed, c)) : '';
  return `<div class="seed-editor"><p class="help">${t('변경한 고객과 주문은 Lab을 저장하면 새 버전의 초기 데이터가 됩니다.', 'Save the Lab to use these customers and orders as the starting data for the new version.')}</p>
    ${customerControls}${picker}
    ${keepLastCustomer ? `<p class="help" id="seed-customer-minimum">${t('고객은 한 명 이상 필요합니다.', 'Keep at least one customer in the Lab.')}</p>` : ''}
    ${draft?.kind === 'customer' ? form : ''}${draft?.kind === 'customer' || !draft ? warning : ''}
    <section class="seed-orders" aria-labelledby="seed-orders-title"><div class="rowend"><h3 id="seed-orders-title">${esc(subject)}: ${t('주문', 'Orders')} (${owned.length})</h3>
    ${button('seedAddOrder', t('주문 추가', 'Add order'), false, locked)}</div>
    ${draft?.kind === 'order' ? form + warning : ''}
    ${rows ? `<ul class="seed-order-list">${rows}</ul>` : `<p class="empty">${t('이 고객에게 등록된 주문이 없습니다.', 'This customer has no orders.')}</p>`}</section></div>`;
}

function applyDraft(ed, t) {
  const state = editorState(ed);
  const { kind, originalId, values } = state.draft;
  if (kind === 'customer') {
    state.customerId = saveCustomer(ed, originalId, values, t).id;
  } else {
    const order = saveOrder(ed, state.customerId, originalId,
      { ...values, return_id: values.return_status === 'none' ? null : values.return_id }, t);
    state.customerId = order.owner;
  }
  state.draft = null;
  state.error = '';
}

export function ensureSeedReady(ed, t) {
  if (!hasSeedDraft(ed)) return;
  const state = ed.seedEditor;
  try {
    if (state.draft.remove)
      throw Error(t('삭제를 확인하거나 취소한 뒤 Lab을 저장하세요.', 'Confirm or cancel the deletion before saving the Lab.'));
    applyDraft(ed, t);
  } catch (err) {
    state.error = err.message;
    throw err;
  }
}

export function seedEvent(type, action, ed, c, el) {
  const state = editorState(ed);
  const { accounts, orders } = ed.doc.seed;
  const { t } = c;
  if (type === 'input' || type === 'change') {
    if (el.id === 'seedCustomer' && type === 'change' && !state.draft) {
      state.customerId = el.value;
      state.error = '';
      return { render: true };
    }
    const key = el.dataset.seedField;
    if (key && state.draft?.values) {
      if (state.error) {
        state.error = '';
        el.closest?.('.seed-editor')?.querySelector('[data-seed-error]')?.remove();
      }
      const values = state.draft.values;
      values[key] = el.value;
      if (type === 'change' && key === 'return_status') {
        if (values.return_status !== 'none' && !values.return_id) values.return_id = availableId(orders, 'return_id', 'RET-');
        return { render: true };
      }
    }
    return;
  }
  if (!action.startsWith('seed')) return;
  const id = el.dataset.id;
  const customer = accounts.find((a) => a.id === state.customerId);
  state.error = '';
  try {
    switch (action) {
      case 'seedAddCustomer':
        state.draft = { kind: 'customer', originalId: null, values: { id: availableId(accounts, 'id', 'CUST-'), name: '' } };
        break;
      case 'seedEditCustomer':
        state.draft = { kind: 'customer', originalId: customer.id, values: { id: customer.id } };
        break;
      case 'seedAddOrder':
        state.draft = { kind: 'order', originalId: null, values: {
          id: availableId(orders, 'id', 'ORD-'), item: '', status: 'in_transit', return_status: 'none', return_id: ''
        } };
        break;
      case 'seedEditOrder': {
        const order = orders.find((o) => o.id === id && o.owner === customer.id);
        state.draft = { kind: 'order', originalId: order.id, values: { ...order } };
        break;
      }
      case 'seedDeleteCustomer':
      case 'seedDeleteOrder': {
        const kind = action === 'seedDeleteCustomer' ? 'customer' : 'order';
        const originalId = kind === 'customer' ? customer.id : id;
        state.draft = { kind, originalId, remove: true, impact: deletionImpact(ed, kind, originalId, t) };
        break;
      }
      case 'seedConfirmDelete': {
        const { kind, originalId, impact } = state.draft;
        const current = deletionImpact(ed, kind, originalId, t);
        if (current.criteria !== impact.criteria || current.orders !== impact.orders) {
          state.draft.impact = current;
          throw Error(t('삭제할 항목 수가 변경되었습니다. 내용을 다시 확인하세요.', 'The affected items have changed. Review the updated counts before confirming.'));
        }
        const index = accounts.indexOf(customer);
        deleteSeedItem(ed, kind, originalId, t);
        if (kind === 'customer') {
          const remaining = ed.doc.seed.accounts;
          state.customerId = remaining[Math.min(index, remaining.length - 1)]?.id ?? null;
        }
        state.draft = null;
        break;
      }
      case 'seedApply':
        applyDraft(ed, t);
        break;
      case 'seedCancel':
        state.draft = null;
        break;
    }
  } catch (err) {
    state.error = err.message;
    throw err;
  }
}
