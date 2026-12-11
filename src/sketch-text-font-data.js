// The bundled fonts' bytes for the browser (sketch-text-fonts.js): Vite inlines each file into the bundle that imports this module
// (the main thread and the kernel worker), so text never waits for a font and no font is fetched. Node reads the files itself.
import { registerFontData } from './sketch-text-fonts.js';
import cantarellRegular from './fonts/Cantarell-Regular.ttf?inline';
import cantarellBold from './fonts/Cantarell-Bold.ttf?inline';
import cantarellItalic from './fonts/Cantarell-Italic.ttf?inline';
import cantarellBoldItalic from './fonts/Cantarell-BoldItalic.ttf?inline';
import b612MonoRegular from './fonts/B612Mono-Regular.ttf?inline';

registerFontData('Cantarell-Regular.ttf', cantarellRegular);
registerFontData('Cantarell-Bold.ttf', cantarellBold);
registerFontData('Cantarell-Italic.ttf', cantarellItalic);
registerFontData('Cantarell-BoldItalic.ttf', cantarellBoldItalic);
registerFontData('B612Mono-Regular.ttf', b612MonoRegular);
