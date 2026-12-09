// src/dialog-queue.js: one modal question at a time, each with its own answer; a question that no longer applies is not asked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askInTurn } from '../src/dialog-queue.js';

test('questions are asked one after the other, each answered by its own showing; one that no longer applies is not shown', async () => {
  const shown = [];
  const answers = [];
  // A dialog that stays open until it is answered.
  const ask = (label) => () => new Promise((resolve) => { shown.push(label); answers.push({ label, resolve }); });
  const first = askInTurn(ask('conflict A'));
  const second = askInTurn(ask('conflict B'));
  let closed = false;
  const third = askInTurn(ask('closed tab'), { valid: () => !closed, cancelled: 'cancel' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(shown, ['conflict A'], 'only the first is shown');
  closed = true; // the third one's tab is closed while it waits
  answers[0].resolve('force');
  assert.equal(await first, 'force');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(shown, ['conflict A', 'conflict B'], 'the second is shown once the first has closed');
  answers[1].resolve('cancel');
  assert.equal(await second, 'cancel', 'the second has its own answer');
  assert.equal(await third, 'cancel', 'not shown: its tab was closed');
  assert.deepEqual(shown, ['conflict A', 'conflict B']);
  // A question that fails does not block the ones after it.
  const failing = askInTurn(() => Promise.reject(new Error('boom')));
  const after = askInTurn(() => Promise.resolve('ok'));
  await assert.rejects(failing, /boom/);
  assert.equal(await after, 'ok');
});
