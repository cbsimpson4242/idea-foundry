// Fusion-style parameter expressions: pure parsing and unit-aware evaluation, no DOM and no document.
//
//   width / 2 + 3 mm      d4 * 2      sqrt(area)      atan(rise / run)      max(10 mm, wall * 3)      (1 + 2) in
//
// Numbers may carry a unit (mm, cm, m, in, ft for lengths; deg, rad for angles); a unit written alone is one of that unit
// (`width / mm` is width in millimetres, unitless). Operators + - * / ^ with the usual precedence (^ binds tightest and is right
// associative, so -2^2 is -4 and 2^3^2 is 512), parentheses, unary minus, PI, the functions in FUNCTIONS and references to
// parameter names. Every value is carried in base units with its dimension: millimetres for lengths and degrees for angles, which is
// what features store, so `1 in` is 25.4 and `PI rad` is 180.
//
// Units follow Fusion's lenient rule for bare numbers: a number written without a unit (or arithmetic of such numbers) has no unit of
// its own, so when it is added to a length it is a length in the expected unit (`width + 5`), and a whole expression of bare numbers
// takes the unit of the field it is typed in (`20` in a millimetre field is 20 mm, in an inch parameter 20 in). A parameter's value is
// never "bare": a unitless parameter added to a length, or a length typed into an angle field, is a unit error.
//
// Trigonometric functions take an angle, or a unitless number read as radians (sin(PI / 2) = 1); asin, acos and atan return an
// angle. log is base 10 and ln the natural logarithm, as in Fusion.

export class ExpressionError extends Error {}

const fail = (message) => { throw new ExpressionError(message); };

// name -> [factor to base units, length power, angle power]
export const UNITS = Object.freeze({
  mm: [1, 1, 0], cm: [10, 1, 0], m: [1000, 1, 0], in: [25.4, 1, 0], ft: [304.8, 1, 0],
  deg: [1, 0, 1], rad: [180 / Math.PI, 0, 1],
});
export const UNIT_NAMES = Object.keys(UNITS);
// The units a parameter can have; '' is unitless (counts, factors, ratios).
export const PARAMETER_UNITS = Object.freeze(['mm', 'cm', 'm', 'in', 'ft', 'deg', 'rad', '']);
export const CONSTANTS = Object.freeze({ PI: Math.PI });
export const FUNCTIONS = Object.freeze(['sqrt', 'abs', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'floor', 'ceil', 'round', 'min', 'max', 'pow', 'log', 'ln', 'exp', 'sign']);
const RESERVED = new Set([...UNIT_NAMES, ...Object.keys(CONSTANTS), ...FUNCTIONS]);
export const isReservedName = (name) => RESERVED.has(name);

const TOLERANCE = 1e-9;
const sameDims = (a, b) => Math.abs(a.L - b.L) < TOLERANCE && Math.abs(a.A - b.A) < TOLERANCE;
const dimensionless = (a) => Math.abs(a.L) < TOLERANCE && Math.abs(a.A) < TOLERANCE;

// What a dimension is called in messages.
export function dimensionName({ L, A }) {
  if (Math.abs(L) < TOLERANCE && Math.abs(A) < TOLERANCE) return 'unitless';
  if (Math.abs(A) < TOLERANCE) return Math.abs(L - 1) < TOLERANCE ? 'a length' : Math.abs(L - 2) < TOLERANCE ? 'an area' : Math.abs(L - 3) < TOLERANCE ? 'a volume' : `length^${round6(L)}`;
  if (Math.abs(L) < TOLERANCE) return Math.abs(A - 1) < TOLERANCE ? 'an angle' : `angle^${round6(A)}`;
  return `length^${round6(L)}·angle^${round6(A)}`;
}
const round6 = (value) => Math.round(value * 1e6) / 1e6;
// The dimension of a unit name ('' unitless).
export const unitDims = (unit) => (unit ? { L: UNITS[unit][1], A: UNITS[unit][2] } : { L: 0, A: 0 });
export const unitFactor = (unit) => (unit ? UNITS[unit][0] : 1);
export const isLengthUnit = (unit) => Boolean(unit) && UNITS[unit]?.[1] === 1;
export const isAngleUnit = (unit) => Boolean(unit) && UNITS[unit]?.[2] === 1;

// ---- Tokens -------------------------------------------------------------------------------------------------------------
const NUMBER = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*/;
const PLAIN = /^\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?\s*$/;
export const MAX_EXPRESSION_LENGTH = 1000;

// A plain number ("12", "-3.5", "1e3"): stored as the number itself, never as an expression.
export const isPlainNumber = (text) => typeof text === 'string' && PLAIN.test(text);

