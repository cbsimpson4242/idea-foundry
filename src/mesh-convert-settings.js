// Pure saved conversion settings. Missing simplification preserves legacy geometry exactly.
export const MESH_DETAIL_PRESETS = Object.freeze({
  balanced: Object.freeze({ maxErrorMm: 0.05, targetTriangles: 1500 }),
  fast: Object.freeze({ maxErrorMm: 0.2, targetTriangles: 500 }),
});
export function validateMeshSimplification(settings) {
  if (settings === undefined) return;
  if (!settings || !Number.isFinite(settings.maxErrorMm) || settings.maxErrorMm <= 0 || settings.maxErrorMm > 5) throw new Error('Choose a simplification error greater than 0 and at most 5 mm.');
  if (!Number.isInteger(settings.targetTriangles) || settings.targetTriangles < 12 || settings.targetTriangles > 20000) throw new Error('Choose a target between 12 and 20,000 triangles.');
}
export function meshDetailOf(settings) {
  if (!settings) return 'preserve';
  return Object.entries(MESH_DETAIL_PRESETS).find(([,preset]) => preset.maxErrorMm === settings.maxErrorMm && preset.targetTriangles === settings.targetTriangles)?.[0] ?? 'custom';
}
