// Instant preview: what the viewport shows while the exact preview of a command's current candidate is not on screen yet.
//
// The exact preview (editor.js preview) is an OpenCascade build in the kernel worker: tens of milliseconds for a small part and
// more than a second for a detailed one (see `npm run bench:instant-preview`). A command that can say, synchronously and from the mesh
// it starts from, roughly what its candidate will look like draws that proxy at once instead, on every pointer event and typed
// value; the exact build runs behind it, and when the exact preview of the current candidate arrives it replaces the proxy. The
// Move gizmo's drag view (move-drag-view.js) is the first command that worked this way; this module is the general form.
//
// Providers so far: Fillet / Chamfer (round-proxy.js), Press Pull (face-proxy.js), face and sketch profile Extrude and a new Box or
// Cylinder (extrude-proxy.js), Shell (shell-proxy.js); instant-command.js instantCommand wires each one's drags, typed values and OK.
// Adding a proxy for another command: write a provider (round-proxy.js roundInstantProvider is the Fillet / Chamfer one)
//   kind                     a short name; the viewport publishes it as canvas[data-instant-preview] while the proxy shows.
//   candidate                the feature the command stands for now: what OK would commit. Null while its values are not valid.
//   base                     the mesh the proxy is drawn over: the command's frozen input (the model before the step, which is
//                            also what it picks on). Null when there is none, or when a picture drawn over it would be wrong (a
//                            later step that the input lacks).
//   exact(state, candidate)  true when the editor state already shows the exact result of this candidate (its preview, or the
//                            accepted model when nothing changed): the proxy steps aside.
//   build(base, candidate)   the proxy, synchronously, as the display data viewport.setInstantPreview takes ({ kind, body, count,
//                            regions, poly, surface, lines, mesh }: regions cut away exactly by the fragment shader, a surface and
//                            lines drawn for the new faces, and optionally `mesh`, a whole display mesh shown in place of the base
//                            when the command moves geometry rather than adding or removing it: face-proxy.js); null when this
//                            candidate cannot be drawn. It must be pure: the result is memoised by base and candidate.
// featureProvider() below makes the provider of a command whose candidate is one feature.
// and in render.js render(): `const instant = instantPreview({ provider, state, memo })` (one createProxyMemo per command); show
// `instant.shown` (the base, or the proxy's own mesh) and hand `instant.proxy` to viewport.setInstantPreview (null clears it); report `working` with a quiet
// "refining…" while it shows. When a drag drives the candidate, ask for the exact build through createExactPacer (begin() on
// pointer down, change({ live: true }) per event, end() on release) instead of per event; typed values ask at once. Regions
// (below) are the general way to cut material away; a proxy for a command that only adds material can leave them empty.
//
// instantPreview() returns null, which means "show what the command shows today" (its exact preview, or its input), whenever:
// there is no valid candidate; the exact build failed (state.error: the error shows, and no proxy implies a success); the exact
// result of the candidate is on screen; there is no base; or the provider cannot build this candidate. That null is the fallback.
// Proxies are display only: they are never saved, exported, picked on or committed. OK (Apply) always evaluates the candidate
// exactly, whatever is on screen. An exact result for an earlier candidate (one asked for when a drag paused, arriving after it went
// on) is not the candidate's, so it never replaces a newer proxy: exact() compares the preview's feature with the candidate. The
// editor shows such a result as its preview (it is newer than the preview on screen), which a drag with no proxy draws directly;
// it drops results of a cancelled command, a discarded preview or an ended session (editor.js preview).

import { dot, length, scale, sub } from './round-section.js';

