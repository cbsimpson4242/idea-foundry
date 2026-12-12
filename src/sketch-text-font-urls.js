// The bundled font files as the build serves them (Vite `?url`: hashed file names next to the app's scripts, not inlined). Shared by
// the page's font loader (sketch-text-font-loader.js), which fetches them, and the modeling worker, whose geometry cache key names
// them (geometry-cache.js engineKey): the worker bundle no longer holds the fonts, so its own hash does not change with them.
import cantarellRegular from './fonts/Cantarell-Regular.ttf?url';
import cantarellBold from './fonts/Cantarell-Bold.ttf?url';
import cantarellItalic from './fonts/Cantarell-Italic.ttf?url';
import cantarellBoldItalic from './fonts/Cantarell-BoldItalic.ttf?url';
import b612MonoRegular from './fonts/B612Mono-Regular.ttf?url';

export const FONT_URLS = {
  'Cantarell-Regular.ttf': cantarellRegular,
  'Cantarell-Bold.ttf': cantarellBold,
  'Cantarell-Italic.ttf': cantarellItalic,
  'Cantarell-BoldItalic.ttf': cantarellBoldItalic,
  'B612Mono-Regular.ttf': b612MonoRegular,
};
