// Sketch text reads its fonts with the OpenType.js 2 parser that the pinned replicad carries inside its own bundle, through replicad's
// loadFont / getFont (src/sketch-text-fonts.js parseFont), so the app ships one copy of the parser. These checks fail with a plain
// message if a replicad update changes that contract or the parser's API, before any font is misread.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import * as replicad from 'replicad';

const bytes = (file) => { const b = readFileSync(new URL(`../src/fonts/${file}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

test('replicad parses a font from an ArrayBuffer at once: the font is in its register when loadFont returns', async () => {
  assert.equal(typeof replicad.loadFont, 'function', 'replicad no longer exports loadFont: src/sketch-text-fonts.js parseFont cannot read the bundled fonts.');
  assert.equal(typeof replicad.getFont, 'function', 'replicad no longer exports getFont: src/sketch-text-fonts.js parseFont cannot read the bundled fonts.');
  const pending = replicad.loadFont(bytes('Cantarell-Regular.ttf'), 'dependency-test/regular', true);
  const font = replicad.getFont('dependency-test/regular');
  assert.ok(font, 'replicad loadFont no longer registers a font from an ArrayBuffer before it returns (it awaits first): src/sketch-text-fonts.js parseFont needs the font synchronously and must be changed.');
  assert.equal(await pending, font, 'loadFont resolves to the font it registered');
  // A file it cannot read is not registered (and its promise rejects).
  const bad = replicad.loadFont(new ArrayBuffer(16), 'dependency-test/bad', true);
  assert.equal(replicad.getFont('dependency-test/bad'), undefined);
  await assert.rejects(bad);
});

test('the parsed font has the OpenType.js 2 API that sketch text uses', () => {
  void replicad.loadFont(bytes('B612Mono-Regular.ttf'), 'dependency-test/mono', true);
  const font = replicad.getFont('dependency-test/mono');
  const api = 'the OpenType.js 2 API that src/sketch-text-fonts.js uses';
  assert.equal(font.unitsPerEm, 2000, `unitsPerEm: ${api}`);
  assert.ok(font.tables?.hhea && Number.isFinite(font.tables.hhea.ascender), `tables.hhea: ${api}`);
  assert.ok(font.tables?.os2 && Number.isFinite(font.tables.os2.sCapHeight), `tables.os2: ${api}`);
  const index = font.charToGlyphIndex('B');
  assert.ok(index > 0, `charToGlyphIndex: ${api}`);
  const glyph = font.glyphs.get(index);
  assert.ok(Number.isFinite(glyph.advanceWidth), `glyphs.get(i).advanceWidth: ${api}`);
  const commands = glyph.path.commands;
  assert.ok(Array.isArray(commands) && commands.length && commands.every((c) => 'MLQCZ'.includes(c.type)), `glyph.path.commands (M, L, Q, C, Z): ${api}`);
  assert.equal(typeof font.getKerningValue(font.glyphs.get(font.charToGlyphIndex('A')), font.glyphs.get(font.charToGlyphIndex('V'))), 'number', `getKerningValue: ${api}`);
});
