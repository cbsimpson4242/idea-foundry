// Inspect > Bill of Materials (docs/INSTANCES.md, A2; docs/BOM.md): what the evaluated model is made of, one row per item, with how
// many times it is placed, its material and its mass. Pure: no DOM, no kernel. bom-ui.js shows it; everything here reads the model
// the editor accepted at the timeline marker.
//
// Placements. Every body of the evaluated model belongs to exactly one placement, so nothing is counted twice:
//   - a component (not the root) is one placement of the bodies it owns itself (its sub-components are placements of their own);
//   - a body the root owns is a placement of its own.
// Items. A placement's identity is the list of its bodies' *base* bodies: an instance body (mesh.instances) stands for its definition
// body, any other body for itself. Placements with the same identity are the same item: a definition and its instances. An
// independent copy (Paste New, Move with Create Copy, a Bodies pattern copy, Make Independent) is an ordinary body with its own id, so
// it is its own item even when its geometry is identical: nothing is grouped by geometry.
// Linked parts. When a placement's base bodies are exactly the bodies one linked-part insertion made (an `import` step with a project
// link, part-model.js), its identity is the part and its save: every insertion of the same part and save is the same item, and so are
// instances of an insertion. A pattern or Move copy of a linked body has its own id and stays its own item.
// Material. The physical material of each body as Center of Mass weighs it (materials.js bodyMaterial: the body's own, else its
// component's or the nearest ancestor's). Placements of one item with different materials are listed as separate rows.
// Mass. The kernel's exact OCCT volume of each body (mesh.bodies[].volume) times its material's density. No mass is guessed: a body
// with no material, an open surface body or a mesh body has none, and neither has its row; the total then says it is incomplete.
// Placements of one item whose exact volumes differ (a linked part changed in this design after one insertion) are separate rows.
import { assemblyOf, ROOT } from './component-model.js';
import { componentForBody } from './components.js';
import { instanceIndex } from './instance.js';
import { bodyMaterial, massGrams, materialsOf } from './materials.js';
import { createdIds, isProjectImport, isProjectLink } from './part-model.js';

// Relative difference below which two exact volumes are the same (a rigid placement changes the last bits only).
export const VOLUME_TOLERANCE = 1e-7;
const sameVolume = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) <= VOLUME_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b)));
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// The component owning a body, then its ancestors up to the root, for the body's material (as body-properties.js ownerChainOf gives
// Center of Mass).
function chainOf(assembly) {
  const byId = new Map(assembly.components.map((component) => [component.id, component]));
  return (body) => {
    const chain = [];
    for (let at = componentForBody(assembly, body); at && chain.length < 10000; at = byId.get(at.parent)) chain.push(at.id);
    return chain;
  };
}

// The linked-part insertion a set of base bodies is, exactly, or null: { id, version, name }.
function linkedItem(bases, records, features) {
  const first = records.get(bases[0]);
  if (!isProjectLink(first?.link) || typeof first.source?.feature !== 'string') return null;
  const step = features.find((feature) => feature.id === first.source.feature);
  if (!isProjectImport(step) || step.link.id !== first.link.id || step.link.version !== first.link.version) return null;
  const made = [...createdIds(step)].sort(byText);
  if (made.length !== bases.length || made.some((id, at) => id !== bases[at])) return null;
  for (const base of bases) {
    const record = records.get(base);
    if (!isProjectLink(record?.link) || record.link.id !== step.link.id || record.link.version !== step.link.version || record.source?.feature !== step.id) return null;
  }
  return { id: step.link.id, version: step.link.version, name: step.link.name };
}

