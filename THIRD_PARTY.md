# Third-party components and provenance

Idea Foundry's own code is independently authored and released under the MIT
License (see `LICENSE`). That license covers only this repository's own code;
the dependencies below keep their own licenses.

## Runtime dependencies

| Component | Pinned version | Package license | Source / package |
| --- | --- | --- | --- |
| Replicad | 1.2.0 | MIT; copyright QuaroTech Sàrl | https://www.npmjs.com/package/replicad/v/1.2.0 |
| Replicad OpenCascade.js build | 1.1.0 | LGPL-2.1-only | https://www.npmjs.com/package/replicad-opencascadejs/v/1.1.0 |
| Three.js | 0.186.1 | MIT; copyright Three.js authors | https://github.com/mrdoob/three.js |

The conversion-detail feature uses Three.js’s bundled `meshopt_simplifier.module.js`
(Meshoptimizer, MIT, copyright Arseny Kapoulkine). No separate package or download is
added. Its original license/header is retained in the pinned Three.js package.
Upstream algorithm and error-estimate documentation: [Meshoptimizer JavaScript API](https://github.com/zeux/meshoptimizer/blob/master/js/README.md#simplifier).
The reported simplification error is approximate, not a certified dimensional bound.

The OCCT WASM is supplied unmodified by `replicad-opencascadejs`; it is a
third-party compiled CAD kernel, not application-owned geometry code. It is
loaded as a separate WASM asset. The package's source/build configuration is in
[Replicad](https://github.com/sgenoud/replicad/tree/main/packages/replicad-opencascadejs),
using [OpenCascade.js](https://github.com/donalffons/opencascade.js) and
[OCCT](https://dev.opencascade.org/).

Replicad also depends on OpenType.js (MIT) and Flatbush (ISC); all resolved
transitive dependencies are recorded in `package-lock.json`. Their original
license texts are installed alongside the packages in `node_modules/`.
Sketch text (`src/sketch-text-fonts.js`) uses that pinned OpenType.js 2.0.0
directly to read the bundled fonts below; it adds no package. It is a
transitive dependency (Replicad pins `opentype.js` at exactly 2.0.0), not one of
the app's own: `tests/sketch-text-dependency.test.js` fails with a plain message
if it is ever missing or no longer major version 2, so a Replicad update that
drops or changes it is noticed before text breaks.

The fonts are separate files in the build (hashed assets, fetched only when a
document with text is shown or the Text tool opens), not inlined into scripts.

## Bundled fonts

The sketch Text tool reads only these fonts, shipped unmodified in `src/fonts/`
with their licence notices. The SIL Open Font License 1.1 allows bundling and
redistribution with software; the fonts are not sold on their own and keep their
names and copyright notices. No system font or network font is used.

| Font | Files | License | Copyright notice | Source |
| --- | --- | --- | --- | --- |
| Cantarell (Regular, Bold, Italic, Bold Italic) | `Cantarell-*.ttf` | SIL OFL 1.1 (`src/fonts/Cantarell-OFL.txt`) | Copyright 2009 The Cantarell Project Authors | https://github.com/google/fonts/tree/main/ofl/cantarell |
| B612 Mono (Regular) | `B612Mono-Regular.ttf` | SIL OFL 1.1 (`src/fonts/B612Mono-OFL.txt`) | Copyright 2012 The B612 Project Authors | https://github.com/google/fonts/tree/main/ofl/b612mono |

## Development-only tooling

- Vite 6.4.5 — MIT: https://github.com/vitejs/vite
- Playwright 1.61.1 — Apache-2.0: https://github.com/microsoft/playwright
- Browser tests use the host's separately installed Chromium.

## Distribution boundary

This repository does not publish a redistributable build. Before distributing bundled JavaScript/WASM, include
applicable dependency copyright/license texts, audit the exact OCCT build and
its upstream notices, provide the corresponding source/rebuild information and
replacement/relinking rights required by its license, and review all bundled
transitive components. Do not describe the whole application or WASM as MIT-only.
