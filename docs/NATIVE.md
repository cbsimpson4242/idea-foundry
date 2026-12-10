# Native core, stage 0: native OCCT versus the WebAssembly kernel

Idea Foundry is planned to become a native Linux desktop app in three stages:

1. **Stage 0 (this document):** a benchmark that measures how much faster the geometry kernel (Open CASCADE Technology, OCCT)
   is natively than the WebAssembly build the app runs today. Nothing in the app changes.
2. **Stage 1 (later):** a native core, Rust over a thin C++ facade on OCCT, that today's JavaScript interface talks to.
3. **Stage 2 (later):** a native interface.

Everything for stage 0 is in `native/`. The app (`src/`), its runtime dependencies and its tests are unchanged; the only edits
outside `native/` are this document, `THIRD_PARTY.md`, `.gitignore`, a line in `CLAUDE.md`, and `npm run lint` /
`eslint.config.js`, which now also check `native/bench/*.js`. The native build is not part of any CI gate.

## Running it

On the benchmark machine (Linux x86_64 with g++, git, curl, pkg-config, Node, Chromium and Rust through rustup; no root, no
system packages, no cmake needed), from the repository root:

```bash
native/scripts/bootstrap.sh
CHROMIUM_PATH=/usr/bin/chromium native/scripts/compare.sh --full
```

`bootstrap.sh` downloads everything into a cache folder, `${XDG_CACHE_HOME:-$HOME/.cache}/idea-foundry-native` unless
`IDEA_FOUNDRY_NATIVE_CACHE` names another, and is safe to re-run (finished steps are skipped):

1. micromamba 2.4.0 (a single static binary from the mamba-org GitHub releases), SHA-256 checked;
2. OCCT 8.0.1 and 8.0.2 from conda-forge, installed with micromamba from the explicit lock files `native/env/*.lock`, which
   pin every package by URL and SHA-256 (micromamba refuses a download whose checksum differs). No repository metadata is
   downloaded and nothing is resolved at install time, so the result is the same every time;
3. `npm ci` if `node_modules` does not match `package-lock.json`;
4. `cargo fetch --locked` and one release build of the native bench per OCCT version, into `native/target/occt-<version>/`.

`IDEA_FOUNDRY_OCCT_VERSIONS` (default `"8.0.1 8.0.2"`) chooses the versions; the first is the main native column.
`bootstrap.sh --from-source` builds OCCT from its git tag with a pinned cmake instead of installing conda-forge's (see
below) and builds the bench against it (`native/target/occt-<version>-source/`); run `compare.sh` with
`IDEA_FOUNDRY_OCCT_FROM_SOURCE=1` to use those benches. It is not needed for the measurement.

`compare.sh` runs every case on every side and writes `results.json` and `results.md` into the folder given on its command
line (default `native/bench-out/`, git-ignored), and prints the Markdown:

| Option | Sizes | Warm-up | Timed repetitions |
| --- | --- | --- | --- |
| `--quick` | small | 1 | 3 |
| (none) | small, medium | 1 | 5 |
| `--full` | small, medium, large | 1 | 7 |

Other options: `--threads N` (OCCT threads for the native parallel columns; default all logical CPUs), `--cases a,b`,
`--sides wasm-node,wasm-chromium,native-single,native-parallel,newest-single,newest-parallel`, `--no-build` (skip the
`npm run build` that the Chromium column needs). Without a Chromium at `CHROMIUM_PATH` (default `/usr/bin/chromium`) the
Chromium column is skipped with a note. Every side runs in its own process per case and size, so the peak memory is that
case's; each process's output is kept in `logs/`.

On the development container used to write this (4 logical CPUs) `bootstrap.sh` took 17 to 23 s from an empty cache (most
of it compiling the facade and the bench twice); the cache is about 430 MB (two OCCT environments) and `native/target` about
55 MB. `compare.sh --quick` takes a little over a
minute; `--full` took about 19 minutes there (all six sides, every case at three sizes).

## Layout

