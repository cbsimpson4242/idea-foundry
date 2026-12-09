// Which modes a browser runner covers: 'development' (the Vite dev server) and/or 'production' (the built dist/
// served by `vite preview`). One variable chooses for every runner:
//
//   BROWSER_MODES=production               only the built app
//   BROWSER_MODES=development              only the dev server
//   BROWSER_MODES=development,production   both (what every runner does when the variable is unset)
//
// A runner's own narrower switch (SELECT_DEV_ONLY, ORTHO_PRODUCTION, a mode argument, ...) still wins, and
// IDEA_FOUNDRY_TEST_ORIGIN still means a single 'installed' pass against that origin. tests/browser-all.js sets
// BROWSER_MODES per suite (see its mode policy).
export const ALL_BROWSER_MODES = Object.freeze(['development', 'production']);

// 'production' → ['production']; 'production, development' → ['development', 'production'] (always in that order).
export function parseBrowserModes(value) {
  const words = String(value).split(',').map((word) => word.trim()).filter(Boolean);
  const unknown = words.filter((word) => !ALL_BROWSER_MODES.includes(word));
  if (!words.length || unknown.length) {
    throw new Error(`BROWSER_MODES=${JSON.stringify(value)}: use development, production or development,production`);
  }
  return ALL_BROWSER_MODES.filter((mode) => words.includes(mode));
}

// The modes to run: BROWSER_MODES when it is set, otherwise both.
export function browserModes(env = process.env) {
  return env.BROWSER_MODES?.trim() ? parseBrowserModes(env.BROWSER_MODES) : [...ALL_BROWSER_MODES];
}
