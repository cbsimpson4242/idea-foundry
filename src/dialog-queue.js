// One modal question at a time. Every question of the File menu and the project store (a name, Save / Don't Save, a save conflict,
// unsaved work found, a confirmation, an export's options) is asked through `askInTurn`: it is shown only once the question before
// it has closed, each showing has its own answer, and a question that no longer applies when its turn comes (its tab was closed
// meanwhile: `valid()` is false) is not shown and answers `cancelled`. So two saves that meet a conflict at the same time ask one
// after the other, each about its own project, and one click never answers both.
//
// `show()` opens the dialog and resolves when it closes; it must not itself wait for another question.
let tail = Promise.resolve();

export function askInTurn(show, { valid = () => true, cancelled = null } = {}) {
  const turn = tail.then(() => (valid() ? show() : cancelled));
  tail = turn.then(() => {}, () => {});
  return turn;
}
