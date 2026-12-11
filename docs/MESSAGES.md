# Messages: where each one shows

Every message the app gives has one place, and one text. This document records how messages reached the user before
(the audit), the rules that now decide the place (Autodesk Fusion is the reference), and how the code applies them.
The rules live in one small module, `src/messages.js`; `tests/messages.test.js` tests them in Node and
`tests/feedback-browser.js` (`exerciseMessagePlaces`) and `tests/command-flow-browser.js` check them in the browser.

## Audit: how messages reached the user

Before this change. "Where it shows" lists every place the same message appeared at once.

| Source | Where it shows | When it clears |
| --- | --- | --- |
| Editor error (`state.error`, a preview or commit the kernel refused: a Fillet too large, a Shell that fails, a Join that meets nothing), `src/main.js` `render()` | The status line (red, with "!"), the open command's panel line, **and** `#dimension-error`, a strip across the bottom of the canvas. Three copies, the strip even with no command open | When the editor clears it: the next preview, a commit, Cancel, Undo |
| The open command's own notice (`session.notice`: "Select at least one face to move.", "Only flat faces can be extruded.", "1 face no longer matches…"), `main.js`, `*-ui.js` | The panel line; Extrude with nothing picked also in the status line (`extrudeEmptyStatus` repeated it) | When the session clears it (input changes, a new pick) or the command ends |
| Panel lines: `#box-error`, `#round-error`, `#extrude-error`, `#shell-note`, `#combine-note`, `#move-note`, `#plane-error` (`main.js`); `#split-note`, `#modify-note`, `#form-note`, `#create-note`, `#align-note`, `#assemble-note`, `#pattern-note`, `#sketch-error`, `#sketch-repeat-note` (their `*-ui.js`), all through `failure-view.js` `showFailure`; `#insert-note` and `#thread-note` written directly | The panel, below the last field (not next to the field it concerns); OK enabled with no explanation | With the command's notice or the editor error |
| Blocked start (`command-flow.js` `startBlockReason`, `switchPlan`; `main.js` `sayBlocked`): "Needs a body with edges", "Fillet can't be applied: … Fix it or press Esc." | The status line **and** the open panel's note line (which it took over), plus the button's tooltip and `data-reason` | The next click, key or typing; or when the open command or the engine changes |
| Sticky module error (`main.js` `stickyError`): an error a module wrote into the status line itself | The status line, kept through redraws (`data-error-stale`) | The next click, key or typing, or the model moving on |
| Sketch (`sketch-ui.js` refresh): its error, hint or prompt | Its error in `#sketch-error` / `#extrude-error` **and** written into the status line | The next sketch action |
| Geometry engine stopped or could not start (`kernelError`), updated page (`updatedText`), 3D view unavailable (`viewportError`) | The status line only (Restart beside it) | When the engine is ready again |
| File and store failures (`project-ui.js`, `store-ui.js`, `recovery-ui.js`, `parts-ui.js` `notify(text, true)`: "Could not save the project: …", "Could not open …") | The status line only (`projectError`) | The next File or store message, or switching documents |
| File and store outcomes (`notify(text)`, `notify(text, 'note')`: "Saved …", "Opened …", "Save cancelled.") | The status line | The next message |
| Steps that failed to rebuild on open or recovery ("· 2 steps could not be rebuilt and are marked in the timeline", `project-ui.js`, `store-ui.js`, `recovery-ui.js`) | The status line, appended to "Opened …"; the timeline marker | The next status message |
| Steps that failed after an upstream edit (`featureStates[i].status === 'error'`) | The timeline marker only, its tooltip and screen-reader label with the kernel's raw text ("OCCT round failed: …"); the Parameters panel row, raw text | A rebuild in which the step succeeds |
| Unexpected error (`window` `error`, `unhandledrejection`, `main.js` `showUnexpected`) | The status line | Switching documents, Restart |
| Progress (`evaluation-progress.js`, `pendingText`), stopped operation ("Stopped Undo. Nothing was changed."), engine restarted, single-thread note | The status line | The operation ends; the next message |
| Tool prompts, selection counts, the model summary (`render()` status chain, `#prompt`, `#select-count`) | The status line; `#prompt` at the pointer | Continuously |
| Store notices (`store-ui.js` `#store-notice`), part notices (`parts-ui.js` `#parts-notice`), the recovery offer bar (`recovery-ui.js` `#doc-banner`), sketch profile notices (`#sketch-profile-notices`) | On the canvas, with their actions | When acted on, dismissed or answered |
| Dialogs (`dialog-queue.js` `askInTurn`): project name, Save / Don't Save, export options and checks, store conflict, unsaved work found, store unreachable, computer name; timeline Delete / Rename / discard; sketch discard; `recovery-ui.js` `confirm` | A modal dialog, one at a time | When answered |
| Toasts | None exist | — |

