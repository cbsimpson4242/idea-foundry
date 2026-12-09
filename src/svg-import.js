import { IDENTITY, TAU, circle, cubic, ellipseArc, line, multiply, quadratic, rotation, scaling, svgArc, transformCurve, translation } from './drawing.js';

// Insert SVG: the geometry of an SVG file as an exact drawing (drawing.js) in millimetres, y up.
//
// Read: path (every command: M L H V C S Q T A Z, absolute and relative, implicit repeats), rect (with rounded corners), circle,
// ellipse, line, polyline, polygon, nested g / svg / symbol, use (of an element or symbol by id, with x / y), and every transform
// (matrix, translate, scale, rotate about a point, skewX, skewY) composed down the tree. The root's width / height and viewBox
// (with preserveAspectRatio) give the scale to millimetres; absolute units (mm, cm, in, pt, pc, px at 96 per inch, Q) are exact.
// Lines stay lines, circular arcs and circles stay circles and arcs (ellipses when a transform stretches them), elliptical arcs
// become ellipse arcs and quadratic and cubic Beziers become exact Bezier splines.
// Not read, and reported: text, images, CSS (style elements; style attributes are not needed for geometry), fills and strokes (a
// path is imported as its centre line, never as the outline of its stroke), clip paths, masks, markers, patterns and gradients.
// Pure (no DOM): the file is parsed by the small XML reader below, so the same code runs in the browser and in Node tests.

export const MAX_SVG_BYTES = 20 * 1024 * 1024;
const MM = { mm: 1, cm: 10, q: 0.25, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 };

// ---- XML --------------------------------------------------------------------------------------------
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (all, name) => (name[0] === '#'
  ? String.fromCodePoint(name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)) : ENTITIES[name] ?? all));
// -> root element { name, attrs, children: [element | { text }] }. Throws on malformed markup.
export function parseXml(text) {
  const root = { name: '#document', attrs: {}, children: [] };
  const stack = [root];
  let i = 0;
  const fail = (message) => { throw new Error(`The SVG is not valid XML: ${message}.`); };
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) { if (text.slice(i).trim()) stack.at(-1).children.push({ text: decode(text.slice(i)) }); break; }
    if (lt > i && text.slice(i, lt).trim()) stack.at(-1).children.push({ text: decode(text.slice(i, lt)) });
    if (text.startsWith('<!--', lt)) { const end = text.indexOf('-->', lt + 4); if (end < 0) fail('an unclosed comment'); i = end + 3; continue; }
    if (text.startsWith('<![CDATA[', lt)) { const end = text.indexOf(']]>', lt); if (end < 0) fail('an unclosed CDATA section'); stack.at(-1).children.push({ text: text.slice(lt + 9, end) }); i = end + 3; continue; }
    if (text.startsWith('<?', lt)) { const end = text.indexOf('?>', lt); if (end < 0) fail('an unclosed processing instruction'); i = end + 2; continue; }
    if (text.startsWith('<!', lt)) {
      // DOCTYPE, possibly with an internal subset in brackets.
      let depth = 0, j = lt + 2;
      for (; j < text.length; j++) { if (text[j] === '[') depth++; else if (text[j] === ']') depth--; else if (text[j] === '>' && depth <= 0) break; }
      i = j + 1;
      continue;
    }
    if (text[lt + 1] === '/') {
      const end = text.indexOf('>', lt);
      if (end < 0) fail('an unclosed end tag');
      const name = text.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (!open || open.name !== name) fail(`</${name}> does not close <${open?.name}>`);
      i = end + 1;
      continue;
    }
    const match = /^<([A-Za-z_][\w:.-]*)/.exec(text.slice(lt, lt + 200));
    if (!match) fail('a tag without a name');
    const element = { name: match[1], attrs: {}, children: [] };
    let j = lt + match[0].length;
    const attribute = /\s*([A-Za-z_][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/y;
    for (;;) {
      attribute.lastIndex = j;
      const found = attribute.exec(text);
      if (!found) break;
      element.attrs[found[1]] = decode(found[3] ?? found[4]);
      j = attribute.lastIndex;
    }
    while (/\s/.test(text[j] ?? '')) j++;
    stack.at(-1).children.push(element);
    if (text.startsWith('/>', j)) { i = j + 2; continue; }
    if (text[j] !== '>') fail(`unexpected text in <${element.name}>`);
    stack.push(element);
    i = j + 1;
  }
  if (stack.length !== 1) fail(`<${stack.at(-1).name}> is not closed`);
  const svg = root.children.find((child) => child.name && localName(child.name) === 'svg');
  if (!svg) throw new Error('This is not an SVG file: it has no <svg> element.');
  return svg;
}
const localName = (name) => name.replace(/^.*:/, '');

