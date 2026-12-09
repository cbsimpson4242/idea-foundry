// What the project store looks like to the user, as pure functions (no DOM, no network): the machine name kept in this browser,
// times and sizes in words, the Projects panel's list (filter as you type, sort by name or last saved), the save conflict in
// plain words and its choices, the one status line each document shows, the store's state line, which draft from another session
// is worth offering, and the store binding a reload note carries. store-ui.js and store-panel.js draw them.
import { DEFAULT_PROJECT_NAME, cleanProjectName } from './project.js';
import { PROJECT_ID, SESSION_ID } from './store-client.js';

export const MACHINE_KEY = 'idea-foundry-machine-name';
const MACHINE_LIMIT = 100;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

// What the user typed for this computer's name, made safe to send: no control characters, collapsed spaces, at most 100 characters.
export const cleanMachineName = (value) => String(value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, MACHINE_LIMIT).trim();
export function readMachineName(storage) {
  try { return cleanMachineName(storage?.getItem(MACHINE_KEY) ?? ''); } catch { return ''; }
}
// Resolves whether it was kept (storage may be blocked: then the name lives for this page only).
export function writeMachineName(storage, name) {
  try { storage?.setItem(MACHINE_KEY, cleanMachineName(name)); return true; } catch { return false; }
}

// ---- Times and sizes ----------------------------------------------------------------------------------------------------------
const two = (value) => String(value).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const parse = (value) => { const at = value instanceof Date ? value : new Date(value); return Number.isFinite(at.getTime()) ? at : null; };
// "3 Dec 2026, 14:32" in this computer's time zone.
export function exactTime(value) {
  const at = parse(value);
  if (!at) return '';
  return `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}, ${two(at.getHours())}:${two(at.getMinutes())}`;
}
// "just now", "5 minutes ago", "3 hours ago", "yesterday at 14:32", "4 days ago", then the date.
export function relativeTime(value, now = Date.now()) {
  const at = parse(value);
  if (!at) return '';
  const seconds = Math.round((now - at.getTime()) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.round(minutes / 60);
  const today = new Date(now);
  const sameDay = at.toDateString() === today.toDateString();
  if (sameDay || hours < 6) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (at.toDateString() === yesterday.toDateString()) return `yesterday at ${two(at.getHours())}:${two(at.getMinutes())}`;
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - new Date(at.getFullYear(), at.getMonth(), at.getDate())) / 86400000);
  if (days > 0 && days < 7) return `${days} days ago`;
  return `${at.getDate()} ${MONTHS[at.getMonth()]}${at.getFullYear() === today.getFullYear() ? '' : ` ${at.getFullYear()}`}`;
}
// "850 KB", "12.4 MB", "1.2 GB".
export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1048576) return `${Math.max(1, Math.round(value / 1024))} KB`;
  if (value < 1073741824) return `${(value / 1048576).toFixed(value < 10485760 ? 1 : 0)} MB`;
  return `${(value / 1073741824).toFixed(1)} GB`;
}

// ---- The Projects panel's list ----------------------------------------------------------------------------------------------
export const SORTS = [['saved', 'Last saved'], ['name', 'Name']];
const fold = (text) => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Words typed in the search field: every word must appear in the name or the machine that saved it (accents and case ignored).
export function matchesQuery(project, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = `${fold(project.name)} ${fold(project.machine)}`;
  return words.every((word) => haystack.includes(word));
}
const byName = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id));
// The rows shown: the projects matching `query`, sorted by `sort` ('saved': newest `time` first, or 'name'). A new array.
export function panelRows(projects, { query = '', sort = 'saved', time = 'savedAt' } = {}) {
  const rows = projects.filter((project) => matchesQuery(project, query));
  const compare = sort === 'name' ? byName : (a, b) => String(b[time] ?? '').localeCompare(String(a[time] ?? '')) || byName(a, b);
  return rows.sort(compare);
}
// The row to select after the list changed: the same project when it is still shown, else the one at the same place, else none.
export function keptSelection(rows, id, previousIndex = 0) {
  if (!rows.length) return null;
  const same = rows.find((row) => row.id === id);
  if (same) return same.id;
  return rows[Math.max(0, Math.min(rows.length - 1, previousIndex))].id;
}
// The selection after an arrow key, Home or End: { id } of the row to select.
export function stepSelection(rows, id, key) {
  if (!rows.length) return null;
  const at = rows.findIndex((row) => row.id === id);
  if (key === 'Home') return rows[0].id;
  if (key === 'End') return rows.at(-1).id;
  if (key === 'PageDown') return rows[Math.min(rows.length - 1, Math.max(0, at) + 10)].id;
  if (key === 'PageUp') return rows[Math.max(0, at - 10)].id;
  if (key === 'ArrowDown') return rows[at < 0 ? 0 : Math.min(rows.length - 1, at + 1)].id;
  if (key === 'ArrowUp') return rows[at < 0 ? 0 : Math.max(0, at - 1)].id;
  return id;
}