// ---- Regions: what a proxy cuts away ------------------------------------------------------------------------------------------
// A proxy removes material as regions the fragment shader tests exactly (instant-clip.js): each is the corner triangle of a section
// (corner, T1, T2; for a conic weight c > 0 only its part on the corner side of the conic through T1 and T2 with that control
// triangle), swept along a straight line between two end planes, or revolved round an axis (a whole turn, or an arc). Points are
// placed in the triangle by barycentric weights tau0 (of T1) and tau2 (of T2): a region holds q when tau0 >= -e0, tau2 >= -e2,
// tau1 = 1 - tau0 - tau2 >= 0 and tau1² >= c·tau0·tau2 (the corner side of the conic tau1² = 4w²·tau0·tau2, c = 4w²).
export const MAX_INSTANT_REGIONS = 16;
export const REGION_VEC4 = 7;
export const REGION_FLOATS = REGION_VEC4 * 4;
export const REGION_TYPE = { line: 0, circle: 1, arc: 2, prism: 3 };
const TWO_PI = Math.PI * 2;
// A prism region (Extrude, Box, Cylinder: extrude-proxy.js) is a planar section swept straight along the plane normal between two
// heights: a point is inside when its height is within [z0 - e, z1 + e] and its (u, v) in the plane is inside the section's polygon
// (an odd number of its edges crossed by a ray) or within e of one of its edges. The edges ([au, av, bu, bv] each) are not in the
// region's seven vec4: they are packed for all regions, in order, into one float texture (packPolygons, POLY_WIDTH texels a row),
// and the region holds where its run starts and how long it is.
export const POLY_WIDTH = 1024;

// The regions in the layout instant-clip.js reads: per region seven vec4,
//   0 origin.xyz (line: the edge's midpoint, circle: its centre), type   1 dir.xyz (line: tangent, circle: axis), radius
//   2 line: g0.xyz, e0 | circle: g0.xy, g2.xy                            3 line: g2.xyz, e2 | circle: e0, e2, 0, 0
//   4 line: start plane normal.xyz, offset | arc: x direction, sweep     5 line: end plane normal.xyz, offset | arc: y direction, angle tolerance
//   6 conic weight 4 sin²(alpha/2) (0 for a chamfer), bounding radius, 0, 0
// and for a prism: 0 plane origin.xyz, 3   1 normal.xyz, z0   2 right.xyz, z1   3 up.xyz, e   4 first edge, edge count, 0, 0   6 0, bound.
export function packRegions(regions) {
  const data = new Float32Array(Math.max(1, regions.length) * REGION_FLOATS);
  let edge = 0;
  regions.forEach((region, index) => {
    const at = index * REGION_FLOATS;
    const put = (slot, values) => data.set(values, at + slot * 4);
    if (region.type === REGION_TYPE.prism) {
      put(0, [...region.origin, region.type]);
      put(1, [...region.normal, region.z0]);
      put(2, [...region.right, region.z1]);
      put(3, [...region.up, region.tolerance]);
      put(4, [edge, region.edges.length, 0, 0]);
      put(6, [0, region.bound, 0, 0]);
      edge += region.edges.length;
      return;
    }
    put(0, [...region.origin, region.type]);
    put(1, [...region.dir, region.radius]);
    if (region.type === REGION_TYPE.line) {
      put(2, [...region.g0, region.e0]);
      put(3, [...region.g2, region.e2]);
      put(4, [...region.start.normal, region.start.offset]);
      put(5, [...region.end.normal, region.end.offset]);
    } else {
      put(2, [...region.g0, ...region.g2]);
      put(3, [region.e0, region.e2, 0, 0]);
      if (region.type === REGION_TYPE.arc) { put(4, [...region.xd, region.sweep]); put(5, [...region.yd, region.angleTolerance]); }
    }
    put(6, [region.c, region.bound, 0, 0]);
  });
  return data;
}

// The prism regions' edges, in region order, as packRegions numbers them: four floats per edge (one texel).
export function packPolygons(regions) {
  const edges = regions.filter((region) => region.type === REGION_TYPE.prism).flatMap((region) => region.edges);
  const data = new Float32Array(Math.max(1, edges.length) * 4);
  edges.forEach((edge, index) => data.set(edge, index * 4));
  return data;
}

