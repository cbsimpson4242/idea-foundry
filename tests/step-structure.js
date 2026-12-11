// A small reader of what a STEP file says about its structure, for tests only: the header's schema, the length unit, the product
// tree (NEXT_ASSEMBLY_USAGE_OCCURRENCE between product definitions) and the colours styled onto each product's solid or faces.
// The geometry itself is read back through the app's own STEP import (imported-brep.js readSTEP); OCCT's XCAF reader, which would
// read names and colours, is not in the pinned build.

// A Part 21 string's text: '' is an apostrophe, \\ a backslash, \X\hh one ISO 8859-1 character, \X2\ and \X4\ runs of 4 and 8
// hex digits (UCS-2, UCS-4) end at \X0\, and line breaks are not part of the string. Anything else outside ASCII is an error.
export function decodeStepString(raw) {
  if (/[^\x20-\x7e\r\n]/.test(raw)) throw new Error(`A STEP string has a character outside 7-bit ASCII: ${JSON.stringify(raw)}`);
  const text = raw.replace(/[\r\n]/g, '');
  let out = '';
  for (let at = 0; at < text.length;) {
    const run = /^\\X([24])\\([0-9A-F]*)\\X0\\/.exec(text.slice(at));
    if (run) {
      const digits = run[1] === '2' ? 4 : 8;
      if (run[2].length % digits) throw new Error(`A STEP \\X${run[1]}\\ run has a broken length: ${run[0]}`);
      for (let index = 0; index < run[2].length; index += digits) out += String.fromCodePoint(parseInt(run[2].slice(index, index + digits), 16));
      at += run[0].length;
      continue;
    }
    const single = /^\\X\\([0-9A-F]{2})/.exec(text.slice(at));
    if (single) { out += String.fromCharCode(parseInt(single[1], 16)); at += single[0].length; continue; }
    if (text.startsWith('\\\\', at)) { out += '\\'; at += 2; continue; }
    if (text.startsWith("''", at)) { out += "'"; at += 2; continue; }
    if (text[at] === '\\') throw new Error(`A STEP string has an unknown escape: ${JSON.stringify(text.slice(at, at + 8))}`);
    out += text[at++];
  }
  return out;
}

// Splits a Part 21 parameter list into values: strings, '#n' references, numbers, '.ENUM.', '$', '*' and nested lists.
function parameters(text) {
  let at = 0;
  const value = () => {
    while (/\s/.test(text[at])) at++;
    const char = text[at];
    if (char === "'") {
      let out = '';
      at++;
      for (;;) {
        if (text[at] === "'" && text[at + 1] === "'") { out += "''"; at += 2; continue; }
        if (text[at] === "'") { at++; break; }
        out += text[at++];
      }
      return decodeStepString(out);
    }
    if (char === '(') { at++; const list = []; for (;;) { while (/\s/.test(text[at])) at++; if (text[at] === ')') { at++; return list; } list.push(value()); while (/\s/.test(text[at])) at++; if (text[at] === ',') at++; } }
    const match = /^[^,()]+(\([^)]*\))?/.exec(text.slice(at));
    at += match[0].length;
    const token = match[0].trim();
    if (/^#\d+$/.test(token)) return token;
    if (/^[-+]?\d/.test(token)) return Number(token);
    return token;
  };
  return value();
}

