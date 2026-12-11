# Idea Foundry

Idea Foundry is a browser-based parametric CAD application for designing parts, aimed at 3D printing.
It runs the [OpenCascade](https://dev.opencascade.org/) (OCCT) geometry kernel as WebAssembly through
[Replicad](https://replicad.xyz/) and displays the kernel's tessellated output with [Three.js](https://threejs.org/).
The interface follows Autodesk Fusion's interaction model: a ribbon, a Browser tree, a large 3D viewport and an
editable parametric timeline.

OCCT runs in a dedicated web worker and is the authority for all solid geometry: it builds each solid, measures its
exact volume and tessellates it for display. The viewport meshes are a display representation only. There is no
native geometry server; everything runs in the browser.

## Features

- **Sketching**: planar sketches with lines, arcs, circles, constraints, dimensions, a solver, sketch patterns
  and profile detection.
- **Solid modeling**: Box, Cylinder, Sphere, Torus and Coil primitives; profile and face Extrude (including Thin
  Extrude and taper); Revolve, Sweep and Loft; Hole, Pipe, Mirror, Rib, Web and Boundary Fill; Combine
  (Join / Cut / Intersect); Fillet and Chamfer; Shell; Thread (modeled and cosmetic).
- **Face editing**: Press Pull, Offset Face, Draft, Scale, Split Face, Replace Face, Move Face, Delete and Remove.
- **Patterns**: rectangular, circular and path patterns of bodies and features, plus rectangular and circular
  sketch patterns.
- **Construction geometry**: construction planes, axes and points.
- **Move / Copy and Align**, with on-canvas gizmos and typed values.
- **Assemble**: components, joints with all seven motion types, as-built joints, joint origins, rigid groups,
  drive joints, joint limits and motion links.
- **Inspect**: Measure, Section Analysis, Interference, Center of Mass, curvature, zebra, isocurve, environment
  map, draft, accessibility and minimum-radius analyses, Design Advice with editable thresholds, and component tools.
- **Insert**: canvas images, SVG, DXF, decals, STL and STEP import, custom fasteners and a local component library.
- **Parameters**: user and model parameters with expressions in every dimension field.
- **Timeline**: marker, rollback, rename, suppress, delete and Edit Feature, with atomic Undo/Redo.
- **Projects**: save and open versioned `.foundry.json` project files, several documents in tabs, crash and
  reload recovery, linked parts, and STL / 3MF export. An optional project store service keeps every save in one
  place (see [docs/PROJECT_STORE.md](docs/PROJECT_STORE.md)).

The full behaviour of each command is described in [docs/FEATURES.md](docs/FEATURES.md). Design contracts for
individual tools are in [`docs/`](docs/). Idea Foundry does not claim full parity with Autodesk Fusion; the docs
list the known limits of each tool.

## Requirements

- Node.js 22.13 or newer, and npm.
- A modern browser with WebGL2 and WebAssembly support.
- For browser tests only: a Chromium (or Chrome) executable.
- For the project store and its tests: Python 3 (standard library only).

## Getting started

```bash
npm ci
npm run dev
```

Open the loopback URL printed by Vite (normally `http://127.0.0.1:5173`). The dev server binds only to
`127.0.0.1`. The OCCT WebAssembly module is about 23 MB, so the first load includes kernel start-up.

Navigation: middle-button drag pans, Shift + middle-button drag orbits around the clicked surface, the wheel zooms
toward the cursor. Left and right dragging are reserved for modeling. The ViewCube snaps to named views; Home and
Fit view restore the fitted isometric view.

Other commands:

```bash
npm run build     # Bundle the app, worker and WASM into dist/
npm run preview   # Serve the production build on 127.0.0.1
npm run lint      # ESLint correctness rules over src/, tests/ and the configs
npm test          # Unit and integration tests with the real OCCT kernel (node --test)
```

## Tests

`npm test` runs every `tests/*.test.js` file with Node's built-in test runner. It uses the real OCCT kernel, so
it takes a while. The project-store tests are skipped when `python3` is not available.

`npm run lint` must report no errors. Unused names are warnings capped by `--max-warnings` in `package.json`;
lower that number when you remove some.

### Browser tests

The browser runners drive the real app in headless Chromium through Playwright. They start their own Vite dev
or preview servers, so nothing needs to be running first.

- They launch `/usr/bin/chromium` by default. Set `CHROMIUM_PATH` to use another Chromium or Chrome executable.
- `BROWSER_MODES` picks `development` (Vite dev server), `production` (the built `dist/` via `vite preview`) or
  `development,production`; unset means both. Production passes need `dist/`, so run `npm run build` before a
  runner, or set `BROWSER_MODES=development` for a quick check.
- Each area has its own runner, such as `npm run test:browser:sketch`, `npm run test:browser:pattern` or
  `npm run test:browser:thread`; see the `test:browser:*` scripts in `package.json`. `npm run test:browser` is the
  smoke suite.
- `npm run test:browser:all` runs every suite one after another (they are CPU-heavy and must not run in
  parallel), writes one log per suite under `.cache/browser-all/`, and prints a summary. Pass words to run a
  subset: `npm run test:browser:all -- shell sketch`.
  In the gate the smoke suite is two rows, `smoke-dev` and `smoke-prod`, so it still runs in both modes by default
  while every other suite runs against the production build.
- `tests/browser-gate.test.js` (part of `npm test`) fails when a browser runner is not registered in
  `tests/browser-all.js`.

Screenshots and other test output go under `.cache/`, which is ignored by Git.

## Deployment scripts

`deploy/` holds two standard-library Python 3 services for serving a built release on a single machine:

- `deploy/serve.py <release> [--port 5497]` serves a built release on `127.0.0.1` only. A release folder holds
  `www/` (the contents of `dist/`) and `manifest.json`
  (`{"release": "<name>", "assets": {"<path under www/>": "<sha256>", ...}}`). It verifies every listed file
  against its SHA-256 before starting, refuses unlisted files, directory listings and uploads,
  caches content-hashed assets for a year and sends text and WebAssembly gzip-compressed.
- `deploy/store.py --data <folder>` is the optional project store: it keeps every project and every save in one
  folder, optionally copies each change to a mirror folder on a network drive, and binds `127.0.0.1` only.
  `serve.py --store http://127.0.0.1:<port>` forwards `/api/store/` to it. It has no login; access control is the
  network. See [docs/PROJECT_STORE.md](docs/PROJECT_STORE.md) for the full contract.

For development against a store, set `IDEA_FOUNDRY_STORE=http://127.0.0.1:<port>` before `npm run dev` or
`npm run preview`. To run the smoke suite against an already-served release, set
`IDEA_FOUNDRY_TEST_ORIGIN=http://127.0.0.1:<port>`.

## Repository layout

- `src/` — the application: kernel worker and client, editor and history, one module group per command
  (recipe, exact OCCT kernel code, session state, UI), the viewport, the project format and the store client.
- `tests/` — Node unit and integration tests (`*.test.js`), Playwright browser runners, benchmarks and fixtures.
- `deploy/` — the static release server and the project store service.
- `docs/` — feature reference, project store contract and per-tool design documents.
- `index.html`, `vite.config.js`, `eslint.config.js` — app shell, build and lint configuration.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Idea Foundry's own code is released under the [MIT License](LICENSE). Dependencies keep their own licenses; in
particular the bundled OpenCascade WebAssembly build is LGPL-2.1. See [THIRD_PARTY.md](THIRD_PARTY.md).
