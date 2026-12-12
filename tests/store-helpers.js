// Shared by the tests/store*.test.js files and tests/serve.test.js: start deploy/store.py
// on a free port with temp folders, and make plain HTTP requests to it.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const storeScript = fileURLToPath(new URL('../deploy/store.py', import.meta.url));
export const noPython = spawnSync('python3', ['--version']).status !== 0 && 'python3 not available';
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const made = [];
export function tempDir(prefix = 'store-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
export function removeTempDirs() {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

// The marker an operator creates once at the mirror root; without it the store treats the mirror as unreachable.
export const MARKER = '.idea-foundry-mirror';
export function markMirror(dir) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, MARKER), 'Idea Foundry mirror\n');
  return dir;
}
export const unmarkMirror = (dir) => unlinkSync(join(dir, MARKER));
export const tempMirror = () => markMirror(tempDir('store-mirror-'));

// Test-only faults (FOUNDRY_STORE_TEST_FAULTS): fault <name> is on while the file <name> exists in this folder.
export function faults() {
  const dir = tempDir('store-faults-');
  return {
    dir,
    env: { FOUNDRY_STORE_TEST_FAULTS: dir },
    on(name, content = '') { writeFileSync(join(dir, name), content); },
    off(name) { rmSync(join(dir, name), { force: true }); },
  };
}

// A body the store accepts as a project: JSON whose first member is the format, as src/project.js writes it.
export function project(label, padBytes = 0) {
  return Buffer.from(`{"format":"idea-foundry-project","version":1,"label":${JSON.stringify(label)},"pad":"${'x'.repeat(padBytes)}"}`);
}

// Start store.py; resolves once it prints its address. `exited` resolves with { code, signal } when it stops.
// Test folders share one disk, so a mirror is accepted on the data disk unless `sameDevice: false`.
export function startStore({ data, mirror, env = {}, args = [], sameDevice = true }) {
  const mirrorArgs = mirror ? ['--mirror', mirror, ...(sameDevice ? ['--mirror-same-device'] : [])] : [];
  const argv = ['-I', storeScript, '--data', data, '--port', '0', ...mirrorArgs, ...args];
  const child = spawn('python3', argv, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  const output = { out: '', err: '' };
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      output.out += chunk;
      const port = output.out.match(/127\.0\.0\.1:(\d+)\//)?.[1];
      if (port) resolve(Number(port));
    });
    child.stderr.on('data', (chunk) => { output.err += chunk; });
    exited.then(({ code, signal }) => reject(Object.assign(new Error(`store.py exited ${code ?? signal}: ${output.err}`), { code, err: output.err })));
  });
  return ready.then((port) => ({
    child, port, output, exited,
    async waitForOutput(text, timeout = 30000) { // Generous: the test machines are shared and often busy.
      const end = Date.now() + timeout;
      while (!output.out.includes(text)) {
        if (Date.now() > end) throw new Error(`store.py did not print ${text}: ${output.out} ${output.err}`);
        await delay(20);
      }
    },
    async kill() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      return exited;
    },
  }));
}

// One HTTP request. State-changing methods carry X-Foundry-Store: 1 unless `store: false`.
export function call(port, method, path, { headers = {}, body, store = true, host = '127.0.0.1' } = {}) {
  const all = { ...headers };
  if (store && !['GET', 'HEAD'].includes(method)) all['X-Foundry-Store'] ??= '1';
  if (body !== undefined) all['Content-Length'] ??= String(Buffer.byteLength(body));
  return new Promise((resolve, reject) => {
    const req = request({ host, port, path, method, headers: all }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const data = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body: data, json: () => JSON.parse(data.toString()) });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
}

// A PUT that declares `length` bytes and keeps sending until the answer arrives, as a browser uploading a large
// body does. Resolves with the answer; a connection reset before it is a failure.
export function sendUntilAnswered(port, path, { headers = {}, length = 400 * 1024 * 1024 + 1 } = {}) {
  return new Promise((resolve, reject) => {
    let answered = false;
    const req = request({ host: '127.0.0.1', port, path, method: 'PUT',
      headers: { 'X-Foundry-Store': '1', 'Content-Length': String(length), ...headers } }, (res) => {
      answered = true;
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        req.destroy();
        const body = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body, json: () => JSON.parse(body.toString()) });
      });
      res.on('error', reject);
    });
    req.on('error', (error) => { if (!answered) reject(error); });
    // One chunk per turn of the event loop, as a streaming upload is sent, so an answer is seen when it arrives.
    const chunk = Buffer.alloc(64 * 1024, 0x20);
    const pump = () => {
      if (answered || req.destroyed) return;
      if (req.write(chunk)) setImmediate(pump);
      else req.once('drain', pump);
    };
    pump();
  });
}

// Every file under dir as { relative path: sha256 }, symlinks and folders left out, and the service's own temp files too
// (".~if-<16 hex>.tmp", deploy/store.py tmp_name): the store and the mirror create them beside a target and rename or remove them at
// any moment (a mirror retrying a damaged project makes one on every pass), so they are never content and may be gone before they
// are read. tempFiles() lists them, for the tests that check none is left behind.
const SERVICE_TEMP = /^\.~if-[0-9a-f]{16}\.tmp$/;
export function tree(dir, prefix = '') {
  const out = {};
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) Object.assign(out, tree(dir, rel));
    else if (entry.isFile() && !SERVICE_TEMP.test(entry.name)) out[rel] = sha256(readFileSync(join(dir, rel)));
  }
  return out;
}
// Every file under dir whose name starts as the service's temp files do (relative paths).
export function tempFiles(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...tempFiles(dir, rel));
    else if (entry.name.startsWith('.~if-')) out.push(rel);
  }
  return out;
}

export const exists = (path) => { try { statSync(path); return true; } catch { return false; } };