// ---- Numbers, lengths, transforms ---------------------------------------------------------------------
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
const numbers = (text) => (String(text ?? '').match(NUMBER) ?? []).map(Number);
// A length in user units (no unit or px are user units inside the drawing; mm and friends relative to px).
function userLength(text, fallback = 0) {
  if (text === undefined) return fallback;
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(text);
  if (!match) return fallback;
  const unit = match[2].toLowerCase();
  if (unit === '%') return fallback;
  return Number(match[1]) * (MM[unit] ?? MM.px) / MM.px;
}
// The root's absolute size in millimetres, or null (percentages or missing).
function absoluteMm(text) {
  if (text === undefined) return null;
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(text);
  if (!match || match[2] === '%') return null;
  const unit = match[2].toLowerCase();
  return Number.isFinite(MM[unit]) ? Number(match[1]) * MM[unit] : null;
}
export function parseTransform(text) {
  let m = IDENTITY;
  const pattern = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let found;
  while ((found = pattern.exec(String(text ?? '')))) {
    const v = numbers(found[2]);
    let step;
    switch (found[1]) {
      case 'matrix': if (v.length !== 6) throw new Error('An SVG matrix() transform needs six numbers.'); step = v; break;
      case 'translate': step = translation(v[0] ?? 0, v[1] ?? 0); break;
      case 'scale': step = scaling(v[0] ?? 1, v[1] ?? v[0] ?? 1); break;
      case 'rotate': step = rotation(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0); break;
      case 'skewX': step = [1, 0, Math.tan((v[0] ?? 0) * Math.PI / 180), 1, 0, 0]; break;
      default: step = [1, Math.tan((v[0] ?? 0) * Math.PI / 180), 0, 1, 0, 0];
    }
    m = multiply(m, step);
  }
  return m;
}