```
native/
  Cargo.toml, Cargo.lock        Cargo workspace (crate versions locked)
  crates/foundry-kernel/        the seed of the stage 1 core
    cpp/foundry_occt.h, .cpp    thin C facade over OCCT (opaque shape handles, error strings, no C++ across the boundary)
    build.rs                    compiles the facade with the system g++ and links OCCT dynamically (rpath to the prefix)
    src/lib.rs                  safe Rust layer: Shape (freed on drop), Booleans, fillet, shell, sweep, loft, mesh, STEP
  crates/foundry-bench/         the benchmark binary foundry-native-bench (workloads.rs mirrors bench/workloads.js)
  bench/workloads.json          the shared workload definition, read by both sides
  bench/workloads.js            the workloads on the WebAssembly side (raw OpenCascade.js bindings; Node and Chromium)
  bench/wasm-bench.js           WebAssembly in Node
  bench/chromium-bench.js       WebAssembly, threaded, in Chromium (with bench/chromium-worker.js)
  bench/compare.js              runs all sides, medians, equivalence, results.json and results.md
  env/occt-<version>-linux-64.lock   explicit conda-forge locks (regenerate with scripts/lock-occt.sh)
  scripts/                      bootstrap.sh, build.sh, compare.sh, lock-occt.sh, common.sh
```

### Why a C ABI and not cxx

The facade is a plain C ABI (`extern "C"` functions over opaque handles) compiled by the `cc` crate, rather than `cxx`:

- OCCT's API is wide and full of handles, overloads and out-parameters; stage 1 will expose a few hundred operations. With a
  C ABI each one is a small hand-written C++ function that catches every OCCT exception and returns a handle or an error,
  and Rust sees only pointers and plain structs. `cxx` would put C++ types into the bridge definition and needs its own code
  generator and runtime crate for little gain at this boundary.
