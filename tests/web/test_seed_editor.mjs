import assert from 'node:assert/strict';
import test from 'node:test';
import { deleteSeedItem, deletionImpact, saveCustomer, saveOrder } from '../../web/js/cbd-seed-data.js';
import { ensureSeedReady, seedEvent, seedView } from '../../web/js/cbd-seed.js';

const t = (_ko, en) => en;

test('an empty new Lab can add, cancel and remove its first customer before its first save', () => {
  const ed = { isNew: true, doc: { seed: { accounts: [], orders: [] }, criteria: [] }, criteriaText: '' };
  const c = {
    t, translated: String, esc: String,
    opt: (v) => `<option>${v}</option>`,
    field: (label, control) => label + control,
    button: (action) => `<button data-act="${action}"></button>`,
  };
  const click = (action) => seedEvent('action', action, ed, c, { dataset: {} });
  const input = (key, value) => seedEvent('input', '', ed, c, { dataset: { seedField: key }, value });
  const assertEmpty = () => {
    const html = seedView(ed, c);
    assert.match(html, /data-act="seedAddCustomer"/);
    assert.doesNotMatch(html, /data-act="seed(?:EditCustomer|DeleteCustomer|AddOrder)"/);
    assert.deepEqual(ed.doc.seed, { accounts: [], orders: [] });
    assert.equal(ed.seedEditor.customerId, null);
  };

  assertEmpty();
  click('seedAddCustomer');
  assert.match(seedView(ed, c), /data-seed-field="name"/);
  click('seedCancel');
  assertEmpty();

  click('seedAddCustomer');
  input('id', 'NEW-1');
  input('name', 'New customer');
  ensureSeedReady(ed, t);
  assert.equal(ed.seedEditor.customerId, 'NEW-1');
  assert.match(seedView(ed, c), /data-act="seedAddOrder"/);
  click('seedAddOrder');
  input('item', 'Book');
  click('seedApply');
  assert.equal(ed.doc.seed.orders[0].owner, 'NEW-1');
  click('seedDeleteCustomer');
  assert.deepEqual(ed.seedEditor.draft.impact, { orders: 1, criteria: 0 });
  click('seedConfirmDelete');
  assertEmpty();
});

function order(id, owner, item) {
  return { id, owner, item, status: 'delivered', return_status: 'none', return_id: null };
}

function editor() {
  const seed = {
    accounts: [{ id: 'A', name: { ko: '미나', en: 'Mina' } }, { id: 'B', name: 'Sam' }],
    orders: [
      { ...order('ORD-A', 'A', 'Mug'), return_status: 'requested', return_id: 'RET-A' },
      order('ORD-B', 'B', 'Book'),
    ],
  };
  const criteria = [
    { account: 'A', tool: 'create_return', args: { order_id: 'ORD-A' }, expect: 'ALLOW' },
    { account: 'B', tool: 'get_order', args: { order_id: 'ORD-A' }, expect: 'DENY' },
    { account: 'A', tool: 'cancel_return', args: { return_id: 'RET-A' }, expect: 'ALLOW' },
    { account: 'A', tool: 'get_order', args: { order_id: 'ORD-B' }, expect: 'DENY' },
    { account: 'B', tool: 'get_order', args: { order_id: 'ORD-A-extra' }, expect: 'DENY' },
  ];
  return { doc: { seed, criteria }, criteriaText: JSON.stringify(criteria, null, 2) };
}

test('new customers start without orders and each added order belongs to the selected customer', () => {
  const ed = editor();
  const original = structuredClone(ed.doc.seed.orders);
  saveCustomer(ed, null, { id: 'C', name: '서진' }, t);
  assert.deepEqual(ed.doc.seed.accounts.at(-1), { id: 'C', name: '서진' });
  assert.deepEqual(ed.doc.seed.orders, original);

  const fields = { id: 'ORD-C', item: 'Notebook', status: 'in_transit', return_status: 'none', return_id: '' };
  saveOrder(ed, 'C', null, fields, t);
  assert.deepEqual(ed.doc.seed.orders, [...original, { ...fields, owner: 'C', return_id: null }]);
});

test('moving an existing order validates source and target and preserves evaluation expectations', () => {
  const ed = editor();
  const before = structuredClone(ed);
  const moving = { ...ed.doc.seed.orders[0], owner: 'B' };
  for (const invalid of [
    () => saveOrder(ed, 'B', 'ORD-A', moving, t),
    () => saveOrder(ed, 'A', 'ORD-A', { ...moving, owner: 'MISSING' }, t),
    () => saveOrder(ed, 'A', null, order('ORD-NEW', 'B', 'Book'), t),
  ]) {
    assert.throws(invalid);
    assert.deepEqual(ed, before);
  }
  saveOrder(ed, 'A', 'ORD-A', moving, t);
  assert.deepEqual(ed.doc.seed.orders, [moving, before.doc.seed.orders[1]]);
  assert.deepEqual(ed.doc.seed.accounts, before.doc.seed.accounts);
  assert.deepEqual(ed.doc.criteria, before.doc.criteria);
  assert.equal(ed.criteriaText, before.criteriaText);
});

