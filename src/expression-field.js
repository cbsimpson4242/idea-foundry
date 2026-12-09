// The one numeric-field mechanism every command panel uses: a field accepts a number or an expression (`width / 2 + 3 mm`, `d4 * 2`)
// evaluated against the document's parameters (parameters.js), and a feature built from fields stores each expression beside its
// evaluated number (`feature.expressions[path]`).
//
//   Reading      fieldNumber(text, unit)          the value of what was typed (NaN when it is empty or invalid), in mm / deg
//   Building     const r = expressionRecorder();   r.num(path, text, unit) reads a field and remembers an expression for `path`;
//                r.attach(feature)                 gives the feature its expressions (only for inputs it stores)
//   Loading      fieldText(feature, path, format)  what a field shows when a feature is edited again: its expression, or the number
//   The DOM      installExpressionFields(root)     turns the numeric inputs of the panels into expression fields: the `fx`
//                                                  indication with the value (or what is wrong with the expression) beside a field
//                                                  that holds an expression, and Up / Down stepping of plain numbers
// A handle drag writes a plain number into the panel's text, which is how a drag replaces an expression, as in Fusion.
import { ExpressionError, evaluateExpression, formatInUnit, isPlainNumber } from './expressions.js';
import { evaluateParameters, getPath, inputText } from './parameters.js';

let context = { key: null, values: new Map(), errors: new Map(), evaluation: null };
// The parameters fields evaluate against: the committed document. Cheap to call on every render (recomputed only when the
// document changes: `key` is the editor's documentId).
export function updateParameterContext(state) {
  const key = state?.documentId ?? null;
  if (key !== null && key === context.key) return context.evaluation;
  const features = state?.features ?? [];
  const metadata = state?.metadata ?? {};
  const evaluation = evaluateParameters(features, metadata);
  context = { key, values: evaluation.values, errors: evaluation.errors, evaluation };
  return evaluation;
}
export const parameterContext = () => context.evaluation;
const lookup = (name) => {
  const found = context.values.get(name);
  if (found) return found;
  if (context.errors.has(name)) throw new ExpressionError(`"${name}" has an error: ${context.errors.get(name)}`);
  throw new ExpressionError(/^d[1-9][0-9]*$/.test(name) ? `"${name}" does not exist.` : `Unknown parameter "${name}".`);
};

// { value, error, expression }: what a field's text means. `expression` is the trimmed text when it is not a plain number.
export function readField(text, unit = 'mm') {
  const typed = String(text ?? '').trim();
  if (!typed) return { value: NaN, error: '', expression: null };
  if (isPlainNumber(typed)) return { value: Number(typed), error: '', expression: null };
  try { return { value: evaluateExpression(typed, unit, lookup), error: '', expression: typed }; } catch (cause) {
    if (!(cause instanceof ExpressionError)) throw cause;
    return { value: NaN, error: cause.message, expression: typed };
  }
}
export const fieldNumber = (text, unit = 'mm') => readField(text, unit).value;
// A field's text that is an expression, or null for a number (or nothing).
export const fieldExpression = (text) => readField(text, '').expression;
export const fieldText = (feature, path, format = String) => inputText(feature, path, format);

export function expressionRecorder() {
  const expressions = {};
  return {
    num(path, text, unit = 'mm') {
      const result = readField(text, unit);
      if (result.expression) expressions[path] = result.expression; else delete expressions[path];
      return result.value;
    },
    // Remember an expression for `path` without reading (a value computed elsewhere from the same text).
    note(path, text) { const typed = String(text ?? '').trim(); if (typed && !isPlainNumber(typed)) expressions[path] = typed; else delete expressions[path]; },
    get expressions() { return { ...expressions }; },
    attach(feature) {
      if (!feature || typeof feature !== 'object') return feature;
      const next = { ...feature };
      delete next.expressions;
      const kept = Object.entries(expressions).filter(([path]) => Number.isFinite(getPath(next, path)));
      if (kept.length) next.expressions = Object.fromEntries(kept);
      return next;
    },
  };
}

// `feature` without the expressions whose value is no longer the number its input holds: what a drag on the canvas did, which
// replaces an expression with a plain number (as in Fusion).
export function keepMatchingExpressions(feature) {
  if (!feature?.expressions) return feature;
  const kept = Object.entries(feature.expressions).filter(([path, text]) => {
    const stored = getPath(feature, path);
    const read = [readField(text, 'mm'), readField(text, 'deg'), readField(text, '')].find((item) => !item.error && Number.isFinite(item.value));
    return Number.isFinite(stored) && read && Math.abs(read.value - stored) <= 1e-9 * Math.max(1, Math.abs(stored));
  });
  if (kept.length === Object.keys(feature.expressions).length) return feature;
  const next = { ...feature };
  if (kept.length) next.expressions = Object.fromEntries(kept); else delete next.expressions;
  return next;
}

// ---- DOM ---------------------------------------------------------------------------------------------------------------------
// The panels whose numeric inputs are dimension fields (every Solid tab command, the sketch palette and the on-canvas fields);
// other numeric inputs (material density, Inspect, analysis and import settings) stay plain numbers.
const PANELS = ['box-panel', 'move-panel', 'extrude-panel', 'round-panel', 'plane-panel', 'thread-panel', 'pattern-panel', 'shell-panel', 'split-panel',
  'modify-panel', 'form-panel', 'create-panel', 'align-panel', 'sketch-panel', 'sketch-pattern-panel', 'insert-panel', 'combine-panel'];
