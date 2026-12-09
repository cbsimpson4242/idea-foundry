// Shared by the browser suites that use a project store (tests/project-store-browser.js): serve the production build (dist/)
// through deploy/serve.py --store, in front of a real deploy/store.py, on free ports with temp folders, as an installation does.
// The store can be stopped and started again on the same port mid-session.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startStore, tempDir } from './store-helpers.js';

const serveScript = fileURLToPath(new URL('../deploy/serve.py', import.meta.url));
const files = (root, dir = root) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? files(root, path) : entry.isFile() ? [relative(root, path).split('\\').join('/')] : [];
});

// A release folder serve.py accepts: manifest.json with every file's sha256, and www/ pointing at the build.
export function releaseFromBuild(dist = 'dist') {
  const www = resolve(dist);
  if (!existsSync(join(www, 'index.html'))) throw new Error(`${dist}/ has no build: run npm run build first`);
  const release = tempDir('store-app-release-');
  symlinkSync(www, join(release, 'www'), 'dir');
  const assets = Object.fromEntries(files(www).map((name) => [name, createHash('sha256').update(readFileSync(join(www, name))).digest('hex')]));
  writeFileSync(join(release, 'manifest.json'), JSON.stringify({ release: 'store-suite', assets }));
  return release;
}

// serve.py for `release`, forwarding /api/store/ to `storePort` (or no --store when null). Resolves { port, child, stop }.
export function startServe(release, storePort) {
  const child = spawn('python3', ['-I', serveScript, release, '--port', '0', ...(storePort ? ['--store', `http://127.0.0.1:${storePort}`] : [])], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  return new Promise((resolvePort, reject) => {
    child.stdout.on('data', (chunk) => { out += chunk; const port = out.match(/on http:\/\/127\.0\.0\.1:(\d+)\//)?.[1]; if (port) resolvePort(Number(port)); });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('exit', (code) => reject(new Error(`serve.py exited ${code}: ${err}`)));
  }).then((port) => ({ port, child, stop: () => { if (child.exitCode === null) child.kill('SIGTERM'); } }));
}

// The app with a store. `mirror`: a mirror folder path (it may not exist yet). `env`: test-only store variables. `serve: false`
// starts the store alone (the Vite dev server's store proxy is then the way in; `origin` is null).
export async function startStoreApp({ mirror = null, env = {}, dist = 'dist', serve: withServe = true } = {}) {
  const data = tempDir('store-app-data-');
  let store = await startStore({ data, mirror, env });
  const port = store.port;
  const serve = withServe ? await startServe(releaseFromBuild(dist), port) : { port: null, stop() {} };
  return {
    origin: serve.port ? `http://127.0.0.1:${serve.port}` : null, data, mirror, storePort: port,
    get store() { return store; },
    async stopStore() { await store.kill(); },
    // The store again, on the same port and folders (serve.py keeps forwarding there).
    async startStoreAgain() { store = await startStore({ data, mirror, env, args: ['--port', String(port)] }); return store; },
    async stop() { serve.stop(); await store.kill(); },
  };
}
