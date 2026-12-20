// The cross-section of a two-sided round, in pure maths (no kernel).
//
// Seen along the edge, two faces leave the edge in the unit directions u1 and u2 (the angle between
// them, alpha, is the wedge of material for a convex edge). A round with setbacks s1 and s2 touches
// face 1 at T1 = s1·u1 and face 2 at T2 = s2·u2 and blends smoothly (tangent to both faces) between
// them. The curve is the conic arc that has T1, the corner P (the edge itself) and T2 as its control
// triangle and the weight sin(alpha/2) on P; with equal setbacks that is exactly the circle of the
// classic fillet, with unequal ones it is a genuine ellipse. Its centre, its principal axes and the
// trimming angles are derived here so the kernel can build an exact ellipse arc.
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => { const l = length(a); return l > 0 ? scale(a, 1 / l) : [0, 0, 0]; };
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// Wedge angle between the two directions leaving the edge.
export const wedgeAngle = (u1, u2) => Math.acos(clamp(dot(u1, u2), -1, 1));

// Setback of a circular fillet of radius `r` in a wedge of angle alpha: r / tan(alpha / 2). 1 at 90°.
export const setbackFactor = (u1, u2) => {
  const cosine = clamp(dot(u1, u2), -1, 1);
  const sine = Math.sqrt(Math.max(0, 1 - cosine * cosine));
  return sine < 1e-9 ? Infinity : (1 + cosine) / sine;
};

// Which of the two faces is "A" (the first size): the one leaving the edge more horizontally. Two faces
// equally horizontal (the vertical edges of a box) are told apart by the axis they run along (x before y),
// then by sign, so the choice depends only on the geometry and is the same at every corner of a part.
// -> true if u1 stays first.
const rounded = (value) => Math.round(value * 1e6) / 1e6;
export function orderFaces(u1, u2) {
  const a = Math.abs(u1[2]);
  const b = Math.abs(u2[2]);
  if (Math.abs(a - b) > 1e-6) return a < b;
  for (let axis = 0; axis < 3; axis++) {
    const x = Math.abs(rounded(u1[axis]));
    const y = Math.abs(rounded(u2[axis]));
    if (x !== y) return x > y;
  }
  for (let axis = 0; axis < 3; axis++) {
    const x = rounded(u1[axis]);
    const y = rounded(u2[axis]);
    if (x !== y) return x > y;
  }
  return true;
}

// Once the contact points reach the rim, reduce the rational quadratic's
// corner weight. The arc fills more of the triangle while retaining both end
// tangents. The weight is continuous at first contact and stays positive.
export function rimSection(room, a, b) {
  if (!room || (a <= room[0] && b <= room[1])) return null;
  const ratio = Math.min(1, room[0] / a) * Math.min(1, room[1] / b);
  return { a: Math.min(room[0], a), b: Math.min(room[1], b), weight: ratio };
}

// -> { alpha, theta, t1, t2, centre, a, b, major, minor, start, end, circular, area }, all in the
// frame of the edge point P = 0: t1, t2, centre are vectors from P; `major` and `minor` are
// orthonormal; the arc is centre + a·cos(w)·major + b·sin(w)·minor for w from `start` to `end`.
export function sectionConic(u1, u2, s1, s2, weight = 1) {
  const cosine = clamp(dot(u1, u2), -1, 1);
  const alpha = Math.acos(cosine);
  // cos(theta/2) is the conic weight. At 1x use the original ellipse exactly.
  const shape = weight === 1 ? cosine : 1 - (1 - cosine) * weight * weight;
  const theta = Math.PI - Math.acos(shape);
  const sine = Math.sin(alpha);
  if (!(sine > 1e-6) || !(s1 > 0) || !(s2 > 0)) throw new Error('The faces do not meet at an angle that can be rounded.');
  const t1 = scale(u1, s1);
  const t2 = scale(u2, s2);
  const centre = scale(add(t1, t2), 1 / (1 + shape));
  const A = sub(t1, centre);
  const B = scale(sub(sub(t2, centre), scale(A, Math.cos(theta))), 1 / Math.sin(theta));
  // The parameter at which |A cos + B sin| is largest is the major axis.
  const g = dot(A, A) - dot(B, B);
  const h = 2 * dot(A, B);
  let phi = 0.5 * Math.atan2(h, g);
  const along = (angle) => add(scale(A, Math.cos(angle)), scale(B, Math.sin(angle)));
  if (length(along(phi + Math.PI / 2)) > length(along(phi))) phi += Math.PI / 2;
  const majorVector = along(phi);
  const minorVector = add(scale(A, -Math.sin(phi)), scale(B, Math.cos(phi)));
  const a = length(majorVector);
  const b = length(minorVector);
  const major = unit(majorVector);
  const minor = unit(minorVector);
  const circular = Math.abs(a - b) <= 1e-9 * Math.max(a, b);
  const start = -phi;
  const end = theta - phi;
  // Area between the corner and the arc, by the shoelace formula over a fine polyline.
  const steps = 512;
  const points = [[0, 0, 0]];
  for (let step = 0; step <= steps; step++) {
    const angle = start + (end - start) * step / steps;
    points.push(add(centre, add(scale(major, a * Math.cos(angle)), scale(minor, b * Math.sin(angle)))));
  }
  let twice = [0, 0, 0];
  for (let index = 0; index < points.length; index++) {
    twice = add(twice, cross(points[index], points[(index + 1) % points.length]));
  }
  return { alpha, theta, t1, t2, centre, a, b, major, minor, start, end, circular, area: length(twice) / 2 };
}

// The point of the arc at parameter w (radians), relative to the edge point.
export function conicPoint(conic, w) {
  return add(conic.centre, add(scale(conic.major, conic.a * Math.cos(w)), scale(conic.minor, conic.b * Math.sin(w))));
}
