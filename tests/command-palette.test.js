import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RECENT_COMMANDS_KEY, commandScore, describeTitle, isPaletteKey, isPaletteSpace, trackKeyboardFocus, matchScore, parseShortcut, rankCommands, readRecentCommands, rememberCommand } from '../src/command-palette.js';

const memoryStorage = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), map };
};
const cmd = (label, group, extra = {}) => ({ key: `${group}:${label}`.toLowerCase(), label, group, description: '', disabled: false, ...extra });
const COMMANDS = [
  cmd('Create Sketch', 'Create'), cmd('Extrude', 'Create'), cmd('Revolve', 'Create'), cmd('Box', 'Create'), cmd('Boundary Fill', 'Create'),
  cmd('Fillet', 'Modify', { disabled: true }), cmd('Chamfer', 'Modify', { disabled: true }), cmd('Offset Face', 'Modify'), cmd('Split Face', 'Modify'),
  cmd('Offset Plane', 'Construct', { description: 'A plane parallel to a face or plane, at a distance' }), cmd('Measure', 'Inspect'),
];
const labels = (list) => list.map((c) => c.label);

test('shortcuts are read from button titles', () => {
  assert.equal(parseShortcut('Extrude (E) — select a flat face first'), 'E');
  assert.equal(parseShortcut('Undo (Ctrl/Cmd+Z)'), 'Ctrl/Cmd+Z');
  assert.equal(parseShortcut('As-built Joint (Shift+J)'), 'Shift+J');
  assert.equal(parseShortcut('Hide the ribbon (Ctrl+F1)'), 'Ctrl+F1');
  assert.equal(parseShortcut('Fit Point Spline: click fit points (Enter ends)'), '');
  assert.equal(parseShortcut('Create Box'), '');
  assert.equal(parseShortcut(undefined), '');
});

test('descriptions drop the repeated command name', () => {
  assert.equal(describeTitle('Extrude (E) — select a flat face first', 'Extrude'), 'select a flat face first');
  assert.equal(describeTitle('Turn closed sketch profiles about an axis', 'Revolve'), 'Turn closed sketch profiles about an axis');
  assert.equal(describeTitle('', 'Box'), '');
});

test('a word matches best at the start, then at a word start, then inside, then as letters in order', () => {
  assert.ok(matchScore('Box', 'box') > matchScore('Boundary Fill', 'bo'));
  assert.ok(matchScore('Fillet', 'fil') > matchScore('Boundary Fill', 'fil'));
  assert.ok(matchScore('Boundary Fill', 'fil') > matchScore('Profile', 'fil'));
  assert.ok(matchScore('Profile', 'fil') > matchScore('Revolve', 'rvl'));
  assert.ok(matchScore('Revolve', 'rvl') > 0);
  assert.ok(matchScore('Center Circle', 'cc') > 0);
  assert.equal(matchScore('Extrude', 'xyz'), -1);
  assert.equal(matchScore('Extrude', 'xr'), -1, 'letters in order must begin a word');
  assert.equal(matchScore('Extrude', ''), 0);
});

test('every typed word must match the label, the group or the description', () => {
  assert.ok(commandScore(COMMANDS[7], 'offset face') > 0);
  assert.ok(commandScore(COMMANDS[7], 'modify offset') > 0);
  assert.equal(commandScore(COMMANDS[7], 'offset plane'), -1);
  assert.ok(commandScore(COMMANDS[9], 'parallel') > 0, 'the description is searched');
  assert.ok(commandScore(COMMANDS[9], 'offset') > commandScore(COMMANDS[9], 'parallel'), 'the label counts more');
});

test('an empty query lists recent commands first, then ribbon order', () => {
  assert.deepEqual(labels(rankCommands(COMMANDS, '')), labels(COMMANDS));
  const ranked = rankCommands(COMMANDS, '  ', ['inspect:measure', 'modify:fillet', 'create:box']);
  assert.deepEqual(labels(ranked).slice(0, 3), ['Measure', 'Box', 'Create Sketch'], 'unavailable recents keep their ribbon place');
  assert.equal(ranked.length, COMMANDS.length);
  assert.equal(new Set(ranked).size, COMMANDS.length);
});

test('a query ranks the best match first and drops the rest', () => {
  assert.deepEqual(labels(rankCommands(COMMANDS, 'fil')), ['Fillet', 'Boundary Fill']);
  assert.deepEqual(labels(rankCommands(COMMANDS, 'offset')), ['Offset Face', 'Offset Plane']);
  assert.deepEqual(labels(rankCommands(COMMANDS, 'offset', ['construct:offset plane'])), ['Offset Plane', 'Offset Face'], 'recent use breaks a tie');
  assert.deepEqual(labels(rankCommands(COMMANDS, 'face')), ['Offset Face', 'Split Face', 'Offset Plane'], 'a description match ranks last');
  assert.deepEqual(labels(rankCommands(COMMANDS, 'zzz')), []);
  // Among equal matches an available command comes before an unavailable one.
  const pair = [cmd('Split Body', 'Modify', { disabled: true }), cmd('Split Face', 'Modify')];
  assert.deepEqual(labels(rankCommands(pair, 'split')), ['Split Face', 'Split Body']);
});

