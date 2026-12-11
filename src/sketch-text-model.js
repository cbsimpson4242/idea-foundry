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
}