function tokenize(text) {
  const tokens = [];
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at);
    const space = /^\s+/.exec(rest);
    if (space) { at += space[0].length; continue; }
    const number = NUMBER.exec(rest);
    if (number) {
      // "1e" or "2.3.4" would otherwise be silently split into a number and garbage.
      if (/^[.\d]/.test(rest.slice(number[0].length))) fail(`"${rest.slice(0, number[0].length + 1)}" is not a number.`);
      tokens.push({ kind: 'number', value: Number(number[0]), at }); at += number[0].length; continue;
    }
    const name = NAME.exec(rest);
    if (name) { tokens.push({ kind: 'name', value: name[0], at }); at += name[0].length; continue; }
    if ('+-*/^(),'.includes(rest[0])) { tokens.push({ kind: rest[0], at }); at += 1; continue; }
    if (rest[0] === '°') { tokens.push({ kind: 'name', value: 'deg', at }); at += 1; continue; }
    fail(`"${rest[0]}" is not allowed in an expression.`);
  }
  return tokens;
}

// ---- Parser: text -> tree -------------------------------------------------------------------------------------------------
//   { k: 'num', v } | { k: 'unit', u } | { k: 'ref', name } | { k: 'const', name } | { k: 'neg', a } | { k: 'bin', op, a, b }
//   | { k: 'call', fn, args } | { k: 'withUnit', a, u }
function parseTokens(tokens) {
  let index = 0;
  const peek = () => tokens[index];
  const take = (kind) => (peek()?.kind === kind ? tokens[index++] : null);
  const describe = (token) => (!token ? 'the end' : token.kind === 'number' ? `"${token.value}"` : token.kind === 'name' ? `"${token.value}"` : `"${token.kind}"`);
  function expression() {
    let node = term();
    for (let op = peek()?.kind; op === '+' || op === '-'; op = peek()?.kind) { index++; node = { k: 'bin', op, a: node, b: term() }; }
    return node;
  }
  function term() {
    let node = unary();
    for (let op = peek()?.kind; op === '*' || op === '/'; op = peek()?.kind) { index++; node = { k: 'bin', op, a: node, b: unary() }; }
    return node;
  }
  function unary() {
    if (take('-')) return { k: 'neg', a: unary() };
    if (take('+')) return unary();
    return power();
  }
  function power() {
    const base = postfix();
    if (take('^')) return { k: 'bin', op: '^', a: base, b: unary() };
    return base;
  }
  // Units bind to the number, constant or parenthesised group they follow: "10 mm", "PI rad", "(2 + 3) in".
  function postfix() {
    const token = peek();
    let node = primary();
    const unitable = token?.kind === 'number' || token?.kind === '(' || (token?.kind === 'name' && Object.hasOwn(CONSTANTS, token.value));
    while (unitable && peek()?.kind === 'name' && Object.hasOwn(UNITS, peek().value)) node = { k: 'withUnit', a: node, u: tokens[index++].value };
    return node;
  }
  function primary() {
    const token = peek();
    if (!token) fail('The expression ends too early.');
    if (token.kind === 'number') { index++; return { k: 'num', v: token.value }; }
    if (token.kind === '(') {
      index++;
      const inner = expression();
      if (!take(')')) fail(`Missing ")" before ${describe(peek())}.`);
      return inner;
    }
    if (token.kind === 'name') {
      index++;
      const name = token.value;
      if (peek()?.kind === '(') {
        if (!FUNCTIONS.includes(name)) fail(`"${name}" is not a function.`);
        index++;
        const args = [];
        if (!take(')')) {
          do args.push(expression()); while (take(','));
          if (!take(')')) fail(`Missing ")" after the arguments of ${name}.`);
        }
        return { k: 'call', fn: name, args };
      }
      if (FUNCTIONS.includes(name)) fail(`${name} is a function: write ${name}(…).`);
      if (Object.hasOwn(UNITS, name)) return { k: 'unit', u: name };
      if (Object.hasOwn(CONSTANTS, name)) return { k: 'const', name };
      return { k: 'ref', name };
    }
    fail(`Unexpected ${describe(token)}.`);
  }
  const tree = expression();
  if (index < tokens.length) fail(`Unexpected ${describe(peek())}${peek().kind === 'name' || peek().kind === 'number' ? ' (an operator is missing)' : ''}.`);
  return tree;
}

