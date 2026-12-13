# Messages: where each one shows

Every message the app gives has one place, and one text. This document records how messages reached the user before
(the audit), the rules that now decide the place (Autodesk Fusion is the reference), and how the code applies them.
The rules live in one small module, `src/messages.js`; `tests/messages.test.js` tests them in Node and
`tests/feedback-browser.js` (`exerciseMessagePlaces`), `tests/command-flow-browser.js` (`exerciseBlockedPanels`: a
blocked reason with every command panel open), `tests/sketch-messages-browser.js` and `tests/drawing-messages-browser.js` (the
Drawing workspace) check them in the browser.

## Audit: how messages reached the user

Before this change. "Where it shows" lists every place the same message appeared at once.

| Source | Where it shows | When it clears |
| --- | --- | --- |
| Editor error (`state.error`, a preview or commit the kernel refused: a Fillet too large, a Shell that fails, a Join that meets nothing), `src/render.js` `render()` | The status line (red, with "!"), the open command's panel line, **and** `#dimension-error`, a strip across the bottom of the canvas. Three copies, the strip even with no command open | When the editor clears it: the next preview, a commit, Cancel, Undo |
| The open command's own notice (`session.notice`: "Select at least one face to move.", "Only flat faces can be extruded.", "1 face no longer matches…"), `*-ui.js` | The panel line; Extrude with nothing picked also in the status line (`extrudeEmptyStatus` repeated it) | When the session clears it (input changes, a new pick) or the command ends |
| Panel lines: `#box-error`, `#round-error`, `#extrude-error`, `#shell-note`, `#combine-note`, `#move-note`, `#plane-error` (`render.js` and the command's own `*-ui.js`); `#split-note`, `#modify-note`, `#form-note`, `#create-note`, `#align-note`, `#assemble-note`, `#pattern-note`, `#sketch-error`, `#sketch-repeat-note` (their `*-ui.js`), all through `failure-view.js` `showFailure`; `#insert-note` and `#thread-note` written directly | The panel, below the last field (not next to the field it concerns); OK enabled with no explanation | With the command's notice or the editor error |
| Blocked start (`command-flow.js` `startBlockReason`, `switchPlan`; `command-flow-ui.js` `sayBlocked`): "Needs a body with edges", "Fillet can't be applied: … Fix it or press Esc." | The status line **and** the open panel's note line (which it took over), plus the button's tooltip and `data-reason` | The next click, key or typing; or when the open command or the engine changes |
| Refusals of a command's start outside any panel (`round-ui.js` `startRound`: "Fillet · this selection includes an edge that cannot be rounded", "… select edges of one body at a time"; `startMove`: the picked selection's problem; hiding or showing bodies refused) and module failures (`assemble-ui.js` grounding and joint drags, `asset-ui.js` STL import and fastener placement, `insert-ui.js`, `library-ui.js`, `component-ui.js`: their `notify(text)`) | The status line only, as if they were information, and overwritten by the next prompt | The next status message |
| An Extrude's Objects pick refused (`extrude-ui.js` `toggleExtrudeObject`: "That body is not in the model before this Extrude.") | Nowhere: written into the status line while the Extrude's own prompt replaces it on the same render | — |
| Fillet input notes outside the panel (`round-ui.js`: "Chamfer angle · set a distance first", "… pick edges of the same body") | The status line, while the Fillet panel was open | The next status message |
| The timeline's live detail line (`timeline-ui.js` `#timeline-detail`, `role="status"`) | Announced the selected step's title with its whole error, a second announcement of a failure the notice or panel already gives | The selection changes |
| Sticky module error (`main.js` `stickyError`): an error a module wrote into the status line itself | The status line, kept through redraws (`data-error-stale`) | The next click, key or typing, or the model moving on |
| Sketch (`sketch-ui.js` refresh): its error, hint or prompt | Its error in `#sketch-error` / `#extrude-error` **and** written into the status line | The next sketch action |
| Geometry engine stopped or could not start (`kernelError`), updated page (`updatedText`), 3D view unavailable (`viewportError`) | The status line only (Restart beside it) | When the engine is ready again |
| File and store failures (`project-ui.js`, `store-ui.js`, `recovery-ui.js`, `parts-ui.js` `notify(text, true)`: "Could not save the project: …", "Could not open …") | The status line only (`projectError`) | The next File or store message, or switching documents |
| File and store outcomes (`notify(text)`, `notify(text, 'note')`: "Saved …", "Opened …", "Save cancelled.") | The status line | The next message |
| Steps that failed to rebuild on open or recovery ("· 2 steps could not be rebuilt and are marked in the timeline", `project-ui.js`, `store-ui.js`, `recovery-ui.js`) | The status line, appended to "Opened …"; the timeline marker | The next status message |
| Steps that failed after an upstream edit (`featureStates[i].status === 'error'`) | The timeline marker only, its tooltip and screen-reader label with the kernel's raw text ("OCCT round failed: …"); the Parameters panel row, raw text | A rebuild in which the step succeeds |
| Unexpected error (`window` `error`, `unhandledrejection`, `message-routing.js` `showUnexpected`) | The status line | Switching documents, Restart |
| Progress (`evaluation-progress.js`, `pendingText`), stopped operation ("Stopped Undo. Nothing was changed."), engine restarted, single-thread note | The status line | The operation ends; the next message |
| Tool prompts, selection counts, the model summary (`render()` status chain, `#prompt`, `#select-count`) | The status line; `#prompt` at the pointer | Continuously |
| Store notices (`store-ui.js` `#store-notice`), part notices (`parts-ui.js` `#parts-notice`), the recovery offer bar (`recovery-ui.js` `#doc-banner`), sketch profile notices (`#sketch-profile-notices`) | On the canvas, with their actions | When acted on, dismissed or answered |
| Dialogs (`dialog-queue.js` `askInTurn`): project name, Save / Don't Save, export options and checks, store conflict, unsaved work found, store unreachable, computer name; timeline Delete / Rename / discard; sketch discard; `recovery-ui.js` `confirm` | A modal dialog, one at a time | When answered |
| Toasts | None exist | — |
| Drawing workspace (stage 1, `drawing-ui.js`, audited when it was merged): one `message` for everything it said: a refused sheet edit or panel change ("A view needs at least one body.", "The current model orientation is not known.", the editor's error copied), a command that cannot run now ("Select one view first."), an export that wrote nothing ("Export failed: …", "…: a view is not up to date; nothing was exported."), a panel cancelled because its sheet went away; also the failed views' count and the notes of the sheet and its views ("Broken Extrude failed and is not shown.", "Not in the model any more: f9") repeated in words | The status line only, in place of the workspace's prompt; a refused sheet edit by the editor also in the canvas notice (which the sheet covered); a failed view's message also on the sheet under the view; the canvas notice of a failed step hidden under the sheet | The next drawing message or a press on the sheet |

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
   panel is where the user looks, and Edit Feature then says it itself); a successful rebuild or an Undo that removes
   the failure clears it. The timeline's live detail line says only that the selected step failed ("Round 1 — Fillet
   — Error"), so the failure's words are announced once, by the notice or the panel.