const ALLOWED = [...PANELS.map((id) => `#${id}`), '.dim-label', '[data-expression]'].join(', ');
const EXCLUDED = '[data-plain-number]';
const fields = new Set();
// The unit a field is in: its data-unit, the unit label beside it, or millimetres.
export function unitOfField(input) {
  if (input.dataset.unit !== undefined) return input.dataset.unit;
  const scope = input.closest('.field, label, .panel-row');
  const label = scope?.querySelector('.unit')?.textContent?.trim() ?? '';
  if (label) return /^(?:deg|°)$/.test(label) ? 'deg' : label === 'mm' ? 'mm' : '';
  const text = scope?.textContent ?? '';
  if (/\((?:deg|°)\)/.test(text)) return 'deg';
  if (/\(mm\)/.test(text)) return 'mm';
  return input.inputMode === 'numeric' ? '' : 'mm';
}
function badgeOf(input) {
  let badge = input.nextElementSibling?.classList?.contains('fx-badge') ? input.nextElementSibling : null;
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'fx-badge';
    badge.setAttribute('role', 'status');
    badge.hidden = true;
    input.after(badge);
  }
  return badge;
}
// Shows a field's expression state: `fx = 12.5 mm` beside it, or what is wrong with the expression (aria-invalid, red).
export function refreshField(input) {
  if (!input.isConnected) { fields.delete(input); return; }
  const result = readField(input.value, unitOfField(input));
  const expression = Boolean(result.expression);
  input.classList.toggle('has-expression', expression);
  input.toggleAttribute('data-expression-error', Boolean(result.error));
  if (result.error) { input.setAttribute('aria-invalid', 'true'); input.dataset.fxInvalid = '1'; } else if (input.dataset.fxInvalid) { input.removeAttribute('aria-invalid'); delete input.dataset.fxInvalid; }
  // A floating field (the inline sketch dimension editor) has no room for a badge: its dimension label shows fx: instead.
  if (input.dataset.noBadge !== undefined) return;
  const badge = expression ? badgeOf(input) : (input.nextElementSibling?.classList?.contains('fx-badge') ? input.nextElementSibling : null);
  if (!badge) return;
  badge.hidden = !expression;
  if (!expression) return;
  const unit = unitOfField(input);
  const text = result.error ? `fx: ${result.error}` : `fx: ${formatInUnit(result.value, unit, 3)}`;
  if (badge.textContent !== text) badge.textContent = text;
  badge.classList.toggle('error', Boolean(result.error));
  badge.title = result.error ? `${input.value.trim()}: ${result.error}` : `${input.value.trim()} = ${formatInUnit(result.value, unit, 6)}`;
}
export function refreshExpressionFields() { for (const input of fields) refreshField(input); }

function adopt(input) {
  if (fields.has(input) || !input.closest(ALLOWED) || input.closest(EXCLUDED)) return;
  if (input.type === 'number') {
    // A number input cannot hold "width / 2": keep its step for Up / Down and let it take any text.
    input.dataset.step = input.step && input.step !== 'any' ? input.step : '';
    if (input.min !== '') input.dataset.min = input.min;
    if (input.max !== '') input.dataset.max = input.max;
    input.type = 'text';
    if (!input.inputMode) input.inputMode = input.dataset.step === '1' ? 'numeric' : 'decimal';
  }
  input.dataset.expressionField = '';
  input.spellcheck = false;
  input.autocomplete = 'off';
  fields.add(input);
  refreshField(input);
}
const FIELD_SELECTOR = 'input[type="number"], input[data-expression], input[inputmode="decimal"], input[inputmode="numeric"]';
const candidates = (root) => [...(root.querySelectorAll?.(FIELD_SELECTOR) ?? [])];
// Plain-number stepping for the converted fields: Up / Down add the field's step (1 by default), within its min and max.
function onKey(event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !fields.has(input) || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.altKey || event.ctrlKey || event.metaKey) return;
  if (!isPlainNumber(input.value)) return;
  event.preventDefault();
  const step = Number(input.dataset.step) || 1;
  let next = Number(input.value) + (event.key === 'ArrowUp' ? step : -step);
  if (input.dataset.min !== undefined) next = Math.max(Number(input.dataset.min), next);
  if (input.dataset.max !== undefined) next = Math.min(Number(input.dataset.max), next);
  input.value = String(Math.round(next * 1e9) / 1e9);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
let installed = false;
export function installExpressionFields(root = document) {
  for (const input of candidates(root)) adopt(input);
  if (installed) return;
  installed = true;
  const scope = root === document ? document.body : root;
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;
      if (node.matches(FIELD_SELECTOR)) adopt(node);
      for (const input of candidates(node)) adopt(input);
    }
  }).observe(scope, { childList: true, subtree: true });
  document.addEventListener('input', (event) => { if (fields.has(event.target)) refreshField(event.target); }, true);
  document.addEventListener('keydown', onKey, true);
}
