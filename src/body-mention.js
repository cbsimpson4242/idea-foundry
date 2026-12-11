// How a kernel failure names a body. The kernel only knows the bodies of the step it runs, in that step's order, while the Browser
// numbers the bodies of the model on screen (`Body<n>` by position in its mesh), and a step that is re-run (an edit of an earlier
// step, a parameter change) sees a different list. So the kernel writes a mention of the body's id (`bodyMention`), and the editor
// writes the name the Browser shows in its place (`nameBodies`) when it hands the failure to the views. Pure.
const MENTION = /\{body:([^{}\s]+)\}/g;

export const bodyMention = (id) => `{body:${id}}`;

// `text` with every mention replaced by the Browser's name of that body among `bodies` (the mesh's bodies, in Browser order). A
// body the Browser does not list (a later step joined or removed it) is named by the step that made it, `stepOf(id)` (its name, or
// ''). Text without mentions comes back as it is.
export function nameBodies(text, bodies = [], stepOf = () => '') {
  if (typeof text !== 'string' || !text.includes('{body:')) return text;
  return text.replace(MENTION, (_, id) => {
    const index = (bodies ?? []).findIndex((body) => body.id === id);
    if (index >= 0) return `Body${index + 1}`;
    const step = stepOf(id);
    return step ? `the body made by ${step}` : 'a body the Browser does not list';
  });
}
