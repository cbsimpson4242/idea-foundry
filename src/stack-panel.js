// Fastener Stack Analysis panel rules: request building, result text and viewport overlay data. Pure; the exact analysis is
// fastenerStackAnalysis in the worker (fastener-kernel.js). Nothing here decides pass or fail: it only phrases what the kernel found.
const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const number = (value) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 4 });

export const isStack = (command) => command === 'fastenerStack';
export const stackDefaults = () => ({ scope: 'all', selectBy: 'body', engagementFactor: 1 });
export const STACK_STATUS = Object.freeze({ ok: 'No issues', issues: 'Issues found', unclassified: 'Unclassified' });
export const hardwareBodies = (bodies = []) => bodies.filter((body) => body.fastener && ['bolt', 'nut', 'washer'].includes(body.fastener.kind));
export const boltBodies = (bodies = []) => bodies.filter((body) => body.fastener?.kind === 'bolt');
// References that keep a retained stack honest: if a piece of the original hardware is edited into something else or deleted, the item
// is out of date instead of silently reporting on whatever is left.
export const stackHardwareRefs = (bodies = []) => hardwareBodies(bodies).map((body) => ({ kind: 'fastener', id: body.id, hardware: body.fastener.kind }));
export function validateEngagementFactor(value) {
  if (typeof value === 'string' && value.trim() === '') throw new Error('Enter the engagement detection distance as a multiple of the nominal diameter.');
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > 100) throw new Error('Choose an engagement detection distance from 0 to 100 × the nominal diameter.');
  return number;
}
// The worker's engagementDistance is already a multiple of each bolt's own nominal diameter, so the factor goes through unchanged.
export function stackRequest({ params, bodies = null, meshBodies = [] }) {
  const pool = bodies ? meshBodies.filter((body) => bodies.includes(body.id)) : meshBodies;
  const bolts = boltBodies(pool);
  if (!bolts.length) throw new Error('Insert a custom bolt before analyzing a fastener stack.');
  const factor = validateEngagementFactor(params.engagementFactor ?? 1);
  return { op: 'fastenerStack', ...(bodies ? { bodies } : {}), engagementDistance: factor };
}
export function stackSummary(result) {
  return { stackCount: result.stackCount, issueCount: result.issueCount, unclassifiedCount: result.unclassifiedCount, unpairedNuts: [...result.unpairedNuts],
    stacks: result.stacks.map((stack) => ({ bolt: stack.bolt, status: stack.status, issues: stack.issues.map((issue) => issue.kind), unknown: stack.unknown.length })) };
}
export function visibleStacks(result, { issuesOnly = false } = {}) {
  return result.stacks.filter((stack) => !issuesOnly || stack.status !== 'ok');
}
// Bodies to show as selected for one result row: the bolt and every member of its stack.
export const stackMembers = (result, bolt) => { const stack = result.stacks.find((item) => item.bolt === bolt); return stack ? [...new Set([stack.bolt, ...stack.members])] : []; };
export const stackOfBody = (result, body) => result.stacks.find((stack) => stack.bolt === body || stack.members.includes(body))?.bolt ?? null;