test('File, Edit and View entries rank just below modeling commands', () => {
  const list = [cmd('Rename Project…', 'File', { secondary: true }), cmd('Redo', 'Edit', { secondary: true }), cmd('2-Point Rectangle', 'Sketch Create'), cmd('Save Project', 'File', { secondary: true })];
  assert.deepEqual(labels(rankCommands(list, 're')), ['2-Point Rectangle', 'Rename Project…', 'Redo']);
  assert.deepEqual(labels(rankCommands(list, 'save')), ['Save Project']);
});

test('recent commands are stored newest first, without repeats, capped', () => {
  const storage = memoryStorage();
  assert.deepEqual(readRecentCommands(storage), []);
  let recents = rememberCommand(storage, [], 'a');
  recents = rememberCommand(storage, recents, 'b');
  recents = rememberCommand(storage, recents, 'a');
  assert.deepEqual(recents, ['a', 'b']);
  assert.deepEqual(readRecentCommands(storage), ['a', 'b']);
  for (let i = 0; i < 12; i += 1) recents = rememberCommand(storage, recents, `c${i}`);
  assert.equal(recents.length, 8);
  assert.equal(recents[0], 'c11');
  storage.map.set(RECENT_COMMANDS_KEY, '{not json');
  assert.deepEqual(readRecentCommands(storage), []);
  storage.map.set(RECENT_COMMANDS_KEY, '{"a":1}');
  assert.deepEqual(readRecentCommands(storage), []);
  assert.deepEqual(readRecentCommands(undefined), []);
  assert.deepEqual(rememberCommand({ setItem() { throw new Error('full'); } }, ['x'], 'y'), ['y', 'x']);
});

test('only Ctrl+K or Cmd+K opens the palette', () => {
  const key = (over) => ({ key: 'k', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over });
  assert.equal(isPaletteKey(key({ ctrlKey: true })), true);
  assert.equal(isPaletteKey(key({ metaKey: true, key: 'K' })), true);
  assert.equal(isPaletteKey(key({})), false);
  assert.equal(isPaletteKey(key({ ctrlKey: true, shiftKey: true })), false);
  assert.equal(isPaletteKey(key({ ctrlKey: true, key: 'j' })), false);
});

test('Space opens the palette unless a field or a keyboard-focused control wants it', () => {
  const control = { name: 'button' };
  const target = (found) => ({ closest: (selector) => (selector.startsWith('input') ? found === 'field' : found === 'control') ? control : null });
  const key = (over) => ({ key: ' ', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target: target(null), ...over });
  const byKeyboard = (element) => element === control;
  assert.equal(isPaletteSpace(key({}), byKeyboard), true, 'on the canvas or the page');
  assert.equal(isPaletteSpace(key({ target: undefined })), true);
  assert.equal(isPaletteSpace(key({ target: target('field') })), false, 'typing a space in a field');
  assert.equal(isPaletteSpace(key({ target: target('control') }), byKeyboard), false, 'pressing a control reached with Tab');
  assert.equal(isPaletteSpace(key({ target: target('control') }), () => false), true, 'a button that kept focus after a mouse click');
  assert.equal(isPaletteSpace(key({ target: target('control') })), true);
  assert.equal(isPaletteSpace(key({ shiftKey: true })), false);
  assert.equal(isPaletteSpace(key({ ctrlKey: true })), false);
  assert.equal(isPaletteSpace(key({ key: 's' })), false);
  // The viewport takes the focus when a command ends (tabindex=-1): it is a surface for shortcuts, not a control.
  const surface = { hasAttribute: (name) => name === 'data-shortcut-surface' };
  const onSurface = { closest: (selector) => (selector.startsWith('input') ? null : surface) };
  assert.equal(isPaletteSpace(key({ target: onSurface }), (element) => element === surface), true, 'the viewport after a command ends, even reached with the keyboard');
});

test('keyboard focus is noted when focus arrives and forgotten when it leaves', () => {
  const listeners = {};
  const doc = { addEventListener: (type, fn) => { listeners[type] = fn; } };
  const reached = trackKeyboardFocus(doc);
  const tabbed = { matches: () => true }, clicked = { matches: () => false };
  const group = { contains: (node) => node === tabbed };
  assert.equal(reached(tabbed), false);
  listeners.focusin({ target: tabbed });
  assert.equal(reached(tabbed), true);
  assert.equal(reached(group), true, 'a control containing the focused element counts');
  assert.equal(reached(clicked), false);
  listeners.focusin({ target: clicked });
  assert.equal(reached(clicked), false, 'focus that arrived by mouse is not keyboard focus');
  assert.equal(reached(tabbed), false);
  listeners.focusin({ target: tabbed });
  listeners.focusout({});
  assert.equal(reached(tabbed), false);
  listeners.focusin({ target: { matches() { throw new Error('unsupported selector'); } } });
  assert.equal(reached(tabbed), false);
});