const parseCache = new Map();
const PARSE_CACHE_LIMIT = 2000;
// Parses an expression (cached). Throws an ExpressionError naming what is wrong with it.
export function parseExpression(text) {
  if (typeof text !== 'string') fail('An expression must be text.');
  const cached = parseCache.get(text);
  if (cached) { if (cached.error) fail(cached.error); return cached.tree; }
  let entry;
  try {
    if (text.length > MAX_EXPRESSION_LENGTH) fail(`An expression can be at most ${MAX_EXPRESSION_LENGTH} characters.`);
    const tokens = tokenize(text);
    if (!tokens.length) fail('The expression is empty.');
    entry = { tree: parseTokens(tokens) };
  } catch (cause) {
    if (!(cause instanceof ExpressionError)) throw cause;
    entry = { error: cause.message };
  }
  if (parseCache.size >= PARSE_CACHE_LIMIT) parseCache.delete(parseCache.keys().next().value);
  parseCache.set(text, entry);
  if (entry.error) fail(entry.error);
  return entry.tree;
}

// The parameter names an expression refers to, in order of first use (empty when it does not parse).
export function referencedNames(text) {
  let tree;
  try { tree = parseExpression(text); } catch { return []; }
  const names = [];
  const visit = (node) => {
    if (node.k === 'ref') { if (!names.includes(node.name)) names.push(node.name); return; }
    for (const child of [node.a, node.b, ...(node.args ?? [])]) if (child) visit(child);
  };
  visit(tree);
  return names;
}

// ---- Evaluation -------------------------------------------------------------------------------------------------------------
// A value: { v (base units), L, A (powers of length and angle), bare (no unit of its own) }.
const value = (v, L = 0, A = 0, bare = false) => ({ v, L, A, bare });
const checkFinite = (result, what) => {
  if (!Number.isFinite(result.v)) fail(`${what} has no finite value.`);
  return result;
};

// Add or subtract: a bare operand takes the other's unit.
function additive(op, a, b) {
  if (a.bare && !b.bare) a = { ...a, L: b.L, A: b.A };
  else if (b.bare && !a.bare) b = { ...b, L: a.L, A: a.A };
  if (!sameDims(a, b)) fail(`Cannot ${op === '+' ? 'add' : 'subtract'} ${dimensionName(b)} ${op === '+' ? 'to' : 'from'} ${dimensionName(a)}.`);
  return value(op === '+' ? a.v + b.v : a.v - b.v, a.L, a.A, a.bare && b.bare);
}
function raise(a, b) {
  if (!dimensionless(b)) fail(`An exponent must be unitless, not ${dimensionName(b)}.`);
  if (a.v < 0 && !Number.isInteger(b.v)) fail(`Cannot raise a negative number to the power ${round6(b.v)}.`);
  if (a.v === 0 && b.v < 0) fail('Division by zero (zero raised to a negative power).');
  return value(a.v ** b.v, a.L * b.v, a.A * b.v, a.bare && b.bare);
}
// A trigonometric argument in radians: an angle (stored in degrees) or a unitless number.
function radians(a, fn) {
  if (Math.abs(a.L) < TOLERANCE && Math.abs(a.A - 1) < TOLERANCE) return a.v * Math.PI / 180;
  if (dimensionless(a)) return a.v;
  return fail(`${fn} needs an angle or a unitless number, not ${dimensionName(a)}.`);
}
function unitless(a, fn) {
  if (!dimensionless(a)) fail(`${fn} needs a unitless number, not ${dimensionName(a)}.`);
  return a.v;
}
function sameAll(args, fn) {
  const typed = args.find((arg) => !arg.bare);
  const unified = typed ? args.map((arg) => (arg.bare ? { ...arg, L: typed.L, A: typed.A } : arg)) : args;
  for (const arg of unified) if (!sameDims(arg, unified[0])) fail(`${fn} needs values of one kind, not ${dimensionName(unified[0])} and ${dimensionName(arg)}.`);
  return unified;
}
const ARITY = { min: [1, Infinity], max: [1, Infinity], pow: [2, 2] };
function call(fn, args) {
  const [low, high] = ARITY[fn] ?? [1, 1];
  if (args.length < low || args.length > high) fail(`${fn} takes ${low === high ? low : `at least ${low}`} argument${low === 1 && high === 1 ? '' : 's'}.`);
  const [a] = args;
  const angle = (radiansValue) => value(radiansValue * 180 / Math.PI, 0, 1);
  switch (fn) {
    case 'sqrt': if (a.v < 0) fail('sqrt of a negative number.'); return value(Math.sqrt(a.v), a.L / 2, a.A / 2, a.bare);
    case 'abs': return { ...a, v: Math.abs(a.v) };
    case 'floor': return { ...a, v: Math.floor(a.v) };
    case 'ceil': return { ...a, v: Math.ceil(a.v) };
    case 'round': return { ...a, v: Math.round(a.v) };
    case 'sign': return value(Math.sign(a.v), 0, 0, true);
    case 'min': case 'max': { const all = sameAll(args, fn); return { ...all[0], v: Math[fn](...all.map((arg) => arg.v)), bare: all.every((arg) => arg.bare) }; }
    case 'pow': return raise(args[0], args[1]);
    case 'sin': return value(Math.sin(radians(a, fn)), 0, 0, a.bare);
    case 'cos': return value(Math.cos(radians(a, fn)), 0, 0, a.bare);
    case 'tan': {
      const r = radians(a, fn);
      if (Math.abs(Math.cos(r)) < 1e-12) fail('tan is undefined at 90°.');
      return value(Math.tan(r), 0, 0, a.bare);
    }
    case 'asin': case 'acos': {
      const x = unitless(a, fn);
      if (x < -1 - 1e-12 || x > 1 + 1e-12) fail(`${fn} needs a number between -1 and 1.`);
      return angle(Math[fn](Math.max(-1, Math.min(1, x))));
    }
    case 'atan': return angle(Math.atan(unitless(a, fn)));
    case 'log': case 'ln': {
      const x = unitless(a, fn);
      if (!(x > 0)) fail(`${fn} needs a positive number.`);
      return value(fn === 'log' ? Math.log10(x) : Math.log(x), 0, 0, a.bare);
    }
    case 'exp': return value(Math.exp(unitless(a, fn)), 0, 0, a.bare);
    default: return fail(`"${fn}" is not a function.`);
  }
}

