// Saving and opening local files in the browser. Where the File System Access API exists (Chromium over HTTPS or localhost) the
// user gets real Save/Open pickers and "Save" can rewrite the same file; everywhere else Save is a normal download and Open is a
// hidden <input type="file">. All functions take `env` (default: the page) so they can be tested without a browser.
// A cancelled picker is not an error: it resolves { cancelled: true }.

export const supportsFilePickers = (env = globalThis) => typeof env.showSaveFilePicker === 'function' && typeof env.showOpenFilePicker === 'function' && env.isSecureContext !== false;

const isAbort = (error) => error?.name === 'AbortError';

function download(env, data, fileName, mime) {
  const blob = new env.Blob([data], { type: mime });
  const url = env.URL.createObjectURL(blob);
  const link = env.document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  env.document.body.append(link);
  link.click();
  link.remove();
  // Give the browser time to start the download before the URL goes away.
  env.setTimeout(() => env.URL.revokeObjectURL(url), 30000);
}

async function writeHandle(handle, data) {
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (error) {
    try { await writable.abort(); } catch { /* the original error matters */ }
    throw error;
  }
}

// Save `data` (string | Uint8Array, or a function of the chosen file name that returns one). `handle` is the file chosen earlier for this document: reuse it to overwrite in place unless
// `saveAs`. Resolves { cancelled } | { name, handle, via: 'handle' | 'picker' | 'download' }.
export async function saveFile({ data, fileName, mime, description, extensions, handle = null, saveAs = false }, env = globalThis) {
  if (supportsFilePickers(env)) {
    try {
      let target = handle;
      let via = 'handle';
      if (!target || saveAs) {
        target = await env.showSaveFilePicker({ suggestedName: fileName, types: [{ description, accept: { [mime]: extensions } }] });
        via = 'picker';
      }
      const picked = target.name || fileName;
      await writeHandle(target, typeof data === 'function' ? data(picked) : data);
      return { name: picked, handle: target, via };
    } catch (error) {
      if (isAbort(error)) return { cancelled: true };
      // The picker needs a recent click or key press; after a long computation it may refuse. A download still works.
      if (error?.name === 'SecurityError' && !handle) {
        const payload = typeof data === 'function' ? data(fileName) : data;
        download(env, payload, fileName, mime);
        return { name: fileName, handle: null, via: 'download' };
      }
      // A stale or read-only handle: fall back to the picker once rather than failing the save.
      if (handle && !saveAs && (error?.name === 'NotAllowedError' || error?.name === 'NotFoundError' || error?.name === 'InvalidStateError')) {
        return saveFile({ data, fileName, mime, description, extensions, handle: null, saveAs: true }, env);
      }
      throw error;
    }
  }
  download(env, typeof data === 'function' ? data(fileName) : data, fileName, mime);
  return { name: fileName, handle: null, via: 'download' };
}

// Let the user choose a file to open. Resolves { cancelled } | { file, handle }.
export async function pickFile({ description, extensions, accept }, env = globalThis) {
  if (supportsFilePickers(env)) {
    try {
      const [handle] = await env.showOpenFilePicker({ multiple: false, types: [{ description, accept: { 'application/json': extensions } }] });
      return { file: await handle.getFile(), handle };
    } catch (error) {
      if (isAbort(error)) return { cancelled: true };
      throw error;
    }
  }
  return new Promise((resolve) => {
    const input = env.document.createElement('input');
    input.type = 'file';
    input.accept = accept ?? extensions.join(',');
    input.style.display = 'none';
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; input.remove(); resolve(value); } };
    input.addEventListener('change', () => finish(input.files?.[0] ? { file: input.files[0], handle: null } : { cancelled: true }));
    input.addEventListener('cancel', () => finish({ cancelled: true }));
    env.document.body.append(input);
    input.click();
  });
}

// Let the user choose several files at once (Import Files). Resolves { cancelled } | { files }.
export async function pickFiles({ description, extensions, accept }, env = globalThis) {
  if (supportsFilePickers(env)) {
    try {
      const handles = await env.showOpenFilePicker({ multiple: true, types: [{ description, accept: { 'application/json': extensions } }] });
      return { files: await Promise.all(handles.map((handle) => handle.getFile())) };
    } catch (error) {
      if (isAbort(error)) return { cancelled: true };
      throw error;
    }
  }
  return new Promise((resolve) => {
    const input = env.document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = accept ?? extensions.join(',');
    input.style.display = 'none';
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; input.remove(); resolve(value); } };
    input.addEventListener('change', () => finish(input.files?.length ? { files: [...input.files] } : { cancelled: true }));
    input.addEventListener('cancel', () => finish({ cancelled: true }));
    env.document.body.append(input);
    input.click();
  });
}

// Read a picked file as text, refusing absurd sizes before reading.
export async function readFileText(file, maxBytes) {
  if (file.size > maxBytes) throw new Error(`The file is too large (${Math.round(file.size / 1048576)} MB; the limit is ${Math.round(maxBytes / 1048576)} MB).`);
  return file.text();
}
