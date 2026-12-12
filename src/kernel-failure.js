import { featureName } from './document.js';

// What a failed kernel request means. An unusable WebAssembly instance (a trap, an Emscripten abort, exhausted memory) is not the
// fault of the step that happened to be running: the worker reports it as fatal, the client replaces the worker, and no step is
// marked failed. Every other failure is an ordinary modeling failure of its step and the instance stays in service.
//
// How this replicad-opencascadejs 1.1.0 build surfaces each kind (tests/kernel-failure.test.js provokes them for real):
// - an OpenCascade C++ exception (a fillet that cannot be built, a zero-length direction) is thrown as a WebAssembly.Exception
//   (native wasm exceptions); `String()` of it is "[object WebAssembly.Exception]", `oc.getExceptionMessage(exception)` gives
//   its class and text, and the instance keeps working. Older builds threw the exception's address, a bare number.
// - `operator new` that cannot get memory calls abort(): a WebAssembly.RuntimeError "Aborted()", and Module.onAbort runs first.
// - a corrupted heap traps with a WebAssembly.RuntimeError such as "memory access out of bounds". kernel.js wraps step errors as
//   "OCCT box failed: memory access out of bounds" with the step's featureId, so the type is lost and the message is all that is
//   left: the trap messages below are matched on it. A trap also skips the C++ stack unwinding, so the instance's own stack
//   pointer is left wrong; nothing after it can be trusted.
const TRAPS = /memory access out of bounds|unreachable|table index is out of bounds|null function or function signature mismatch|indirect call|divide by zero|remainder by zero|integer overflow|float unrepresentable|unaligned access|Aborted\(|out of memory|Array buffer allocation failed|Maximum call stack size exceeded/i;
const STEP_PREFIX = /^OCCT [\w-]+ failed: /;

const textOf = (error) => (error instanceof Error ? error.message : String(error));

// Why the instance can no longer be trusted, or '' when it can. `aborted` is what Module.onAbort reported (an abort the
// modeling code caught and rewrapped as a friendly message still counts).
export function brokenInstance(error, aborted = '') {
  if (aborted) return `the geometry engine aborted (${aborted})`;
  for (let item = error, depth = 0; item && depth < 6; item = item.cause, depth++) {
    if (typeof WebAssembly !== 'undefined' && item instanceof WebAssembly.RuntimeError) return item.message;
    if (TRAPS.test(textOf(item))) return textOf(item).replace(STEP_PREFIX, '');
  }
  return '';
}

// A cheap call into the instance after a failure: a corrupted heap usually traps here too.
export function instanceHealthy(oc) {
  try {
    const point = new oc.gp_Pnt(1, 2, 3);
    const ok = point.X() === 1 && point.Z() === 3;
    point.delete();
    return ok;
  } catch {
    return false;
  }
}

const unreadable = (text) => !text || /^-?\d+$/.test(text) || /^\[object [\w.]+\]$/.test(text) || text === 'undefined' || text === 'null';

// The class and text of an OpenCascade C++ exception, when the error still is one.
function exceptionText(error, oc) {
  if (!oc?.getExceptionMessage || typeof WebAssembly === 'undefined' || typeof WebAssembly.Exception !== 'function') return '';
  for (let item = error, depth = 0; item && depth < 6; item = item.cause, depth++) {
    if (!(item instanceof WebAssembly.Exception)) continue;
    try {
      const [type, message] = oc.getExceptionMessage(item);
      return [type, message].filter(Boolean).join(': ');
    } catch { return ''; }
  }
  return '';
}

// The message of an ordinary failure. A readable one is kept as it is ("OCCT round failed: The radius is too large…"); one with
// nothing readable in it (a bare number, "[object WebAssembly.Exception]") becomes a plain sentence that names the step.
export function failureMessage(error, { features = [], oc = null, prefix = 'OCCT evaluation failed: ' } = {}) {
  const message = textOf(error);
  const detail = message.replace(STEP_PREFIX, '');
  if (!unreadable(detail.trim())) return message.startsWith('OCCT ') ? message : `${prefix}${message}`;
  const index = features.findIndex((feature) => feature?.id === error?.featureId);
  const feature = index >= 0 ? features[index] : null;
  const name = feature ? feature.name ?? featureName(features, feature.id) : '';
  const kernel = exceptionText(error, oc);
  const head = feature ? `OCCT ${feature.type} failed: ` : prefix;
  return `${head}${name ? `${name} could not be built with these values` : 'The geometry kernel could not build this'}${kernel ? ` (${kernel})` : ''}. Try other values.`;
}

// ---- What the user reads ------------------------------------------------------------------------------------------------
// The worker's messages name the step ("OCCT round failed: …", "OCCT evaluation failed: …") and some of its texts are the
// kernel's own terse words ("offset failed", "BRep_API: command not done"). `plainFailure` turns any of them into the sentence
// a panel or the status line shows: no "OCCT" prefix, what went wrong and what to try, with advice that depends on the command
// where that changes it. Texts that are already plain sentences ("Pick a face first.") come back as they are. The raw text stays
// what editor.js keeps (state.error) and what tests and code match on; the views show this sentence and keep the raw text in a
// title and data-raw-error (messages.js showPanelMessage). Pure; tests/failure-text.test.js lists raw texts and their sentences.
const STEP_ANYWHERE = /^([\s\S]*?)OCCT (evaluation|[\w-]+) failed: ([\s\S]*)$/;
const NOTHING_CHANGED = /\s*Nothing was changed\.$/;
// The command a feature type belongs to, for the advice.
const COMMAND_OF = {
  round: 'round', fillet: 'round', chamfer: 'round', shell: 'shell', extrude: 'extrude', face: 'extrude', sketch: 'extrude', 'profile-extrude': 'extrude',
  combine: 'combine', box: 'primitive', cylinder: 'primitive', sphere: 'primitive', torus: 'primitive', coil: 'primitive', pipe: 'primitive',
  split: 'split', hole: 'hole', thread: 'thread', pattern: 'pattern', move: 'move', align: 'move', revolve: 'form', sweep: 'form', loft: 'form', rib: 'form', web: 'form',
  draft: 'modify', scale: 'modify', 'offset-face': 'modify', 'replace-face': 'modify', 'delete-face': 'modify', 'split-face': 'modify',
  plane: 'construction', axis: 'construction', point: 'construction', offset: 'construction', measure: 'measure',
};
// What to try when the kernel only says it could not build the step.
const ADVICE = {
  round: 'A neighbouring face is probably too small for this size: try a smaller size, or round fewer edges at once.',
  shell: 'The body is probably too thin somewhere for this thickness: try a smaller thickness, a different selection, or another offset type.',
  extrude: 'Check that the profile is closed and that the distance and taper fit the model, then try other values.',
  combine: 'The bodies may only touch along a face or an edge: move them so they overlap, or try another operation.',
  primitive: 'Check that every size is larger than 0 and, for Join, Cut or Intersect, that the shape meets a body.',
  split: 'Move the splitting tool so it crosses the whole body, or choose another tool.',
  hole: 'Check that the hole sits on the face and that its sizes fit the body.',
  thread: 'Check that the thread fits the cylinder: try another size or length.',
  modify: 'Try a smaller value, or select fewer faces.',
  form: 'Check the profile and the axis or path, then try other values.',
  construction: 'Pick other references, or try another value.',
};
const GENERIC = 'Try other values.';
const adviceFor = (command) => ADVICE[command] ?? GENERIC;
const sentence = (text) => {
  const value = String(text ?? '').trim().replace(/\s+/g, ' ');
  if (!value) return '';
  const capital = value.charAt(0).toUpperCase() + value.slice(1);
  return /[.!?…]$/.test(capital) ? capital : `${capital}.`;
};

// [pattern, (match, { command, type }) => sentence] in order: the first that matches the detail (the text after the step prefix)
// decides. Everything else keeps its own words, with "OCCT" spelled out.
const RULES = [
  // Round (Fillet, Chamfer).
  [/^The (radius|distance|sizes?) (?:is|are) too large for (this edge|these edges), or (?:it|they) cannot be (?:filleted|chamfered) by OpenCascade\.?$/,
    (m) => `The ${m[1]} is too large for ${m[2]}: a neighbouring face is too small for it, or the rounds would run into each other. Try a smaller ${m[1]}${m[2] === 'these edges' ? ', or round fewer edges at once' : ''}.`],
  [/^The (radius|distance|sizes) (?:is|are) too large for (this edge|these edges)\.?$/,
    (m) => `The ${m[1]} ${m[1] === 'sizes' ? 'are' : 'is'} too large for ${m[2]}: the result would not be one solid. Try a smaller ${m[1] === 'sizes' ? 'size' : m[1]}.`],
  [/^chain$/, () => 'Tangent Chain is off, but an edge continues tangentially into others and the geometry engine always rounds the whole tangent chain. Turn Tangent Chain on, or pick edges that end at a corner.'],
  // Shell and other offsets: the kernel's own words.
  [/^(?:invalid or split solid|offset failed)\.?(?:\s+Try .*)?$/, (m, { command }) => (command === 'shell'
    ? 'The shell cannot be made at this thickness: the offset walls would cross each other or split the body. Try a smaller thickness, a different selection, or another offset type.'
    : `The offset could not be built: its faces would cross each other or split the body. ${command === 'modify' ? 'Try a smaller distance.' : adviceFor(command)}`)],
  [/^not done$/, (m, { command }) => `The geometry engine could not finish this. ${adviceFor(command)}`],
  // Steps that could not build their solid around a kernel message.
  [/^could not build the profile solid \((.*)\)\.$/, (m) => `The profile could not be made into a solid${innerReason(m[1])}. Check that the profile is closed and does not cross itself.`],
  [/^could not build the ([\w-]+) solid \((.*)\)\.$/, (m, ctx) => `The ${m[1]} could not be built${innerReason(m[2])}. ${adviceFor(ctx.command)}`],
  [/^could not build the pipe \((.*)\)\.$/, (m) => `The pipe could not be built${innerReason(m[1])}. Try a smaller section or a gentler path.`],
  // The kernel's exception classes.
  [/^(.+?) could not be built with these values(?: \((.*)\))?\. Try other values\.$/, (m, { command }) => `${m[1]} could not be built with these values. ${adviceFor(command)}`],
  [/^The geometry kernel could not build this(?: \((.*)\))?\. Try other values\.$/, (m, { command }) => `The geometry engine could not build this with these values. ${adviceFor(command)}`],
  [/(?:BRep_API: command not done|StdFail_NotDone)/, (m, { command }) => `The geometry engine could not build this with these values. ${adviceFor(command)}`],
  [/(?:Standard_ConstructionError|zero norm)/, () => 'A size or a direction is zero, so the geometry cannot be built. Check that no value is 0.'],
  [/^(?:-?\d+|\[object [\w.]+\]|undefined|null)$/, (m, { command }) => `The geometry engine could not build this with these values. ${adviceFor(command)}`],
  // Booleans that produce nothing.
  [/^Join needs the new shape to touch or overlap an existing body\.$/, (m) => `${m[0]} Move it so it meets the body, or choose New Body.`],
  [/^Join needs the target and every tool to form one connected solid\.$/, (m) => `${m[0]} Move the tools so each one meets the target, or use Keep Tools.`],
  [/^Cut does not remove material from (?:any body|the target)\.$/, (m) => `${m[0]} Move the shape into the body, or choose another operation.`],
  [/^Intersect finds no overlap .*\.$/, (m) => `${m[0]} Nothing would be left: move the shape so it overlaps the body.`],
  // Extrude to an object it does not meet.
  [/^The object does not cover the whole profile .*\.$/, (m) => `${m[0]} Pick a larger object, or extrude by a distance.`],
  [/^.+ cannot reach the object: .*\.$/, (m) => `${m[0]} Flip the direction, or pick an object beyond the profile.`],
  // The kernel's own sentences that say "OCCT" or "the kernel".
  [/^OCCT produced an invalid solid(?: for these options)?\.$/, (m, { command }) => `The result is not a valid solid. ${adviceFor(command)}`],
  [/^OCCT could not produce a valid body at these dimensions\.$/, () => 'These sizes do not give a valid body: every size must be larger than 0 and not vanishingly small. Try other sizes.'],
  [/^OCCT reports the (coil|pipe|hole cutter) as invalid(.*)$/, (m) => sentence(`The ${m[1] === 'hole cutter' ? 'hole' : m[1]} is not a valid solid${m[2].replace(/\.$/, '')}`)],
  [/^OCCT cannot taper this profile at this angle(.*)$/, (m) => sentence(`This profile cannot be tapered at this angle${m[1].replace(/\.$/, '')}. Try a smaller taper angle`)],
  [/^the kernel could not compute this split\.?$/, () => `The split could not be computed. ${ADVICE.split}`],
  [/^the kernel produced an invalid solid\.?$/, (m, { command }) => `The result is not a valid solid. ${adviceFor(command)}`],
  [/^the pieces do not add up to the original body\.?$/, () => 'The pieces do not add up to the original body. Move the splitting tool slightly.'],
];

// The kernel's own words inside a step's sentence: kept in brackets when they say something, dropped when they are only the
// kernel's terse codes (the raw text keeps them).
const TERSE = /BRep_API|StdFail_|Standard_\w+|^-?\d+$|^\[object [\w.]+\]$|^(?:not done|chain|offset failed|invalid or split solid)$/;
const innerReason = (text) => {
  const inner = String(text ?? '').trim();
  return !inner || TERSE.test(inner) ? '' : ` (${plainDetail(inner, {}).replace(/\.$/, '').replace(/^./, (first) => first.toLowerCase())})`;
};
function plainDetail(detail, ctx) {
  const text = String(detail ?? '').trim();
  for (const [pattern, say] of RULES) {
    const match = text.match(pattern);
    if (match) return sentence(say(match, ctx));
  }
  return sentence(text.replace(/^OCCT\b/, 'The geometry engine').replace(/\bOCCT\b/g, 'the geometry engine').replace(/^the kernel\b/, 'The geometry engine'));
}

const plainCache = new Map();
// The sentence for a raw failure text. `command`: the open command's id or feature type when the caller knows it ("fillet",
// "shell", "box"); otherwise the step type in the text decides the advice.
export function plainFailure(text, { command = '' } = {}) {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  const cacheKey = `${command}\u0000${raw}`;
  const cached = plainCache.get(cacheKey);
  if (cached !== undefined) return cached;
  let body = raw;
  let tail = '';
  if (NOTHING_CHANGED.test(body) && body.replace(NOTHING_CHANGED, '')) { body = body.replace(NOTHING_CHANGED, ''); tail = ' Nothing was changed.'; }
  let head = '';
  let type = '';
  const step = body.match(STEP_ANYWHERE);
  if (step) { head = step[1]; type = step[2] === 'evaluation' ? '' : step[2]; body = step[3]; }
  let result;
  // A text with no step prefix that no rule knows is not the engine's: a prompt or a note of the app's own stays word for word.
  if (!step && !/^OCCT\b|^the kernel\b/.test(body) && !RULES.some(([pattern]) => pattern.test(body.trim()))) result = raw;
  else if (type === 'initialization') result = `${head}The geometry engine could not start (${body.trim().replace(/\.$/, '')}). Press Ctrl+R to reload the page and try again.`;
  else {
    const ctx = { command: COMMAND_OF[command] ?? COMMAND_OF[type] ?? (command || type) };
    result = `${head}${plainDetail(body, ctx)}${tail}`;
  }
  if (plainCache.size > 200) plainCache.clear();
  plainCache.set(cacheKey, result);
  return result;
}
