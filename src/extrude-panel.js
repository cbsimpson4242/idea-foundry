// The Extrude option rows (Fusion's dialog order: Start, Direction, Extent, Distance, Taper Angle, Side 2, Operation) of the one
// Extrude panel, which sketch-profile Extrude and face Extrude share (one instance, made by extrude-ui.js). It builds the rows around the panel's existing Distance row and
// Operation select, keeps their text state (extrude-options.js `optionTexts`), and owns the three object pick fields (start
// object, side 1 object, side 2 object). It never touches the editor: the owner previews on `change` and routes a canvas pick
// to `pick` while `picking` names a field. Ids are `${prefix}-start`, `${prefix}-direction`, ... so tests can drive them.
import {
  DIRECTION_LABELS, DIRECTIONS, EXTENT_LABELS, EXTENT_TYPES, MEASUREMENT_LABELS, MEASUREMENTS, START_LABELS, START_TYPES, THIN_LOCATIONS, THIN_LOCATION_LABELS,
  bodyObject, faceObject, objectLabel, optionTexts, optionsFromTexts, planeObject,
} from './extrude-options.js';

const FIELDS = { startObject: 'start object', object: 'object', object2: 'side 2 object' };

export function createExtrudeOptions({ prefix, panel, distanceRow, format = String, change = () => {}, pickingChanged = () => {} }) {
  const make = (tag, attrs = {}, text = '') => {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
    if (text) element.textContent = text;
    return element;
  };
  const id = (name) => `${prefix}-${name}`;
  const controls = {};
  const rows = {};
  // One row in the panel's chip-and-field style: a label and its control (a select, a number field or an object chip).
  function row(name, label, control, unit = '') {
    const element = make('div', { class: 'panel-row', 'data-extrude-row': name });
    const text = make('span', { class: 'row-label' }, label);
    if (control.tagName === 'INPUT') {
      const field = make('span', { class: 'field' });
      field.append(control);
      if (unit) field.append(make('span', { class: 'unit' }, unit));
      element.append(text, field);
    } else element.append(text, control);
    rows[name] = element;
    return element;
  }
  const select = (name, values, labels, aria) => {
    const element = make('select', { id: id(name), 'aria-label': aria });
    for (const value of values) element.append(make('option', { value }, labels[value]));
    controls[name] = element;
    return element;
  };
  // `unit` tells the shared expression field what the value measures (its fx indication).
  const number = (name, aria, unit = 'mm') => {
    const element = make('input', { id: id(name), 'aria-label': aria, type: 'text', inputmode: 'decimal', 'data-unit': unit });
    controls[name] = element;
    return element;
  };
  // An object chip: click to (re)pick on the canvas; "Body" widens a picked face to its whole body (To Object only).
  const chip = (name, aria, withBody) => {
    const wrap = make('span', { class: 'extrude-object' });
    const button = make('button', { id: id(name), type: 'button', 'aria-label': aria, 'data-active': 'false' }, 'Select');
    controls[name] = button;
    wrap.append(button);
    if (withBody) {
      const body = make('label', { class: 'extrude-object-body', title: 'Use the whole body of the picked face' });
      const box = make('input', { id: id(`${name}-body`), type: 'checkbox', 'aria-label': `${aria}: whole body` });
      controls[`${name}Body`] = box;
      body.append(box, ' Body');
      wrap.append(body);
    }
    return wrap;
  };

  const ext = (name) => select(name, EXTENT_TYPES, EXTENT_LABELS, name === 'extent' ? 'Extent type' : 'Side 2 extent type');
  const before = [
    row('start', 'Start', select('start', START_TYPES, START_LABELS, 'Extrude start')),
    row('offset', 'Offset', number('offset', 'Start offset'), 'mm'),
    row('start-object', 'Start object', chip('start-object', 'Start object', false)),
    row('direction', 'Direction', select('direction', DIRECTIONS, DIRECTION_LABELS, 'Extrude direction')),
    row('measurement', 'Measurement', select('measurement', MEASUREMENTS, MEASUREMENT_LABELS, 'Symmetric measurement')),
    row('extent', 'Extent', ext('extent')),
    row('object', 'Object', chip('object', 'To object', true)),
  ];
  const flip = make('input', { id: id('flip'), type: 'checkbox', 'aria-label': 'Flip All direction' });
  controls.flip = flip;
  before.push(row('flip', 'Flip', flip));
  const side2Title = make('div', { class: 'extrude-side-title', 'data-extrude-row': 'side2' }, 'Side 2');
  rows.side2 = side2Title;
  const after = [
    row('taper', 'Taper angle', number('taper', 'Taper angle', 'deg'), '°'),
    side2Title,
    row('extent2', 'Extent', ext('extent2')),
    row('object2', 'Object', chip('object2', 'Side 2 object', true)),
    row('distance2', 'Distance', number('distance2', 'Side 2 distance'), 'mm'),
    row('taper2', 'Taper angle', number('taper2', 'Side 2 taper angle', 'deg'), '°'),
  ];
  // Thin Extrude: a wall along the profile's boundary instead of the filled profile.
  const thin = make('input', { id: id('thin'), type: 'checkbox', 'aria-label': 'Thin extrude' });
  controls.thin = thin;
  after.push(
    row('thin', 'Thin extrude', thin),
    row('thickness', 'Wall thickness', number('thickness', 'Wall thickness'), 'mm'),
    row('location', 'Wall location', select('location', THIN_LOCATIONS, THIN_LOCATION_LABELS, 'Wall location')),
  );
  distanceRow.before(...before);
  distanceRow.after(...after);
  // The owner's Operation row already follows its Distance row, so it stays last, as in Fusion.
  distanceRow.dataset.extrudeRow = 'distance';

  let texts = optionTexts({ distance: 10 }, format);
  let picking = null;
  // The last face picked per field, so unticking Body returns to it.
  const faces = {};
  const notice = { text: '' };
  const field = { startObject: 'start-object', object: 'object', object2: 'object2' };

  const setPicking = (next) => { if (picking === next) return; picking = next; pickingChanged(picking); };
  for (const name of ['start', 'direction', 'measurement', 'extent', 'extent2', 'location']) {
    controls[name].addEventListener('change', () => {
      const previous = texts[name];
      texts[name] = controls[name].value;
      // Choosing From Object / To Object goes straight to picking it, as Fusion does.
      if (name === 'start' && texts.start === 'object' && !texts.startObject) setPicking('startObject');
      else if (name === 'extent' && texts.extent === 'object' && !texts.object) setPicking('object');
      else if (name === 'extent2' && texts.extent2 === 'object' && !texts.object2) setPicking('object2');
      else if (picking && !wants(picking)) setPicking(null);
      change(name, previous);
    });
  }
  for (const name of ['offset', 'taper', 'distance2', 'taper2', 'thickness']) controls[name].addEventListener('input', () => { texts[name] = controls[name].value; change(name); });
  flip.addEventListener('change', () => { texts.flip = flip.checked; change('flip'); });
  thin.addEventListener('change', () => { texts.thin = thin.checked; change('thin'); });
  for (const [key, name] of Object.entries(field)) {
    controls[name].addEventListener('click', () => { setPicking(picking === key ? null : key); notice.text = ''; change('picking'); });
    const box = controls[`${name}Body`];
    box?.addEventListener('change', () => {
      const current = texts[key];
      if (box.checked && current?.kind === 'face') { faces[key] = current; texts[key] = bodyObject(current.body); }
      else if (!box.checked && current?.kind === 'body') texts[key] = faces[key] ?? null;
      change(key);
    });
  }
  // Whether a pick field is in use with the current choices.
  const wants = (key) => key === 'startObject' ? texts.start === 'object' : key === 'object' ? texts.extent === 'object' && texts.direction !== 'symmetric' : texts.direction === 'two' && texts.extent2 === 'object';

  return {
    get texts() { return texts; },
    get picking() { return picking; },
    get notice() { return notice.text; },
    // A refusal the owner says in this panel's line (an Objects pick the model before the step does not have); '' clears it.
    say(text) { notice.text = String(text ?? ''); },
    load(feature) { texts = optionTexts(feature, format); picking = null; notice.text = ''; for (const key of Object.keys(faces)) delete faces[key]; },
    // The option fields for the feature, from what the panel shows.
    // `read(path, text, unit)`: the owner's expression reader (expression-field.js), so the option fields take expressions too.
    fields(read) { return optionsFromTexts(texts, read); },
    setText(name, value) { texts[name] = value; },
    stopPicking() { setPicking(null); },
    // A canvas pick for the active field: { kind: 'plane', ref } (origin / construction plane) or { kind: 'face', face } (a face
    // record of the model before this extrude). Returns false (with a notice) when the field cannot take it.
    pick(found) {
      const key = picking;
      if (!key || !found) return false;
      let object;
      try {
        if (found.kind === 'plane') object = planeObject(found.ref);
        else {
          object = faceObject(found.face);
          if (key === 'startObject' && !found.face.plane) throw new Error('From Object needs a plane or a flat face: a curved face cannot start an extrusion.');
        }
      } catch (cause) { notice.text = cause instanceof Error ? cause.message : String(cause); change('notice'); return false; }
      notice.text = '';
      texts[key] = object;
      if (object.kind === 'face') faces[key] = object;
      setPicking(null);
      change(key);
      return true;
    },
    // Shows the texts: which rows apply, the chips' labels and what is disabled.
    // `thinLocked`: open sketch curves can only be extruded thin, so the box stays ticked.
    render({ disabled = false, thinLocked = false } = {}) {
      const t = texts;
      for (const name of ['start', 'direction', 'measurement', 'extent', 'extent2', 'location']) { if (controls[name].value !== t[name]) controls[name].value = t[name]; controls[name].disabled = disabled; }
      thin.checked = t.thin; thin.disabled = disabled || thinLocked;
      rows.thickness.hidden = !t.thin; rows.location.hidden = !t.thin;
      for (const name of ['offset', 'taper', 'distance2', 'taper2', 'thickness']) {
        const input = controls[name];
        if (input.value !== t[name] && !(document.activeElement === input && input.value !== '' && input.value.trim() === String(t[name]).trim()) && !(document.activeElement === input && input.value !== '' && Number(input.value) === Number(t[name]))) input.value = t[name];
        input.disabled = disabled;
      }
      flip.checked = t.flip; flip.disabled = disabled;
      const two = t.direction === 'two', symmetric = t.direction === 'symmetric';
      rows.offset.hidden = t.start !== 'offset';
      rows['start-object'].hidden = t.start !== 'object';
      rows.measurement.hidden = !symmetric;
      // Symmetric extrudes by Distance or All (an object cannot be met on both sides at once).
      controls.extent.querySelector('option[value="object"]').disabled = symmetric;
      rows.object.hidden = t.extent !== 'object' || symmetric;
      rows.flip.hidden = !(t.extent === 'all' && t.direction === 'one');
      distanceRow.hidden = t.extent !== 'distance';
      for (const name of ['side2', 'extent2', 'distance2', 'taper2']) rows[name].hidden = !two;
      rows.object2.hidden = !two || t.extent2 !== 'object';
      if (two) rows.distance2.hidden = t.extent2 !== 'distance';
      for (const [key, name] of Object.entries(field)) {
        const button = controls[name];
        button.textContent = picking === key ? 'Pick on canvas…' : objectLabel(t[key]);
        button.dataset.active = String(picking === key);
        button.setAttribute('aria-pressed', String(picking === key));
        button.title = picking === key ? `Click a plane or face for the ${FIELDS[key]}` : `Change the ${FIELDS[key]}`;
        button.disabled = disabled;
        const box = controls[`${name}Body`];
        if (box) { box.checked = t[key]?.kind === 'body'; box.disabled = disabled || !(t[key]?.kind === 'face' || t[key]?.kind === 'body'); }
      }
      panel.dataset.extrudeOptions = JSON.stringify({ ...t, picking });
    },
  };
}
