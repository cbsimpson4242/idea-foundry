// The bundled fonts in the browser (sketch-text-fonts.js), loaded only when they are needed: a font file is fetched the first time
// text is laid out in it (a document with text is drawn or built, or the Text tool opens), once per page, and parsed here. The files
// are separate assets (Vite `?url`: hashed names next to the app's scripts, not inlined), so a page that shows no text never loads
// one. The engine workers ask the page for the files they need (sketch-text-font-worker.js); they get a copy of the bytes this page
// already holds, transferred, so a font is fetched once and is in no script bundle. Imported once, by main.js.
import cantarellRegular from './fonts/Cantarell-Regular.ttf?url';
import cantarellBold from './fonts/Cantarell-Bold.ttf?url';
import cantarellItalic from './fonts/Cantarell-Italic.ttf?url';
import cantarellBoldItalic from './fonts/Cantarell-BoldItalic.ttf?url';
import b612MonoRegular from './fonts/B612Mono-Regular.ttf?url';
import { failFont, registerFontData, setFontRequester } from './sketch-text-fonts.js';
import { setFontSource } from './sketch-text-font-provider.js';

const URLS = {
  'Cantarell-Regular.ttf': cantarellRegular,
  'Cantarell-Bold.ttf': cantarellBold,
  'Cantarell-Italic.ttf': cantarellItalic,
  'Cantarell-BoldItalic.ttf': cantarellBoldItalic,
  'B612Mono-Regular.ttf': b612MonoRegular,
};

const loads = new Map();

// The bytes of a bundled font file, fetched once. A failed fetch is reported to the layout (it says so instead of "loading") and is
// tried again the next time the file is asked for. Either way sketch-text-fonts.js tells its listeners (onFontsChanged), and what
// was drawn while the file was loading is drawn again.
export function loadFont(file) {
  let load = loads.get(file);
  if (load) return load;
  const url = URLS[file];
  load = (url ? fetch(url, { credentials: 'same-origin' }) : Promise.reject(new Error('not a bundled font')))
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .then((bytes) => {
      registerFontData(file, bytes);
      return bytes;
    }, (error) => {
      loads.delete(file);
      failFont(file, `The font file ${file} could not be loaded (${error instanceof Error ? error.message : error}).`);
      throw error;
    });
  loads.set(file, load);
  return load;
}
// Layout asks for a file it does not have (sketch-text-fonts.js fontFace).
setFontRequester((file) => { loadFont(file).catch(() => {}); });
// An engine worker asks for files: each gets a copy of the page's bytes, transferred (the page keeps its own for drawing).
setFontSource((target, files) => {
  for (const file of files ?? []) {
    loadFont(file).then((bytes) => {
      const copy = bytes.slice(0);
      target.postMessage({ kind: 'font', file, bytes: copy }, [copy]);
    }, (error) => target.postMessage({ kind: 'font', file, error: `The font file ${file} could not be loaded (${error instanceof Error ? error.message : error}).` }));
  }
});
