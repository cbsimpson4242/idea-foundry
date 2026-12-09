import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExpressionError, FUNCTIONS, evaluateExpression, evaluateRaw, formatInUnit, isPlainNumber, isReservedName, parseExpression, referencedNames } from '../src/expressions.js';

const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} vs ${expected}`);
// Parameters for the lookups: width 40 mm, angle 30 deg, n 4 (unitless), area 36 mm².
const PARAMS = { width: { v: 40, L: 1, A: 0 }, tilt: { v: 30, L: 0, A: 1 }, n: { v: 4, L: 0, A: 0 }, area: { v: 36, L: 2, A: 0 } };
const lookup = (name) => { if (!PARAMS[name]) throw new ExpressionError(`Unknown parameter "${name}".`); return PARAMS[name]; };
const mm = (text) => evaluateExpression(text, 'mm', lookup);
const deg = (text) => evaluateExpression(text, 'deg', lookup);
const plain = (text) => evaluateExpression(text, '', lookup);
const refuses = (fn, pattern) => assert.throws(fn, (error) => error instanceof ExpressionError && pattern.test(error.message), String(pattern));

test('operator precedence and associativity', () => {
  assert.equal(plain('2 + 3 * 4'), 14);
  assert.equal(plain('(2 + 3) * 4'), 20);
  assert.equal(plain('2 ^ 3 ^ 2'), 512, '^ is right associative');
  assert.equal(plain('-2 ^ 2'), -4, 'unary minus binds looser than ^');
  assert.equal(plain('(-2) ^ 2'), 4);
  assert.equal(plain('2 ^ -1'), 0.5);
  assert.equal(plain('10 / 4 / 5'), 0.5, '/ is left associative');
  assert.equal(plain('1 - 2 - 3'), -4);
  assert.equal(plain('2 * -3'), -6);
  assert.equal(plain('--3'), 3);
  assert.equal(plain('+3'), 3);
  assert.equal(plain('1e3 + .5 + 2.'), 1002.5);
  assert.equal(plain('((((7))))'), 7);
});

test('units: lengths evaluate to millimetres and angles to degrees', () => {
  assert.equal(mm('1 in'), 25.4);
  assert.equal(mm('1 ft'), 304.8);
  assert.equal(mm('1 m'), 1000);
  assert.equal(mm('2.5 cm'), 25);
  assert.equal(mm('10mm'), 10);
  assert.equal(mm('1 in + 2 mm'), 27.4);
  near(mm('(1 + 2) in'), 76.2);
  near(deg('PI rad'), 180);
  near(deg('1 rad'), 180 / Math.PI);
  assert.equal(deg('45 deg'), 45);
  assert.equal(deg('45°'), 45);
  assert.equal(evaluateExpression('20', 'in'), 508, 'a bare number takes the unit of the value');
  assert.equal(evaluateExpression('2 in', 'in'), 50.8);
  assert.equal(plain('width / mm'), 40, 'a unit alone is one of that unit');
  assert.equal(plain('width / 1 mm'), 40, 'length / length is unitless');
  near(mm('sqrt(area)'), 6);
  assert.equal(mm('width / 2 + 3 mm'), 23);
  assert.equal(mm('width + 5'), 45, 'a bare number added to a length is a length');
  assert.equal(mm('width * 2'), 80);
  assert.equal(mm('n * 5 mm'), 20);
  assert.equal(plain('n * 2'), 8);
  assert.equal(deg('tilt * 2'), 60);
});

test('unit mismatches are refused with a message naming the kinds', () => {
  refuses(() => mm('10 mm + 5 deg'), /Cannot add an angle to a length/);
  refuses(() => mm('10 mm - 5 deg'), /Cannot subtract an angle from a length/);
  refuses(() => deg('width'), /gives a length, but the value is an angle \(deg\)/);
  refuses(() => mm('tilt'), /gives an angle, but the value is a length \(mm\)/);
  refuses(() => plain('width'), /gives a length, but the value is unitless/);
  refuses(() => mm('n'), /gives unitless, but the value is a length/);
  refuses(() => mm('n + 5 mm'), /Cannot add a length to unitless/);
  refuses(() => mm('area'), /gives an area/);
  refuses(() => mm('width mm'), /operator is missing|A unit can only follow a number/);
  refuses(() => mm('(width) mm'), /A unit can only follow a number/);
  refuses(() => plain('2 ^ width'), /exponent must be unitless/);
  refuses(() => mm('min(1 mm, 2 deg)'), /min needs values of one kind/);
  refuses(() => plain('exp(1 mm)'), /exp needs a unitless number/);
  refuses(() => plain('sin(1 mm)'), /sin needs an angle or a unitless number/);
  refuses(() => evaluateExpression('1', 'furlong'), /Unknown unit/);
});

test('every function', () => {
  assert.equal(plain('sqrt(16)'), 4);
  near(mm('sqrt(4 mm * 9 mm)'), 6);
  assert.equal(mm('abs(-3 mm)'), 3);
  near(plain('sin(30 deg)'), 0.5);
  near(plain('sin(PI / 2)'), 1);
  near(plain('cos(60 deg)'), 0.5);
  near(plain('cos(PI)'), -1);
  near(plain('tan(45 deg)'), 1);
  near(deg('asin(0.5)'), 30);
  near(deg('acos(0.5)'), 60);
  near(deg('atan(1)'), 45);
  near(deg('atan(width / width)'), 45);
  assert.equal(plain('floor(2.7)'), 2);
  assert.equal(plain('ceil(2.1)'), 3);
  assert.equal(plain('round(2.5)'), 3);
  assert.equal(mm('floor(2.7 mm)'), 2);
  assert.equal(plain('min(3, 1, 2)'), 1);
  assert.equal(plain('max(3, 1, 2)'), 3);
  assert.equal(mm('max(1 in, 30)'), 30, 'a bare argument takes the others\' unit');
  assert.equal(mm('min(width, 1 in)'), 25.4);
  assert.equal(plain('pow(2, 10)'), 1024);
  assert.equal(mm('pow(2 mm, 1)'), 2);
  near(plain('log(1000)'), 3);
  near(plain('ln(exp(2))'), 2);
  assert.equal(plain('exp(0)'), 1);
  assert.equal(plain('sign(-4)'), -1);
  assert.equal(plain('sign(0)'), 0);
  near(plain('PI'), Math.PI);
  for (const fn of FUNCTIONS) assert.ok(isReservedName(fn), `${fn} is reserved`);
});

test('every error says what is wrong', () => {
  refuses(() => plain('5 / 0'), /Division by zero/);
  refuses(() => mm('width / (width - 40 mm)'), /Division by zero/);
  refuses(() => plain('0 ^ -1'), /Division by zero/);
  refuses(() => mm('foo + 1'), /Unknown parameter "foo"/);
  refuses(() => plain('sqrt(-1)'), /sqrt of a negative number/);
  refuses(() => plain('asin(2)'), /asin needs a number between -1 and 1/);
  refuses(() => plain('acos(-2)'), /acos needs a number between -1 and 1/);
  refuses(() => plain('log(0)'), /log needs a positive number/);
  refuses(() => plain('ln(-1)'), /ln needs a positive number/);
  refuses(() => plain('tan(90 deg)'), /tan is undefined at 90°/);
  refuses(() => plain('(-8) ^ 0.5'), /Cannot raise a negative number/);
  refuses(() => plain('(2 + 3'), /Missing "\)"/);
  refuses(() => plain('max(1, 2'), /Missing "\)" after the arguments of max/);
  refuses(() => plain('2 +'), /ends too early/);
  refuses(() => plain('2 3'), /Unexpected "3" \(an operator is missing\)/);
  refuses(() => plain(')'), /Unexpected "\)"/);
  refuses(() => plain(''), /empty/);
  refuses(() => plain('   '), /empty/);
  refuses(() => plain('1.2.3'), /is not a number/);
  refuses(() => plain('2 # 3'), /"#" is not allowed/);
  refuses(() => plain('sin'), /sin is a function: write sin\(…\)/);
  refuses(() => plain('foo(2)'), /"foo" is not a function/);
  refuses(() => plain('sin(1, 2)'), /sin takes 1 argument/);
  refuses(() => plain('pow(2)'), /pow takes 2 arguments/);
  refuses(() => plain('max()'), /max takes at least 1 argument/);
  refuses(() => plain('1'.repeat(1001)), /at most 1000 characters/);
  refuses(() => plain('10 ^ 400'), /no finite value/);
  refuses(() => parseExpression(42), /must be text/);
});

test('parsing is cached and reports referenced names in order', () => {
  assert.equal(parseExpression('width / 2'), parseExpression('width / 2'), 'the same text parses once');
  assert.deepEqual(referencedNames('width / 2 + d4 * width - sin(tilt) + PI + 3 mm'), ['width', 'd4', 'tilt']);
  assert.deepEqual(referencedNames('2 +'), [], 'an invalid expression refers to nothing');
  assert.deepEqual(referencedNames('in + mm'), [], 'units are not names');
});

test('plain numbers, raw results and formatting', () => {
  for (const text of ['12', ' -3.5 ', '1e3', '.5', '+2', '2.']) assert.equal(isPlainNumber(text), true, text);
  for (const text of ['', '1 mm', 'width', '2*3', '1e', '--1', 'NaN', 'Infinity']) assert.equal(isPlainNumber(text), false, text);
  assert.deepEqual(evaluateRaw('2 mm * 3 mm', lookup), { v: 6, L: 2, A: 0, bare: false });
  assert.equal(formatInUnit(25.4, 'in'), '1 in');
  assert.equal(formatInUnit(10, ''), '10');
  assert.equal(formatInUnit(180, 'rad', 4), '3.1416 rad');
  assert.equal(formatInUnit(-0.00001, 'mm'), '0 mm');
  assert.equal(formatInUnit(NaN, 'mm'), '');
});
