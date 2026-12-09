import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LAST_VALUES_KEY, MAX_VALUES, VIEW_PREFERENCES_KEY, committedTexts, createRemembered, storableValue } from '../src/remembered.js';

// A Storage-like map; `broken` makes every call throw (blocked site data, a full quota).
function memoryStorage({ broken = false, full = false } = {}) {
  const items = new Map();
  return {
    items,
    getItem(key) { if (broken) throw new Error('blocked'); return items.has(key) ? items.get(key) : null; },
    setItem(key, value) { if (broken || full) throw new Error('QuotaExceededError'); items.set(key, String(value)); },
    removeItem(key) { items.delete(key); },
  };
}

test('a committed value is the next default; nothing stored gives the built-in default', () => {
  const storage = memoryStorage();
  const values = createRemembered({ storage });
  assert.equal(values.get('shell.inside', '2'), '2', 'clean profile: the built-in default');
  assert.equal(values.set('shell.inside', '3'), true);
  assert.equal(values.get('shell.inside', '2'), '3');
  // A new store on the same storage (a reload) reads it back.
  assert.equal(createRemembered({ storage }).get('shell.inside', '2'), '3');
  assert.deepEqual(JSON.parse(storage.items.get(LAST_VALUES_KEY)), { version: 1, values: { 'shell.inside': '3' } });
});

test('an expression is remembered as typed; booleans and numbers are kept too', () => {
  const values = createRemembered({ storage: memoryStorage() });
  values.set('fillet.size', 'wall / 2');
  values.set('grid', false);
  values.set('count', 4);
  assert.equal(values.get('fillet.size', '1'), 'wall / 2');
  assert.equal(values.get('grid', true), false);
  assert.equal(values.get('count', 1), 4);
});

test('the caller\'s check decides whether a stored value is still usable', () => {
  const values = createRemembered({ storage: memoryStorage() });
  values.set('shell.direction', 'sideways');
  assert.equal(values.get('shell.direction', 'inside', (value) => ['inside', 'outside', 'both'].includes(value)), 'inside');
  values.set('shell.direction', 'both');
  assert.equal(values.get('shell.direction', 'inside', (value) => ['inside', 'outside', 'both'].includes(value)), 'both');
  // A check that throws counts as a refusal.
  assert.equal(values.get('shell.direction', 'inside', () => { throw new Error('no'); }), 'inside');
});

test('missing, blocked, full or corrupt storage never fails: reads give the default, writes are forgotten', () => {
  for (const storage of [undefined, null, memoryStorage({ broken: true })]) {
    const values = createRemembered({ storage });
    assert.equal(values.get('fillet.size', '1'), '1');
    assert.equal(values.set('fillet.size', '2'), false);
    assert.equal(values.remove('fillet.size'), false);
  }
  const full = memoryStorage({ full: true });
  assert.equal(createRemembered({ storage: full }).set('fillet.size', '2'), false);
  for (const text of ['{', 'null', '[]', '42', '{"version":2,"values":{"a":"1"}}', '{"version":1,"values":[1,2]}', '{"version":1}']) {
    const storage = memoryStorage();
    storage.items.set(LAST_VALUES_KEY, text);
    const values = createRemembered({ storage });
    assert.equal(values.get('a', 'default'), 'default', text);
    assert.equal(values.set('a', '5'), true, `a corrupt record is replaced: ${text}`);
    assert.equal(values.get('a', 'default'), '5');
  }
  // Unusable entries inside a good record are skipped, the good ones kept.
  const storage = memoryStorage();
  storage.items.set(LAST_VALUES_KEY, JSON.stringify({ version: 1, values: { good: '3', bad: { nested: true }, nan: null, long: 'x'.repeat(500), 'bad name!': '1' } }));
  const values = createRemembered({ storage });
  assert.equal(values.get('good', ''), '3');
  for (const name of ['bad', 'nan', 'long', 'bad name!']) assert.equal(values.get(name, 'default'), 'default', name);
});

test('only short one-line texts, finite numbers and booleans are stored; names are checked', () => {
  assert.equal(storableValue('3'), true);
  assert.equal(storableValue(''), false);
  assert.equal(storableValue('   '), false);
  assert.equal(storableValue('a\nb'), false);
  assert.equal(storableValue('x'.repeat(121)), false);
  assert.equal(storableValue(Number.NaN), false);
  assert.equal(storableValue(Infinity), false);
  assert.equal(storableValue({}), false);
  assert.equal(storableValue([1]), false);
  const values = createRemembered({ storage: memoryStorage() });
  assert.equal(values.set('../evil', '1'), false);
  assert.equal(values.set('', '1'), false);
  assert.equal(values.set('ok.name', { body: 'f1' }), false, 'nothing structured (no document content) is stored');
});

test('the store keeps at most MAX_VALUES names, dropping the oldest written', () => {
  const storage = memoryStorage();
  const values = createRemembered({ storage });
  for (let index = 0; index < MAX_VALUES + 5; index++) values.set(`field${index}`, String(index));
  const saved = JSON.parse(storage.items.get(LAST_VALUES_KEY)).values;
  assert.equal(Object.keys(saved).length, MAX_VALUES);
  assert.equal(values.get('field0', 'gone'), 'gone');
  assert.equal(values.get(`field${MAX_VALUES + 4}`, ''), String(MAX_VALUES + 4));
  // Writing a name again makes it the newest.
  values.set('field5', 'again');
  for (let index = 0; index < MAX_VALUES - 1; index++) values.set(`more${index}`, '1');
  assert.equal(values.get('field5', 'gone'), 'again');
});

test('separate keys keep view preferences apart from tool values', () => {
  const storage = memoryStorage();
  createRemembered({ storage }).set('fillet.size', '2');
  createRemembered({ storage, key: VIEW_PREFERENCES_KEY }).set('grid', false);
  assert.equal(createRemembered({ storage }).get('grid', true), true);
  assert.equal(createRemembered({ storage, key: VIEW_PREFERENCES_KEY }).get('grid', true), false);
  assert.ok(LAST_VALUES_KEY.startsWith('idea-foundry.') && VIEW_PREFERENCES_KEY.startsWith('idea-foundry.'));
});

test('a committed feature leaves the expression typed, else its number', () => {
  const format = (value) => String(Math.round(value * 1000) / 1000);
  const shell = { type: 'shell', body: 'f1', insideThickness: 3, outsideThickness: 0, expressions: { insideThickness: 'wall + 1' } };
  assert.deepEqual(committedTexts(shell, [['shell.inside', 'insideThickness'], ['shell.outside', 'outsideThickness']], format), { 'shell.inside': 'wall + 1', 'shell.outside': '0' });
  assert.deepEqual(committedTexts({ type: 'round', size: 2.5 }, [['fillet.size', 'size']], format), { 'fillet.size': '2.5' });
  assert.deepEqual(committedTexts({ type: 'round', size: Number.NaN }, [['fillet.size', 'size']], format), {});
  assert.deepEqual(committedTexts(null, [['fillet.size', 'size']], format), {});
});