// Evaluates a parsed tree. `lookup(name)` gives a referenced parameter's value ({ v, L, A }) or throws.
function evaluateTree(node, lookup) {
  switch (node.k) {
    case 'num': return value(node.v, 0, 0, true);
    case 'unit': { const [factor, L, A] = UNITS[node.u]; return value(factor, L, A); }
    case 'const': return value(CONSTANTS[node.name], 0, 0, true);
    case 'ref': { const found = lookup(node.name); return value(found.v, found.L, found.A, false); }
    case 'withUnit': {
      const inner = evaluateTree(node.a, lookup);
      const [factor, L, A] = UNITS[node.u];
      if (!inner.bare) fail(`A unit can only follow a number: "${node.u}" follows ${dimensionName(inner)}.`);
      return value(inner.v * factor, inner.L + L, inner.A + A);
    }
    case 'neg': { const inner = evaluateTree(node.a, lookup); return { ...inner, v: -inner.v }; }
    case 'call': return checkFinite(call(node.fn, node.args.map((arg) => evaluateTree(arg, lookup))), node.fn);
    case 'bin': {
      const a = evaluateTree(node.a, lookup);
      const b = evaluateTree(node.b, lookup);
      if (node.op === '+' || node.op === '-') return additive(node.op, a, b);
      if (node.op === '*') return checkFinite(value(a.v * b.v, a.L + b.L, a.A + b.A, a.bare && b.bare), 'The product');
      if (node.op === '/') {
        if (b.v === 0) fail('Division by zero.');
        return checkFinite(value(a.v / b.v, a.L - b.L, a.A - b.A, a.bare && b.bare), 'The quotient');
      }
      return checkFinite(raise(a, b), 'The power');
    }
    default: return fail('Invalid expression.');
  }
}

// Evaluates `text` as a value of `unit` (a PARAMETER_UNITS entry: '' unitless). Returns the number in base units (mm, degrees,
// or plain) — what a feature stores. A bare result takes the unit (`2` in an inch parameter is 50.8). Throws an ExpressionError
// naming what is wrong: a parse error, an unknown name (from `lookup`), a unit mismatch, a division by zero.
export function evaluateExpression(text, unit = 'mm', lookup = (name) => fail(`Unknown parameter "${name}".`)) {
  if (unit !== '' && !Object.hasOwn(UNITS, unit)) fail(`Unknown unit "${unit}".`);
  const result = evaluateTree(parseExpression(text), lookup);
  const want = unitDims(unit);
  if (result.bare) return checkFinite({ v: result.v * unitFactor(unit) }, 'The expression').v;
  if (!sameDims(result, want)) {
    fail(`The expression gives ${dimensionName(result)}, but ${unit ? `the value is ${dimensionName(want)} (${unit})` : 'the value is unitless'}.`);
  }
  return checkFinite(result, 'The expression').v;
}

// The full result with its dimension, for a parameter whose unit is being checked by the caller.
export function evaluateRaw(text, lookup) {
  const result = evaluateTree(parseExpression(text), lookup);
  return checkFinite(result, 'The expression');
}

// A base-unit value shown in `unit`: 25.4 in 'in' is "1 in"; 10 unitless is "10".
export function formatInUnit(base, unit, digits = 4) {
  if (!Number.isFinite(base)) return '';
  const shown = base / unitFactor(unit);
  const rounded = Math.round(shown * 10 ** digits) / 10 ** digits;
  return `${Object.is(rounded, -0) ? 0 : rounded}${unit ? ` ${unit}` : ''}`;
}
