import test from 'node:test';
import assert from 'node:assert/strict';
import { cannotApplyText, commandIdOf, commandName, createRepeat, sessionCommandId, startBlockReason, switchPlan } from '../src/command-flow.js';

test('a ribbon button, its menu twin and its session share one command id', () => {
  assert.equal(commandIdOf('tool-round'), 'fillet');
  assert.equal(commandIdOf('modify-menu-round'), 'fillet');
  assert.equal(commandIdOf('tool-chamfer'), 'chamfer');
  assert.equal(commandIdOf('tool-extrude'), 'extrude');
  assert.equal(commandIdOf('create-menu-extrude'), 'extrude');
  assert.equal(commandIdOf('create-box'), 'box');
  assert.equal(commandIdOf('create-menu-box'), 'box');
  assert.equal(commandIdOf('create-sketch'), 'sketch');
  assert.equal(commandIdOf('tool-pattern'), 'pattern-rect');
  assert.equal(commandIdOf('modify-menu-pattern-circ'), 'pattern-circ');
  assert.equal(commandIdOf('tool-plane'), 'offset');
  assert.equal(commandIdOf('construct-menu-offset'), 'offset');
  assert.equal(commandIdOf('construct-menu-midplane'), 'midplane');
  assert.equal(commandIdOf('tool-new-component'), 'component');
  assert.equal(commandIdOf('assemble-menu-component'), 'component');
  assert.equal(commandIdOf('tool-as-built-joint'), 'as-built');
  assert.equal(commandIdOf('assemble-menu-as-built'), 'as-built');
  assert.equal(commandIdOf('modify-menu-delete-face'), 'delete-face');
  assert.equal(commandIdOf('', { analysis: 'measure' }), 'measure');
  assert.equal(commandIdOf('tool-measure'), 'measure');
  assert.equal(commandIdOf('', { analysis: 'section' }), 'analysis:section');
  assert.equal(commandIdOf(''), null);

  assert.equal(sessionCommandId('round', 'fillet'), 'fillet');
  assert.equal(sessionCommandId('round', 'chamfer'), 'chamfer');
  assert.equal(sessionCommandId('tool', 'cylinder'), 'cylinder');
  assert.equal(sessionCommandId('face'), 'move');
  assert.equal(sessionCommandId('modify', 'move-face'), 'move', 'Move with faces selected is still M');
  assert.equal(sessionCommandId('pattern', 'circular'), 'pattern-circ');
  assert.equal(sessionCommandId('plane', 'offset'), 'offset');
  assert.equal(sessionCommandId('profile-extrude'), 'extrude');
  assert.equal(sessionCommandId('shell'), 'shell');
});

test('commands have readable names', () => {
  assert.equal(commandName('fillet'), 'Fillet');
  assert.equal(commandName('pattern-circ'), 'Circular Pattern');
  assert.equal(commandName('analysis:centerOfMass'), 'Center of mass');
  assert.equal(commandName('joint-origin'), 'Joint origin');
  assert.equal(commandName('midplane', 'Midplane'), 'Midplane', 'the button label stands in for an unnamed id');
  assert.equal(commandName('fillet', 'Fillet command'), 'Fillet', 'a known id keeps its own name');
});

test('the reason a command cannot start names the cause that matters most', () => {
  assert.equal(startBlockReason({ engine: 'loading' }), 'The geometry engine is still loading');
  assert.equal(startBlockReason({ engine: 'restarting' }), 'The geometry engine is restarting');
  assert.equal(startBlockReason({ engine: 'error' }), 'The geometry engine has stopped: restart it first');
  assert.equal(startBlockReason({ viewportError: 'WebGL lost', engine: 'loading' }), 'The 3D view is not available');
  assert.equal(startBlockReason({ busy: 'Undo' }), 'Wait for Undo to finish (Esc stops it)');
  assert.equal(startBlockReason({ busy: 'Undo', sketch: true }), 'Wait for Undo to finish (Esc stops it)', 'busy outranks the sketch');
  assert.equal(startBlockReason({ sketch: true }), 'Finish or cancel the sketch first');
  assert.equal(startBlockReason({ open: { name: 'the joint drag', switchable: false } }), 'Finish or cancel the joint drag first');
  assert.equal(startBlockReason({ open: { name: 'Fillet', switchable: true, error: 'The radius is too large.' } }), "Fillet can't be applied: The radius is too large. Fix it or press Esc.");
  assert.equal(startBlockReason({ open: { name: 'Fillet', switchable: true } }), '', 'an open command that a start accepts does not block');
  assert.equal(startBlockReason({ open: { name: 'Fillet', switchable: true }, need: 'Needs two bodies' }), 'Needs two bodies');
  assert.equal(startBlockReason({ need: 'Needs a body with edges' }), 'Needs a body with edges');
  assert.equal(startBlockReason(), '');
});