So one failure could show three times (status line, panel, canvas strip), the status line and the panel could word
the same blocked start differently, a step that broke after an upstream edit showed nowhere but the timeline (in the
kernel's raw words), and a failed save or open lived only in the status line, which a narrow window hides.

## Rules

1. **Input problems are the panel's.** A problem with the open command's input (a size that does not fit, a missing
   selection, a refused operation) shows in that command's panel and nowhere else: not in the status line, not on the
   canvas. Where the text tells which field it concerns (Fillet sizes, Shell thicknesses, Extrude distance and taper:
   `fieldOf`), the line moves to just below that field's row and the field is marked `aria-invalid` and described by
   it. OK stays as the command has it (it applies or is refused, as before) and is described by the message, so it
   says why it cannot apply. The message clears as soon as the input changes or the preview succeeds, and with the
   command (OK, Cancel, Esc).
2. **Rebuild failures are the timeline's and one canvas notice's.** A step that fails when the timeline is rebuilt
   (after an upstream edit, on open, after Undo/Redo or a parameter change) shows on its timeline step (the error
   marker, the message on hover and in Edit Feature) and in one canvas notice that names the step and offers
   **Edit <step>**, the repair. It is not in the status line as well. The notice waits while a command is open (the
   panel is where the user looks, and Edit Feature then says it itself); **Dismiss** hides it while the failure is
   the same; a successful rebuild or an Undo that removes the failure clears it.
3. **The canvas notice is also for failures no panel owns**: a failed save, open or export, the geometry engine or
   the 3D view stopping, an unexpected error, an operation outside any command that was refused (a timeline action,
   a parameter change). One notice at a time, the most important first (view, engine, file, unexpected, editor,
   failed steps); a dismissed one gives way to the next. It clears when its cause does (the next file operation that
   works, the engine back, the editor's error cleared) or with Dismiss.
4. **The status line is information.** What a tool expects next, progress, a finished save, a count, the model
   summary, a blocked start when no panel is open (it ends with the next action and is also in the button's
   tooltip). An error never shows there; `#status[data-state="error"]` remains as the app's state for tests and
   says a failure shows somewhere (in a panel or the notice).
5. **A dialog is a decision.** Unsaved changes, a save conflict, export options, a destructive confirmation. A plain
   error is never a dialog. (The audit found none that was.)
6. **One text per failure.** Every place takes the sentence from `messageText` (which uses `kernel-failure.js`
   `plainFailure`); a failed step's message (`stepErrorText`) is the same sentence in the timeline tooltip, the
   Parameters panel, Edit Feature's panel and the notice. The raw text stays in `data-raw-error` and the tooltip.
7. **No stale messages.** Ending or cancelling a command, Undo and a successful rebuild clear what they resolve:
   panel lines follow their command's state, the notice is decided afresh from the state on every render.
8. **Announced once.** The place that shows a message carries the live region: the panel line (`role="alert"` or
   `role="status"` as the panel has it) or the notice (`role="alert"`). The status line is `role="status"` and never
   repeats an error, so a screen reader hears it once.

Fusion is the reference: it shows command input errors in the command dialog beside the input, rebuild errors as
warning/error markers on the timeline with the message on hover and in the feature's dialog, and keeps its status
bar for prompts.

## The code

- `src/messages.js`: `messageText`, `stepErrorText`, `stepFailureText` (the one source of wording), `fieldOf`,
  `failedSteps`, `routeMessages` (pure: given the open command, the editor's error, the blocked reason, the app's
  failures and the failed steps, it returns the panel line, the notice and the status text, never the same text
  twice), `showPanelMessage` (every command panel's message line; `failure-view.js` re-exports it under its old
  name) and `createCanvasNotice` (`#canvas-notice`, with Edit and Dismiss; it sits above the store's and the linked parts' bars
  while one of them shows, so it never covers their buttons).
- The store's and the linked parts' bars (`#store-notice`, `#parts-notice`) stay: they report an operation's result with its
  action (Get Latest's Undo, Open Part, a newer save to open, a deleted project). What such a bar says is said there only:
  `parts-ui.js` and `store-ui.js` no longer also send it to the status line or the canvas notice (before, a failed Get Latest
  or a project deleted on another computer was in the status line as well, in other words). When Get Latest breaks steps, its
  bar says why and offers Undo, and the canvas notice names the step and offers Edit: two actions for two choices, stacked.
- `src/main.js` `render()`: computes the status line's information text, asks `routeMessages` where everything
  goes after the panels have drawn themselves (`panelShowsError` checks that a visible panel line already shows the
  editor's error; if none does, it goes to the notice, so an error is never shown nowhere), and shows the notice.
  `messageField` maps Fillet, Shell and Extrude failures to their inputs.
- `src/timeline-view.js` gives each failed step its `message` (`stepErrorText`), used by the tooltip and the
  screen-reader label (`timeline-ui.js`); `parameters-ui.js` shows the same text.

## After

| Source | Where it shows | When it clears |
| --- | --- | --- |
| Editor error with a command open | That command's panel line, under the field it concerns where one can be told | Input changes, the preview succeeds, the command ends |
| Editor error with no command open, or one no visible panel shows | The canvas notice | The editor clears it, or Dismiss |
| The open command's own notice | Its panel line only (Extrude's status line now only says what it expects) | As before |
| Blocked start | The open panel's line if a command is open, else the status line; the button's tooltip | The next action |
| Sketch error | `#sketch-error` / `#extrude-error` only | The next sketch action |
| Engine, 3D view, updated page, unexpected error | The canvas notice (Restart stays in the status bar) | Engine ready, Restart, switching documents, Dismiss |
| File and store failures | The canvas notice | The next File or store message, switching documents, Dismiss |
| A save the user stopped ("Save of … stopped · nothing was saved") | The status line, as information (Save as Part already said it so) | The next message |
| Failed steps (open, recovery, upstream edit, Undo/Redo) | The timeline step (marker, tooltip, label in the shared wording) and one canvas notice with Edit and Dismiss | A rebuild without the failure; Dismiss until it changes |
| Information and progress | The status line | As before |
| Store and part notices, recovery bar, dialogs | As before (they carry decisions and actions, not plain errors); what a bar says is no longer repeated in the status line or the notice | As before |
