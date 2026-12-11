import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plainFailure } from '../src/kernel-failure.js';

// What the user reads for a failure (kernel-failure.js plainFailure): raw text from the worker, editor or kernel → the sentence a
// panel and the status line show. The raw texts are the real ones the kernel throws (src/kernel.js, src/shell-kernel.js,
// src/split-kernel.js, src/extrude-kernel.js, src/create-kernel.js, src/face-ops-kernel.js, kernel-failure.js failureMessage);
// several were recorded from this kernel (a 40 mm fillet on a 10 mm box, a 10–30 mm shell of a 40 × 30 × 20 box).
const TABLE = [
  // Fillet and Chamfer.
  ['OCCT round failed: The radius is too large for this edge: a 40 mm radius needs 40 mm of the flat face beside the edge at (0, 0, 5), but that face is only 10 mm wide there. Use a radius below 10 mm, or round the face\'s other edge first.',
    'The radius is too large for this edge: a 40 mm radius needs 40 mm of the flat face beside the edge at (0, 0, 5), but that face is only 10 mm wide there. Use a radius below 10 mm, or round the face\'s other edge first.'],
  ['OCCT round failed: The distance is too large for these edges, or they cannot be chamfered by OpenCascade.',
    'The distance is too large for these edges: a neighbouring face is too small for it, or the rounds would run into each other. Try a smaller distance, or round fewer edges at once.'],
  ['OCCT round failed: The radius is too large for this edge, or it cannot be filleted by OpenCascade.',
    'The radius is too large for this edge: a neighbouring face is too small for it, or the rounds would run into each other. Try a smaller radius.'],
  ['OCCT round failed: The radius is too large for these edges.', 'The radius is too large for these edges: the result would not be one solid. Try a smaller radius.'],
  ['OCCT round failed: The sizes are too large for this edge.', 'The sizes are too large for this edge: the result would not be one solid. Try a smaller size.'],
  // A fillet with two sizes names the size that does not fit and the largest of it that does (round-elliptic.js reachMessage).
  ['OCCT round failed: Radius B (40 mm) is too large for this edge: the fillet would run past the face beside it. Radius B fits up to 10 mm there.',
    'Radius B (40 mm) is too large for this edge: the fillet would run past the face beside it. Radius B fits up to 10 mm there.'],
  ['OCCT round failed: Radius A (84 mm) with Radius B (45 mm) is too large for this edge: the result would not be one solid. Try a smaller Radius A or Radius B.',
    'Radius A (84 mm) with Radius B (45 mm) is too large for this edge: the result would not be one solid. Try a smaller Radius A or Radius B.'],
  ['OCCT round failed: chain', 'Tangent Chain is off, but an edge continues tangentially into others and the geometry engine always rounds the whole tangent chain. Turn Tangent Chain on, or pick edges that end at a corner.'],
  ['OCCT round failed: not done', 'The geometry engine could not finish this. A neighbouring face is probably too small for this size: try a smaller size, or round fewer edges at once.'],
  ['OCCT round failed: Fillet 2 could not be built with these values (Standard_Failure: BRep_API: command not done). Try other values.',
    'Fillet 2 could not be built with these values. A neighbouring face is probably too small for this size: try a smaller size, or round fewer edges at once.'],
  // Shell.
  ['OCCT shell failed: Inside Thickness 15 mm leaves no room for the cavity: the body is too thin for it somewhere. Use a smaller thickness.',
    'Inside Thickness 15 mm leaves no room for the cavity: the body is too thin for it somewhere. Use a smaller thickness.'],
  ['OCCT shell failed: offset failed Try a smaller thickness, a different selection, or another offset type.',
    'The shell cannot be made at this thickness: the offset walls would cross each other or split the body. Try a smaller thickness, a different selection, or another offset type.'],
  ['OCCT shell failed: invalid or split solid Try a smaller thickness, a different selection, or another offset type.',
    'The shell cannot be made at this thickness: the offset walls would cross each other or split the body. Try a smaller thickness, a different selection, or another offset type.'],
  ['OCCT shell failed: Cannot create a shell at this thickness. Try a smaller thickness, a different selection, or another offset type.',
    'Cannot create a shell at this thickness. Try a smaller thickness, a different selection, or another offset type.'],
  ['OCCT shell failed: [object WebAssembly.Exception]', 'The geometry engine could not build this with these values. The body is probably too thin somewhere for this thickness: try a smaller thickness, a different selection, or another offset type.'],
  // Booleans that produce nothing.
  ['OCCT box failed: Join needs the new shape to touch or overlap an existing body.', 'Join needs the new shape to touch or overlap an existing body. Move it so it meets the body, or choose New Body.'],
  ['OCCT box failed: Cut does not remove material from any body.', 'Cut does not remove material from any body. Move the shape into the body, or choose another operation.'],
  ['OCCT box failed: Intersect finds no overlap between the new shape and any body.', 'Intersect finds no overlap between the new shape and any body. Nothing would be left: move the shape so it overlaps the body.'],
  ['OCCT combine failed: Join needs the target and every tool to form one connected solid.', 'Join needs the target and every tool to form one connected solid. Move the tools so each one meets the target, or use Keep Tools.'],
  ['OCCT combine failed: Cut does not remove material from the target.', 'Cut does not remove material from the target. Move the shape into the body, or choose another operation.'],
  ['OCCT combine failed: Standard_Failure: BRep_API: command not done', 'The geometry engine could not build this with these values. The bodies may only touch along a face or an edge: move them so they overlap, or try another operation.'],
  // Extrude.
  ['OCCT extrude failed: The object does not cover the whole profile in the extrusion direction of side 1, so the extrusion cannot end on it.',
    'The object does not cover the whole profile in the extrusion direction of side 1, so the extrusion cannot end on it. Pick a larger object, or extrude by a distance.'],
  ['OCCT extrude failed: Side 1 cannot reach the object: it lies on the other side of the start.', 'Side 1 cannot reach the object: it lies on the other side of the start. Flip the direction, or pick an object beyond the profile.'],
  ['OCCT extrude failed: OCCT cannot taper this profile at this angle.', 'This profile cannot be tapered at this angle. Try a smaller taper angle.'],
  ['OCCT extrude failed: OCCT produced an invalid solid for these options.', 'The result is not a valid solid. Check that the profile is closed and that the distance and taper fit the model, then try other values.'],
  ['OCCT profile-extrude failed: could not build the profile solid (BRep_API: command not done).',
    'The profile could not be made into a solid. Check that the profile is closed and does not cross itself.'],
  ['OCCT revolve failed: could not build the revolve solid (The profile must be a planar face.).', 'The revolve could not be built (the profile must be a planar face). Check the profile and the axis or path, then try other values.'],
  // Primitives and other steps.
  ['OCCT could not produce a valid body at these dimensions.', 'These sizes do not give a valid body: every size must be larger than 0 and not vanishingly small. Try other sizes.'],
  ['OCCT coil failed: OCCT reports the coil as invalid (its turns may touch: increase the pitch or reduce the section).', 'The coil is not a valid solid (its turns may touch: increase the pitch or reduce the section).'],
  ['OCCT hole failed: OCCT reports the hole cutter as invalid.', 'The hole is not a valid solid.'],
  ['OCCT split failed: the kernel could not compute this split.', 'The split could not be computed. Move the splitting tool so it crosses the whole body, or choose another tool.'],
  ['OCCT split failed: the pieces do not add up to the original body.', 'The pieces do not add up to the original body. Move the splitting tool slightly.'],
  ['OCCT offset-face failed: OCCT could not divide the space around the faces.', 'The geometry engine could not divide the space around the faces.'],
  ['OCCT draft failed: OCCT cannot draft these faces together: a neighbouring face cannot be extended to meet them.', 'The geometry engine cannot draft these faces together: a neighbouring face cannot be extended to meet them.'],
  // The worker's prefixes and the kernel's exception classes.
  ['OCCT evaluation failed: Pick a face first.', 'Pick a face first.'],
  ['OCCT evaluation failed: The geometry kernel could not build this (Standard_ConstructionError: gp_Dir() - input vector has zero norm). Try other values.',
    'The geometry engine could not build this with these values. Try other values.'],
  ['OCCT move failed: Standard_ConstructionError: gp_Dir() - input vector has zero norm', 'A size or a direction is zero, so the geometry cannot be built. Check that no value is 0.'],
  ['OCCT measure failed: The selected face no longer exists.', 'The selected face no longer exists.'],
  ['OCCT initialization failed: the engine file could not be downloaded (HTTP 404)', 'The geometry engine could not start (the engine file could not be downloaded (HTTP 404)). Press Ctrl+R to reload the page and try again.'],
  ['OCCT box failed: 5263128', 'The geometry engine could not build this with these values. Check that every size is larger than 0 and, for Join, Cut or Intersect, that the shape meets a body.'],
  // The editor's wording around a step's failure, and texts that are already plain.
  ['Fillet 1: OCCT round failed: The radius is too large for this edge, or it cannot be filleted by OpenCascade. Nothing was changed.',
    'Fillet 1: The radius is too large for this edge: a neighbouring face is too small for it, or the rounds would run into each other. Try a smaller radius. Nothing was changed.'],
  ['Box 2: OCCT box failed: Join needs the new shape to touch or overlap an existing body. Nothing was changed.',
    'Box 2: Join needs the new shape to touch or overlap an existing body. Move it so it meets the body, or choose New Body. Nothing was changed.'],
  ['Pattern 1: Pattern: quantity must be 1–100. Nothing was changed.', 'Pattern 1: Pattern: quantity must be 1–100. Nothing was changed.'],
  ['Select a closed sketch profile in the viewport, then choose Extrude.', 'Select a closed sketch profile in the viewport, then choose Extrude.'],
  ['The geometry engine stopped unexpectedly and is being restarted. The model on screen is unchanged; try again in a moment.', 'The geometry engine stopped unexpectedly and is being restarted. The model on screen is unchanged; try again in a moment.'],
];