test("an apply failure reads as one sentence, without the editor's trailing note", () => {
  assert.equal(cannotApplyText('Fillet', 'Fillet1: BRep_API: command not done. Nothing was changed.'), "Fillet can't be applied: Fillet1: BRep_API: command not done. Fix it or press Esc.");
  assert.equal(cannotApplyText('Shell', ''), "Shell can't be applied. Fix it or press Esc.");
  assert.equal(cannotApplyText('Move', 'a value is not valid'), "Move can't be applied: a value is not valid. Fix it or press Esc.");
});

test('starting a command while another is open accepts, cancels, waits or refuses', () => {
  const fillet = { id: 'fillet', name: 'Fillet', switchable: true, empty: false, error: '' };
  assert.deepEqual(switchPlan({ target: 'extrude' }), { action: 'start' });
  assert.deepEqual(switchPlan({ open: fillet, target: 'extrude' }), { action: 'accept' });
  assert.deepEqual(switchPlan({ open: fillet, target: 'fillet' }), { action: 'same' }, 'the same command again changes nothing');
  assert.deepEqual(switchPlan({ open: { ...fillet, empty: true }, target: 'shell' }), { action: 'cancel' }, 'nothing to commit: cancelled quietly');
  assert.deepEqual(switchPlan({ open: { ...fillet, empty: true, error: 'bad' }, target: 'shell' }), { action: 'cancel' }, 'an empty command has nothing to fix');
  assert.deepEqual(switchPlan({ open: { ...fillet, error: 'The radius is too large.' }, target: 'shell' }), { action: 'blocked', reason: "Fillet can't be applied: The radius is too large. Fix it or press Esc." });
  assert.deepEqual(switchPlan({ open: { id: 'library', name: 'Component Library', switchable: false }, target: 'shell' }), { action: 'blocked', reason: 'Finish or cancel Component Library first' });
  assert.deepEqual(switchPlan({ open: fillet, target: 'shell', busy: 'the timeline marker move' }), { action: 'blocked', reason: 'Wait for the timeline marker move to finish (Esc stops it)' });
  assert.deepEqual(switchPlan({ target: 'shell', busy: 'Undo' }), { action: 'blocked', reason: 'Wait for Undo to finish (Esc stops it)' }, 'busy blocks with nothing open too');
  assert.deepEqual(switchPlan({ open: fillet, target: 'shell', engine: 'loading' }), { action: 'blocked', reason: 'The geometry engine is still loading' });
  assert.deepEqual(switchPlan({ open: { id: 'sketch', switchable: false }, target: 'shell', sketch: true }), { action: 'blocked', reason: 'Finish or cancel the sketch first' });
});

test('Repeat remembers the last command started, and only commands', () => {
  const repeat = createRepeat({ repeatable: (id) => id !== 'fit' });
  assert.equal(repeat.last, null);
  assert.equal(repeat.label, 'Repeat');
  assert.equal(repeat.note({ id: 'fillet', name: 'Fillet' }), true);
  assert.equal(repeat.label, 'Repeat Fillet');
  assert.equal(repeat.note({ id: 'fit', name: 'Fit' }), false, 'not a command that is repeated');
  assert.equal(repeat.label, 'Repeat Fillet');
  assert.equal(repeat.note({ id: 'shell' }), true);
  assert.deepEqual(repeat.last, { id: 'shell', name: 'Shell', key: 'shell' }, 'a missing name comes from the id');
  assert.equal(repeat.note(null), false);
  assert.equal(repeat.note({ name: 'nothing' }), false);
  assert.equal(repeat.label, 'Repeat Shell');
  repeat.clear();
  assert.equal(repeat.last, null);
});