- A C ABI can also be called from other places later (a Node add-on, a test harness) without Rust in between.
- It keeps the dependency set tiny: the only crates are `cc` (build) and `serde_json` (the bench's JSON), with their
  dependencies locked in `Cargo.lock`.

OCCT is linked dynamically (`libTK*.so` from the chosen prefix, found through an rpath), as its LGPL licence expects.

## OCCT versions

- **WebAssembly:** the repository pins `replicad-opencascadejs` 1.1.0, built from opencascade.js commit `ebd263f1` ("Upgrade
  OCCT to 8.0.1"), whose `DEPS.json` pins OCCT tag **V8_0_1** (commit `b8f597c6`). The `.wasm` itself reports
  "Open CASCADE 8.0".
- **Native:** OCCT **8.0.1** (the same version, the main native columns) and **8.0.2**, the newest stable release (a separate
  table), both the conda-forge `novtk` builds, linked dynamically. Running both separates "native versus WebAssembly" (same
  8.0.1) from "newer OCCT" (8.0.1 versus 8.0.2, both native).

### Prebuilt OCCT versus a source build

Both were tried on the development container:

- **conda-forge (prebuilt), chosen:** installing one version from the lock file takes about 3 s (about 200 MB per version);
  the lock files make it exact and checksum-verified. The packages are built by conda-forge's compilers with their own
  libstdc++, which the binary loads from the same prefix (rpath).
- **From source** (`bootstrap.sh --from-source`: cmake 4.3.6 from its GitHub release, SHA-256 checked; OCCT cloned at the
  tag, commit verified; modules FoundationClasses, ModelingData, ModelingAlgorithms, DataExchange and
  ApplicationFramework, no visualisation, Draw, Tcl, FreeType or X11): 21 minutes for one version on 4 CPUs (10 cores should
  need roughly 8 to 10), a 570 MB build folder plus a 120 MB install, and it depends on the system compiler (g++ 13 there).
  With the source checkout and CMake the cache for one source-built version is about 1.3 GB (micromamba is still downloaded
  but no conda environment is created).

Built from source with the system g++, OCCT 8.0.1 gave the same results as the conda-forge build on every case (volumes
equal to about 1e-15 relative, identical topology and meshes) at the same speed (within run-to-run noise). The prebuilt route
reproduces in seconds instead of minutes, so it is the default; the source build remains available if conda-forge cannot be
reached. Either way the binary carries an `RPATH` (not `RUNPATH`) to the OCCT lib folder, so OCCT's libraries also find each
other without `LD_LIBRARY_PATH`.

## The workloads

`native/bench/workloads.json` holds the parameters; `workloads.js` and `crates/foundry-bench/src/workloads.rs` implement each
case with the same OCCT calls in the same order with the same options, taken from how the app calls OCCT (directly, or
through replicad, whose functions are reproduced call for call):

| Case | What the app does that this reproduces | OCCT calls |
| --- | --- | --- |
| `holes-sequential` | a Features pattern of holes with the default per-instance Booleans (`src/kernel.js` `applyRepeatedTool`): one replicad `cut` per hole on the growing plate | `BRepAlgoAPI_Cut`, default options, `SimplifyResult(true, true, 0.001)`; grid 4×4, 8×8, 12×12 |
| `holes-combined` | the same pattern with `booleans: 'combined'` (`src/kernel.js` `booleanOf`) | one `BRepAlgoAPI_Cut` with every hole as a tool, `SetNonDestructive(true)`, `SimplifyResult`; grid 4×4, 8×8, 16×16 |
| `fillet-bosses` | Join of square bosses onto a plate, then Fillet of every boss edge (`src/kernel.js` round step) | one fuse (as `holes-combined`, without non-destructive), then `BRepFilletAPI_MakeFillet(shape, ChFi3d_Rational)` with one `Add(r, edge)` per edge (tops, sides and concave roots: 48, 192, 432 edges) |
| `shell-filleted` | Shell of that filleted body with its bottom face removed (`src/shell-kernel.js`) | `MakeThickSolidByJoin(shape, [face], -0.8, 1e-5, Skin, false, false, Arc, false)`; the input is built in `setup-*` phases |
| `thread-external` | a modeled M10×1.5 external Thread (`src/thread-kernel.js`) | profile with root arc, helix as replicad `makeHelix`, `BRepOffsetAPI_MakePipeShell` (Frenet, right corners) + `MakeSolid`, the turns joined by `BRepAlgoAPI_Fuse` (GlueFull, fuzzy pitch·1e-5, non-destructive), `BRepAlgoAPI_Common` with a clip cylinder and `BRepAlgoAPI_Cut` from the blank (neither simplified), `BRepCheck_Analyzer`; 6, 12, 24 turns |
| `loft-twisted` | a smooth Loft (`src/form-kernel.js`) | `BRepOffsetAPI_ThruSections(true, false, 1e-6)` through 4, 12 or 32 twisted 24-gon sections |
| `step-roundtrip` | STEP import (`src/imported-brep.js` `readSTEP`) of an exported body (replicad `blobSTEP`) | `STEPControl_Writer` (schema 5, `AsIs`) and `STEPControl_Reader` (`SetSystemLengthUnit(1)`, `TransferRoots`, `OneShape`), in memory on both sides; input as `fillet-bosses` |

Every case ends with the **display tessellation** of its result as the app makes it (`mesh` phase): replicad's mesher
(`ReplicadMeshExtractor` in replicad-opencascadejs) cleans the old triangulation (`BRepTools::Clean`), runs
`BRepMesh_IncrementalMesh(shape, 0.1, false, 0.2, parallel)` (threads use `min(0.05, pitch / 64)`, as `src/kernel.js`
`displayMeshOptions` does), and copies nodes, normals, triangles and face groups out; the facade does the same in C++
(`fo_mesh_extract`) and the Rust layer copies the arrays out again, as the app copies them out of the WebAssembly heap.

Choices against the suggested list: a Sweep is covered by the thread (a helical `MakePipeShell`, the app's heaviest sweep);
patterns appear twice because the app has two Boolean strategies with very different costs; STEP is exported through the
plain `STEPControl_Writer` path because the app itself only imports STEP (its export is mesh-based), so the round trip
measures the importer on a realistic file. Operation phases are timed around the OCCT calls only; picking edges and faces
(by bounding-box centre, on both sides) is not timed.

## What each column measures

All times are the **median over the timed repetitions** of the sum of a case's phases, excluding phases named `setup-*`
(those only build the input of the measured operation), in milliseconds of wall-clock time. Each repetition builds the case
from scratch. One warm-up run precedes them (it lets V8 tier up the WebAssembly code and warms OCCT's caches).

| Column | What runs |
| --- | --- |
| WASM Node | `replicad_single.wasm` from the pinned `replicad-opencascadejs`, in Node, single-threaded: the build the app's kernel worker uses when the page is not cross-origin isolated. |
| WASM Chromium | the production build's threaded OCCT (`dist/cad/replicad_multi-*.js/.wasm`, its pthread pool capped at four by `vite.config.js`) in a module worker of a cross-origin-isolated page in headless Chromium, configured as `src/kernel.worker.js` does in threaded mode: `OSD_ThreadPool::DefaultPool(min(4, hardwareConcurrency))`, all threads launched by default, `BOPAlgo_Options.SetParallelMode(true)`, parallel meshing. This is what users get today. |
| Native 1T | the native bench, OCCT 8.0.1, no thread pool, Booleans and meshing sequential. |
| Native MT | the same with `--threads N` (default: all logical CPUs, stated in the table header): OCCT's default thread pool with N threads, `BOPAlgo_Options::SetParallelMode(true)`, parallel meshing. Fillet, shell, sweep, loft and STEP have no parallel mode in OCCT and run as in 1T. |
| Node ÷ 1T, Chromium ÷ MT, Node ÷ MT | speed-up factors: how many times faster the right-hand side is. |
| Peak MiB | peak resident memory of the process that ran the case (VmHWM / `maxRSS`): the Node process (V8 heap, the ~23 MB module and its linear memory), Chromium's renderer process (the page, the worker and its OCCT threads; not the browser or GPU processes), and the native process. The WebAssembly heap size is in `results.json` as `wasm_heap_kib`. |
| Equivalence | each side's result compared with WASM Node: volume and surface area (`BRepGProp`) within 1e-6 relative, unique solid, face, edge and vertex counts exact (`TopExp::MapShapes`), `BRepCheck_Analyzer(shape, true)` validity, display triangle count within 1%. Any difference is printed in the row with a ⚠, never dropped. |
| Phases table | the median of each phase per side, including `setup-*`. |
| OCCT 8.0.2 table | native 8.0.1 against native 8.0.2, single and parallel, with the change in percent and whether the results agree. |

## Caveats

- **Versions.** The WebAssembly side and the main native columns are both OCCT 8.0.1, so their ratio is "native versus
  WebAssembly". The 8.0.2 table is "newer OCCT", natively. The compilers differ (Emscripten's clang with `-O3` for
  WebAssembly; conda-forge's GCC natively) and so do the C libraries (musl versus glibc) and allocators.
- **Threads.** The WebAssembly Chromium column uses at most four OCCT threads (the app's cap), the native MT column all
  logical CPUs, so "Chromium ÷ MT" mixes the native speed-up with more threads; run `compare.sh --threads 4` for a
  like-for-like thread count. Only Booleans (BOP) and meshing are parallel in OCCT; on a small case the thread pool can cost
  more than it saves, so MT can be slower than 1T there.
- **No GPU.** Every number is CPU work in the kernel. Display (Three.js) and the rest of the app are not measured.
- **The Chromium column is not the app's kernel worker itself.** It loads the production build's threaded OCCT module and
  configures it exactly as `src/kernel.worker.js` does, but runs the shared workloads instead of a document: the kernel worker
  only evaluates whole documents (features, references, face records, edge tables, caches), so running the same OCCT-level
  operations inside it would need a benchmark entry point in `src/` (out of scope for stage 0) or a document per workload,
  which would also measure the app's own bookkeeping and no longer compare like with like.
- **Exact inputs.** JavaScript engines and glibc can round `sin` and `cos` differently in the last bit (Node 22 and glibc
  disagreed on 21 of 768 loft coordinates; Chromium agreed with glibc). OCCT's smooth `ThruSections` turns such 1-ulp input
  differences into a 0.1 to 0.6 % different volume and a very different mesh, so the loft's section points are snapped to a
  1e-9 mm grid on both sides. The same sensitivity exists in the app: a smooth loft through computed points can come out
  slightly differently in different browsers.
- **STEP** is written and read in memory on both sides (Emscripten's in-memory file system; `std::stringstream` natively),
  so no disk I/O is measured.
- **Memory** figures are process peaks with different baselines (a Node or Chromium process holds far more than OCCT); compare
  them between sizes of the same column rather than read them as OCCT's own use.
- **Observation, not changed here:** replicad's `cut`, `fuse` and `intersect` construct the Boolean with its two-argument
  constructor, which already runs it, and then call `Build()` again, so each of those Booleans is computed twice in the app
  today. Measured in Node on an 8×8 sequential hole pattern: about 1.1 to 1.9 s through replicad against 0.6 s with a single
  `Build()`. The benchmark calls `Build()` once on both sides; the app could gain this independently of going native.
