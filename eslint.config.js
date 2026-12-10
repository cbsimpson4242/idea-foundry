// Static correctness check (`npm run lint`): undeclared names, duplicate keys and cases, impossible comparisons,
// unreachable code and similar. No style rules; the code is never reformatted. Unused names are warnings, held to
// the current count by `--max-warnings` in package.json, so the number can only go down.
import globals from 'globals';

const correctness = {
  'no-undef': 'error',
  'no-unused-vars': ['warn', { args: 'after-used', caughtErrors: 'none', ignoreRestSiblings: true }],
  'no-dupe-keys': 'error',
  'no-dupe-args': 'error',
  'no-dupe-else-if': 'error',
  'no-dupe-class-members': 'error',
  'no-duplicate-case': 'error',
  'no-const-assign': 'error',
  'no-func-assign': 'error',
  'no-import-assign': 'error',
  'no-class-assign': 'error',
  'no-unreachable': 'error',
  'no-self-assign': 'error',
  'no-self-compare': 'error',
  'no-unsafe-negation': 'error',
  'no-unsafe-optional-chaining': 'error',
  'no-unsafe-finally': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  'no-redeclare': 'error',
  'no-shadow-restricted-names': 'error',
  'getter-return': 'error',
  'no-setter-return': 'error',
  'no-cond-assign': ['error', 'except-parens'],
  'no-control-regex': 'error',
  'no-invalid-regexp': 'error',
  'no-obj-calls': 'error',
  'no-new-native-nonconstructor': 'error',
  'no-compare-neg-zero': 'error',
  'no-sparse-arrays': 'error',
  'no-unexpected-multiline': 'error',
  'no-loss-of-precision': 'error',
  'no-constant-binary-expression': 'error',
  'no-async-promise-executor': 'error',
  'no-global-assign': 'error',
  'no-delete-var': 'error',
};

// Build-time constants replaced by Vite (`define` in vite.config.js).
const viteDefines = { __OCCT_MULTI_JS__: 'readonly', __OCCT_MULTI_WASM__: 'readonly' };

export default [
  { ignores: ['dist/**', 'node_modules/**', '.cache/**', 'native/target/**', 'native/bench-out/**'] },
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: correctness,
  },
  // The app runs in the browser; its modules are also shared with the kernel worker.
  { files: ['src/**/*.js'], languageOptions: { globals: { ...globals.browser, ...viteDefines } } },
  { files: ['src/kernel.worker.js'], languageOptions: { globals: { ...globals.worker, ...viteDefines } } },
  // Tests and config files run in Node. Browser tests also pass functions to page.evaluate() and friends,
  // which run inside the page, so the browser globals are declared there too.
  { files: ['tests/**/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  { files: ['*.config.js'], languageOptions: { globals: globals.node } },
  // The native benchmark's runners run in Node; workloads.js and chromium-worker.js also run in a Chromium worker.
  { files: ['native/bench/**/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser, ...globals.worker } } },
];