// The fragment test of instant-clip.js, in JavaScript (for tests and for anything on the CPU that must agree with the picture):
// is world point `q` inside region `index` of the packed `data` (`poly`: packPolygons of the same regions)?
export function insideRegion(data, index, q, poly = null) {
  const at = index * REGION_FLOATS;
  const v = (slot) => [data[at + slot * 4], data[at + slot * 4 + 1], data[at + slot * 4 + 2], data[at + slot * 4 + 3]];
  const [ox, oy, oz, type] = v(0);
  const [c, bound] = v(6);
  const rel = [q[0] - ox, q[1] - oy, q[2] - oz];
  if (dot(rel, rel) > bound * bound) return false;
  if (type > 2.5) return insidePrism(v, rel, poly);
  const [dx, dy, dz, radius] = v(1);
  const dir = [dx, dy, dz];
  let t0, t2, e0, e2;
  if (type < 0.5) {
    const g0 = v(2), g2 = v(3), start = v(4), end = v(5);
    t0 = dot(rel, g0); t2 = dot(rel, g2); e0 = g0[3]; e2 = g2[3];
    if (dot(start, q) > start[3] || dot(end, q) > end[3]) return false;
  } else {
    const z = dot(rel, dir);
    const radial = sub(rel, scale(dir, z));
    const x = length(radial) - radius;
    const [a0, b0, a2, b2] = v(2);
    t0 = a0 * x + b0 * z; t2 = a2 * x + b2 * z;
    [e0, e2] = v(3);
    if (type > 1.5) {
      const xd = v(4), yd = v(5);
      let angle = Math.atan2(dot(radial, yd), dot(radial, xd));
      if (angle < 0) angle += TWO_PI;
      if (angle > xd[3] + yd[3] && angle < TWO_PI - yd[3]) return false;
    }
  }
  const t1 = 1 - t0 - t2;
  if (t0 < -e0 || t2 < -e2 || t1 < 0) return false;
  return t1 * t1 >= c * Math.max(t0, 0) * Math.max(t2, 0);
}

function insidePrism(v, rel, poly) {
  const [nx, ny, nz, z0] = v(1), [rx, ry, rz, z1] = v(2), [ux, uy, uz, e] = v(3), [start, count] = v(4);
  const z = dot(rel, [nx, ny, nz]);
  if (z < z0 - e || z > z1 + e) return false;
  const pu = dot(rel, [rx, ry, rz]), pv = dot(rel, [ux, uy, uz]);
  let inside = false, near = Infinity;
  for (let k = start; k < start + count; k++) {
    const au = poly[k * 4], av = poly[k * 4 + 1], bu = poly[k * 4 + 2], bv = poly[k * 4 + 3];
    if ((av > pv) !== (bv > pv) && pu < ((bu - au) * (pv - av)) / (bv - av) + au) inside = !inside;
    const du = bu - au, dv = bv - av;
    const h = Math.max(0, Math.min(1, ((pu - au) * du + (pv - av) * dv) / Math.max(du * du + dv * dv, 1e-20)));
    near = Math.min(near, Math.hypot(pu - au - du * h, pv - av - dv * h));
  }
  return inside || near <= e;
}

// The decision, pure. `memo` (createProxyMemo) keeps the last proxy so a render that changes nothing builds nothing.
export function instantPreview({ provider, state, memo = null }) {
  if (!provider || !state) return null;
  const candidate = provider.candidate;
  if (!candidate || state.error) return null;
  if (provider.exact(state, candidate)) return null;
  const base = provider.base;
  if (!base) return null;
  const proxy = memo ? memo.get(provider, base, candidate) : safeBuild(provider, base, candidate);
  // `shown` is the mesh to draw: the base, or the proxy's own mesh when it replaces the base (a face pushed in place).
  return proxy ? { kind: provider.kind, base, proxy, candidate, shown: proxy.mesh ?? base } : null;
}

// The provider of a command whose candidate is one feature: its exact result is on screen when the editor's preview is of an
// equal feature, or (no preview) when the accepted model already holds an equal committed step (`committed`: the step being
// re-edited, unchanged). `equal(a, b)` is the command's feature equality; `build(base, candidate)` returns the proxy or null.
export function featureProvider({ kind, candidate, base, committed = null, equal, build }) {
  return {
    kind, candidate, base, build,
    exact(state, feature) {
      if (state.previewFeature) return state.previewFeature.type === feature.type && equal(state.previewFeature, feature);
      return Boolean(committed) && equal(committed, feature);
    },
  };
}