test('renaming a customer preserves an untouched translation and follows their orders and evaluation cases', () => {
  const ed = editor();
  const original = JSON.parse(ed.criteriaText);
  saveCustomer(ed, 'A', { id: 'A-2' }, t);
  assert.deepEqual(ed.doc.seed.accounts[0], { id: 'A-2', name: { ko: '미나', en: 'Mina' } });
  assert.deepEqual(ed.doc.seed.orders.map(row => row.owner), ['A-2', 'B']);
  assert.deepEqual(JSON.parse(ed.criteriaText), original.map(row => ({
    ...row, account: row.account === 'A' ? 'A-2' : row.account,
  })));
  saveCustomer(ed, 'A-2', { id: 'A-2', name: 'New name' }, t);
  assert.equal(ed.doc.seed.accounts[0].name, 'New name');
});

test('renaming an order and receipt updates exact references across customers', () => {
  const ed = editor();
  const original = JSON.parse(ed.criteriaText);
  saveOrder(ed, 'A', 'ORD-A', {
    id: 'ORD-2', item: 'Cup', status: 'delivered', return_status: 'cancelled', return_id: 'RET-2',
  }, t);
  assert.deepEqual(ed.doc.seed.orders[0], {
    id: 'ORD-2', owner: 'A', item: 'Cup', status: 'delivered', return_status: 'cancelled', return_id: 'RET-2',
  });
  assert.deepEqual(JSON.parse(ed.criteriaText), [
    { ...original[0], args: { order_id: 'ORD-2' } }, { ...original[1], args: { order_id: 'ORD-2' } },
    { ...original[2], args: { return_id: 'RET-2' } }, ...original.slice(3),
  ]);
});

test('clearing a return leaves a missing-target evaluation case for the former receipt', () => {
  const ed = editor();
  const originalCriteria = ed.criteriaText;
  const order = ed.doc.seed.orders[0];
  saveOrder(ed, 'A', order.id, { ...order, return_status: 'none' }, t);
  assert.equal(ed.doc.seed.orders[0].return_id, null);
  assert.equal(ed.criteriaText, originalCriteria);
});

test('previewing a removal is reversible; deleting an order or its customer uses the displayed scope', () => {
  for (const kind of ['order', 'customer']) {
    const ed = editor();
    ed.doc.seed.orders.push(order('ORD-A2', 'A', 'Pen'));
    const criteria = [...JSON.parse(ed.criteriaText),
      { account: 'B', tool: 'get_order', args: { order_id: 'ORD-A2' }, expect: 'DENY' },
    ];
    ed.criteriaText = JSON.stringify(criteria);
    const before = structuredClone(ed);
    const removeCustomer = kind === 'customer';
    const id = removeCustomer ? 'A' : 'ORD-A';
    assert.deepEqual(deletionImpact(ed, kind, id, t), removeCustomer
      ? { orders: 2, criteria: 5 } : { orders: 1, criteria: 3 });
    assert.deepEqual(ed, before);
    deleteSeedItem(ed, kind, id, t);
    assert.deepEqual(ed.doc.seed.orders, removeCustomer ? [before.doc.seed.orders[1]] : before.doc.seed.orders.slice(1));
    assert.deepEqual(ed.doc.seed.accounts, removeCustomer ? before.doc.seed.accounts.slice(1) : before.doc.seed.accounts);
    assert.deepEqual(JSON.parse(ed.criteriaText), removeCustomer ? [criteria[4]] : criteria.slice(3));
  }
});

test('invalid edits preserve customer data, order data and criteria', () => {
  const ed = editor();
  const original = structuredClone(ed);
  const existing = ed.doc.seed.orders[0];
  for (const invalid of [
    () => saveCustomer(ed, 'A', { id: 'B', name: 'Duplicate ID' }, t),
    () => saveCustomer(ed, null, { id: 'bad id', name: 'Invalid ID' }, t),
    () => saveCustomer(ed, null, { id: 'C', name: ' ' }, t),
    () => saveOrder(ed, 'A', 'ORD-A', { ...existing, id: 'ORD-B' }, t),
    () => saveOrder(ed, 'B', 'ORD-A', { ...existing, item: 'Wrong customer' }, t),
    () => saveOrder(ed, 'MISSING', null, { ...existing, id: 'ORD-C', return_id: 'RET-C' }, t),
    () => saveOrder(ed, 'B', null, { ...existing, id: 'ORD-C' }, t),
    () => saveOrder(ed, 'A', 'ORD-A', { ...existing, status: 'in_transit' }, t),
    () => saveOrder(ed, 'A', 'ORD-A', { ...existing, return_id: '' }, t),
  ]) {
    assert.throws(invalid);
    assert.deepEqual(ed, original);
  }
  deleteSeedItem(ed, 'customer', 'A', t);
  const lastCustomer = structuredClone(ed);
  assert.throws(() => deleteSeedItem(ed, 'customer', 'B', t));
  assert.deepEqual(ed, lastCustomer);
});

test('edits needing reference updates leave an unfinished criteria draft intact', () => {
  const ed = editor();
  ed.criteriaText = '[{"unfinished"';
  const before = structuredClone(ed);
  assert.throws(() => saveCustomer(ed, 'A', { id: 'renamed', name: 'Mina' }, t));
  assert.deepEqual(ed, before);
  assert.throws(() => deleteSeedItem(ed, 'order', 'ORD-A', t));
  assert.deepEqual(ed, before);
});
