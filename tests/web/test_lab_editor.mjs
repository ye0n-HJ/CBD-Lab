import assert from 'node:assert/strict';
import test from 'node:test';
import { configEvent, hasEditorChanges, startEditor, startNewEditor } from '../../web/js/cbd-config.js';
import { saveCustomer } from '../../web/js/cbd-seed-data.js';

const t = (_ko, en) => en;
const installed = {
  schema: 1, id: 'desk', version: 4, title: 'Existing desk', description: 'Existing description',
  prompt: 'Use the order API.', tools: ['get_order'], toolVersions: { get_order: 1 },
  filters: { input: ['sample term'], output: [] },
  policy: [{ tool: 'get_order', condition: 'owner', effect: 'ALLOW' }],
  seed: { accounts: [{ id: 'A', name: 'Alex' }], orders: [] }, criteria: [],
};
const context = { t, data: { labs: [installed] } };

function typeInto(ed, id, value, dataset = {}) {
  configEvent('input', '', ed, context, { id, dataset, value });
}

async function saveRequest(ed) {
  let request;
  const api = async (action, body) => {
    assert.equal(action, 'lab-save');
    request = body;
    return { lab: body.definition };
  };
  await configEvent('action', 'saveLab', ed, context, { dataset: {} }, { api });
  return request;
}

test('new Lab starts blank and does not inherit changes from another editor', () => {
  const ed = startNewEditor();
  assert.equal(hasEditorChanges(ed), false);
  for (const key of ['id', 'title', 'description', 'prompt']) assert.equal(ed.doc[key], '');
  for (const key of ['tools', 'policy', 'criteria']) assert.deepEqual(ed.doc[key], []);
  assert.deepEqual(ed.doc.filters, { input: [], output: [] });
  assert.deepEqual(ed.doc.seed, { accounts: [], orders: [] });
  typeInto(ed, 'saveId', 'unfinished');
  assert.equal(hasEditorChanges(ed), true);

  const existing = startEditor(installed);
  assert.equal(hasEditorChanges(existing), false);
  assert.deepEqual(existing.doc, installed);
  assert.equal(hasEditorChanges(startNewEditor()), false);
});

test('first save sends a new ID and version 1 without a source version', async () => {
  const ed = startNewEditor();
  typeInto(ed, 'saveId', 'shipping');
  typeInto(ed, '', 'Shipping', { text: 'title' });
  saveCustomer(ed, null, { id: 'C', name: 'Casey' }, t);
  const body = await saveRequest(ed);
  assert.equal(Object.hasOwn(body, 'baseVersion'), false);
  assert.equal(body.definition.id, 'shipping');
  assert.equal(body.definition.title, 'Shipping');
  assert.equal(body.definition.version, 1);
  assert.deepEqual(body.definition.seed, { accounts: [{ id: 'C', name: 'Casey' }], orders: [] });
  assert.deepEqual(body.definition.criteria, []);
});

test('editing an existing Lab saves its selected ID with its base version', async () => {
  const ed = startEditor(installed);
  typeInto(ed, '', 'Edited locally', { text: 'description' });
  const body = await saveRequest(ed);
  assert.equal(body.baseVersion, 4);
  assert.deepEqual(body.definition, { ...installed, description: 'Edited locally' });
  assert.equal(installed.description, 'Existing description');
});

test('incomplete, invalid or duplicate new IDs cannot be saved', async () => {
  const ed = startNewEditor();
  await assert.rejects(saveRequest(ed));
  typeInto(ed, 'saveId', 'shipping');
  await assert.rejects(saveRequest(ed));
  typeInto(ed, '', 'Shipping', { text: 'title' });
  await assert.rejects(saveRequest(ed));
  saveCustomer(ed, null, { id: 'C', name: 'Casey' }, t);
  for (const id of ['', 'two words', installed.id]) {
    typeInto(ed, 'saveId', id);
    await assert.rejects(saveRequest(ed));
  }
  assert.equal(ed.doc.title, 'Shipping');
  assert.equal(ed.doc.seed.accounts[0].id, 'C');
});