function safeBuild(provider, base, candidate) {
  try { return provider.build(base, candidate) ?? null; } catch { return null; }
}

// One remembered proxy per kind: the same base and the same candidate give the same proxy without building it again.
export function createProxyMemo() {
  let last = null;
  return {
    get(provider, base, candidate) {
      const key = JSON.stringify(candidate);
      if (last && last.kind === provider.kind && last.base === base && last.key === key) return last.proxy;
      const started = globalThis.performance?.now?.() ?? Date.now();
      const proxy = safeBuild(provider, base, candidate);
      // How long the proxy took to build (benchmarks: canvas[data-instant-build-ms]).
      if (proxy && typeof proxy === 'object') proxy.buildMs = (globalThis.performance?.now?.() ?? Date.now()) - started;
      last = { kind: provider.kind, base, key, proxy };
      return proxy;
    },
    clear() { last = null; },
  };
}

// When to ask for the exact build while the candidate changes. During a drag: when the pointer rests and when the drag ends, not
// per pointer event (each build would be stale before it arrived, and the build in flight when the drag stops would have to finish
// before the one that matters starts). A rest is `settleMs` without a change, or twice the longest of the drag's last few gaps
// between changes when that is longer (at most `maxSettleMs`): on a machine that draws a frame every 300 ms, 200 ms between
// pointer events is not a rest; and a timer held up by a busy main thread waits again. A rest is confirmed at the next animation
// frame: the browser hands pointer moves to the page at the start of a frame, so on a slow renderer (one frame in a few hundred
// milliseconds) the pointer can have moved again, its event waiting for that frame, when the timer fires. Typed values ask at
// once (`change({ live: false })`).
//   begin()           a drag starts (pointer down): the spacing of its events is measured from here.
//   change({ live })  the candidate changed; `live` while a drag drives it.
//   end()             the drag ended: ask now.
//   cancel()          forget a pending ask (the command ended).
const animationFrame = globalThis.requestAnimationFrame ? (run) => globalThis.requestAnimationFrame(run) : null;
const cancelAnimation = (id) => globalThis.cancelAnimationFrame?.(id);
export function createExactPacer({ request, settleMs = 200, maxSettleMs = 1000, setTimer = setTimeout, clearTimer = clearTimeout, now = () => globalThis.performance?.now?.() ?? Date.now(), nextFrame = animationFrame, cancelFrame = cancelAnimation }) {
  let timer = null;
  let frame = null;
  let last = null;
  let spacing = [];
  const stop = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (frame !== null) { cancelFrame(frame); frame = null; }
  };
  const rest = () => {
    if (!spacing.length) return settleMs;
    return Math.max(settleMs, Math.min(maxSettleMs, 2 * Math.max(...spacing)));
  };
  return {
    begin() { stop(); spacing = []; last = now(); },
    change({ live = false } = {}) {
      stop();
      if (!live) { last = null; spacing = []; request(); return; }
      const at = now();
      if (last !== null && at - last < maxSettleMs) spacing = [...spacing.slice(-4), at - last];
      last = at;
      const wait = rest();
      // A timer that fires late was held up by a busy main thread (a long frame, a shader compiling), not by a resting pointer:
      // the pointer events that queued up behind it are still to come, so it waits again (a few times at most: several long
      // frames in a row, as when the first proxy's shaders compile, are still not a rest).
      const arm = (again) => {
        const due = now() + wait;
        timer = setTimer(() => {
          timer = null;
          if (again > 0 && now() - due > wait / 2) { arm(again - 1); return; }
          if (!nextFrame) { request(); return; }
          // A pointer event already waiting for the next frame runs before this callback, and its change() cancels it.
          frame = nextFrame(() => { frame = null; request(); });
        }, wait);
      };
      arm(3);
    },
    end() { stop(); last = null; spacing = []; request(); },
    cancel() { stop(); last = null; spacing = []; },
    get waiting() { return timer !== null || frame !== null; },
    get settle() { return rest(); },
  };
}
