// Sketch text reads its fonts with OpenType.js, which is not one of the app's own dependencies: the pinned Replicad brings it
// (THIRD_PARTY.md). These checks fail with a plain message if a dependency change ever drops it or moves it to another major
// version, before any font is misread.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
// The package.json of the package `name` as Node resolves it from `from` (found above its entry file: packages with an `exports`
// map do not export their package.json), or null when it is not installed.
const packageOf = (name, from = import.meta.url) => {
  let entry;
  try { entry = createRequire(from).resolve(name); } catch { return null; }
  for (let dir = dirname(entry); dir !== dirname(dir); dir = dirname(dir)) {
    const file = join(dir, 'package.json');
    if (!existsSync(file)) continue;
    const json = JSON.parse(readFileSync(file, 'utf8'));
    if (json.name === name) return json;
  }
  return null;
};

test('opentype.js is installed (through the pinned replicad) at major version 2', () => {
  const own = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const opentype = packageOf('opentype.js');
  assert.ok(opentype, 'opentype.js is missing from node_modules. Sketch text (src/sketch-text-fonts.js) reads the bundled fonts with the OpenType parser that the pinned replicad installs; if replicad no longer brings it, sketch text needs another way to read TrueType outlines.');
  assert.equal(Number(opentype.version.split('.')[0]), 2, `opentype.js is version ${opentype.version}, not 2.x. src/sketch-text-fonts.js is written against the OpenType.js 2 API (parse, glyphs.get, path.commands, getKerningValue, tables.hhea / os2); check it against the new version before relying on it.`);
  assert.equal(own.dependencies?.['opentype.js'], undefined, 'opentype.js is now a direct dependency: update THIRD_PARTY.md and this test.');
  // It is replicad's dependency, at the version the lock file pins.
  const replicad = packageOf('replicad');
  assert.ok(replicad, 'replicad is missing from node_modules.');
  assert.ok(replicad.dependencies?.['opentype.js'], `replicad ${replicad.version} no longer depends on opentype.js: sketch text would lose its font parser on the next clean install.`);
  assert.match(replicad.dependencies['opentype.js'], /^[\^~]?2\./, `replicad ${replicad.version} asks for opentype.js ${replicad.dependencies['opentype.js']}, not 2.x.`);
  const fromReplicad = packageOf('opentype.js', require.resolve('replicad'));
  assert.equal(fromReplicad?.version, opentype.version, 'The app and replicad resolve different copies of opentype.js.');
});

test('the parser loads and exposes what sketch text uses', async () => {
  const module = await import('opentype.js');
  const opentype = typeof module.parse === 'function' ? module : module.default;
  assert.equal(typeof opentype?.parse, 'function', 'opentype.js no longer exports parse(): src/sketch-text-fonts.js cannot read fonts.');
});
