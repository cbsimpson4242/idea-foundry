// Fetching one bundled font file (sketch-text-font-loader.js), with the failures worded for the person using the app. A request that
// stalls (no bytes for `stallMs`; a slow link that keeps delivering is not cut off) is aborted, so an engine worker waiting for the
// font is never held for ever; a file the server no longer has (404 / 410: this page belongs to a release that has since been
// replaced) says to reload the page. Each failure's message is complete; the loader tries the file again with the next request for
// it. No dependencies and no DOM, so it is tested in Node with a stand-in `fetch`.
export const FONT_STALL_MS = 20000;

export async function fetchFont(url, file, { fetch = globalThis.fetch, stallMs = FONT_STALL_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const controller = new AbortController();
  let timer = null, stalled = false, reader = null;
  const arm = () => {
    if (timer !== null) clearTimer(timer);
    // The abort ends the request; cancelling the reader also ends a read of the body that does not listen to the signal.
    timer = setTimer(() => { stalled = true; controller.abort(); reader?.cancel().catch(() => {}); }, stallMs);
  };
  arm();
  try {
    const response = await fetch(url, { credentials: 'same-origin', signal: controller.signal });
    if (response.status === 404 || response.status === 410) throw new Error(`The font file ${file} is no longer on the server (HTTP ${response.status}): the app has probably been updated since this page was loaded. Save your work, then reload the page.`);
    if (!response.ok) throw new Error(`The font file ${file} could not be loaded (HTTP ${response.status}). It is tried again with the next change.`);
    if (!response.body?.getReader) return await response.arrayBuffer();
    reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      arm();
      const { done, value } = await reader.read();
      if (stalled) throw new Error('stalled');
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.byteLength; }
    return bytes.buffer;
  } catch (error) {
    if (stalled) throw new Error(`The font file ${file} did not arrive (nothing received for ${Number((stallMs / 1000).toFixed(2))} s). Check the connection; it is tried again with the next change.`);
    if (error instanceof Error && error.message.startsWith(`The font file ${file}`)) throw error;
    throw new Error(`The font file ${file} could not be loaded (${error instanceof Error ? error.message : error}). Check the connection; it is tried again with the next change.`);
  } finally {
    if (timer !== null) clearTimer(timer);
  }
}
