// Only the Pattern > Features face-pick scenario of the pattern browser runner (tests/pattern-feature-pick-browser.js).
process.env.PATTERN_FEATURE_PICK_ONLY = '1';
await import('./pattern-browser-runner.js');
