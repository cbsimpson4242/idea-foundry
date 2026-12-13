// Live state shared by main.js and the modules split out of it: the parts of the app created at start-up and the values
// several of them read. An importer reads the exported binding directly (an ES module binding is live, so it always sees the
// current value, never a copy) and changes it only through the setter next to it, so every value has this one owner.

export let solidAnalysisUI;
export function setSolidAnalysisUI(value) { solidAnalysisUI = value; }