export function readStepStructure(bytes) {
  const text = typeof bytes === 'string' ? bytes : new TextDecoder().decode(bytes);
  const header = text.slice(0, text.indexOf('DATA;'));
  const schema = /FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/.exec(header)?.[1] ?? null;
  const data = text.slice(text.indexOf('DATA;') + 5, text.lastIndexOf('ENDSEC;'));
  // Entities: '#n = TYPE(...);', strings may hold ';'.
  const entities = new Map();
  let start = 0, quoted = false;
  for (let index = 0; index < data.length; index++) {
    if (data[index] === "'") quoted = !quoted;
    if (quoted || data[index] !== ';') continue;
    const statement = data.slice(start, index).trim();
    start = index + 1;
    const match = /^(#\d+)\s*=\s*([A-Z0-9_]*)\s*(\([\s\S]*\))$/.exec(statement);
    if (!match) continue;
    let args = null;
    try { args = match[2] ? parameters(match[3]) : null; } catch { args = null; } // a parameter form this reader does not need
    entities.set(match[1], { id: match[1], type: match[2] || null, raw: match[3], args });
  }
  const refs = (value, out = []) => { if (Array.isArray(value)) value.forEach((item) => refs(item, out)); else if (typeof value === 'string' && /^#\d+$/.test(value)) out.push(value); return out; };
  const of = (type) => [...entities.values()].filter((entity) => entity.type === type);
  const unit = [...entities.values()].find((entity) => !entity.type && /LENGTH_UNIT\(\)/.test(entity.raw));
  const lengthUnit = unit ? (/SI_UNIT\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)/.test(unit.raw) ? 'mm' : unit.raw) : null;
  // Product definition -> product name.
  const productOf = (definition) => {
    const formation = entities.get(entities.get(definition)?.args?.[2]);
    return entities.get(formation?.args?.[2])?.args?.[1] ?? null;
  };
  const definitions = of('PRODUCT_DEFINITION').map((entity) => entity.id);
  const usage = of('NEXT_ASSEMBLY_USAGE_OCCURRENCE').map((entity) => ({ name: entity.args[1], parent: entity.args[3], child: entity.args[4] }));
  const children = (definition) => usage.filter((item) => item.parent === definition);
  const root = definitions.find((definition) => !usage.some((item) => item.child === definition));
  const tree = (definition) => {
    const kids = children(definition);
    const node = { name: productOf(definition) };
    if (kids.length) node.children = kids.map((item) => tree(item.child));
    return node;
  };
  // Colours: each STYLED_ITEM's colour (the first COLOUR_RGB or pre-defined colour below its style), on the product its item belongs
  // to (found through the shape representations, never through assembly links), and whether it styles a face or the whole body.
  const reverse = new Map();
  for (const entity of entities.values()) for (const target of refs(entity.args)) { if (!reverse.has(target)) reverse.set(target, []); reverse.get(target).push(entity.id); }
  const colourBelow = (id, seen = new Set()) => {
    if (seen.has(id)) return null;
    seen.add(id);
    const entity = entities.get(id);
    if (!entity) return null;
    if (entity.type === 'COLOUR_RGB') return '#' + entity.args.slice(1, 4).map((value) => Math.round(value * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
    if (entity.type === 'DRAUGHTING_PRE_DEFINED_COLOUR') return { red: '#FF0000', green: '#00FF00', blue: '#0000FF', yellow: '#FFFF00', magenta: '#FF00FF', cyan: '#00FFFF', black: '#000000', white: '#FFFFFF' }[entity.args[0]] ?? entity.args[0];
    for (const next of refs(entity.args)) { const found = colourBelow(next, seen); if (found) return found; }
    return null;
  };
  const WALK = new Set(['ADVANCED_FACE', 'CLOSED_SHELL', 'OPEN_SHELL', 'MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS', 'SHELL_BASED_SURFACE_MODEL', 'ADVANCED_BREP_SHAPE_REPRESENTATION',
    'MANIFOLD_SURFACE_SHAPE_REPRESENTATION', 'SHAPE_REPRESENTATION', 'SHAPE_REPRESENTATION_RELATIONSHIP', 'SHAPE_DEFINITION_REPRESENTATION', 'PRODUCT_DEFINITION_SHAPE', 'PRODUCT_DEFINITION']);
  const productOfItem = (item) => {
    const queue = [item], seen = new Set([item]);
    while (queue.length) {
      const id = queue.shift();
      const entity = entities.get(id);
      if (entity?.type === 'PRODUCT_DEFINITION') return productOf(id);
      for (const next of [...refs(entity?.args), ...(reverse.get(id) ?? [])]) {
        if (seen.has(next) || !WALK.has(entities.get(next)?.type)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    return null;
  };
  const colours = [...of('STYLED_ITEM'), ...of('OVER_RIDING_STYLED_ITEM')].map((entity) => ({ product: productOfItem(entity.args[2]), face: entities.get(entity.args[2])?.type === 'ADVANCED_FACE', colour: colourBelow(entity.args[1][0]) }));
  return { schema, lengthUnit, tree: root ? tree(root) : null, products: of('PRODUCT').map((entity) => entity.args[1]), colours };
}