// `mesh`: the evaluated model (mesh.bodies, mesh.instances); `features`: the document's steps (for linked parts); `metadata`: the
// document metadata (components and materials); `bodyName(id)`: how a body is named (default its name, else its id).
// -> { rows: [Row], totals, empty }
// Row = { item, key, kind: 'component' | 'part' | 'body', name, part?: { id, version, name }, quantity, bodiesPerUnit,
//         placements: [{ component, name, bodies }], definition: the placement holding the definition bodies or null,
//         instances: how many placements are instances, materials: [names], materialMissing: bodies per unit with none,
//         unitVolume: mm³ | null, unitMass: g | null, totalMass: g | null, massProblem: text | null,
//         otherProblems: [the mass problems a material would not cure], missingBodies: [body ids of all placements whose mass wants only a physical material], notes: [text] }
// totals = { items, quantity, bodies, mass (the sum of the rows that have one), complete, missing (rows without a mass) }
export function billOfMaterials({ mesh, features = [], metadata = {}, bodyName = null } = {}) {
  const bodies = mesh?.bodies ?? [];
  const records = new Map(bodies.map((body) => [body.id, body]));
  const index = instanceIndex(mesh?.instances);
  const assembly = assemblyOf(metadata);
  const materials = materialsOf(metadata);
  const chain = chainOf(assembly);
  const nameOf = (id) => (bodyName ? bodyName(id) : null) ?? records.get(id)?.name ?? id;
  const componentName = new Map(assembly.components.map((component) => [component.id, component.name]));
  const ownerId = (body) => componentForBody(assembly, body)?.id ?? ROOT;

  // Placements in the order of their first body in the model.
  const placements = [];
  const ofComponent = new Map();
  for (const body of bodies) {
    const owner = componentForBody(assembly, body.id);
    if (!owner || owner.id === ROOT) { placements.push({ component: null, name: nameOf(body.id), bodies: [body.id] }); continue; }
    let placement = ofComponent.get(owner.id);
    if (!placement) { placement = { component: owner.id, name: owner.name, bodies: [] }; ofComponent.set(owner.id, placement); placements.push(placement); }
    placement.bodies.push(body.id);
  }

  // Each placement: its base bodies (sorted), the body standing for each base, its materials, volumes and mass.
  const described = placements.map((placement) => {
    // A component can own several placements of the same definition body. Sort the pairs without
    // deduplicating the bases, so every physical body contributes its own volume and material.
    const pairs = placement.bodies.map((id) => ({ id, base: index.of(id) ?? id }))
      .sort((a, b) => byText(a.base, b.base) || byText(a.id, b.id));
    const bases = pairs.map(({ base }) => base);
    const instanced = pairs.filter(({ base, id }) => base !== id).length;
    const mixed = instanced > 0 && instanced < placement.bodies.length;
    const part = !mixed && placement.component ? linkedItem(bases, records, features) : null;
    const identity = mixed ? `mixed:${placement.component}` : part ? `part:${part.id}@${part.version}` : `bodies:${JSON.stringify(bases)}`;
    const perBody = pairs.map(({ base, id }) => {
      const record = records.get(id);
      const assigned = bodyMaterial(materials, id, chain);
      const volume = Number.isFinite(record?.volume) ? Math.abs(record.volume) : null;
      let problem = null;
      if (record?.kind === 'mesh') problem = `${nameOf(id)} is a mesh body: it has no exact volume (convert it to a solid)`;
      else if (record?.kind === 'surface' || volume === null) problem = `${nameOf(id)} is not a closed solid: it has no volume`;
      else if (!assigned) problem = `${nameOf(id)} has no physical material (Modify > Physical Material)`;
      const missing = Boolean(problem) && !assigned && record?.kind !== 'mesh' && record?.kind !== 'surface' && volume !== null;
      const mass = problem ? null : massGrams(volume, assigned.material.density);
      return { base, id, material: assigned?.material ?? null, volume, mass, problem, missing };
    });
    const materialKey = JSON.stringify(perBody.map((item) => item.material?.id ?? ''));
    const volume = perBody.every((item) => item.volume !== null) ? perBody.reduce((total, item) => total + item.volume, 0) : null;
    const problems = perBody.filter((item) => item.problem).map((item) => item.problem);
    const mass = problems.length ? null : perBody.reduce((total, item) => total + item.mass, 0);
    return { placement, bases, instanced, mixed, part, identity, materialKey, perBody, volume, mass, problems };
  });

  // Group by identity, then by material, then by exact volumes (rows of one item that differ are split, and say so).
  const groups = new Map();
  for (const entry of described) {
    const group = groups.get(entry.identity) ?? groups.set(entry.identity, []).get(entry.identity);
    group.push(entry);
  }
  const rows = [];
  for (const [identity, entries] of groups) {
    const byMaterial = new Map();
    for (const entry of entries) (byMaterial.get(entry.materialKey) ?? byMaterial.set(entry.materialKey, []).get(entry.materialKey)).push(entry);
    const clusters = [];
    for (const list of byMaterial.values()) {
      const local = [];
      for (const entry of list) {
        const found = local.find((cluster) => cluster[0].perBody.every((item, at) => sameVolume(item.volume, entry.perBody[at].volume)));
        if (found) found.push(entry); else local.push([entry]);
      }
      clusters.push(...local);
    }
    const materialSplit = byMaterial.size > 1;
    const volumeSplit = clusters.length > byMaterial.size;
    for (const cluster of clusters) rows.push(rowOf(identity, cluster, { materialSplit, volumeSplit, componentName, nameOf, ownerId }));
  }
  // Rows in the order of their first placement in the model.
  const order = new Map(placements.map((placement, at) => [placement, at]));
  rows.sort((a, b) => order.get(a.first) - order.get(b.first));
  rows.forEach((row, at) => { row.item = at + 1; delete row.first; });
  const withMass = rows.filter((row) => row.totalMass !== null);
  const totals = {
    items: rows.length,
    quantity: rows.reduce((total, row) => total + row.quantity, 0),
    bodies: rows.reduce((total, row) => total + row.quantity * row.bodiesPerUnit, 0),
    mass: withMass.reduce((total, row) => total + row.totalMass, 0),
    complete: withMass.length === rows.length,
    missing: rows.length - withMass.length,
  };
  return { rows, totals, empty: rows.length === 0 };
}