export function stackFields(session, { bodies, names, boltCount }) {
  const params = session.params;
  return '<p class="analysis-note">Checks bearing contact, thread engagement, protrusion and interference of the inserted custom hardware, using the dimensions and criteria entered for each part.</p>' +
    `<label>Parts<select id="stack-scope" data-stack="scope" aria-label="Parts to analyze"><option value="all" ${params.scope !== 'selected' ? 'selected' : ''}>All solid bodies</option><option value="selected" ${params.scope === 'selected' ? 'selected' : ''}>Selected bodies or components</option></select></label>` +
    (params.scope === 'selected' ? '<fieldset><legend>Bodies</legend>' + bodies.map((id) => `<label class="analysis-body-choice"><input type="checkbox" data-body="${esc(id)}" ${session.refs.some((ref) => ref.kind === 'body' && ref.id === id) ? 'checked' : ''}>${esc(names(id))}</label>`).join('') + '</fieldset>' : '') +
    `<details id="stack-advanced"><summary>Advanced</summary><label>Engagement detection distance (× nominal Ø)<input id="stack-factor" data-stack="factor" type="text" inputmode="decimal" value="${esc(params.engagementFactor)}" aria-label="Engagement detection distance as a multiple of nominal diameter"></label><p class="analysis-note">How far past the thread end a coaxial nut may sit and still count as this bolt's mating nut.</p></details>` +
    `<label><input type="checkbox" id="stack-issues-only" data-stack="issuesOnly" ${session.issuesOnly ? 'checked' : ''}> Show issues only</label>` +
    (boltCount ? '' : '<p class="analysis-note" role="alert">There is no custom bolt in the document. Insert one from Insert &gt; Custom Bolt.</p>');
}
export function stackResultHtml(result, { names, issuesOnly = false, selected = null, bodies = [] }) {
  if (!result) return '';
  const rows = visibleStacks(result, { issuesOnly });
  const bolt = (id) => bodies.find((body) => body.id === id)?.fastener;
  const header = `<p data-fact="stacks">${result.stackCount} ${result.stackCount === 1 ? 'stack' : 'stacks'} · ${result.issueCount} with issues · ${result.unclassifiedCount} unclassified</p>`;
  const unpaired = result.unpairedNuts.length ? `<p class="stack-issue" data-kind="unpairedNut">Nuts with no bolt: ${result.unpairedNuts.map((id) => esc(names(id))).join(', ')}</p>` : '';
  const body = rows.length ? rows.map((stack) => {
    const f = bolt(stack.bolt);
    const lines = [
      `<div class="stack-members">Members: ${stack.members.map((id) => esc(names(id))).join(', ')}</div>`,
      ...stack.engagement.map((e) => `<div class="stack-engagement" data-nut="${esc(e.nut)}">${esc(names(e.nut))}: thread overlap ${number(e.engagement)} mm${f ? ` (required ${number(f.minimumEngagement)} mm)` : ''} · grip ${number(e.grip)} mm · protrusion ${number(e.protrusion)} mm</div>`),
      ...stack.issues.map((issue) => `<div class="stack-issue" data-kind="${esc(issue.kind)}">⚠ ${esc(issue.message)}${issue.nut ? ` (${esc(names(issue.nut))})` : issue.body ? ` (${esc(names(issue.body))})` : ''}</div>`),
      ...stack.unknown.map((item) => `<div class="stack-unknown" data-kind="unclassified">? ${esc(item.body ? names(item.body) : (item.bodies ?? []).map(names).join(' / '))}: ${esc(item.reason)}</div>`),
    ];
    return `<section class="stack" data-stack="${esc(stack.bolt)}" data-status="${esc(stack.status)}"><button type="button" data-stack-row="${esc(stack.bolt)}" aria-pressed="${selected === stack.bolt}">${esc(names(stack.bolt))}${f ? ` · Ø${number(f.diameter)}×${number(f.length)}` : ''} · ${esc(STACK_STATUS[stack.status] ?? stack.status)}</button>${lines.join('')}</section>`;
  }).join('') : `<p class="analysis-note" data-fact="none">${issuesOnly ? 'No stack has issues.' : 'No stacks.'}</p>`;
  return header + unpaired + body + `<p class="analysis-note">${esc(result.criteria ?? '')}</p>`;
}
// Overlay for the viewport: one axis line per stack from the head to the tip, coloured by status.
export function stackOverlay(result, meshBodies = []) {
  return result.stacks.map((stack) => {
    const f = meshBodies.find((body) => body.id === stack.bolt)?.fastener;
    if (!f) return null;
    const along = (t) => stack.origin.map((value, axis) => value + stack.axis[axis] * t);
    return { id: stack.bolt, status: stack.status, points: [...along(-f.headHeight), ...along(f.length)] };
  }).filter(Boolean);
}
