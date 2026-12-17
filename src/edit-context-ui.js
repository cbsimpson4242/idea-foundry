// Draws the edit context (edit-context.js) into #edit-context on the canvas: "Editing Bracket · Step 12 · Extrude 3". render()
// calls it on every render; the element is only written when its text changes.
import { editContext } from './edit-context.js';

export function renderEditContext(state, element) {
  if (!element) return;
  const context = editContext(state);
  const name = context ? context.title : '';
  const detail = context ? context.detail : '';
  element.hidden = !context;
  element.dataset.step = context?.id ?? '';
  element.dataset.custom = String(Boolean(context?.customName));
  const [title, info] = element.children;
  if (title && title.textContent !== name) title.textContent = name;
  if (info && info.textContent !== detail) info.textContent = detail;
}