function rowOf(identity, cluster, { materialSplit, volumeSplit, componentName, nameOf, ownerId }) {
  const [first] = cluster;
  // The placement that holds the definition bodies itself (no instance body), if this row has it.
  const definition = cluster.find((entry) => entry.instanced === 0) ?? null;
  const instances = cluster.filter((entry) => entry.instanced > 0).length;
  const kind = first.part ? 'part' : first.placement.component ? 'component' : 'body';
  let name;
  if (first.part) name = first.part.name;
  else if (first.mixed) name = first.placement.name;
  else if (definition) name = definition.placement.name;
  else if (kind === 'component') {
    // Only instances here: the definition's component names the item.
    const owners = [...new Set(first.bases.map((base) => ownerId(base)).filter((id) => id !== ROOT).map((id) => componentName.get(id)).filter(Boolean))];
    name = owners.length === 1 ? owners[0] : first.placement.name;
  } else name = nameOf(first.bases[0]);
  const names = [...new Set(first.perBody.map((item) => item.material?.name).filter(Boolean))];
  const missing = first.perBody.filter((item) => !item.material).length;
  const problems = [...new Set(cluster.flatMap((entry) => entry.problems))];
  const totalMass = problems.length ? null : cluster.reduce((total, entry) => total + entry.mass, 0);
  const notes = [];
  if (definition && instances) notes.push(`Definition and ${instances === 1 ? '1 instance' : `${instances} instances`}`);
  else if (instances && !first.mixed) notes.push(`${instances === 1 ? '1 instance' : `${instances} instances`} of a definition listed elsewhere or at another material`);
  if (cluster.some((entry) => entry.mixed)) notes.push('Mixes instance bodies and other bodies: listed on its own');
  if (materialSplit) notes.push('Other placements of this item have a different material');
  if (volumeSplit) notes.push(first.part ? 'Other insertions of this part and save have a different volume: changed in this design' : 'Other placements of this item have a different volume');
  if (problems.length) notes.push(`No mass: ${problems.join('; ')}`);
  return {
    first: first.placement,
    key: `${identity}|${first.materialKey}|${first.volume ?? 'none'}`,
    kind, name,
    ...(first.part ? { part: { ...first.part } } : {}),
    quantity: cluster.length,
    bodiesPerUnit: first.bases.length,
    placements: cluster.map((entry) => ({ component: entry.placement.component, name: entry.placement.name, bodies: [...entry.placement.bodies] })),
    definition: definition ? definition.placement.name : null,
    instances,
    materials: names,
    materialMissing: missing,
    unitVolume: first.volume,
    unitMass: problems.length ? null : first.mass,
    totalMass,
    massProblem: problems.length ? problems.join('; ') : null,
    // The bodies of every placement whose only want is a physical material (a mesh or open body needs more than one).
    // The problems other than a missing material, which assigning one would not cure (a mesh body, an open surface).
    otherProblems: [...new Set(cluster.flatMap((entry) => entry.perBody.filter((item) => item.problem && !item.missing).map((item) => item.problem)))],
    missingBodies: cluster.flatMap((entry) => entry.perBody.filter((item) => item.missing).map((item) => item.id)),
    notes,
  };
}

// ---- Text ---------------------------------------------------------------------------------------------------------------------
// A number as the table and the CSV write it: at most `digits` decimals, no exponent, no trailing zeros.
export function plainNumber(value, digits = 6) {
  if (!Number.isFinite(value)) return '';
  const fixed = value.toFixed(digits);
  return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}
export const materialText = (row) => (row.materials.length ? row.materials.join(', ') : 'None') + (row.materials.length && row.materialMissing ? ` (+ ${row.materialMissing === 1 ? '1 body' : `${row.materialMissing} bodies`} without)` : '');
export const typeText = (row) => (row.kind === 'part' ? `Linked part, save ${row.part.version}` : row.kind === 'body' ? 'Body' : 'Component');

// One CSV cell. Text that a spreadsheet would read as a formula (a formula prefix after whitespace, or an initial tab or line break) is prefixed
// with an apostrophe; every cell is quoted, with its quotes doubled, so commas, quotes and line breaks stay inside it.
export function csvCell(value) {
  if (value === null || value === undefined) return '""';
  if (typeof value === 'number') return Number.isFinite(value) ? `"${plainNumber(value)}"` : '""';
  let text = String(value);
  if (/^(?:[\t\r\n]|\s*[=+\-@])/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
export const CSV_COLUMNS = ['Item', 'Name', 'Type', 'Quantity', 'Material', 'Bodies per unit', 'Unit volume (mm3)', 'Unit mass (g)', 'Total mass (g)', 'Placements', 'Notes'];
// The bill as CSV (RFC 4180: CRLF line ends), with a total line.
export function bomCsv(bom) {
  const lines = [CSV_COLUMNS.map(csvCell).join(',')];
  for (const row of bom.rows) {
    lines.push([row.item, row.name, typeText(row), row.quantity, materialText(row), row.bodiesPerUnit, row.unitVolume, row.unitMass, row.totalMass,
      row.placements.map((placement) => placement.name).join('; '), row.notes.join('. ')].map(csvCell).join(','));
  }
  const { totals } = bom;
  lines.push(['', 'Total', '', totals.quantity, '', totals.bodies, '', '', totals.mass, '',
    totals.complete ? '' : `Incomplete: ${totals.missing === 1 ? '1 item has' : `${totals.missing} items have`} no mass; the total is of the others`].map(csvCell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}
