// ---- Remembered values (remembered.js) --------------------------------------------
// The last committed value of a command's field is its default the next time the command opens (per browser profile, not per
// project); view choices survive a reload. With nothing stored the built-in defaults apply. Fillet and Chamfer are the exception:
// a new round starts small for its own edges (round-start.js), never at an earlier round's size.
import { methodValueSpec } from './construction-tool.js';
import { formatMm } from './box-params.js';
import { fieldNumber } from './expression-field.js';
import { VIEW_PREFERENCES_KEY, committedTexts, createRemembered } from './remembered.js';
export const lastValues = createRemembered();
export const viewPreferences = createRemembered({ key: VIEW_PREFERENCES_KEY });
// A remembered field text, kept only while it still reads as a usable value here: an expression may name a parameter this
// document lacks. `test` checks the number (a thickness must be positive, a distance not zero).
export function rememberedText(name, fallback, { unit = 'mm', test = Number.isFinite } = {}) {
  return lastValues.get(name, fallback, (text) => typeof text === 'string' && test(fieldNumber(text, unit)));
}
export const positive = (value) => Number.isFinite(value) && value > 0;
export const nonZero = (value) => Number.isFinite(value) && value !== 0;
// What a committed feature leaves for next time (editor.apply is wrapped below, so every command's OK counts, including an edit
// of an existing step and the OK a command switch makes).
export function rememberCommitted(feature) {
  if (!feature || typeof feature !== 'object') return;
  const keep = (pairs) => { for (const [name, text] of Object.entries(committedTexts(feature, pairs, formatMm))) lastValues.set(name, text); };
  switch (feature.type) {
    case 'shell':
      keep([['shell.inside', 'insideThickness'], ['shell.outside', 'outsideThickness']].filter(([, path]) => feature[path] > 0));
      if (['inside', 'outside', 'both'].includes(feature.direction)) lastValues.set('shell.direction', feature.direction);
      break;
    case 'extrude': case 'profile-extrude':
      if (!feature.extent || feature.extent.type === 'distance') keep([['extrude.distance', 'distance']]);
      break;
    case 'box': case 'cylinder': keep([[`${feature.type}.height`, 'height']]); break;
    case 'hole': keep([['hole.diameter', 'diameter'], ['hole.depth', 'depth']]); break;
    case 'offset-face': keep([['offset-face.distance', 'distance']]); break;
    case 'draft': keep([['draft.angle', 'angle']]); break;
    case 'scale': if (feature.kind === 'uniform') keep([['scale.factor', 'factor']]); break;
    case 'plane': case 'axis': case 'point': {
      const spec = methodValueSpec(feature.method, feature.along ?? null);
      if (spec) keep([[planeValueName(feature.method, feature.along ?? null), spec.key]]);
      break;
    }
    default: break;
  }
}
export const planeValueName = (method, option = null) => `construction.${method}${option ? `.${option}` : ''}`;