// ---- Path data -------------------------------------------------------------------------------------
// Curves of a path's `d`, in its own user space (y down). Each subpath that Z closes gets a closing line when it is not already shut.
export function pathCurves(d) {
  const tokens = String(d ?? '').match(/[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? [];
  const curves = [];
  let i = 0, command = null, current = [0, 0], start = [0, 0], lastControl = null, lastKind = null;
  const isNumber = () => i < tokens.length && !/[A-Za-z]/.test(tokens[i]);
  const next = () => { if (!isNumber()) throw new Error('An SVG path has a command without enough numbers.'); return Number(tokens[i++]); };
  // Arc flags may be written without separators ("a1 1 0 11 5 5"): a flag token of several digits is split.
  const flag = () => {
    const token = tokens[i];
    if (token === undefined) throw new Error('An SVG arc has no flags.');
    if (/^[01]$/.test(token)) { i++; return Number(token); }
    if (/^[01]/.test(token)) { tokens[i] = token.slice(1); return Number(token[0]); }
    throw new Error('An SVG arc flag must be 0 or 1.');
  };
  const same = (a, b) => a[0] === b[0] && a[1] === b[1];
  const lineTo = (p) => { if (!same(p, current)) curves.push(line(current, p)); current = p; };
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) { if (!command && !/[Mm]/.test(tokens[i])) throw new Error('An SVG path must start with a move (M).'); command = tokens[i++]; }
    else if (!command) throw new Error('An SVG path must start with a move (M).');
    const relative = command === command.toLowerCase();
    const base = relative ? current : [0, 0];
    const at = (x, y) => [base[0] + x, base[1] + y];
    switch (command.toUpperCase()) {
      case 'M': {
        current = at(next(), next()); start = current; lastKind = 'M';
        command = relative ? 'l' : 'L'; // following pairs are line-tos
        break;
      }
      case 'L': lineTo(at(next(), next())); lastKind = 'L'; break;
      case 'H': lineTo([relative ? current[0] + next() : next(), current[1]]); lastKind = 'L'; break;
      case 'V': lineTo([current[0], relative ? current[1] + next() : next()]); lastKind = 'L'; break;
      case 'C': {
        const p1 = at(next(), next()), p2 = at(next(), next()), p3 = at(next(), next());
        curves.push(cubic(current, p1, p2, p3)); lastControl = p2; current = p3; lastKind = 'C';
        break;
      }
      case 'S': {
        const p1 = lastKind === 'C' ? [2 * current[0] - lastControl[0], 2 * current[1] - lastControl[1]] : current;
        const p2 = at(next(), next()), p3 = at(next(), next());
        curves.push(cubic(current, p1, p2, p3)); lastControl = p2; current = p3; lastKind = 'C';
        break;
      }
      case 'Q': {
        const q = at(next(), next()), p3 = at(next(), next());
        curves.push(quadratic(current, q, p3)); lastControl = q; current = p3; lastKind = 'Q';
        break;
      }
      case 'T': {
        const q = lastKind === 'Q' ? [2 * current[0] - lastControl[0], 2 * current[1] - lastControl[1]] : current;
        const p3 = at(next(), next());
        curves.push(quadratic(current, q, p3)); lastControl = q; current = p3; lastKind = 'Q';
        break;
      }
      case 'A': {
        const rx = next(), ry = next(), angle = next(), large = flag(), sweep = flag();
        const p = at(next(), next());
        const arc = svgArc(current, p, rx, ry, angle, large, sweep);
        if (arc) curves.push(arc);
        current = p; lastKind = 'A';
        break;
      }
      case 'Z': lineTo(start); current = start; lastKind = 'Z'; break;
      default: throw new Error(`Unknown SVG path command ${command}.`);
    }
    if (command.toUpperCase() === 'Z' && isNumber()) throw new Error('An SVG path has numbers after a close (Z).');
  }
  return curves;
}

// ---- Elements -----------------------------------------------------------------------------------------
const SKIPPED = {
  text: 'text', tspan: 'text', textPath: 'text', image: 'images', style: 'CSS style sheets', foreignObject: 'embedded HTML',
  clipPath: 'clip paths', mask: 'masks', marker: 'markers', pattern: 'patterns', linearGradient: 'gradients', radialGradient: 'gradients',
  filter: 'filters', video: 'media', audio: 'media',
};
const IGNORED = new Set(['title', 'desc', 'metadata', 'defs', 'script', 'sodipodi:namedview', 'namedview']);

