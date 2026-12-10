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

## Native benchmark (`native/`, stage 0)

The native benchmark (`docs/NATIVE.md`) is not part of the app and is not distributed. Its bootstrap downloads the
components below into a per-user cache on the machine that runs it; nothing of them is committed.

| Component | Version | License | How it is used |
| --- | --- | --- | --- |
| Open CASCADE Technology (OCCT) | 8.0.1 and 8.0.2, conda-forge `occt` `novtk` builds | LGPL-2.1 with the Open CASCADE exception | Linked **dynamically** (`libTK*.so`, found through an rpath to the cache); not modified. Source: https://github.com/Open-Cascade-SAS/OCCT |
| OCCT's conda-forge runtime dependencies | as pinned in `native/env/*.lock` | libstdc++, libgcc, libgomp: GPL-3.0 with the GCC Runtime Library Exception; FreeImage: FreeImage Public License or GPL-2.0/3.0; FreeType: FTL or GPL-2.0; LibRaw: LGPL-2.1 or CDDL-1.0; fontconfig, expat, lcms2, libdeflate, X11, xcb, Xau, Xdmcp: MIT-style; OpenEXR, Imath, libwebp, zstd: BSD-3-Clause; OpenJPEG, OpenJPH, jxrlib: BSD-2-Clause; LERC: Apache-2.0; libpng, libtiff, libjpeg-turbo, zlib, xz: their own permissive licenses | Shared libraries loaded with OCCT (most through OCCT's TKService); installed from conda-forge with checksums |
| micromamba | 2.4.0 | BSD-3-Clause | Installs the pinned conda-forge packages (https://github.com/mamba-org/mamba) |
| CMake | 4.3.6 | BSD-3-Clause | Only for the optional `bootstrap.sh --from-source` build of OCCT (https://cmake.org) |

Rust crates (versions locked in `native/Cargo.lock`, compiled into the benchmark binary or its build script):

| Crate | Version | License |
| --- | --- | --- |
| cc (build) | 1.2.41 | MIT OR Apache-2.0 |
| find-msvc-tools (build, via cc) | 0.1.17 | MIT OR Apache-2.0 |
| shlex (build, via cc) | 1.3.0 | MIT OR Apache-2.0 |
| serde_json | 1.0.145 | MIT OR Apache-2.0 |
| serde_core | 1.0.230 | MIT OR Apache-2.0 |
| itoa | 1.0.19 | MIT OR Apache-2.0 |
| ryu | 1.0.23 | Apache-2.0 OR BSL-1.0 |
| memchr | 2.8.4 | Unlicense OR MIT |

`Cargo.lock` also lists serde, serde_derive, proc-macro2, quote, syn and unicode-ident (MIT OR Apache-2.0; unicode-ident
also Unicode-3.0) as optional dependencies of serde_json; they are not compiled for this benchmark.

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
