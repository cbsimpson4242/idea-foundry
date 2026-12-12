// The bundled fonts in the browser (sketch-text-fonts.js), loaded only when they are needed: a font file is fetched the first time
// text is laid out in it (a document with text is drawn or built, or the Text tool opens), once per page, and parsed here. The files
// are separate assets (sketch-text-font-urls.js: hashed names next to the app's scripts, not inlined), so a page that shows no text
// never loads one. The engine workers ask the page for the files they need (sketch-text-font-worker.js); they get a copy of the
// bytes this page already holds, transferred, so a font is fetched once and is in no script bundle. A fetch that stalls or fails
// (sketch-text-font-fetch.js words why) is reported to layout and to the waiting worker, and the file is fetched again the next
// time it is asked for. Imported once, by main.js.
import { FONT_URLS as URLS } from './sketch-text-font-urls.js';
import { fetchFont } from './sketch-text-font-fetch.js';
import { failFont, registerFontData, setFontRequester } from './sketch-text-fonts.js';
import { setFontSource } from './sketch-text-font-provider.js';

const loads = new Map();

// The bytes of a bundled font file, fetched once. A failure is reported to the layout (it says so instead of "loading"), and the
// file is tried again the next time it is asked for. Either way sketch-text-fonts.js tells its listeners (onFontsChanged), and what
// was drawn while the file was loading is drawn again.
export function loadFont(file) {
  let load = loads.get(file);
  if (load) return load;
  const url = URLS[file];
  load = (url ? fetchFont(url, file) : Promise.reject(new Error(`${file} is not a bundled font.`)))
    .then((bytes) => {
      registerFontData(file, bytes);
      return bytes;
    }, (error) => {
      loads.delete(file);
      failFont(file, error.message);
      throw error;
    });
  loads.set(file, load);
  return load;
}
// Layout asks for a file it does not have (sketch-text-fonts.js fontFace).
setFontRequester((file) => { loadFont(file).catch(() => {}); });
// An engine worker asks for files: each gets a copy of the page's bytes, transferred (the page keeps its own for drawing), or the
// reason it could not be loaded. Settles when every file has been answered.
setFontSource((target, files) => Promise.allSettled((files ?? []).map((file) => loadFont(file).then((bytes) => {
  const copy = bytes.slice(0);
  target.postMessage({ kind: 'font', file, bytes: copy }, [copy]);
}, (error) => target.postMessage({ kind: 'font', file, error: error.message })))));
