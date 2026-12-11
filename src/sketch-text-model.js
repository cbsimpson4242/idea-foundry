// The data of sketch text (see sketch-text.js for its geometry): the bundled font families, the entity's fields and their
// validation, and the profile keys of a text. Pure and light (no font parsing), so the project format can check text without
// loading a font.

// The families on offer, in menu order, with the file of each style the family has (src/fonts/, THIRD_PARTY.md). Bold and Italic
// are offered only where the family has those files.
export const FONTS = [
  { family: 'Cantarell', label: 'Cantarell (sans-serif)', styles: { regular: 'Cantarell-Regular.ttf', bold: 'Cantarell-Bold.ttf', italic: 'Cantarell-Italic.ttf', boldItalic: 'Cantarell-BoldItalic.ttf' } },
  { family: 'B612 Mono', label: 'B612 Mono (monospaced)', styles: { regular: 'B612Mono-Regular.ttf' } },
];
export const DEFAULT_FONT = FONTS[0].family;
export const FONT_FILES = [...new Set(FONTS.flatMap((font) => Object.values(font.styles)))];
export const styleKey = (bold, italic) => (bold ? (italic ? 'boldItalic' : 'bold') : (italic ? 'italic' : 'regular'));
export const familyOf = (family) => FONTS.find((font) => font.family === family) ?? null;
export const hasStyle = (family, bold, italic) => Boolean(familyOf(family)?.styles[styleKey(bold, italic)]);
export const fontFile = (family, bold = false, italic = false) => familyOf(family)?.styles[styleKey(bold, italic)] ?? null;

// The font files the sketch text of a list of features uses (every text: construction text is drawn too), each once.
export function fontFilesOf(features) {
  const files = new Set();
  for (const feature of features ?? []) {
    if (feature?.type !== 'sketch' || !Array.isArray(feature.entities)) continue;
    for (const entity of feature.entities) {
      if (entity?.kind !== 'text') continue;
      const file = fontFile(entity.font, Boolean(entity.bold), Boolean(entity.italic));
      if (file) files.add(file);
    }
  }
  return [...files];
}

export const H_ALIGN = ['left', 'center', 'right'];
export const V_ALIGN = ['bottom', 'middle', 'top'];
export const MAX_TEXT_LENGTH = 2000;
export const MIN_TEXT_HEIGHT = 1e-3;
export const MAX_TEXT_HEIGHT = 1e5;
export const isText = (entity) => entity?.kind === 'text';
export const TEXT_KEY = 'text:';
export const textKey = (id) => `${TEXT_KEY}${id}`;
// The text entity a whole-text profile key stands for, or null.
export const wholeTextId = (key) => (typeof key === 'string' && key.startsWith(TEXT_KEY) && !key.slice(TEXT_KEY.length).includes(':') ? key.slice(TEXT_KEY.length) : null);
// The text whose baseline is `lineId`, or null.
export const textOfLine = (sketch, lineId) => sketch?.entities?.find((e) => e.kind === 'text' && e.line === lineId) ?? null;
// `ids` with the baseline of every text among them and the text of every baseline among them, in order, without repeats.
export function withTextBaselines(sketch, ids) {
  const out = [];
  const add = (id) => { if (id && !out.includes(id)) out.push(id); };
  for (const id of ids) {
    const entity = sketch?.entities?.find((e) => e.id === id);
    if (entity?.kind === 'text') { add(entity.line); add(id); continue; }
    add(id);
    const text = entity?.kind === 'line' ? textOfLine(sketch, id) : null;
    if (text) add(text.id);
  }
  return out;
}
// Character identities. A profile key of one letter names the letter by an identity, not by its position, so a pick follows the
// letter when the string is edited: `charIds` (one non-negative integer per code point of `text`, line breaks included) and
// `nextCharId` (the next unused identity, so a removed letter's identity is never given to another). Both are left out while every
// identity is still its position (a text that was never edited, or whose edits only appended), which is how a new text starts.
const codePoints = (text) => [...String(text ?? '')];
export const charIdsOf = (entity) => entity.charIds ?? codePoints(entity.text).map((_, i) => i);
export const nextCharIdOf = (entity) => entity.nextCharId ?? codePoints(entity.text).length;
// The longest common subsequence of two arrays as pairs [i, j] (dynamic programming; trivial ends are matched first by the caller).
function commonPairs(a, b) {
  const n = a.length, m = b.length;
  if (!n || !m || n * m > 4e6) return [];
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  const pairs = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[i] === b[j]) { pairs.push([i, j]); i++; j++; } else if (table[i + 1][j] >= table[i][j + 1]) i++; else j++;
  }
  return pairs;
}
// The identity fields of `before` edited to the string `text`: every character kept by the edit (the longest common subsequence of
// the old and new strings) keeps its identity, every new one gets a fresh one. -> { charIds, nextCharId } or {} (identities are
// the positions).
export function carryCharIds(before, text) {
  const old = codePoints(before.text), now = codePoints(text);
  const oldIds = charIdsOf(before);
  let next = nextCharIdOf(before);
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) start++;
  let end = 0;
  while (end < old.length - start && end < now.length - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  const ids = new Array(now.length);
  for (let i = 0; i < start; i++) ids[i] = oldIds[i];
  for (let k = 1; k <= end; k++) ids[now.length - k] = oldIds[old.length - k];
  for (const [i, j] of commonPairs(old.slice(start, old.length - end), now.slice(start, now.length - end))) ids[start + j] = oldIds[start + i];
  for (let j = 0; j < now.length; j++) if (ids[j] === undefined) ids[j] = next++;
  return ids.every((id, i) => id === i) && next === now.length ? {} : { charIds: ids, nextCharId: next };
}

