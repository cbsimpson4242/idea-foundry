import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analysisProgressText } from '../src/analysis-progress.js';

test('each stage of an Inspect analysis is said in words, with how far it has got', () => {
  assert.equal(analysisProgressText({ phase: 'engine' }), 'Step 1 of 3 · Starting the analysis engine…');
  assert.equal(analysisProgressText({ phase: 'handover' }), 'Step 2 of 3 · Copying the exact model from the modeling engine…');
  assert.equal(analysisProgressText({ phase: 'preparing' }), 'Step 2 of 3 · Preparing the exact model…');
  assert.equal(analysisProgressText({ phase: 'rebuild', current: 120, total: 1309 }), 'Step 2 of 3 · Rebuilding the model for analysis: step 120 of 1,309…');
  assert.equal(analysisProgressText({ phase: 'rebuild' }), 'Step 2 of 3 · Rebuilding the model for analysis…');
  assert.equal(analysisProgressText({ phase: 'section', current: 3, total: 33 }), 'Step 3 of 3 · Cutting bodies: 3 of 33…');
  assert.equal(analysisProgressText({ phase: 'interference', current: 1, total: 6, queryIndex: 1, queryCount: 2 }), 'Step 3 of 3 · Checking body pairs: 1 of 6 (analysis 2 of 2)…');
  assert.equal(analysisProgressText({ phase: 'section', current: 40, total: 33 }), 'Step 3 of 3 · Cutting bodies: 33 of 33…', 'never past the end');
  assert.equal(analysisProgressText({ phase: 'somethingNew' }), 'Step 3 of 3 · Computing…');
  assert.equal(analysisProgressText({ phase: 'previous' }), 'Finishing an earlier calculation first…');
  assert.equal(analysisProgressText(), 'Step 3 of 3 · Computing…');
});