// Whether the backup copy of a project is current, in words: `mirror` is the store status's mirror state.
export function backupText(project, mirror = 'off') {
  if (mirror === 'off') return 'no backup copy is set up';
  if (project?.mirrored) return 'backup copy current';
  if (mirror === 'error') return 'backup copy not working';
  return mirror === 'unreachable' ? 'backup copy waiting (the backup folder cannot be reached)' : 'backup copy pending';
}
// One row's details: "Saved 5 minutes ago on Laptop · save 7 · 12.4 MB · backup copy current".
export function projectSummary(project, { mirror = 'off', now = Date.now() } = {}) {
  const machine = project.machine ? ` on ${project.machine}` : '';
  const saves = Number(project.save) || 0;
  return `Saved ${relativeTime(project.savedAt, now)}${machine} · ${saves === 1 ? '1 save' : `${saves} saves`} · ${formatBytes(project.bytes)} · ${backupText(project, mirror)}`;
}

// A list row's second line, short enough to fit beside the list: "5 minutes ago · Laptop · save 7". The whole sentence
// (projectSummary) is the row's tooltip and the detail pane says it in full; the backup copy is the row's mark (backupMark).
export function projectLine(project, { now = Date.now() } = {}) {
  return [relativeTime(project.savedAt, now), project.machine || '', `save ${Number(project.save) || 0}`].filter(Boolean).join(' · ');
}
// The backup copy of one project as a short mark and its words: { mark, state, text }. No mark while no backup copy is set up.
export function backupMark(project, mirror = 'off') {
  const text = backupText(project, mirror);
  if (mirror === 'off') return { mark: '', state: 'off', text };
  if (project?.mirrored) return { mark: '✓', state: 'current', text };
  if (mirror === 'error' || mirror === 'unreachable') return { mark: '⚠', state: 'waiting', text };
  return { mark: '◷', state: 'pending', text };
}

// The store's state line at the foot of the Projects panel.
export const LOW_SPACE = 2 * 1073741824;
// Linked parts' kept solids (status data.geometry: derived data the store prunes and the app re-creates) are named once they are large.
export const LARGE_GEOMETRY = 1073741824;
export function storeStateLine(status, { reachable = true } = {}) {
  if (!reachable || !status) return 'The project store cannot be reached right now. Changes are kept in this browser until it is back.';
  const mirror = status.mirror ?? {};
  const backup = mirror.state === 'off' ? 'no backup copy is set up'
    : mirror.state === 'ok' ? 'the backup copy is current'
      : mirror.state === 'pending' ? `the backup copy has ${mirror.pending} ${mirror.pending === 1 ? 'change' : 'changes'} waiting`
        : mirror.state === 'error' ? `the backup copy is not working${mirror.lastError ? ` (${String(mirror.lastError).replace(/\.$/, '')})` : ''}; changes wait in the store`
          : 'the backup copy cannot be reached; changes wait in the store and are copied when it is back';
  const free = Number(status.data?.freeBytes);
  const space = Number.isFinite(free) && free < LOW_SPACE ? ` · only ${formatBytes(free)} free on the store disk` : '';
  const kept = Number(status.data?.geometry?.bytes);
  const parts = Number.isFinite(kept) && kept >= LARGE_GEOMETRY ? ` · linked parts' kept solids use ${formatBytes(kept)} (${Number(status.data.geometry.files) || 0} saves; re-created when needed)` : '';
  const count = Number(status.problemCount) || 0;
  const problems = count ? ` · ${count} ${count === 1 ? 'problem' : 'problems'} reported` : '';
  // The store could not put all of its status together: said as it is.
  const broken = typeof status.statusError === 'string' && status.statusError ? ` · ${status.statusError.replace(/\.$/, '')}` : '';
  return `The project store is reachable · ${backup}${space}${parts}${problems}${broken}`;
}
// The store's reported problems as plain lines ("Bracket: save 3 is damaged …"), and how many more there are than listed.
// `heldProject(status, id)`: whether the store is holding that project until its service restarts (a `stuck` problem).
export const heldProject = (status, id) => Array.isArray(status?.problems) && status.problems.some((item) => item?.kind === 'stuck' && item.project === id);
const PROBLEM_KINDS = {
  'damaged-save': 'a damaged save', 'damaged-export': 'a damaged export', 'damaged-draft': 'damaged unsaved work', 'missing-save': 'a missing save',
  stuck: 'held until the store service restarts', displaced: 'a file moved aside', recovered: 'a recovered save', skipped: 'a folder skipped',
  'unknown-file': 'a file the store did not write', unchecked: 'not checked', 'after-commit': 'a step after a save failed',
  mirror: 'cannot be copied to the backup', 'mirror-replaced': 'a backup file moved aside', 'mirror-worker': 'the backup copy',
  'mirror-error': 'the backup copy', 'mirror-records': 'the backup copy records', 'mirror-journal': 'the backup copy journal',
  'intent-cancelled': 'an interrupted move or rename was cancelled (the project stayed where it was)',
};
export function problemLines(status) {
  const list = Array.isArray(status?.problems) ? status.problems : [];
  const lines = list.map((item) => {
    const where = item?.folder || item?.project || 'the store';
    const what = PROBLEM_KINDS[item?.kind] ?? String(item?.kind ?? 'problem').replace(/-/g, ' ');
    // Harmless problems come grouped per project and kind, with how many there are.
    const times = Number(item?.count) > 1 ? ` (${Number(item.count)} of them; the store's log lists each)` : '';
    return `${where}: ${what}${times}${item?.detail ? ` · ${item.detail}` : ''}`;
  });
  const more = Math.max(0, (Number(status?.problemCount) || 0) - lines.length);
  return { lines, more };
}

