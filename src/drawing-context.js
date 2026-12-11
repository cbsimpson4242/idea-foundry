// What the Drawing workspace needs to know about the model (docs/DRAWINGS.md): the bodies it can draw, the ones that are shown,
// the components, and the material for the title block. Read from the accepted editor state; no DOM.
import { assemblyOf } from './component-model.js';
import { componentBodies, componentForBody, visibleBodyIds } from './components.js';
import { bodyMaterial, materialsOf } from './materials.js';

// `bodyName(state, id)` is the Browser's name of a body.
export function drawingContext(state, { bodyName = (_, id) => id } = {}) {
  const ids = (state.mesh?.bodies ?? []).map(({ id }) => id);
  const assembly = assemblyOf(state.metadata);
  const components = assembly.components.filter((component) => component.parent !== null).map(({ id, name }) => ({ id, name }));
  const materials = materialsOf(state.metadata);
  const byId = new Map(assembly.components.map((component) => [component.id, component]));
  const ownerChain = (body) => {
    const chain = [];
    for (let component = componentForBody(assembly, body); component; component = byId.get(component.parent)) chain.push(component.id);
    return chain;
  };
  return {
    bodies: ids.map((id) => ({ id, name: bodyName(state, id) })),
    visible: visibleBodyIds(assembly, ids),
    components,
    // The bodies of a component and its sub-components; [] once the component is gone.
    componentBodies: (id) => { try { return componentBodies(assembly, id, ids); } catch { return []; } },
    // The Physical Material of the drawn bodies: its name when they share one, 'Various' when they differ, '' when none is set.
    material(bodies) {
      const names = new Set(bodies.map((id) => bodyMaterial(materials, id, ownerChain)?.material?.name ?? ''));
      if (!names.size || (names.size === 1 && names.has(''))) return '';
      return names.size === 1 ? [...names][0] : 'Various';
    },
  };
}
