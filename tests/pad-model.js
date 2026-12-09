// A body standing on four foot pads, rebuilt the way it was modelled (Box, Move, Fillet, Box, Move, Fillet, Pattern,
// Combine): a size × size × height box centred on the origin with its vertical edges filleted (bodyR), and a
// pad × pad × padH box under it, inset from the body's edge, with its bottom rim filleted (rimR), patterned 2 × 2 and
// joined into the body. Shared by the kernel test and the browser suites. Pure data plus the evaluator passed in.
export const PAD_DEFAULTS = { size: 100, height: 40, bodyR: 5, pad: 40, padH: 5, rimR: 3.5, inset: 5, gap: 10, pads: true };
const close = (x, y, t = 1e-6) => Math.abs(x - y) <= t;
export const edgeRef = ({ a, m, b, d }) => ({ a, m, b, d });

// `run(features)` evaluates a document (returns the mesh with `edges`). Returns the feature list.
export function padModel(run, options = {}) {
  const o = { ...PAD_DEFAULTS, ...options };
  const h = o.size / 2;
  const features = [
    { id: 'f1', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: o.size, width: o.size, height: o.height },
    { id: 'f2', type: 'move', bodies: ['f1'], t: [-h, -h, 0], r: [0, 0, 0], pivot: [0, 0, 0] },
  ];
  if (o.bodyR) {
    const vertical = run(features).edges.filter((e) => e.body === 'f1' && !close(e.a[2], e.b[2]));
    features.push({ id: 'f3', type: 'round', body: 'f1', edges: vertical.map(edgeRef), kind: 'fillet', size: o.bodyR });
  }
  if (!o.pads) return features;
  features.push({ id: 'f4', type: 'box', operation: 'new', placement: { origin: 'XY' }, u: 0, v: 0, length: o.pad, width: o.pad, height: o.padH });
  features.push({ id: 'f5', type: 'move', bodies: ['f4'], t: [-h + o.inset, -h + o.inset, -o.padH], r: [0, 0, 0], pivot: [0, 0, 0] });
  if (o.rimR) {
    const rim = run(features).edges.filter((e) => e.body === 'f4' && close(e.a[2], -o.padH) && close(e.b[2], -o.padH));
    features.push({ id: 'f6', type: 'round', body: 'f4', edges: rim.map(edgeRef), kind: 'fillet', size: o.rimR });
  }
  features.push({ id: 'f7', type: 'pattern', kind: 'rectangular', objectType: 'bodies', objects: ['f4'], directions: [{ reference: { origin: 'X' }, count: 2, spacing: o.pad + o.gap }, { reference: { origin: 'Y' }, count: 2, spacing: o.pad + o.gap }] });
  const tools = run(features).bodies.map((body) => body.id).filter((id) => id !== 'f1');
  features.push({ id: 'f8', type: 'combine', target: 'f1', tools, operation: 'join', keep: false });
  return features;
}

// The edges where the first pad's side walls meet the underside of the body (z = 0), keyed far (+y side), right (+x),
// near (-y) and left (-x).
export function junctionEdges(mesh, options = {}) {
  const o = { ...PAD_DEFAULTS, ...options };
  const x0 = -o.size / 2 + o.inset, x1 = x0 + o.pad;
  const on = (p) => p[0] >= x0 - 1e-6 && p[0] <= x1 + 1e-6 && p[1] >= x0 - 1e-6 && p[1] <= x1 + 1e-6;
  const all = mesh.edges.filter((e) => close(e.a[2], 0) && close(e.b[2], 0) && on(e.a) && on(e.b));
  const find = (axis, value) => all.find((e) => close(e.a[axis], value) && close(e.b[axis], value));
  return { all, far: find(1, x1), right: find(0, x1), near: find(1, x0), left: find(0, x0) };
}

// Exact volume of the model (pads with mitred rim fillets: two perpendicular fillets of radius r overlap in r³(5/3 - π/2)).
export function padModelVolume(options = {}) {
  const o = { ...PAD_DEFAULTS, ...options };
  const k = 1 - Math.PI / 4;
  const body = o.size * o.size * o.height - 4 * k * o.bodyR ** 2 * o.height;
  const pad = o.pad * o.pad * o.padH - 4 * k * o.rimR ** 2 * o.pad + 4 * o.rimR ** 3 * (5 / 3 - Math.PI / 2);
  return body + (o.pads ? 4 * pad : 0);
}

// Exact volume of the Inside shell of thickness t with the top face removed (t <= padH, t < pad / 2). Sharp: the cavity
// is the body's offset (inner corners radius bodyR - t when positive) plus a pocket into every pad (the pad offset by
// t: bottom rims radius rimR - t when positive), joined at sharp inside corners. Rounded: the pockets' top edges are
// rounded with radius t instead (each edge loses t²(1 - π/4) per length; two meet in a quarter of 2t³/3 against t³).
export function padShellVolume(kind, t, options = {}) {
  const o = { ...PAD_DEFAULTS, ...options };
  const k = 1 - Math.PI / 4;
  const rb = Math.max(0, o.bodyR - t), rr = Math.max(0, o.rimR - t), inner = o.pad - 2 * t;
  const main = ((o.size - 2 * t) ** 2 - 4 * k * rb ** 2) * (o.height - t);
  const pocket = inner * inner * o.padH - 4 * k * rr ** 2 * inner + 4 * rr ** 3 * (5 / 3 - Math.PI / 2);
  const roundedCorners = kind === 'rounded' ? 4 * t * t * o.pad * k - (4 / 3) * t ** 3 : 0;
  return padModelVolume(o) - main - (o.pads ? 4 * pocket : 0) - (o.pads ? 4 * roundedCorners : 0);
}

// Cross-section area of a concave fillet of radius R where a wall of straight height s, then a convex rim of radius r,
// meets a perpendicular face (the blend touches the rim when R > s). Exact up to the polygon resolution (2e4 segments).
export function coveArea(R, s, r) {
  const n = 20000;
  const spill = R > s;
  const wc = spill ? Math.sqrt((R + r) ** 2 - (R - s) ** 2) - r : R;
  const ball = [wc, -R], rim = [-r, -s];
  const d = Math.hypot(ball[0] - rim[0], ball[1] - rim[1]);
  const touch = spill ? [rim[0] + (r * (ball[0] - rim[0])) / d, rim[1] + (r * (ball[1] - rim[1])) / d] : [0, -R];
  const poly = [[0, 0], [wc, 0]];
  const a0 = Math.atan2(0 - ball[1], wc - ball[0]);
  let sweep = Math.atan2(touch[1] - ball[1], touch[0] - ball[0]) - a0;
  if (sweep < 0) sweep += 2 * Math.PI;
  for (let i = 1; i <= n; i++) { const a = a0 + (sweep * i) / n; poly.push([ball[0] + R * Math.cos(a), ball[1] + R * Math.sin(a)]); }
  if (spill) { const b0 = Math.atan2(touch[1] - rim[1], touch[0] - rim[0]); for (let i = 1; i <= n; i++) { const a = b0 - (b0 * i) / n; poly.push([rim[0] + r * Math.cos(a), rim[1] + r * Math.sin(a)]); } }
  poly.push([0, 0]);
  let area = 0;
  for (let i = 0; i + 1 < poly.length; i++) area += poly[i][0] * poly[i + 1][1] - poly[i + 1][0] * poly[i][1];
  return Math.abs(area) / 2;
}