// ---- One status line per document -------------------------------------------------------------------------------------------
// `doc`: { bound, dirty, saving, failed (the last save failed and nothing was saved since), unconfirmed (the store could not confirm
// it), doubt (a save was stopped or timed out after it was sent: it is being checked), reachable, backup: 'current' | 'pending' |
// 'off' | null, newer (a newer save exists elsewhere), waiting (a tab back from a reload whose save could not be fetched yet) }.
// Returns { state, text } where state names it for tests.
export function documentStatus({ bound = false, dirty = false, saving = false, failed = false, unconfirmed = false, doubt = false, reachable = true, backup = null, newer = null, opening = false, waiting = false } = {}) {
  if (waiting) return { state: 'waiting', text: 'Not loaded yet · the store is unreachable; it loads when the store is back' };
  if (opening) return { state: 'opening', text: 'Opening…' };
  if (saving) return { state: 'saving', text: 'Saving…' };
  if (doubt) return { state: 'doubt', text: 'The save may not have been kept · checking with the store; changes are kept in this browser' };
  if (dirty && unconfirmed) return { state: 'unconfirmed', text: 'Save not confirmed · changes are kept in this browser' };
  if (dirty && (!reachable || failed)) return { state: 'unreachable', text: 'Store unreachable · changes are kept in this browser' };
  if (dirty) return { state: 'unsaved', text: bound ? 'Unsaved changes' : 'Not in the store yet · unsaved changes' };
  // Nothing unsaved, so nothing is at risk; still, the store is not answering, and the line says so.
  if (!reachable) return { state: 'offline', text: bound ? 'Saved · the store is unreachable right now' : 'Not in the store yet · the store is unreachable right now' };
  if (!bound) return { state: 'unbound', text: 'Not in the store yet' };
  if (newer) return { state: 'newer', text: `Saved · a newer save ${newer} exists` };
  if (backup === 'pending') return { state: 'backup-pending', text: 'Saved · backup copy pending' };
  if (backup === 'failing') return { state: 'backup-failing', text: 'Saved · backup copy not working' };
  return { state: 'saved', text: 'Saved' };
}

// ---- Save conflicts ---------------------------------------------------------------------------------------------------------
export const CONFLICT_CHOICES = ['force', 'new', 'open', 'cancel'];
// The dialog's words: what happened and what each choice does.
export function describeConflict({ name, base, latest, now = Date.now() }) {
  const who = latest?.machine ? ` on ${latest.machine}` : '';
  const when = latest?.savedAt ? ` ${relativeTime(latest.savedAt, now)} (${exactTime(latest.savedAt)})` : '';
  const shown = cleanProjectName(name) || DEFAULT_PROJECT_NAME;
  return {
    title: `A newer save of "${shown}" exists`,
    text: `"${shown}" was saved again${who}${when}, as save ${latest?.save}. You were editing save ${base}. Your changes are not saved yet.`,
    choices: {
      force: { label: 'Save mine as the newest', note: `Your version becomes save ${(Number(latest?.save) || 0) + 1}. Save ${latest?.save} and every earlier save are kept.` },
      new: { label: 'Save mine as a new project…', note: `"${shown}" stays as it is.` },
      open: { label: `Open save ${latest?.save} in another tab`, note: 'Your changes stay unsaved in this tab.' },
      cancel: { label: 'Cancel', note: 'Nothing is saved.' },
    },
  };
}