3. **The canvas notice is also for failures no panel owns**: a failed save, open or export, the geometry engine or
   the 3D view stopping, an unexpected error, an operation outside any command that was refused (a timeline action;
   a parameter change whose result arrives after the Parameters panel was closed, which the panel can no longer
   show). One notice at a time, the most important first (view, engine, file, unexpected, refused, the open drawing
   sheet's failed views or, with none failed, its dimensions and notes whose geometry is gone, editor, failed steps); a dismissed one gives way to the next. It clears when its cause does (the next file operation that works,
   the engine back, the editor's error cleared) or with Dismiss. A refusal that no panel can show (Fillet on an edge
   that cannot be rounded, Move on a selection it cannot take, a joint drag on a grounded component) is a notice too.
   It stays until the user does something next: a pointer press or a key, or a command opening or closing. Looking
   is not acting, so these leave it: a middle-button press (orbit, pan), a press on the view cube or the navigation
   bar, the wheel, a modifier key alone, Tab and Shift+Tab (how a keyboard user reaches Dismiss), and presses and
   keys inside the notice itself. An interaction that ends by itself (a joint drag, on release) does not count as a
   command closing, so a refusal raised inside it outlives it.
   A file failure (save, open, export, recovery, the store, linked parts) belongs to the document it is about: each
   document keeps its own (one entry per document, by its id), so a failure in one tab never replaces another tab's.
   It shows over its own tab, plainly. When it happens while another tab is shown, the notice says it there too, named
   ("In "Gamma": Could not save the project: …"), until the next tab switch; if that tab is showing a failure of its
   own, that comes first and the other document's is said once after it (after its Dismiss), named; one not yet said
   by the switch is said over the next tab shown. A tab switched to, or a new tab, never inherits another document's
   failure. **Dismiss on another document's named failure** ends only that announcement: the document keeps its own
   entry, which still shows plainly over its own tab (where Dismiss removes it) and lasts as below. Switching tabs, an edit or an Undo does not clear it from its own document. A failed save lasts until a save of that
   document works (also one the store confirms later, whichever tab is shown then), Dismiss, or its tab closing. Any
   other failure about a document goes with the next message of the same source about it, Dismiss, or its tab
   closing. A closed tab's failures go with it and never become the failure of the tab shown next; a save that fails
   after its tab was closed keeps no entry: it is a failure about no document, said once, naming the file ("Could not
   save "Beta.foundry.json": … · its tab is closed"). A file opened into a reused, untouched tab clears that tab's
   project-file and store failures (a failed save included); a failure of recovery, linked parts or a drawing export stays. An open that
   failed is about the file, not a tab: the tab made for it is closed again and the failure, naming the file or
   project, is said once (until Dismiss, or that source's next message about no document or about the tab shown; a tab
   that finishes loading behind the shown one leaves it). A message from one source never clears
   another's: a source that moves what it says to its own bar (`notify('')` in `parts-ui.js` and `store-ui.js`)
   clears only its own earlier message about that document.
   **Dismiss** is kept, per document tab, for as long as that failure lasts unchanged: through commands opened and
   closed, other edits and Undo/Redo that keep it. It is forgotten when the failure goes away (a rebuild without it,
   an Undo before it) or changes (another step fails, other words), and the notice then shows what is there now.
4. **The status line is information.** What a tool expects next, progress, a finished save, a count, the model
   summary. A blocked start (why a button cannot be used now) goes to the open command's message line when its panel
   has one (`message-routing.js` `FLOW_LINES`); with no command open, or one whose panel has no message line (Measure, Section and
   the other analyses, Appearance, Physical Material, Press Pull), it is the status line's. It is always in exactly
   one visible place (and in the button's tooltip), and ends with the next action. An error never shows there; `#status[data-state="error"]` remains as the app's state for tests and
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
  and Speed Up Pattern's note while one of them shows, so it never covers their buttons, and clear of an open drawing panel: beside a
  side panel, or above one that spans the bottom of a narrow window, so it never covers the panel's message line or OK).
- The store's and the linked parts' bars (`#store-notice`, `#parts-notice`) and Speed Up Pattern's note (`#pattern-speedup-note`,
  its hint, progress and summary with its own actions) stay: they report an operation's result with its
  action (Get Latest's Undo, Open Part, a newer save to open, a deleted project). What such a bar says is said there only:
  `parts-ui.js` and `store-ui.js` no longer also send it to the status line or the canvas notice (before, a failed Get Latest
  or a project deleted on another computer was in the status line as well, in other words). When Get Latest breaks steps, the
  failing steps are named once, by the canvas notice (with Edit, in the shared wording); the bar gives only the count and
  Undo ("1 step of this project now fails: Undo restores the previous version.").
- `src/render.js` `render()`: computes the status line's information text and asks `routeMessages` where everything goes.
  The decision is made from the state, never from what the page shows at that instant, so the order in which the panels
  draw themselves does not matter: `panelLineText` gives the text the open command's panel line shows for this state
  (`roundLineText`, `extrudeLineText`, … in `message-routing.js`, and each module's `panelMessage(state)`, which its own render
  uses as well), `routeMessages` compares it with the editor's error (if the panel does not show it, the error goes to
  the notice, so an error is never shown nowhere), and `blockedLine` says whether the open panel has a line for a
  blocked reason (`FLOW_LINES`). `#status[data-open-command]` names the open command for tests. Modules report through
  `notify(text, failed)`; `failed` makes it a refusal for the canvas notice. `messageField` maps Fillet, Shell and
  Extrude failures to their inputs (`fieldOf`). Shell's field is told by the failure's first sentence only, since its kernel
  adds the same advice ("Try a smaller thickness, …") after most failures: a removed face that no longer exists is placed
  under no field, not under Inside Thickness. A failure about the thickness that names no side (the offset walls cross or split
  the body, OpenCascade and the exact construction both refuse the offset, the result is not a valid solid) goes under the
  thickness field the panel shows, Inside Thickness when both are.
- Every panel that shows the editor's error in its own line says so through `panelMessage(state)`: the command modules
  above and the asset panel (Convert Mesh, STEP import, fasteners), Appearance and Physical Material; only while that
  panel is shown (a hidden panel's `panelMessage` is empty, so the notice says it). The asset status line never shows
  a problem, only what the session expects; a session without its panel (the chooser, a file dropped on the canvas)
  reports a failure through `notify(text, true)`. Where a panel or a refusal says the editor's error in words of its
  own (a refused parameter change in the Parameters note, Appearance's and Physical Material's notes, a refused
  grounding, "Could not break the link: …"), the editor's copy is dropped (`editor.dismissError`), so dismissing one
  never brings up the other. A panel drops it only while it is open and shows the line: a result that arrives after
  its panel was closed (a parameter change still computing when Parameters is closed) keeps the editor's copy, and
  the canvas notice says it. A refused hide of bodies is the editor's error alone.
- File sources report through `notify(text, kind, doc, { save, saved })` (`document-switching.js` `fileNotify`, one per source:
  project files and the store, recovery, linked parts). `doc` is the document the message is about (the shown one
  unless the caller says otherwise: every save, rename and restore of the store and of project files passes its own;
  null for an open that failed); `save` marks a failed save, `saved` a save that worked (or a tab that now holds the
  store's content). `src/file-failures.js` keeps them, one entry per document id, released by `closeDocumentTab`.
- A dialog only where there is a choice: the store that cannot be reached asks whether to save a copy to a file (Save)
  or open a file (Open); the dialog is then the one place that says so, and the canvas notice does not repeat it. The
  document's save state line keeps saying "Store unreachable".
- The Drawing workspace (`src/drawing-ui.js`) keeps its status words (`statusText`) for information. A problem goes through
  `fail(text)`: the open panel's own line (`#drawing-error`, `panelMessage`, which `render.js` passes to `routeMessages` with the
  panel as the open command, so the editor's error of a refused sheet edit shows there and not on the canvas as well) or, with no
  panel open, `refuse(text)` (`message-routing.js` `refuse`, the canvas notice). A command that cannot run now goes through `block(text)`:
  the open panel's line, else `command-flow-ui.js` `sayBlocked` (the status line until the next action); a press on a disabled drawing
  command says it, as on the modeling ribbon. Views of the open sheet that failed are `failureText()`, a canvas notice of kind
  `drawing` in the app's failures after the refusal. An export that writes nothing is `fileNotify` (owner `drawing`) with the
  document it was started in; one that works clears it. The canvas notice, the store's bar and the linked parts' bar are drawn
  above the sheet (`drawing.css`), so their results and actions stay visible in the Drawing workspace. None of them covers an open
  drawing panel: the notice keeps clear of it (`avoid`) and so do the bars (`src/bar-layout.js`: beside a panel at the side, above
  one along the bottom of a narrow window), so its fields, OK and Cancel can always be pressed. A panel's OK with nothing to change (edits that cancel each other out) closes it with
  no message; a refusal by the editor is the panel's only when that edit raised it (an error already there is not reported as
  the panel's). The sheet's
  notes are drawn on it and exported with it; the status line counts the views with a note, and the export's message counts them.
- `src/timeline-view.js` gives each failed step its `message` (`stepErrorText`), used by the tooltip and the
  screen-reader label (`timeline-ui.js`); `parameters-ui.js` shows the same text.

## After

| Source | Where it shows | When it clears |
| --- | --- | --- |
| Editor error with a command open | That command's panel line, under the field it concerns where one can be told | Input changes, the preview succeeds, the command ends |
| Editor error with no command open, or one no visible panel shows | The canvas notice | The editor clears it, or Dismiss |
| The open command's own notice | Its panel line only (Extrude's status line now only says what it expects) | As before |
| Blocked start | The open panel's message line (`FLOW_LINES`); with no command open, or a panel without one (Measure, the analyses, Appearance, Physical Material, Press Pull), the status line; the button's tooltip. Never nowhere, never two places | The next action |
| Sketch error, a refused Finish Sketch, a refused sketch-profile Extrude preview | The sketch's line (`#sketch-error`) or, in its Extrude, the Extrude line (`#extrude-error`) only: decided from the state, whatever order the panels draw in | The next sketch action |
| A command's start refused outside a panel: "Fillet · this selection includes an edge that cannot be rounded", "… select edges of one body at a time", Move's selection problem, hiding or showing bodies refused | The canvas notice, once (a refused hide is the editor's error only) | The next pointer press or key (not navigation, the wheel, Tab or inside the notice), a command opening or closing, Dismiss |
| Module failures (Assemble grounding and joint drags, STL import and fasteners, Insert, Library, components) | The canvas notice (`notify(text, true)`); a joint drag's refusal stays after the button is released | The next pointer press or key, a command opening or closing, the next message from that module, Dismiss |
| The editor's error in the asset panel, Appearance or Physical Material | That panel's line (`panelMessage`) while the panel is shown, not the canvas notice or the status line as well; with its panel hidden, the canvas notice | As the panel clears it, or the command ends |
| A refused parameter change | The Parameters panel's note only; when the panel was closed before the result arrived, the canvas notice | The next change in the panel; the notice's Dismiss |
| The project store cannot be reached on Save or Open | The dialog that offers Save a Copy to File / Open from File only; then the save state line ("Store unreachable") | Answering the dialog; the store answering again |
| An Extrude's Objects pick refused ("That body is not in the model before this Extrude.") | The Extrude panel's line (face or sketch-profile Extrude) | The next body it can take, the command ends |
| Fillet input notes ("Chamfer angle · set a distance first", "… pick edges of the same body") | The Fillet panel's line | The next pick or value, the command ends |
| Insert Part of a save whose steps could not all be rebuilt, after the user confirmed the "is incomplete" dialog | The status line, as the result of that decision | The next message |
| Engine, 3D view, updated page, unexpected error | The canvas notice (Restart stays in the status bar) | Engine ready, Restart, switching documents, Dismiss |
| File and store failures (other than a store that cannot be reached, above) | The canvas notice, kept per document: over its own tab; named over the tab shown when it happened, until the next tab switch, after that tab's own failure if it has one (no other tab inherits it); an open that failed (its tab closed again), or a save that failed after its tab closed, once, naming the file | A failed save: a save of that document that works (whichever tab is shown), a file opened into its untouched tab, Dismiss over its own tab, its tab closing. Another failure: the next message of the same source about that document, Dismiss, its tab closing. Dismiss where it is named ends only that announcement. Not a tab switch, an edit, an Undo, another document's failure or another source's message |
| A save the user stopped ("Save of … stopped · nothing was saved") | The status line, as information (Save as Part already said it so) | The next message |
| Shapes the project store had for a document that its opening did not use (`geometry-share.js`: too large, too slow to fetch, damaged on the way, skipped as suspect by this browser; `evaluation-progress.js` `unusedWords`: "· the project store's shapes were not used (…); Engine ▸ Rebuild From Scratch replaces them with this computer's build") | The status line, appended to the "Opened …" or "Reloaded …" outcome, once per opening: the document opened correctly (rebuilt here), so it is information, not a failure | The next message |
| Failed steps (open, recovery, upstream edit, Undo/Redo, Get Latest) | The timeline step (marker, tooltip in the shared wording; its live detail line says only "Error") and one canvas notice with Edit and Dismiss | A rebuild without the failure; Dismiss until it changes or goes away |
| Information and progress | The status line | As before |
| A drawing panel's problem (a refused change in Base View, Edit View, Projected View, New Drawing or Sheet Settings; the editor's error of a sheet edit it refused) | That panel's line (`#drawing-error`) only; the canvas notice meanwhile keeps clear of the panel. OK with nothing to change closes the panel and says nothing | The next change in the panel, OK, Cancel |
| A drawing command that cannot run now ("Select one view first.", "The model is updating; wait for it to finish.", "Finish the open command first.") | When pressed: the open drawing panel's line, else the status line; the button keeps its reason (`data-reason`, the palette's hint) | The next press or typing |
| A drawing action refused with no panel open (a view drag the sheets no longer take, a panel cancelled because its sheet went away) | The canvas notice, above the sheet | The next press or key, Dismiss |
| Views of the open drawing sheet that failed | One canvas notice naming the first and how many more, "Update Views tries again"; the view marked *Failed* on the sheet with the failure in its tooltip | Update Views that draws them, a model change, leaving the sheet; Dismiss until it changes |
| A drawing export or print that wrote nothing (a view failed or out of date, the file could not be written) | The canvas notice, as a file failure of the document it was started in ("Could not export the drawing as PDF: … Nothing was exported.") | The next export of that document that works, Dismiss, its tab closing |
| What a drawing sheet or view leaves out (a failed step, the timeline rolled back, a body gone, mesh bodies) | Printed on the sheet and in every export: content, not a message. The status line counts the views with a note; the export's message how many notes it carries; a failed step is the canvas notice's | As the model changes |
| Store and part notices, recovery bar, dialogs | As before (they carry decisions and actions, not plain errors); what a bar says is no longer repeated in the status line or the notice. In the Drawing workspace the store's and the parts' bars show above the sheet | As before |
