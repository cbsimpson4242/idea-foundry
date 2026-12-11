import { cast, getOC, makeBox } from 'replicad';

// Solids that are not sound, as a bad STEP export or a broken modelling step can leave them, for tests: an axis-aligned box whose
// shell has one face left out (an open shell made a solid) or one face reversed, and a solid turned inside out. Each is returned as
// its BRep string (what an import feature stores). OpenCascade must already be initialised (initializeKernel).
const SIDES = { bottom: [2, -1], top: [2, 1], left: [0, -1], right: [0, 1], front: [1, -1], back: [1, 1] };

export function unsoundBox(min, max, { missing = null, reversed = null } = {}) {
  const oc = getOC();
  const box = makeBox(min, max);
  const faces = box.faces;
  const builder = new oc.TopoDS_Builder();
  const shell = new oc.TopoDS_Shell();
  const solid = new oc.TopoDS_Solid();
  try {
    builder.MakeShell(shell);
    const sideOf = (face) => {
      const centre = face.center;
      try {
        const point = centre.toTuple();
        return Object.keys(SIDES).find((side) => { const [axis, sign] = SIDES[side]; return Math.abs(point[axis] - (sign > 0 ? max : min)[axis]) < 1e-9; });
      } finally { centre.delete(); }
    };
    for (const face of faces) {
      const side = sideOf(face);
      if (side === missing) continue;
      builder.Add(shell, side === reversed ? face.wrapped.Reversed() : face.wrapped);
    }
    builder.MakeSolid(solid);
    builder.Add(solid, shell);
    const made = cast(solid);
    try { return made.serialize(); } finally { made.delete(); }
  } finally {
    faces.forEach((face) => face.delete());
    box.delete();
    builder.delete();
  }
}

export function insideOut(shape) {
  const made = cast(shape.wrapped.Reversed());
  try { return made.serialize(); } finally { made.delete(); }
}
