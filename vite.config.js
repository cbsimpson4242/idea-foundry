import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Ship the package's pthread loader intact, outside Rollup's worker transform.
// Bound its eager pool to four workers per workspace, matching the native pool.
const source = readFileSync(new URL(import.meta.resolve('replicad-opencascadejs/multi')), 'utf8');
const needle = 'for(var a=navigator.hardwareConcurrency;a--;)ed();';
if (!source.includes(needle)) throw new Error('OCCT pthread pool adapter needs review for this package version.');
const loader = source.replace(needle, 'for(var a=Math.max(1,Math.min(4,navigator.hardwareConcurrency||1));a--;)ed();');
const wasm = readFileSync(new URL(import.meta.resolve('replicad-opencascadejs/multi/wasm')));
const hash = data => createHash('sha256').update(data).digest('hex').slice(0,12);
const jsPath = `cad/replicad_multi-${hash(loader)}.js`;
const wasmPath = `cad/replicad_multi-${hash(wasm)}.wasm`;
// The loader's own default pthread URL must refer to that same emitted module.
const script = loader.replace('new URL("replicad_multi.js",import.meta.url)', `new URL("${jsPath.split('/').pop()}",import.meta.url)`);
const headers = {'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'};
function cadAssets() {
  return {name:'occt-pthread-assets',
    configureServer(server){server.middlewares.use((req,res,next)=>{
      const path=req.url?.split('?')[0];
      if(path!==`/${jsPath}`&&path!==`/${wasmPath}`)return next();
      for(const [name,value] of Object.entries(headers))res.setHeader(name,value);
      res.setHeader('Content-Type',path.endsWith('.js')?'text/javascript':'application/wasm');
      res.end(path.endsWith('.js')?script:wasm);
    });},
    generateBundle(){this.emitFile({type:'asset',fileName:jsPath,source:script});this.emitFile({type:'asset',fileName:wasmPath,source:wasm});}
  };
}
// Optional, off by default: IDEA_FOUNDRY_STORE=http://127.0.0.1:<port> makes the dev and preview servers forward /api/store/ to a
// project store (deploy/store.py) so `npm run dev` can use one. The Host header is kept, as serve.py keeps it, so the store's
// same-origin checks pass. Without the variable /api/store/ is not forwarded and the app finds no store.
const storeTarget = process.env.IDEA_FOUNDRY_STORE?.trim();
if (storeTarget && !/^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}\/?$/.test(storeTarget)) throw new Error('IDEA_FOUNDRY_STORE must be http://127.0.0.1:<port> or http://localhost:<port>');
const proxy = storeTarget ? { '/api/store/': { target: storeTarget.replace(/\/$/, ''), changeOrigin: false, xfwd: false } } : undefined;
export default defineConfig({
  // The kernel worker imports meshopt; workers are not crawled at startup, so without this the dev
  // server discovers it on first load, re-optimizes and force-reloads the page mid-session.
  optimizeDeps:{include:["replicad","replicad-opencascadejs","opentype.js","three/addons/libs/meshopt_simplifier.module.js"]},
  define:{__OCCT_MULTI_JS__:JSON.stringify('/'+jsPath),__OCCT_MULTI_WASM__:JSON.stringify('/'+wasmPath)},
  plugins:[cadAssets()], server:{headers, proxy}, preview:{headers, proxy},
  build:{target:'es2022'},worker:{format:'es'},
});
