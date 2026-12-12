// DXF export of a drawing sheet (docs/DRAWINGS.md): an ASCII AutoCAD 2000 (AC1015) file in millimetres ($INSUNITS 4) with the sheet at
// 1:1 in model space. Layers VISIBLE, HIDDEN, CENTER, TANGENT, BORDER and TITLE (and DIMENSIONS on a sheet with dimensions or notes:
// their lines, SOLID arrowheads and TEXT; no DIMENSION entities), each with its line type (CONTINUOUS, DASHED, CENTER)
// and ISO line weight. Lines are LINE; circles and circular arcs CIRCLE and ARC; other conics ELLIPSE; Bezier curves one-span cubic
// SPLINE; title block text and notes TEXT in the STANDARD style (notes on layer NOTES). Every object carries a handle, and the tables, blocks and objects an AutoCAD
// 2000 reader expects are present. The app's own Insert DXF reads the file back (tests/drawing-writers.test.js).
import { fixed, isRound, principalConic } from './drawing-paths.js';
import { LAYERS, plotLayers } from './drawing-plot.js';

const LINETYPES = [
  { name: 'CONTINUOUS', text: 'Solid line', pattern: [] },
  { name: 'DASHED', text: 'Dashed __ __ __', pattern: [3, -0.75] },
  { name: 'CENTER', text: 'Center ____ _ ____ _', pattern: [6, -1, 0.5, -1] },
];
// DXF line weights are hundredths of a millimetre, from a fixed list.
const LINEWEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
export const dxfWeight = (mm) => LINEWEIGHTS.reduce((best, value) => (Math.abs(value - mm * 100) < Math.abs(best - mm * 100) ? value : best), 0);
const degrees = (radians) => radians * 180 / Math.PI;
// DXF text is plain: no line breaks, and characters outside printable ASCII written as \U+XXXX (read by AutoCAD 2000 and later).
// The characters a TEXT entity reads as codes are escaped so a note is written as typed: `%` as `%%%` (a `%%` would start a control
// code: %%c is Ø, %%d is °, %%u underlines), `^` as `^ ` (a caret starts a control character), `\` as \U+005C (so a typed `\U+0041`
// stays those characters).
export const dxfText = (text) => [...String(text)].map((char) => {
  const code = char.codePointAt(0);
  if (char === '%') return '%%%';
  if (char === '^') return '^ ';
  if (char === '\\') return '\\U+005C';
  return code >= 32 && code <= 126 ? char : code < 32 ? ' ' : `\\U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
}).join('');

export function writeDxf(plot) {
  let handle = 0x20;
  const next = () => (handle++).toString(16).toUpperCase();
  const out = [];
  const pair = (code, value) => out.push(String(code), typeof value === 'number' ? fixed(value, 6) : String(value));
  const ints = (code, value) => out.push(String(code), String(Math.trunc(value)));
  const point = (base, p) => { pair(base, p[0]); pair(base + 10, p[1]); pair(base + 20, 0); };
  const layerOf = new Map(LAYERS.map((layer) => [layer.name, layer]));

  // Handles that tables and blocks refer to, fixed up front.
  const H = { vport: next(), ltype: next(), layer: next(), style: next(), view: next(), ucs: next(), appid: next(), dimstyle: next(), blockRecord: next(),
    modelRecord: next(), paperRecord: next(), modelBlock: next(), modelEnd: next(), paperBlock: next(), paperEnd: next(), dictionary: next(), groups: next(),
    layouts: next(), modelLayout: next(), paperLayout: next() };

  // HEADER
  pair(0, 'SECTION'); pair(2, 'HEADER');
  pair(9, '$ACADVER'); pair(1, 'AC1015');
  pair(9, '$INSUNITS'); ints(70, 4);
  pair(9, '$MEASUREMENT'); ints(70, 1);
  pair(9, '$LUNITS'); ints(70, 2);
  pair(9, '$EXTMIN'); point(10, [0, 0]);
  pair(9, '$EXTMAX'); point(10, plot.size);
  pair(9, '$LIMMIN'); pair(10, 0); pair(20, 0);
  pair(9, '$LIMMAX'); pair(10, plot.size[0]); pair(20, plot.size[1]);
  pair(9, '$LTSCALE'); pair(40, 1);
  pair(9, '$PSLTSCALE'); ints(70, 0);
  pair(9, '$LWDISPLAY'); ints(290, 1);
  const seedAt = out.length;
  pair(9, '$HANDSEED'); pair(5, 'FFFF');
  pair(0, 'ENDSEC');
  pair(0, 'SECTION'); pair(2, 'CLASSES'); pair(0, 'ENDSEC');

  // TABLES
  pair(0, 'SECTION'); pair(2, 'TABLES');
  const table = (name, own, count, write) => {
    pair(0, 'TABLE'); pair(2, name); pair(5, own); pair(330, 0); pair(100, 'AcDbSymbolTable'); ints(70, count);
    write();
    pair(0, 'ENDTAB');
  };
  const record = (type, own, subclass) => { pair(0, type); pair(5, next()); pair(330, own); pair(100, 'AcDbSymbolTableRecord'); pair(100, subclass); };
  table('VPORT', H.vport, 1, () => {
    record('VPORT', H.vport, 'AcDbViewportTableRecord');
    pair(2, '*ACTIVE'); ints(70, 0);
    pair(10, 0); pair(20, 0); pair(11, 1); pair(21, 1);
    pair(12, plot.size[0] / 2); pair(22, plot.size[1] / 2); pair(13, 0); pair(23, 0); pair(14, 10); pair(24, 10); pair(15, 10); pair(25, 10);
    pair(16, 0); pair(26, 0); pair(36, 1); pair(17, 0); pair(27, 0); pair(37, 0);
    pair(40, plot.size[1]); pair(41, plot.size[0] / plot.size[1]); pair(42, 50); pair(43, 0); pair(44, 0); pair(50, 0); pair(51, 0);
    ints(71, 0); ints(72, 1000); ints(73, 1); ints(74, 3); ints(75, 0); ints(76, 0); ints(77, 0); ints(78, 0);
  });
  table('LTYPE', H.ltype, LINETYPES.length + 2, () => {
    for (const name of ['ByBlock', 'ByLayer']) { record('LTYPE', H.ltype, 'AcDbLinetypeTableRecord'); pair(2, name); ints(70, 0); pair(3, ''); ints(72, 65); ints(73, 0); pair(40, 0); }
    for (const type of LINETYPES) {
      record('LTYPE', H.ltype, 'AcDbLinetypeTableRecord');
      pair(2, type.name); ints(70, 0); pair(3, type.text); ints(72, 65); ints(73, type.pattern.length);
      pair(40, type.pattern.reduce((sum, value) => sum + Math.abs(value), 0));
      for (const element of type.pattern) { pair(49, element); ints(74, 0); }
    }
  });
  const layers = plotLayers(plot);
  table('LAYER', H.layer, layers.length + 1, () => {
    record('LAYER', H.layer, 'AcDbLayerTableRecord'); pair(2, '0'); ints(70, 0); ints(62, 7); pair(6, 'CONTINUOUS'); ints(370, -3); pair(390, 0);
    for (const layer of layers) {
      const weight = plot.strokes.find((stroke) => stroke.layer === layer.name)?.weight ?? 0.25;
      record('LAYER', H.layer, 'AcDbLayerTableRecord');
      pair(2, layer.dxf); ints(70, 0); ints(62, layer.color); pair(6, layer.linetype); ints(370, dxfWeight(weight)); pair(390, 0);
    }
  });
  table('STYLE', H.style, 1, () => {
    record('STYLE', H.style, 'AcDbTextStyleTableRecord');
    pair(2, 'STANDARD'); ints(70, 0); pair(40, 0); pair(41, 1); pair(50, 0); ints(71, 0); pair(42, 2.5); pair(3, 'txt'); pair(4, '');
  });
  table('VIEW', H.view, 0, () => {});
  table('UCS', H.ucs, 0, () => {});
  table('APPID', H.appid, 1, () => { record('APPID', H.appid, 'AcDbRegAppTableRecord'); pair(2, 'ACAD'); ints(70, 0); });
  pair(0, 'TABLE'); pair(2, 'DIMSTYLE'); pair(5, H.dimstyle); pair(330, 0); pair(100, 'AcDbSymbolTable'); ints(70, 1); pair(100, 'AcDbDimStyleTable'); ints(71, 0);
  pair(0, 'DIMSTYLE'); pair(105, next()); pair(330, H.dimstyle); pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbDimStyleTableRecord'); pair(2, 'STANDARD'); ints(70, 0);
  pair(0, 'ENDTAB');
  pair(0, 'TABLE'); pair(2, 'BLOCK_RECORD'); pair(5, H.blockRecord); pair(330, 0); pair(100, 'AcDbSymbolTable'); ints(70, 2);
  for (const [own, name, layout] of [[H.modelRecord, '*Model_Space', H.modelLayout], [H.paperRecord, '*Paper_Space', H.paperLayout]]) {
    pair(0, 'BLOCK_RECORD'); pair(5, own); pair(330, H.blockRecord); pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbBlockTableRecord'); pair(2, name); pair(340, layout);
  }
  pair(0, 'ENDTAB');
  pair(0, 'ENDSEC');

  // BLOCKS
  pair(0, 'SECTION'); pair(2, 'BLOCKS');
  for (const [begin, end, own, name, paper] of [[H.modelBlock, H.modelEnd, H.modelRecord, '*Model_Space', false], [H.paperBlock, H.paperEnd, H.paperRecord, '*Paper_Space', true]]) {
    pair(0, 'BLOCK'); pair(5, begin); pair(330, own); pair(100, 'AcDbEntity'); if (paper) ints(67, 1); pair(8, '0'); pair(100, 'AcDbBlockBegin');
    pair(2, name); ints(70, 0); point(10, [0, 0]); pair(3, name); pair(1, '');
    pair(0, 'ENDBLK'); pair(5, end); pair(330, own); pair(100, 'AcDbEntity'); if (paper) ints(67, 1); pair(8, '0'); pair(100, 'AcDbBlockEnd');
  }
  pair(0, 'ENDSEC');

  // ENTITIES
  pair(0, 'SECTION'); pair(2, 'ENTITIES');
  const entity = (type, layer, weight) => {
    pair(0, type); pair(5, next()); pair(330, H.modelRecord); pair(100, 'AcDbEntity'); pair(8, layer.dxf);
    if (weight !== undefined) ints(370, dxfWeight(weight));
  };
  const counts = { LINE: 0, CIRCLE: 0, ARC: 0, ELLIPSE: 0, SPLINE: 0, TEXT: 0, ...(plot.fills?.length ? { SOLID: 0 } : {}) };
  for (const layer of LAYERS) {
    for (const stroke of plot.strokes) {
      if (stroke.layer !== layer.name) continue;
      const curve = stroke.curve, info = layerOf.get(stroke.layer);
      if (curve.kind === 'line') {
        entity('LINE', info, stroke.weight); pair(100, 'AcDbLine'); point(10, curve.a); point(11, curve.b);
        counts.LINE++;
      } else if (curve.kind === 'bezier') {
        entity('SPLINE', info, stroke.weight); pair(100, 'AcDbSpline');
        pair(210, 0); pair(220, 0); pair(230, 1);
        ints(70, 8); ints(71, 3); ints(72, 8); ints(73, 4); ints(74, 0); pair(42, '0.0000000001'); pair(43, '0.0000000001');
        for (const knot of [0, 0, 0, 0, 1, 1, 1, 1]) pair(40, knot);
        for (const p of curve.p) point(10, p);
        counts.SPLINE++;
      } else {
        const form = principalConic(curve);
        if (isRound(form)) {
          const r = (form.a + form.b) / 2;
          if (form.whole) { entity('CIRCLE', info, stroke.weight); pair(100, 'AcDbCircle'); point(10, form.c); pair(40, r); counts.CIRCLE++; }
          else {
            // An arc's angles are measured from the world x axis.
            const base = Math.atan2(form.X[1], form.X[0]);
            entity('ARC', info, stroke.weight); pair(100, 'AcDbCircle'); point(10, form.c); pair(40, r);
            pair(100, 'AcDbArc'); pair(50, degrees(base + form.s0)); pair(51, degrees(base + form.s1));
            counts.ARC++;
          }
        } else {
          entity('ELLIPSE', info, stroke.weight); pair(100, 'AcDbEllipse');
          point(10, form.c); point(11, [form.X[0] * form.a, form.X[1] * form.a]);
          pair(210, 0); pair(220, 0); pair(230, 1);
          pair(40, form.b / form.a); pair(41, form.s0); pair(42, form.s1);
          counts.ELLIPSE++;
        }
      }
    }
  }
  // Arrowheads: SOLID entities (a triangle repeats its third corner as the fourth).
  for (const fill of plot.fills ?? []) {
    entity('SOLID', layerOf.get(fill.layer));
    pair(100, 'AcDbTrace');
    const corners = [...fill.points, ...fill.points.slice(-1)].slice(0, 4);
    corners.forEach((p, i) => point(10 + i, p));
    counts.SOLID++;
  }
  for (const text of plot.texts) {
    entity('TEXT', layerOf.get(text.layer) ?? layerOf.get('title'));
    pair(100, 'AcDbText'); point(10, text.at);
    // The height of capitals: Helvetica's cap height is 0.718 of its size.
    pair(40, text.size * 0.718); pair(1, dxfText(text.text));
    if (text.angle) pair(50, text.angle);
    pair(7, 'STANDARD');
    pair(100, 'AcDbText');
    counts.TEXT++;
  }
  pair(0, 'ENDSEC');

  // OBJECTS: the root dictionary, the group dictionary and the two layouts.
  pair(0, 'SECTION'); pair(2, 'OBJECTS');
  pair(0, 'DICTIONARY'); pair(5, H.dictionary); pair(330, 0); pair(100, 'AcDbDictionary'); ints(281, 1);
  pair(3, 'ACAD_GROUP'); pair(350, H.groups); pair(3, 'ACAD_LAYOUT'); pair(350, H.layouts);
  pair(0, 'DICTIONARY'); pair(5, H.groups); pair(330, H.dictionary); pair(100, 'AcDbDictionary'); ints(281, 1);
  pair(0, 'DICTIONARY'); pair(5, H.layouts); pair(330, H.dictionary); pair(100, 'AcDbDictionary'); ints(281, 1);
  pair(3, 'Model'); pair(350, H.modelLayout); pair(3, 'Layout1'); pair(350, H.paperLayout);
  for (const [own, name, record, order] of [[H.modelLayout, 'Model', H.modelRecord, 0], [H.paperLayout, 'Layout1', H.paperRecord, 1]]) {
    pair(0, 'LAYOUT'); pair(5, own); pair(330, H.layouts); pair(100, 'AcDbPlotSettings'); pair(1, ''); pair(4, ''); pair(6, '');
    pair(40, 0); pair(41, 0); pair(42, 0); pair(43, 0); pair(44, plot.size[0]); pair(45, plot.size[1]); pair(46, 0); pair(47, 0); pair(48, 0); pair(49, 0);
    pair(140, 0); pair(141, 0); pair(142, 1); pair(143, 1); ints(70, 688); ints(72, 1); ints(73, 0); ints(74, 5); pair(7, ''); ints(75, 16); pair(147, 1); pair(148, 0); pair(149, 0);
    pair(100, 'AcDbLayout'); pair(1, name); ints(70, 1); ints(71, order); pair(10, 0); pair(20, 0); pair(11, plot.size[0]); pair(21, plot.size[1]);
    point(12, [0, 0]); point(14, [0, 0]); point(15, plot.size); pair(146, 0); point(13, [0, 0]); point(16, [1, 0]); point(17, [0, 1]); ints(76, 0); pair(330, record);
  }
  pair(0, 'ENDSEC');
  pair(0, 'EOF');
  out[seedAt + 3] = handle.toString(16).toUpperCase();
  return { text: `${out.join('\n')}\n`, counts };
}
