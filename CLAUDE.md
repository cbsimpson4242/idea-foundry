# CLAUDE.md

Guidance for coding agents (including Claude Code cloud sessions) working in this repository.

## What this is

Idea Foundry is a browser-based parametric CAD app. Plain JavaScript ES modules, built with Vite. No UI framework
and no TypeScript. Geometry comes from OpenCascade (OCCT) compiled to WebAssembly, used through Replicad
(`replicad`, `replicad-opencascadejs`); Three.js only displays the kernel's tessellation. Runtime dependencies are
`replicad`, `replicad-opencascadejs` and `three`, pinned exactly; do not add or bump dependencies unless asked.

## Layout

- `src/main.js` wires the app together; `index.html` holds the shell markup (ribbon, panels, dialogs).
  The parts it wires (`render.js`, `command-flow-ui.js`, `command-lifecycle.js`, each command's `*-ui.js`, …) share live
  state through `src/app-state.js` and `src/selection-state.js` (read the binding, write through its setter), page elements
  through `src/app-elements.js`, and reach the few functions main.js keeps through `src/app-hooks.js`.
- `src/kernel.worker.js` runs OCCT in a web worker; `src/kernel-client.js` routes requests, cancellation and
  stale-reply rejection; `src/kernel.js` evaluates the feature list into exact solids, meshes and face records.
  `src/analysis-client.js` runs Inspect analyses in a separate worker.
- `src/document.js` (features and reference resolution) and `src/editor.js` (accepted state, edit sessions,
  atomic history, Undo/Redo) are the model. `src/timeline*.js` is the parametric timeline.
- Commands are split into module groups by role, for example for Shell: `shell.js` (recipe and validation),
  `shell-kernel.js` (exact OCCT operations), `shell-session.js` (selection and handle state),
  `shell-gizmo.js` / `shell-proxy.js` (on-canvas handles and instant preview), `shell.css`. Sketching is
  `sketch-*.js`, patterns `pattern*.js`, threads `thread*.js`, Inspect `inspect*.js`, `solid-analysis*.js`,
  `surface-*.js`, `manufacturing-*.js`, assemblies `joint-*.js` / `assemble-*.js`.
- `src/viewport.js`, `src/view-cube.js`, `src/mouse-navigation.js`: Three.js view and navigation.
- `src/project.js` is the versioned `.foundry.json` project format (it stores the recipe, not geometry);
  `src/project-ui.js`, `src/file-io.js`, `src/recovery*.js`, `src/geometry-cache.js` handle files, recovery and
  cached shapes. `src/store-*.js` is the client side of the optional project store.
- `deploy/serve.py` (static release server) and `deploy/store.py` (project store service): standard-library
  Python 3, loopback only.
- `tests/*.test.js`: Node `node:test` unit and integration tests, many against the real OCCT kernel.
  `tests/*-runner.js`, `tests/*-browser.js`, `tests/*-run.js`: Playwright browser runners. `tests/*benchmark*.js`:
  benchmarks, not part of any gate. `tests/fixtures/`: project and DXF fixtures.
- `docs/`: `FEATURES.md` (behaviour of every command), `PROJECT_STORE.md` (store contract; `deploy/store.py` and
  `src/store-client.js` follow it), and per-tool design documents.

## Commands

```bash
npm ci                 # install pinned dependencies
npm run dev            # Vite dev server on 127.0.0.1
npm run build          # production build into dist/
npm run lint           # ESLint correctness rules; must have no errors and stay within --max-warnings
npm test               # node --test tests/*.test.js (slow: real OCCT)
node --test tests/<file>.test.js   # one test file
```

Prefer running the specific test files for the code you changed while iterating, then `npm run lint` and
`npm test` before finishing.

## Browser tests

Browser runners need Chromium. They use `CHROMIUM_PATH` (default `/usr/bin/chromium`); in cloud sessions the
SessionStart hook sets it. `BROWSER_MODES=development|production|development,production` selects the dev server,
the built `dist/` or both; unset means both. Production needs `dist/`, so run `npm run build` before a runner, or
set `BROWSER_MODES=development` for a quick check. Runners start their own servers and are CPU-heavy: run them
one at a time, never in parallel, and run only the runners relevant to your change rather than
`npm run test:browser:all`.

The full gate (`npm run test:browser:all`, every suite) runs on GitHub Actions for every push and pull request
(`.github/workflows/browser.yml`, split into ten parallel shards with `BROWSER_SHARD=i/10`; logs are uploaded as
`browser-logs-*` artifacts). Pull requests from this repository are gated by the push run of the same commit; only
fork pull requests get a separate `pull_request` run. Locally and in cloud sessions, run only the relevant runners
and let CI run the rest. The smoke suite is two gate rows, `smoke-dev` and `smoke-prod`, one per mode.

Shards are balanced by expected run time from `tests/browser-timings.json` (suite → seconds on CI). To refresh it,
download a run's `browser-logs-*` artifacts into one directory and run `npm run browser:timings -- <dir>`.

Which runner for which area (`npm run <script>`):

| Area | Scripts |
| --- | --- |
| General smoke, primitives, box workflow | `test:browser`, `test:browser:solid-create`, `test:browser:cut-bodies` |
| Selection, picking | `test:browser:select`, `test:browser:profile-selection`, `test:browser:face-center` |
| Extrude | `test:browser:extrude-drag`, `test:browser:extrude-options`, `test:browser:extrude-multi-face`, `test:browser:extrude-empty`, `test:browser:extrude-mixed`, `test:browser:profile-extrude-handle` |
| Sketch | `test:browser:sketch`, `test:browser:sketch-tools`, `test:browser:sketch-solver`, `test:browser:sketch-snap`, `test:browser:sketch-typed` |
| Revolve, Sweep, Loft | `test:browser:revolve-sweep-loft` |
| Fillet / Chamfer | `test:browser:round` |
| Shell, Thread | `test:browser:shell`, `test:browser:thread`, `test:browser:thread-performance` |
| Face edits, Split | `test:browser:modify-faces`, `test:browser:face-edit-regression`, `test:browser:split`, `test:browser:align-faces` |
| Patterns | `test:browser:pattern`, `test:browser:pattern-feature-pick` |
| Construction geometry, Insert | `test:browser:construction`, `test:browser:construct-insert` |
| Move, gizmos, handles, snapping | `test:browser:move-drag`, `test:browser:move-gizmo`, `test:browser:face-gizmo`, `test:browser:move-appearance`, `test:browser:typed-handles`, `test:browser:narrow-handles`, `test:browser:adaptive-snap`, `test:browser:instant-preview` |
| Assemble | `test:browser:assemble` |
| Parameters | `test:browser:parameters` |
| Timeline, Browser panel | `test:browser:timeline`, `test:browser:browser-panel` |
| Ribbon, commands, keyboard | `test:browser:ribbon`, `test:browser:ribbon-toggle`, `test:browser:command-palette`, `test:browser:command-access`, `test:browser:command-flow`, `test:browser:keyboard-safety`, `test:browser:feedback` |
| Views, display | `test:browser:ortho-views`, `test:browser:display-style` |
| Inspect | `test:browser:inspect`, `test:browser:analysis`, `test:browser:section-pick`, `test:browser:section-wait`, `test:browser:section-live`, `test:browser:surface`, `test:browser:manufacturing`, `test:browser:component-inspect`, `test:browser:bom` |
| Meshes, STL | `test:browser:mesh-solid`, `test:browser:mesh-detail` |
| Projects, recovery, tabs | `test:browser:project`, `test:browser:recovery`, `test:browser:reload`, `test:browser:geometry-cache`, `test:browser:document-tabs` |
| Project store, linked parts | `test:browser:project-store`, `test:browser:linked-parts` |
| Drawings (sheets, views, PDF / SVG / DXF export) | `test:browser:drawing`, `test:browser:drawing-store` |
| Kernel start-up and threading | `test:browser:engine-recovery`, `test:browser:kernel-parallel` |

A new browser runner must be added to `SUITES` (or the commented exclusion list) in `tests/browser-all.js` and get
a `test:browser:*` script, or `tests/browser-gate.test.js` fails. Its position in `SUITES` does not decide its CI
shard; until it has an entry in `tests/browser-timings.json` it counts as a median-length suite.

## Conventions

- Autodesk Fusion is the UX reference: commands, panels, selection behaviour, handles and timeline behaviour
  follow how Fusion does it unless a doc in `docs/` says otherwise. Do not claim Fusion parity that is not tested.
- OCCT is the geometric authority. Selections, measurements and results use exact BREP geometry, never the
  display mesh. When an operation cannot be done exactly, refuse it with a clear, retryable message; never fake
  geometry or substitute an approximation silently.
- A command is an edit session: previews are computed asynchronously in the worker, one build at a time with the
  newest request waiting (`editor.js` preview). A finished preview is shown when it is newer than the one on screen,
  even while a newer request waits; results of a cancelled command, a discarded preview or an ended session are
  dropped. OK / Enter evaluates and commits exactly the current candidate, never a shown intermediate, as one Undo
  step; Esc / Cancel discards the whole session and restores the previous accepted state. Camera navigation never
  commits or cancels a command.
- Keep each command's recipe and validation, kernel code, session state and UI in their separate modules, and keep
  pure logic testable in Node without a DOM.
- Project files are written with the lowest format version that can describe them (see the header comment of
  `src/project.js`). A recipe addition that older versions cannot express needs a new version there, and older
  files must keep opening with the same meaning (fixtures in `tests/fixtures/`).
- Match the formatting of the file you edit. ESLint enforces correctness rules only; do not reformat code.
- Update `docs/FEATURES.md` (and the tool's design doc in `docs/`, if any) when behaviour changes.

## Privacy

This is a public repository. Never commit personal names, email addresses, home directory paths, hostnames, IP
addresses, private URLs, machine names or credentials, in code, tests, fixtures, docs, screenshots, commit messages
or PR text. Use generic placeholders (`/path/to/checkout`, `localhost`, `127.0.0.1`, `example.com`). Keep commit
messages and PR descriptions about the change itself.
