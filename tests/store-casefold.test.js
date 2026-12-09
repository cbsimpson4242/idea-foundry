// deploy/store.py on a case-insensitive data disk (as on Windows or macOS shares): a case-only rename
// ("Gear" -> "GEAR") renames the folder and the latest file through a temp name and never removes the latest
// file, which on such a disk is the same entry under both names. Linux test machines have no such disk, so
// store.py runs in-process with its os calls passed through a small case-insensitive, case-preserving layer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { noPython, removeTempDirs, storeScript, tempDir } from './store-helpers.js';

const skip = noPython;

const script = String.raw`
import importlib.util, json, os as real_os, sys

spec = importlib.util.spec_from_file_location("store", sys.argv[1])
store = importlib.util.module_from_spec(spec)
spec.loader.exec_module(store)
data = sys.argv[2]

def resolve(path):
    """The existing path that equals this one ignoring case, component by component (case-preserving)."""
    path = real_os.path.abspath(path)
    if not path.startswith(data):
        return path
    out = data
    for piece in path[len(data):].split("/"):
        if not piece:
            continue
        exact = real_os.path.join(out, piece)
        if real_os.path.lexists(exact) or not real_os.path.isdir(out):
            out = exact
            continue
        match = next((name for name in real_os.listdir(out) if name.casefold() == piece.casefold()), None)
        out = real_os.path.join(out, match or piece)
    return out

class CasePath:
    def __getattr__(self, name):
        return getattr(real_os.path, name)
    def lexists(self, p): return real_os.path.lexists(resolve(p))
    def exists(self, p): return real_os.path.exists(resolve(p))
    def isdir(self, p): return real_os.path.isdir(resolve(p))
    def isfile(self, p): return real_os.path.isfile(resolve(p))
    def islink(self, p): return real_os.path.islink(resolve(p))

class CaseOs:
    path = CasePath()
    def __getattr__(self, name):
        return getattr(real_os, name)
    def lstat(self, p): return real_os.lstat(resolve(p))
    def stat(self, p): return real_os.stat(resolve(p))
    def listdir(self, p): return real_os.listdir(resolve(p))
    def unlink(self, p): return real_os.unlink(resolve(p))
    def mkdir(self, p, *a): return real_os.mkdir(resolve(p), *a)
    def makedirs(self, p, *a, **k): return real_os.makedirs(resolve(p), *a, **k)
    def open(self, p, flags, *a):
        if flags & real_os.O_CREAT and flags & real_os.O_EXCL and real_os.path.lexists(resolve(p)):
            raise FileExistsError(17, "File exists", p)
        return real_os.open(resolve(p), flags, *a)
    def link(self, src, dst):
        if real_os.path.lexists(resolve(dst)):
            raise FileExistsError(17, "File exists", dst)
        return real_os.link(resolve(src), dst)
    def _target(self, src, dst):
        found = resolve(dst)
        if real_os.path.lexists(found) and real_os.path.samestat(real_os.lstat(found), real_os.lstat(src)):
            return None  # The same entry under another case: rename() does nothing (POSIX, same file).
        return found if real_os.path.lexists(found) else dst
    def rename(self, src, dst):
        src = resolve(src)
        target = self._target(src, dst)
        if target is not None:
            real_os.rename(src, target)
    def replace(self, src, dst):
        src = resolve(src)
        target = self._target(src, dst)
        if target is not None:
            real_os.replace(src, target)

def case_open(p, mode="r", *a, **k):
    if "x" in mode and real_os.path.lexists(resolve(p)):
        raise FileExistsError(17, "File exists", p)
    return open(resolve(p) if real_os.path.lexists(resolve(p)) else p, mode, *a, **k)

store.os = CaseOs()
store.open = case_open

def body(label):
    s = store.Store(data)
    path = real_os.path.join(data, ".store", "tmp", label + ".upload")
    content = ('{"format":"idea-foundry-project","label":"%s"}' % label).encode()
    with open(path, "wb") as out:
        out.write(content)
    return store.Upload(path, len(content), store.hashlib.sha256(content).hexdigest()), content

s = store.Store(data)
s.open()
upload, first = body("gear 1")
record = s.create("Gear", upload, "", "")
upload, second = body("gear 2")
s.save(record["id"], upload, 1, "", "", None)
s.rename(record["id"], "GEAR")
result = {"projects": real_os.listdir(real_os.path.join(data, "Projects"))}
folder = real_os.path.join(data, "Projects", result["projects"][0])
result["files"] = sorted(real_os.listdir(folder))
result["latest"] = open(real_os.path.join(folder, "GEAR.foundry.json"), "rb").read().decode() if "GEAR.foundry.json" in result["files"] else None
result["saves"] = len(real_os.listdir(real_os.path.join(folder, "Earlier Saves")))
s._lock_file.close()
# A restart finds the same state and changes nothing.
again = store.Store(data)
again.open()
result["afterRestart"] = sorted(real_os.listdir(real_os.path.join(data, "Projects", "GEAR"))) if real_os.path.isdir(real_os.path.join(data, "Projects", "GEAR")) else None
result["record"] = again.records[record["id"]]["folder"]
result["problems"] = again.all_problems()[0]
print(json.dumps(result))
`;

test('a case-only rename on a case-insensitive disk renames the folder and keeps the latest file', { skip }, () => {
  const data = tempDir();
  try {
    const run = spawnSync('python3', ['-I', '-c', script, storeScript, data], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    const result = JSON.parse(run.stdout.trim().split('\n').at(-1));
    assert.deepEqual(result.projects, ['GEAR']);
    assert.deepEqual(result.files, ['.store', 'Earlier Saves', 'GEAR.foundry.json']);
    assert.equal(result.latest, '{"format":"idea-foundry-project","label":"gear 2"}');
    assert.equal(result.saves, 2);
    assert.deepEqual(result.afterRestart, ['.store', 'Earlier Saves', 'GEAR.foundry.json']);
    assert.equal(result.record, 'GEAR');
    assert.deepEqual(result.problems, []);
  } finally {
    removeTempDirs();
  }
});
