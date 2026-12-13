// Edits picked on an instance in the app (instance-edit.js; docs/INSTANCES.md, A2): the mapper the Fillet, Chamfer, Shell, Thread
// and face edit commands pass their picks through, and the warning their panels show before OK, "Edits all 3 instances of
// Bracket", whenever the step being made changes a definition that has instances (picked on an instance or on the definition).
import { assemblyOf, ownerOf, ROOT } from './component-model.js';
import { editor } from './app-state.js';
import { instanceEditWarning, instanceEdits } from './instance-edit.js';

// The name shown for a body: its component's, else the body id.
export function bodyLabel(body) {
  const owner = ownerOf(assemblyOf(editor.state.metadata), body);
  return owner && owner.id !== ROOT ? owner.name : body;
}
// The mapper for picks made on `mesh` (a session's input mesh).
export const placementEdits = (mesh) => instanceEdits(mesh, bodyLabel);

// `panels`: [{ panel (element), bodies (the bodies the step changes), meshes (the models to read instances from) }]. The warning is
// a status line under the panel's header, kept while the text is the same.
export function renderInstanceEditWarnings(panels) {
  for (const { panel, bodies, meshes } of panels) {
    if (!panel) continue;
    const text = panel.hidden ? '' : instanceEditWarning(bodies ?? [], meshes ?? [], bodyLabel);
    let line = panel.querySelector(':scope > .instance-edit-warning');
    if (!text) { if (line) line.remove(); continue; }
    if (!line) {
      line = document.createElement('p');
      line.className = 'instance-edit-warning';
      line.setAttribute('role', 'status');
      const header = panel.querySelector(':scope > header');
      if (header) header.after(line); else panel.prepend(line);
    }
    if (line.textContent !== text) line.textContent = text;
  }
}
