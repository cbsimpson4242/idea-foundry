import { publishedMarks } from './construction-picks.js';

// Construction axes and points as Move / Align references: the one place that connects Move's references (move-refs.js,
// move-kernel.js, move-pick.js) to the Construct command's axes and points (construction-axes.js).
//   constructionAxis(id, history)   the resolved axis among the resolved features before the move: { point, dir }
//   constructionPoint(id, history)  the resolved point: [x, y, z]
//   constructionPickCandidates()    the axes and points drawn on screen now: [{ kind: 'axis', id, a, b } | { kind: 'point', id, point }]
// Both resolve by id, so a Move or Align follows the axis or point when its own references change, and a deleted, later or
// broken one is a readable (repairable) error on the step, never a guess.
export function constructionAxis(id, history = []) {
  const feature = history.find((item) => item.id === id);
  if (!feature) throw new Error(`Construction axis ${id} no longer exists before this step.`);
  const line = feature.type === 'axis' ? feature.line : feature.axisLine;
  if (!line) throw new Error(`${id} is not a construction axis.`);
  return { point: [...line.point], dir: [...line.dir] };
}
export function constructionPoint(id, history = []) {
  const feature = history.find((item) => item.id === id);
  if (!feature) throw new Error(`Construction point ${id} no longer exists before this step.`);
  const point = feature.type === 'point' ? feature.xyz : null;
  if (!Array.isArray(point) || point.length !== 3) throw new Error(`${id} is not a construction point.`);
  return [...point];
}
export const constructionPickCandidates = () => publishedMarks().filter((mark) => mark.state !== 'live')
  .map((mark) => (mark.kind === 'axis' ? { kind: 'axis', id: mark.id, a: mark.a, b: mark.b } : { kind: 'point', id: mark.id, point: mark.point }));