// The path of a text's height among the sketch's model parameters (parameters.js).
export const textHeightPath = (id) => `text.${id}.height`;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f]/;
// The text as stored: line breaks normalised to '\n', tabs as spaces.
export const cleanText = (value) => String(value ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');

// Checks a text entity's own fields (its baseline is checked with the sketch, sketch-model.js). Throws a message.
export function validateTextFields(entity) {
  const fail = (message) => { throw new Error(`Sketch text ${entity.id} ${message}`); };
  if (typeof entity.text !== 'string' || !entity.text.trim()) fail('needs some text.');
  if ([...entity.text].length > MAX_TEXT_LENGTH) fail(`is longer than ${MAX_TEXT_LENGTH} characters.`);
  if (CONTROL.test(entity.text)) fail('contains a control character.');
  if (!familyOf(entity.font)) fail(`uses a font that is not bundled (${String(entity.font)}).`);
  for (const flag of ['bold', 'italic', 'mirror']) if (entity[flag] !== undefined && typeof entity[flag] !== 'boolean') fail(`has an invalid ${flag} flag.`);
  if (!hasStyle(entity.font, Boolean(entity.bold), Boolean(entity.italic))) fail(`asks for a style the font ${entity.font} does not have.`);
  if (!Number.isFinite(entity.height) || entity.height < MIN_TEXT_HEIGHT || entity.height > MAX_TEXT_HEIGHT) fail(`needs a height from ${MIN_TEXT_HEIGHT} to ${MAX_TEXT_HEIGHT} mm.`);
  if (!H_ALIGN.includes(entity.halign)) fail('has an unknown horizontal alignment.');
  if (!V_ALIGN.includes(entity.valign)) fail('has an unknown vertical alignment.');
  if (typeof entity.line !== 'string' || !entity.line) fail('has no baseline.');
  if ((entity.charIds === undefined) !== (entity.nextCharId === undefined)) fail('has character identities without their counter.');
  if (entity.charIds !== undefined) {
    const ids = entity.charIds, next = entity.nextCharId;
    if (!Number.isSafeInteger(next) || next < 0) fail('has an invalid character identity counter.');
    if (!Array.isArray(ids) || ids.length !== codePoints(entity.text).length) fail('needs one character identity per character.');
    if (!ids.every((id) => Number.isSafeInteger(id) && id >= 0 && id < next) || new Set(ids).size !== ids.length) fail('has invalid character identities.');
  }
}
