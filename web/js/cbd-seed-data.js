// Changes apply to the Lab editor's draft. Saving the Lab persists a new version.
function checkId(id, t) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id))
    throw Error(t('ID는 영문 또는 숫자로 시작하고 영문, 숫자, 점, 하이픈, 밑줄을 사용해 80자 이내로 입력하세요.',
      'Use up to 80 letters, digits, periods, hyphens or underscores for the ID. Start with a letter or digit.'));
}

function hasText(text, limit) {
  return typeof text === 'string' && text.trim() !== '' && [...text].length <= limit;
}

function findRecord(records, id, t) {
  const record = records.find((entry) => entry.id === id);
  if (!record) throw Error(t('선택한 항목을 찾을 수 없습니다.', 'The selected record could not be found.'));
  return record;
}

function checkRecordId(records, original, id, t) {
  checkId(id, t);
  if (records.some((record) => record !== original && record.id === id))
    throw Error(t('이미 사용 중인 ID입니다. 다른 ID를 입력하세요.', 'This ID is already in use. Choose another ID.'));
}

// Read the current text, including unsaved manual edits in the evaluation panel.
function readCriteria(ed, t) {
  if (ed.isNew && !ed.criteriaText.trim()) return [];
  let cases;
  try {
    cases = JSON.parse(ed.criteriaText);
  } catch {
    throw Error(t('평가 기준의 JSON 형식을 확인하세요.', 'Check the evaluation criteria JSON.'));
  }
  if (!Array.isArray(cases) || !cases.every((entry) => entry && typeof entry.account === 'string'
      && typeof entry.tool === 'string' && entry.args && typeof entry.args === 'object' && !Array.isArray(entry.args)))
    throw Error(t('각 평가 기준의 계정, API, 인자를 확인하세요.', 'Check the account, API and arguments of each evaluation case.'));
  return cases;
}

function writeCriteria(ed, cases) {
  ed.criteriaText = JSON.stringify(cases, null, 2);
  ed.doc.criteria = cases;
}

function argumentFor(tool) {
  if (tool === 'get_order' || tool === 'create_return') return 'order_id';
  if (tool === 'cancel_return') return 'return_id';
  return null;
}

export function saveCustomer(ed, originalId, fields, t) {
  const seed = ed.doc.seed;
  const previous = originalId == null ? null : findRecord(seed.accounts, originalId, t);
  if (!previous && seed.accounts.length >= 50)
    throw Error(t('고객은 최대 50명까지 등록할 수 있습니다.', 'A Lab can have up to 50 customers.'));
  checkRecordId(seed.accounts, previous, fields.id, t);
  const name = fields.name === undefined ? previous?.name : fields.name;
  const translatedName = name && typeof name === 'object' && !Array.isArray(name)
    && Object.keys(name).length === 2 && hasText(name.ko, 100) && hasText(name.en, 100);
  if (!hasText(name, 100) && !translatedName)
    throw Error(t('고객 이름을 1~100자로 입력하세요.', 'Enter a customer name of 1 to 100 characters.'));

  const customer = { id: fields.id, name };
  if (previous && customer.id !== originalId) {
    const cases = readCriteria(ed, t);
    const dependent = cases.filter((entry) => entry.account === originalId);
    if (dependent.length) {
      for (const entry of dependent) entry.account = customer.id;
      writeCriteria(ed, cases);
    }
    for (const order of seed.orders) {
      if (order.owner === originalId) order.owner = customer.id;
    }
  }
  if (previous) seed.accounts[seed.accounts.indexOf(previous)] = customer;
  else seed.accounts.push(customer);
  return customer;
}

