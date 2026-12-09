// Which faces of one exact shape meet smoothly: the one definition shared by Shell's Tangent Chain (shell-kernel.js) and the
// face double-click chain (inspect-kernel.js faceChain). Two faces are joined across an edge that exactly those two different faces
// share when their oriented normals agree at three points along it; a seam on a single face never joins anything.
//
// `faces` is the shape's face list in OpenCascade's order (the caller owns it). The shared edges are found once from the topology
// alone; whether a pair is smooth is worked out only when `neighbours` first asks about a face on it, so a chain that stops at
// sharp edges never evaluates the normals of the rest of the body. `neighbours(index)` lists the joined face indices in the same
// order every time (edge-owner order), so a walk over it is deterministic. Call dispose() to free the edges it holds.
const free = (items) => items.forEach((item) => { try { item?.delete(); } catch { /* already freed */ } });

export function smoothFaceAdjacency(faces) {
  const owners = new Map();
  const edges = [];
  try {
    for (let i = 0; i < faces.length; i++) for (const edge of faces[i].edges) {
      edges.push(edge);
      const list = owners.get(edge.hashCode) ?? [];
      list.push({ edge, index: i }); owners.set(edge.hashCode, list);
    }
  } catch (error) { free(edges); throw error; }
  const incident = Array.from({ length: faces.length }, () => []);
  for (const list of owners.values()) {
    if (list.length !== 2 || list[0].index === list[1].index || !list[0].edge.isSame(list[1].edge)) continue;
    const pair = { a: list[0], b: list[1], smooth: undefined };
    incident[pair.a.index].push(pair); incident[pair.b.index].push(pair);
  }
  const smooth = ({ a, b }) => {
    for (const t of [.2, .5, .8]) {
      const point = a.edge.pointAt(t); let n1, n2;
      try {
        n1 = faces[a.index].normalAt(point); n2 = faces[b.index].normalAt(point);
        const u = n1.toTuple(), v = n2.toTuple();
        if (u.reduce((sum, x, i) => sum + x * v[i], 0) < 1 - 1e-7) return false;
      } finally { point.delete(); n1?.delete(); n2?.delete(); }
    }
    return true;
  };
  return {
    neighbours(index) {
      const out = [];
      for (const pair of incident[index] ?? []) {
        pair.smooth ??= smooth(pair);
        if (pair.smooth) out.push(pair.a.index === index ? pair.b.index : pair.a.index);
      }
      return out;
    },
    dispose() { free(edges); edges.length = 0; },
  };
}
