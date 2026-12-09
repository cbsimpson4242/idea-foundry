import { plainFailure } from './kernel-failure.js';

// Shows a failure (or any note) in a panel's note or error line: the plain sentence (kernel-failure.js plainFailure) as its text,
// the raw text the kernel or editor gave kept in `data-raw-error` and the tooltip when it differs, so it stays available for
// debugging and bug reports. An empty text hides the line. Returns the text shown. `command` is the open command's id or feature
// type when the caller knows it (the advice depends on it).
export function showFailure(element, text, { command = '' } = {}) {
  if (!element) return '';
  const raw = String(text ?? '').trim();
  const shown = raw ? plainFailure(raw, { command }) : '';
  if (element.textContent !== shown) element.textContent = shown;
  element.hidden = !shown;
  if (raw && shown !== raw) {
    if (element.dataset.rawError !== raw) element.dataset.rawError = raw;
    if (element.title !== raw) element.title = raw;
  } else if (element.dataset.rawError !== undefined) {
    // Only the tooltip this function set goes with it.
    if (element.title === element.dataset.rawError) element.removeAttribute('title');
    delete element.dataset.rawError;
  }
  return shown;
}