function shapeCurves(element) {
  const a = element.attrs;
  const n = (key, fallback = 0) => userLength(a[key], fallback);
  switch (localName(element.name)) {
    case 'path': return pathCurves(a.d);
    case 'line': return [line([n('x1'), n('y1')], [n('x2'), n('y2')])];
    case 'polyline': case 'polygon': {
      const v = numbers(a.points);
      const points = [];
      for (let k = 0; k + 1 < v.length; k += 2) points.push([v[k], v[k + 1]]);
      const out = [];
      for (let k = 1; k < points.length; k++) if (points[k][0] !== points[k - 1][0] || points[k][1] !== points[k - 1][1]) out.push(line(points[k - 1], points[k]));
      const first = points[0], last = points.at(-1);
      if (localName(element.name) === 'polygon' && points.length > 2 && (first[0] !== last[0] || first[1] !== last[1])) out.push(line(last, first));
      return out;
    }
    case 'circle': { const r = n('r'); return r > 0 ? [circle([n('cx'), n('cy')], r)] : []; }
    case 'ellipse': {
      let rx = a.rx === undefined || a.rx === 'auto' ? undefined : n('rx'), ry = a.ry === undefined || a.ry === 'auto' ? undefined : n('ry');
      rx ??= ry; ry ??= rx;
      return rx > 0 && ry > 0 ? [ellipseArc([n('cx'), n('cy')], rx, ry, 0, 0, TAU)] : [];
    }
    case 'rect': {
      const x = n('x'), y = n('y'), w = n('width'), h = n('height');
      if (!(w > 0 && h > 0)) return [];
      let rx = a.rx === undefined || a.rx === 'auto' ? undefined : n('rx'), ry = a.ry === undefined || a.ry === 'auto' ? undefined : n('ry');
      rx ??= ry ?? 0; ry ??= rx;
      rx = Math.min(Math.max(rx, 0), w / 2); ry = Math.min(Math.max(ry, 0), h / 2);
      if (!(rx > 0 && ry > 0)) return [line([x, y], [x + w, y]), line([x + w, y], [x + w, y + h]), line([x + w, y + h], [x, y + h]), line([x, y + h], [x, y])];
      const out = [];
      const edge = (p, q) => { if (p[0] !== q[0] || p[1] !== q[1]) out.push(line(p, q)); };
      // Corners as quarter ellipse arcs, clockwise on screen (y down) like the outline: top-right, bottom-right, bottom-left, top-left.
      const corner = (cx, cy, t0) => ({ ...ellipseArc([cx, cy], rx, ry, 0, t0, Math.PI / 2) });
      edge([x + rx, y], [x + w - rx, y]);
      out.push(withEnds(corner(x + w - rx, y + ry, -Math.PI / 2), [x + w - rx, y], [x + w, y + ry]));
      edge([x + w, y + ry], [x + w, y + h - ry]);
      out.push(withEnds(corner(x + w - rx, y + h - ry, 0), [x + w, y + h - ry], [x + w - rx, y + h]));
      edge([x + w - rx, y + h], [x + rx, y + h]);
      out.push(withEnds(corner(x + rx, y + h - ry, Math.PI / 2), [x + rx, y + h], [x, y + h - ry]));
      edge([x, y + h - ry], [x, y + ry]);
      out.push(withEnds(corner(x + rx, y + ry, Math.PI), [x, y + ry], [x + rx, y]));
      return out;
    }
    default: return null;
  }
}
const withEnds = (arc, start, end) => ({ ...arc, start, end });

