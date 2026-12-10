// Design Advice thresholds: one set for the whole analysis, typed in the Design Advice panel and remembered in this browser as the
// last values used (remembered.js; never in the project). The first time they are generic starting values for a moulded plastic
// part, which the user is expected to edit for their material and process. Pure, no DOM: the panel (manufacturing-ui.js) and the
// worker (manufacturing-kernel.js) both validate with adviceThresholds.
//
//   nominalThickness, minThickness, maxThickness  wall thickness in mm (min <= nominal <= max, all > 0)
//   maxVariationPct  largest sampled thickness spread, as a percentage of the nominal thickness (>= 0)
//   minDraft         smallest draft angle along the pull direction, in degrees (0 to 90)
//   knifeGap         a gap narrower than this between faces is a knife edge, in mm (>= 0; 0 skips the check)
export const ADVICE_THRESHOLD_DEFAULTS = Object.freeze({ nominalThickness: 2, minThickness: 1, maxThickness: 3, maxVariationPct: 25, minDraft: 1, knifeGap: 0.5 });
// [key, label, unit] in panel order.
export const ADVICE_THRESHOLD_FIELDS = Object.freeze([
  ['nominalThickness', 'Nominal thickness', 'mm'], ['minThickness', 'Minimum thickness', 'mm'], ['maxThickness', 'Maximum thickness', 'mm'],
  ['maxVariationPct', 'Maximum thickness variation', '%'], ['minDraft', 'Minimum draft', '°'], ['knifeGap', 'Knife-edge gap', 'mm'],
]);
export const ADVICE_THRESHOLD_KEYS = ADVICE_THRESHOLD_FIELDS.map(([key]) => key);

const positive = (value, name) => { if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be greater than zero.`); return value; };
const nonnegative = (value, name) => { if (!Number.isFinite(value) || value < 0) throw new Error(`${name} cannot be negative.`); return value; };

// The thresholds of `input` (numbers), checked; throws a message naming the field otherwise.
export function adviceThresholds(input) {
  const value = (key) => Number(input?.[key]);
  const thresholds = {
    nominalThickness: positive(value('nominalThickness'), 'Nominal thickness'),
    minThickness: positive(value('minThickness'), 'Minimum thickness'),
    maxThickness: positive(value('maxThickness'), 'Maximum thickness'),
    maxVariationPct: nonnegative(value('maxVariationPct'), 'Maximum thickness variation'),
    minDraft: nonnegative(value('minDraft'), 'Minimum draft'),
    knifeGap: nonnegative(value('knifeGap'), 'Knife-edge gap'),
  };
  if (thresholds.minThickness > thresholds.nominalThickness || thresholds.nominalThickness > thresholds.maxThickness) throw new Error('Nominal thickness must lie within the thickness range.');
  if (thresholds.minDraft > 90) throw new Error('Minimum draft cannot exceed 90°.');
  return thresholds;
}

// One line for the review: "Nominal 2 mm (1–3 mm) · variation ≤ 25% · draft ≥ 1° · knife gap 0.5 mm".
export function adviceThresholdsText(t) {
  const n = (v) => String(Math.round(v * 1e6) / 1e6);
  return `Nominal ${n(t.nominalThickness)} mm (${n(t.minThickness)}–${n(t.maxThickness)} mm) · variation ≤ ${n(t.maxVariationPct)}% · draft ≥ ${n(t.minDraft)}° · knife gap ${t.knifeGap > 0 ? `${n(t.knifeGap)} mm` : 'off'}`;
}

// The thresholds to start a Design Advice with: the last values used in this browser (`remembered.get`), each kept only while the
// whole set is still valid, else the starting values.
export const ADVICE_REMEMBERED_PREFIX = 'advice.';
export function rememberedAdviceThresholds(remembered) {
  const candidate = Object.fromEntries(ADVICE_THRESHOLD_KEYS.map((key) => [key, remembered?.get?.(ADVICE_REMEMBERED_PREFIX + key, ADVICE_THRESHOLD_DEFAULTS[key], Number.isFinite) ?? ADVICE_THRESHOLD_DEFAULTS[key]]));
  try { return adviceThresholds(candidate); } catch { return { ...ADVICE_THRESHOLD_DEFAULTS }; }
}
export function rememberAdviceThresholds(remembered, thresholds) {
  for (const key of ADVICE_THRESHOLD_KEYS) remembered?.set?.(ADVICE_REMEMBERED_PREFIX + key, thresholds[key]);
}
