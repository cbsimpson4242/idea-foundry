// A worker for the heavy, pure part of moving a project in and out of the project store (project-offload.js starts it): reading a
// body (JSON.parse and the full validation of parseProject) and writing one (the validation and serialisation of prepareProject,
// then gzip with CompressionStream, and the sha256 of the text, which the store records for each save). The project format and its rules are exactly those of project.js; only the thread differs,
// so a project of tens of MB does not hold up the page.
import { parseProject, prepareProject } from './project.js';

const gzip = (blob) => new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
const sha256 = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

self.addEventListener('message', async (event) => {
  const { id, op } = event.data ?? {};
  try {
    if (op === 'parse') {
      const { source } = event.data;
      const text = typeof source === 'string' ? source : await source.text();
      self.postMessage({ id, ok: true, project: parseProject(text), bytes: text.length });
    } else if (op === 'prepare') {
      const { document, name } = event.data;
      const prepared = prepareProject(document);
      const plain = new Blob([prepared.write(name)], { type: 'application/json' });
      const [packed, digest] = await Promise.all([gzip(plain), sha256(plain)]);
      self.postMessage({ id, ok: true, blob: packed, bytes: plain.size, sha256: digest, steps: prepared.steps });
    } else throw new Error(`unknown request ${op}`);
  } catch (cause) {
    self.postMessage({ id, ok: false, error: cause instanceof Error ? cause.message : String(cause) });
  }
});