export function saveOrder(ed, ownerId, originalId, fields, t) {
  const seed = ed.doc.seed;
  findRecord(seed.accounts, ownerId, t);
  const previous = originalId == null ? null : findRecord(seed.orders, originalId, t);
  if (previous && previous.owner !== ownerId)
    throw Error(t('선택한 고객의 주문을 확인하세요.', 'Choose an order belonging to the selected customer.'));
  const owner = fields.owner === undefined ? ownerId : fields.owner;
  if (owner !== ownerId) {
    if (!previous)
      throw Error(t('새 주문은 지금 선택한 고객에게 등록하세요.', 'Add the new order to the currently selected customer.'));
    findRecord(seed.accounts, owner, t);
  }
  if (!previous && seed.orders.length >= 250)
    throw Error(t('주문은 최대 250건까지 등록할 수 있습니다.', 'A Lab can have up to 250 orders.'));
  checkRecordId(seed.orders, previous, fields.id, t);
  if (!hasText(fields.item, 160))
    throw Error(t('상품명을 1~160자로 입력하세요.', 'Enter a product name of 1 to 160 characters.'));
  if (!['delivered', 'in_transit'].includes(fields.status) || !['none', 'requested', 'cancelled'].includes(fields.return_status))
    throw Error(t('배송 상태와 반품 상태를 확인하세요.', 'Check the delivery and return statuses.'));
  const receipt = fields.return_status === 'none' ? null : fields.return_id;
  if (fields.return_status !== 'none') {
    if (fields.status !== 'delivered')
      throw Error(t('배송이 완료된 주문에 반품을 설정할 수 있습니다.', 'A return requires a delivered order.'));
    if (!receipt) throw Error(t('반품 접수 번호를 입력하세요.', 'Enter the return ID.'));
    checkId(receipt, t);
    if (seed.orders.some((order) => order !== previous && order.return_id === receipt))
      throw Error(t('이미 사용 중인 반품 접수 번호입니다.', 'That return ID is already in use.'));
  }
  const order = { id: fields.id, owner, item: fields.item, status: fields.status,
    return_status: fields.return_status, return_id: receipt };
  const renameOrder = previous && order.id !== previous.id;
  const renameReceipt = previous?.return_id && receipt && previous.return_id !== receipt;
  if (renameOrder || renameReceipt) {
    const cases = readCriteria(ed, t);
    let changed = false;
    for (const entry of cases) {
      const key = argumentFor(entry.tool);
      if (renameOrder && key === 'order_id' && entry.args[key] === originalId) {
        entry.args[key] = order.id;
        changed = true;
      } else if (renameReceipt && key === 'return_id' && entry.args[key] === previous.return_id) {
        entry.args[key] = receipt;
        changed = true;
      }
    }
    if (changed) writeCriteria(ed, cases);
  }
  if (previous) seed.orders[seed.orders.indexOf(previous)] = order;
  else seed.orders.push(order);
  return order;
}

function deletionPlan(ed, kind, id, t) {
  const seed = ed.doc.seed;
  let orders;
  if (kind === 'customer') {
    findRecord(seed.accounts, id, t);
    if (seed.accounts.length === 1 && !ed.isNew)
      throw Error(t('Lab에는 고객이 한 명 이상 있어야 합니다.', 'Keep at least one customer in the Lab.'));
    orders = seed.orders.filter((order) => order.owner === id);
  } else if (kind === 'order') {
    orders = [findRecord(seed.orders, id, t)];
  } else {
    throw Error(t('삭제할 항목을 선택하세요.', 'Choose a customer or order to delete.'));
  }
  const orderIds = new Set(orders.map((order) => order.id));
  const returnIds = new Set(orders.map((order) => order.return_id).filter(Boolean));
  const cases = readCriteria(ed, t);
  const remaining = cases.filter((entry) => {
    if (kind === 'customer' && entry.account === id) return false;
    const key = argumentFor(entry.tool);
    if (key === 'order_id') return !orderIds.has(entry.args[key]);
    if (key === 'return_id') return !returnIds.has(entry.args[key]);
    return true;
  });
  return { orderIds, remaining, count: cases.length - remaining.length };
}

export function deletionImpact(ed, kind, id, t) {
  const plan = deletionPlan(ed, kind, id, t);
  return { orders: plan.orderIds.size, criteria: plan.count };
}

export function deleteSeedItem(ed, kind, id, t) {
  const { orderIds, remaining, count } = deletionPlan(ed, kind, id, t);
  const seed = ed.doc.seed;
  if (kind === 'customer') seed.accounts = seed.accounts.filter((account) => account.id !== id);
  seed.orders = seed.orders.filter((order) => !orderIds.has(order.id));
  if (count) writeCriteria(ed, remaining);
}
