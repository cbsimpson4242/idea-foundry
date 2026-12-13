// Command flow: what happens when a Solid command is started while another is open (Fusion's behaviour: the open one is
// accepted first), why a command cannot start right now, and the Repeat command. Pure rules only: command-flow-ui.js owns the DOM
// side, reads the sessions and the editor, and asks these functions what to do.

// A ribbon button or menu item stands for one command; the ribbon button, its menu twin and its key all share an id
// ("tool-round", "modify-menu-round" and F are all "fillet"), so starting the command that is already open is recognised.
const PREFIXES = ['create-menu-', 'modify-menu-', 'construct-menu-', 'assemble-menu-', 'insert-menu-', 'tool-', 'create-'];
const ALIASES = { round: 'fillet', pattern: 'pattern-rect', plane: 'offset', 'new-component': 'component', 'as-built-joint': 'as-built', 'move-face': 'move' };

// `id` is the button's id; `analysis` its data-analysis (Inspect menu items have no id of their own).
export function commandIdOf(id = '', { analysis = '' } = {}) {
  if (analysis) return analysis === 'measure' ? 'measure' : `analysis:${analysis}`;
  const text = String(id ?? '');
  for (const prefix of PREFIXES) {
    if (text.startsWith(prefix)) {
      const rest = text.slice(prefix.length);
      return ALIASES[rest] ?? rest;
    }
  }
  return text || null;
}

// The id of the command a running session belongs to, from what command-flow-ui.js knows about it.
export const PATTERN_IDS = { rectangular: 'pattern-rect', circular: 'pattern-circ', path: 'pattern-path' };
export function sessionCommandId(kind, detail = '') {
  if (kind === 'pattern') return PATTERN_IDS[detail] ?? 'pattern-rect';
  if (kind === 'modify' || kind === 'form' || kind === 'create' || kind === 'tool' || kind === 'edit' || kind === 'insert' || kind === 'assemble' || kind === 'round' || kind === 'plane') return detail ? (ALIASES[detail] ?? detail) : kind;
  if (kind === 'face') return 'move';
  if (kind === 'profile-extrude') return 'extrude';
  if (kind === 'analysis') return detail ? `analysis:${detail}` : 'analysis';
  return kind;
}

const NAMES = {
  sketch: 'Sketch', extrude: 'Extrude', revolve: 'Revolve', sweep: 'Sweep', loft: 'Loft', hole: 'Hole', thread: 'Thread', mirror: 'Mirror',
  box: 'Box', cylinder: 'Cylinder', sphere: 'Sphere', torus: 'Torus', coil: 'Coil', pipe: 'Pipe', rib: 'Rib', web: 'Web', 'boundary-fill': 'Boundary Fill',
  'press-pull': 'Press Pull', fillet: 'Fillet', chamfer: 'Chamfer', 'pattern-rect': 'Rectangular Pattern', 'pattern-circ': 'Circular Pattern', 'pattern-path': 'Pattern on Path',
  combine: 'Combine', shell: 'Shell', split: 'Split Body', move: 'Move', align: 'Align', draft: 'Draft', scale: 'Scale', 'offset-face': 'Offset Face',
  'replace-face': 'Replace Face', 'split-face': 'Split Face', 'delete-face': 'Delete Face', remove: 'Remove', appearance: 'Appearance', material: 'Physical Material',
  'manage-materials': 'Manage Physical Materials', component: 'New Component', joint: 'Joint', 'as-built': 'As-built Joint', measure: 'Measure', analysis: 'Inspect',
  offset: 'Offset Plane', canvas: 'Canvas', decal: 'Decal', library: 'Component Library', asset: 'Insert', edit: 'Edit',
};
// "pattern-circ" -> "Circular Pattern"; an unknown id reads as its words ("joint-origin" -> "Joint origin").
export function commandName(id, fallback = '') {
  if (!id) return fallback || 'the command';
  if (NAMES[id]) return NAMES[id];
  if (fallback) return fallback;
  const words = String(id).replace(/^analysis:/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/-/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Ends a reason with exactly one full stop.
const sentence = (text) => { const value = String(text ?? '').trim().replace(/\s+/g, ' '); return !value ? '' : /[.!?…]$/.test(value) ? value : `${value}.`; };
// "Fillet can't be applied: The radius is too large for the edge. Fix it or press Esc."
export function cannotApplyText(name, error) {
  const reason = sentence(error).replace(/\s*Nothing was changed\.$/, '').replace(/\.$/, '');
  return `${name} can't be applied${reason ? `: ${reason}` : ''}. Fix it or press Esc.`;
}

// Why a command cannot start now, in the order the causes matter; '' when nothing generic stands in its way (the command's
// own needs, such as a selected edge, are then the only reason left: `need`).
//   engine: 'ready' | 'loading' | 'restarting' | 'error'; viewportError: the 3D view failed; busy: what is running ('' when idle);
//   sketch: a sketch is open; open: { name, switchable, error } of the open command, or null; need: the command's own requirement.
export function startBlockReason({ engine = 'ready', viewportError = '', busy = '', sketch = false, open = null, need = '' } = {}) {
  if (viewportError) return 'The 3D view is not available';
  if (engine === 'loading') return 'The geometry engine is still loading';
  if (engine === 'restarting') return 'The geometry engine is restarting';
  if (engine !== 'ready') return 'The geometry engine has stopped: restart it first';
  if (busy) return `Wait for ${busy} to finish (Esc stops it)`;
  if (sketch) return 'Finish or cancel the sketch first';
  if (open && !open.switchable) return `Finish or cancel ${open.name} first`;
  if (open?.error) return cannotApplyText(open.name, open.error);
  return need || '';
}

// What starting command `target` does while `open` is open (null when nothing is):
//   'start'  nothing is open: start it as always;
//   'same'   it is the open command: leave everything as it is (the button's own meaning, if any, still applies);
//   'blocked' with `reason`: neither;
//   'cancel' the open command has nothing to commit: cancel it quietly, then start;
//   'accept' accept the open command (as OK does), then start if that succeeded.
// `open`: { id, name, switchable, empty, error }; `busy`, `sketch` as for startBlockReason.
export function switchPlan({ open = null, target = '', busy = '', sketch = false, engine = 'ready' } = {}) {
  if (engine !== 'ready' || busy) return { action: 'blocked', reason: startBlockReason({ engine, busy }) };
  if (sketch) return { action: 'blocked', reason: startBlockReason({ sketch }) };
  if (!open) return { action: 'start' };
  if (open.id && open.id === target) return { action: 'same' };
  if (!open.switchable) return { action: 'blocked', reason: startBlockReason({ open }) };
  if (open.empty) return { action: 'cancel' };
  if (open.error) return { action: 'blocked', reason: cannotApplyText(open.name, open.error) };
  return { action: 'accept' };
}

// The command Repeat starts: the last one the user started (ribbon, menu, key, palette or radial). View, file, selection
// and the Repeat command itself never count; `repeatable` decides. Lasts for the session.
export function createRepeat({ repeatable = () => true } = {}) {
  let last = null;
  return {
    get last() { return last; },
    get label() { return last ? `Repeat ${last.name}` : 'Repeat'; },
    // `entry`: { id, name, key } where key finds the button again (its id, or the menu and label).
    note(entry) {
      if (!entry?.id || !repeatable(entry.id)) return false;
      last = { id: entry.id, name: entry.name || commandName(entry.id), key: entry.key ?? entry.id };
      return true;
    },
    clear() { last = null; },
  };
}