test('every raw failure text reads as its plain sentence, with no OCCT prefix', () => {
  for (const [raw, plain] of TABLE) {
    const shown = plainFailure(raw);
    assert.equal(shown, plain, raw);
    assert.doesNotMatch(shown, /OCCT/, raw);
  }
});

test('the open command changes the advice where it matters', () => {
  assert.equal(plainFailure('OCCT evaluation failed: offset failed', { command: 'shell' }), 'The shell cannot be made at this thickness: the offset walls would cross each other or split the body. Try a smaller thickness, a different selection, or another offset type.');
  assert.equal(plainFailure('OCCT evaluation failed: offset failed', { command: 'offset-face' }), 'The offset could not be built: its faces would cross each other or split the body. Try a smaller distance.');
  assert.match(plainFailure('OCCT evaluation failed: 42', { command: 'fillet' }), /try a smaller size, or round fewer edges/);
  assert.match(plainFailure('OCCT evaluation failed: 42', { command: 'extrude' }), /profile is closed/);
  assert.equal(plainFailure('OCCT evaluation failed: 42'), 'The geometry engine could not build this with these values. Try other values.');
});

test('a note that is not the engine\'s stays word for word', () => {
  for (const text of ['Select an axis: a cylindrical face, a circular edge, a straight edge, a construction axis or an origin axis', 'Pattern 1: quantity must be 1–100', 'pick a face']) {
    assert.equal(plainFailure(text), text);
  }
});

test('empty input stays empty, and a repeated text gives the same sentence', () => {
  assert.equal(plainFailure(''), '');
  assert.equal(plainFailure(null), '');
  assert.equal(plainFailure(undefined), '');
  const raw = 'OCCT round failed: chain';
  assert.equal(plainFailure(raw), plainFailure(raw));
});