// -> { curves, skipped: { text: 3, images: 1, ... }, warnings: [...], size: [w, h] (mm) | null, unitsPerMm }
export function parseSvg(text, { maxBytes = MAX_SVG_BYTES } = {}) {
  if (typeof text !== 'string') throw new Error('The SVG file could not be read as text.');
  if (text.length > maxBytes) throw new Error(`The SVG file is larger than ${Math.round(maxBytes / 1048576)} MB.`);
  const svg = parseXml(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  const ids = new Map();
  const index = (element) => { if (element.attrs?.id) ids.set(element.attrs.id, element); element.children?.forEach((child) => child.name && index(child)); };
  index(svg);
  const skipped = {};
  const warnings = [];
  const skip = (what) => { skipped[what] = (skipped[what] ?? 0) + 1; };
  const curves = [];
  let styleSeen = false;
  const walk = (element, m, depth, inDefs) => {
    if (depth > 64) throw new Error('The SVG nests groups or uses more than 64 deep.');
    const name = localName(element.name);
    if (IGNORED.has(name) || IGNORED.has(element.name)) return;
    if (SKIPPED[name]) { if (name === 'style') styleSeen = true; skip(SKIPPED[name]); return; }
    if (element.attrs.display === 'none') return;
    const own = element.attrs.transform ? multiply(m, parseTransform(element.attrs.transform)) : m;
    if (name === 'use') {
      const href = element.attrs.href ?? element.attrs['xlink:href'];
      const target = href?.startsWith('#') ? ids.get(href.slice(1)) : null;
      if (!target) { skip('unresolved use references'); return; }
      const placed = multiply(own, translation(userLength(element.attrs.x), userLength(element.attrs.y)));
      if (localName(target.name) === 'symbol') { for (const child of target.children) if (child.name) walk(child, placed, depth + 1, false); }
      else walk(target, placed, depth + 1, false);
      return;
    }
    if (name === 'symbol' && !inDefs) return; // drawn only through <use>
    if (['g', 'svg', 'a', 'switch'].includes(name)) {
      let inner = own;
      if (name === 'svg' && depth > 0) inner = multiply(own, multiply(translation(userLength(element.attrs.x), userLength(element.attrs.y)), viewBoxMatrix(element, null)));
      for (const child of element.children) if (child.name) walk(child, inner, depth + 1, inDefs);
      return;
    }
    const shape = shapeCurves(element);
    if (shape === null) { skip(`<${name}> elements`); return; }
    for (const curve of shape) curves.push(transformCurve(curve, own));
  };
  // Root: user units to millimetres from width / height and the viewBox, then y up.
  const widthMm = absoluteMm(svg.attrs.width), heightMm = absoluteMm(svg.attrs.height);
  const root = viewBoxMatrix(svg, [widthMm, heightMm]);
  const flip = scaling(1, -1);
  const toMm = multiply(flip, root);
  for (const child of svg.children) if (child.name) walk(child, toMm, 1, false);
  if (styleSeen) warnings.push('CSS style sheets were ignored: geometry does not depend on them, but classes that hide elements are not applied.');
  const view = numbers(svg.attrs.viewBox);
  const size = widthMm && heightMm ? [widthMm, heightMm] : view.length === 4 ? [view[2] * root[0], view[3] * -toMm[3]] : null;
  return { curves, skipped, warnings, size };
}
// The root (or nested svg) viewport map: the viewBox scaled into the width x height (mm when `mm` is given, else user units),
// aligned per preserveAspectRatio (default xMidYMid meet). Without a viewBox, user units are CSS pixels (96 per inch).
function viewBoxMatrix(svg, mm) {
  const view = numbers(svg.attrs.viewBox);
  const [widthMm, heightMm] = mm ?? [null, null];
  const unit = mm ? MM.px : 1; // mm per user unit without a viewBox
  if (view.length !== 4 || !(view[2] > 0) || !(view[3] > 0)) return scaling(unit);
  const width = mm ? widthMm ?? (heightMm ? heightMm * view[2] / view[3] : view[2] * MM.px) : userLength(svg.attrs.width, view[2]);
  const height = mm ? heightMm ?? (widthMm ? widthMm * view[3] / view[2] : view[3] * MM.px) : userLength(svg.attrs.height, view[3]);
  let sx = width / view[2], sy = height / view[3];
  const aspect = String(svg.attrs.preserveAspectRatio ?? 'xMidYMid meet').trim().split(/\s+/);
  let tx = -view[0] * sx, ty = -view[1] * sy;
  if (aspect[0] !== 'none') {
    const uniform = aspect[1] === 'slice' ? Math.max(sx, sy) : Math.min(sx, sy);
    const align = aspect[0];
    const fx = align.includes('xMid') ? 0.5 : align.includes('xMax') ? 1 : 0;
    const fy = align.includes('YMid') ? 0.5 : align.includes('YMax') ? 1 : 0;
    tx = -view[0] * uniform + (width - view[2] * uniform) * fx;
    ty = -view[1] * uniform + (height - view[3] * uniform) * fy;
    sx = sy = uniform;
  }
  return [sx, 0, 0, sy, tx, ty];
}

export function describeSkipped(skipped) {
  const parts = Object.entries(skipped).map(([what, count]) => `${count} ${what}`);
  return parts.length ? `Not imported: ${parts.join(', ')}. Fills and strokes are not outlines: each path is its centre line.` : 'Fills and strokes are not outlines: each path is its centre line.';
}
