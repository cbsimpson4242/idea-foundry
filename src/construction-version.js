// Which features need project file version 8 (see project.js): construction axes and points, canvases and decals, and the few
// additions an older app would otherwise read silently differently (a Hole placed at a point reference, a Tangent Plane through a
// point). Every other use of an axis or a point (`{ construction }` in a line slot, a sketch point, a fixed curve or surface) is a
// reference shape an older app refuses by itself, and is always accompanied by the axis or point feature it names.
export const VERSION_8_TYPES = ['axis', 'point', 'canvas', 'decal'];
export const usesVersion8 = (features) => features.some((feature) => VERSION_8_TYPES.includes(feature?.type)
  || (feature?.type === 'hole' && feature.at !== undefined)
  || (feature?.type === 'scale' && feature.at !== undefined)
  || (feature?.type === 'plane' && feature.method === 'tangent' && feature.point !== undefined));