// ---- Drafts -----------------------------------------------------------------------------------------------------------------
// The draft worth offering when a project is opened: the newest one from another session (`own`: this page's sessions) edited from
// the project's latest save, so it is simply newer work. A draft edited from an older save is never offered in its place (a later
// save would be lost from view); the Projects panel lists it under the project instead (draftLine). Null when there is none.
export function draftToOffer(drafts, { latestSave = null, own = new Set() } = {}) {
  const candidates = (drafts ?? []).filter((draft) => draft && !own.has(draft.session) && latestSave !== null && Number(draft.baseSave) === Number(latestSave));
  candidates.sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  return candidates[0] ?? null;
}
export function describeDraft(draft, { name, now = Date.now() } = {}) {
  const who = draft.machine ? `on ${draft.machine}` : 'in another browser';
  const base = draft.baseSave ? `, edited from save ${draft.baseSave}, the latest save` : '';
  return `"${cleanProjectName(name) || DEFAULT_PROJECT_NAME}" has unsaved work ${who} from ${relativeTime(draft.savedAt, now)} (${exactTime(draft.savedAt)})${base}. It is newer than that save.`;
}
// One line of a project's unsaved work in the Projects panel: whose, when, which save it was edited from, and whether it is
// offered when the project is opened. "Unsaved work from Laptop, 5 minutes ago (3 Dec 2026, 14:32), based on save 3 · save 4 is
// newer: open it as a copy to compare".
export function draftLine(draft, { latestSave = null, now = Date.now() } = {}) {
  const who = draft.machine ? `from ${draft.machine}` : 'from another browser';
  const when = `${relativeTime(draft.savedAt, now)} (${exactTime(draft.savedAt)})`;
  const base = draft.baseSave ? `, based on save ${draft.baseSave}` : '';
  const offered = latestSave !== null && Number(draft.baseSave) === Number(latestSave);
  return `Unsaved work ${who}, ${when}${base} · ${offered ? 'offered when you open the project' : `save ${latestSave} is newer, so it is not offered: open it as a copy to look at it`}`;
}
// The name of a draft opened as a copy: "Bracket (unsaved work, Laptop, save 3)".
export const draftCopyName = (name, draft) => cleanProjectName(`${cleanProjectName(name) || DEFAULT_PROJECT_NAME} (unsaved work, ${draft.machine || 'another browser'}${draft.baseSave ? `, save ${draft.baseSave}` : ''})`);

// ---- The store binding a reload note (or a recovery copy) carries -------------------------------------------------------------
// { id, save, savedAt, name, session, pending? } with a valid project id, a save number and a draft session id; anything else is
// null. `pending`: { sha256, same } of a save that was on its way when the page went (its sha256, and whether the document then was
// exactly the one sent): a later check finds out whether the store kept it.
const SHA = /^[0-9a-f]{64}$/;
export function storeBinding(value) {
  if (!value || typeof value !== 'object') return null;
  const { id, save, savedAt = null, name = '', session = null, pending = null } = value;
  if (!PROJECT_ID.test(String(id)) || !Number.isInteger(save) || save < 1) return null;
  if (session !== null && !SESSION_ID.test(String(session))) return null;
  const kept = pending && typeof pending === 'object' && SHA.test(String(pending.sha256)) ? { sha256: pending.sha256, same: pending.same === true } : null;
  return { id, save, savedAt: typeof savedAt === 'string' ? savedAt : null, name: cleanProjectName(name) || DEFAULT_PROJECT_NAME, session, ...(kept ? { pending: kept } : {}) };
}
// A draft session id as stored somewhere that may be damaged: the id when it is valid, else null.
export const validSession = (value) => (typeof value === 'string' && SESSION_ID.test(value) ? value : null);

// A store failure in plain words, for "Could not save "X": <reason>." `error`: a StoreError (store-client.js) or anything thrown.
export function storeFailure(error) {
  switch (error?.kind) {
    case 'unreachable': return 'the project store cannot be reached';
    case 'improper': return 'the project store did not answer properly (something in front of it answered instead)';
    case 'timeout': return 'the project store did not answer in time';
    case 'aborted': return 'it was stopped';
    case 'full': return 'the store\'s disk is full';
    case 'too-large': return 'the project is larger than the store accepts (400 MB)';
    case 'gone': return 'it is no longer in the store';
    case 'uncertain': return 'the store could not confirm that the save was kept';
    case 'held': return 'the store is holding this project until its service is restarted (an earlier save or operation on it could not be confirmed or finished)';
    case 'damaged': return 'the stored save is damaged';
    case 'deleted': return 'the project was deleted from the store (it is in Deleted Projects)';
    default: return error?.message ? String(error.message).replace(/\.$/, '') : 'unknown error';
  }
}
