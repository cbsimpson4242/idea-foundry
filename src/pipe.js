// Create > Pipe (Fusion's Solid tab): the stored recipe, its validation, equality and description. Pure data, no DOM, no kernel; the
// exact solid is built by create-kernel.js (an OCCT pipe shell along the same path chain Sweep uses).
//
//   { id, type: 'pipe', path, distance?, section, size, hollow?, thickness?, operation }
//       path       ordered connected curves (1..100): sketch lines, arcs, circles and body edges, exactly as Sweep's path
//       distance   absent (1) | 0 < fraction < 1 of the path length the pipe covers
//       section    'circular' | 'square' | 'triangular' (equilateral), centred on the path start, perpendicular to the path
//       size       circle diameter, square side or triangle side (mm)
//       hollow     true: the same section shape, offset inward by `thickness`, is removed along the path
//       thickness  Hollow only: the wall thickness (mm), less than half the section (its inradius for a triangle)
//
// Every option equal to its default is not stored, so a recipe has one canonical form.
import { validatePathReferences } from './form-features.js';

export const PIPE_SECTIONS = ['circular', 'square', 'triangular'];
export const PIPE_SECTION_LABELS = { circular: 'Circular', square: 'Square', triangular: 'Triangular' };
export const PIPE_OPERATIONS = ['new', 'join', 'cut', 'intersect'];
const OPERATION_LABELS = { new: 'New Body', join: 'Join', cut: 'Cut', intersect: 'Intersect' };
const fail = (message) => { throw new Error(message); };
export const isPipe = (feature) => feature?.type === 'pipe';

// The largest wall a section can have: its inradius (half the circle diameter or square side; s / (2√3) for a triangle).
export const pipeInradius = (section, size) => (section === 'triangular' ? size / (2 * Math.sqrt(3)) : size / 2);
// The inner section size of a hollow pipe.
export const pipeInnerSize = (section, size, thickness) => (section === 'triangular' ? size - 2 * Math.sqrt(3) * thickness : size - 2 * thickness);
export const pipeSectionArea = (section, size) => (section === 'circular' ? Math.PI * size * size / 4 : section === 'square' ? size * size : size * size * Math.sqrt(3) / 4);

export function validatePipe(feature) {
  if (!feature || typeof feature !== 'object') fail('Unknown pipe.');
  validatePathReferences(feature.path, 'Pipe');
  if (feature.distance !== undefined && !(Number.isFinite(feature.distance) && feature.distance > 0 && feature.distance <= 1)) fail('The distance along the path is a fraction greater than 0 and at most 1.');
  if (!PIPE_SECTIONS.includes(feature.section)) fail('Choose the pipe section: Circular, Square or Triangular.');
  if (!(Number.isFinite(feature.size) && feature.size > 0)) fail('The section size must be positive.');
  if (feature.hollow !== undefined && feature.hollow !== true) fail('Hollow is stored only when on.');
  if (feature.hollow) {
    if (!(Number.isFinite(feature.thickness) && feature.thickness > 0)) fail('A hollow pipe needs a positive section thickness.');
    if (feature.thickness >= pipeInradius(feature.section, feature.size) * (1 - 1e-9)) fail('The section thickness must be less than half the section size (the inradius of a triangle), or nothing is left hollow.');
  } else if (feature.thickness !== undefined) fail('Section thickness only applies to a hollow pipe.');
  if (!PIPE_OPERATIONS.includes(feature.operation)) fail('Unknown pipe operation.');
}

export function normalizePipe(feature) {
  const next = { ...feature };
  if (next.distance === 1) delete next.distance;
  if (next.hollow !== true) { delete next.hollow; delete next.thickness; }
  return next;
}
export const pipeEqual = (a, b) => Boolean(a && b) && a.id === b.id && JSON.stringify(normalizePipe(a)) === JSON.stringify(normalizePipe(b));

export function describePipe(feature, format = String) {
  const parts = ['Pipe', OPERATION_LABELS[feature.operation] ?? feature.operation, `${PIPE_SECTION_LABELS[feature.section]} ${format(feature.size)} mm`, `${feature.path.length}-curve path`];
  if (feature.hollow) parts.push(`Hollow ${format(feature.thickness)} mm`);
  if (feature.distance !== undefined && feature.distance !== 1) parts.push(`${format(feature.distance * 100)}% of path`);
  return parts.join(' · ');
}
export const pipeSketches = (feature) => [...new Set((feature.path ?? []).filter((ref) => ref.sketch).map((ref) => ref.sketch))];
