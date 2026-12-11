// deploy/store.py: is the mirror really the network drive? The mount in effect at the mirror folder is read from
// /proc/self/mountinfo (the longest mount point that holds it; of several at one point, the last listed, as an
// automounted NFS share sits on its autofs entry). Unless --mirror-same-device, it must be a network file system
// and not the mount of --data, and the marker file must be there. This is checked at the start of every pass and
// again before every project; a change ends the pass. Here a test-only hook (FOUNDRY_STORE_TEST_MOUNTINFO) gives
// the store a mount table written by the test, since test machines have no NFS share. The pure helpers (mountinfo
// parsing, the whole-file JSON shape check, save file names) are tested in-process.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { call, delay, faults, markMirror, noPython, project, removeTempDirs, startStore, storeScript, tempDir, tree } from './store-helpers.js';

const skip = noPython;
const running = [];
after(async () => {
  await Promise.all(running.splice(0).map((store) => store.kill()));
  removeTempDirs();
});

// Run Python with store.py loaded as `store`; the script prints JSON.
function python(body) {
  const script = `import importlib.util, io, json, sys\nspec = importlib.util.spec_from_file_location("store", sys.argv[1])\n`
    + `store = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(store)\n${body}`;
  const result = spawnSync('python3', ['-I', '-c', script, storeScript], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

// Realistic mount tables: a btrfs root with its home subvolume, the systemd automount of an NFS share (an autofs
// entry, and while it is mounted an nfs4 entry on top of it), a bind mount, and an escaped space.
const btrfs = [
  '29 1 0:26 /@rootfs / rw,relatime shared:1 - btrfs /dev/nvme0n1p2 rw,ssd,space_cache=v2,subvolid=256,subvol=/@rootfs',
  '33 29 0:26 /@home /home rw,relatime shared:31 - btrfs /dev/nvme0n1p2 rw,ssd,space_cache=v2,subvolid=257,subvol=/@home',
  '25 29 0:23 / /proc rw,nosuid,nodev,noexec,relatime shared:12 - proc proc rw',
];
const autofs = '61 29 0:52 / /mnt/cad\\040share rw,relatime shared:40 - autofs systemd-1 rw,fd=37,pgrp=1,timeout=600,minproto=5,maxproto=5,direct,pipe_ino=1234';
const nfs = '412 61 0:71 / /mnt/cad\\040share rw,relatime shared:220 - nfs4 nas.example:/volume1/cad rw,vers=4.2,rsize=1048576,wsize=1048576,hard,proto=tcp,sec=sys';
const bind = '90 33 0:26 /@home/user/exports /srv/exports rw,relatime shared:31 - btrfs /dev/nvme0n1p2 rw,ssd,subvolid=257';

test('mountinfo: fields, optional fields, escapes; the longest mount point wins, and the last of several at one point', { skip }, () => {
  const table = [...btrfs, autofs, nfs, bind, 'garbage line', '70 29 0:60 / /mnt/x rw - tmpfs'].join('\n');
  const out = python(`
text = ${JSON.stringify(table)}
entries = store.parse_mountinfo(text)
pick = lambda path: ((store.mount_for(entries, path) or {}).get("fstype"), (store.mount_for(entries, path) or {}).get("id"))
print(json.dumps({
  "count": len(entries),
  "points": [entry["point"] for entry in entries],
  "nfs": entries[4],
  "mirror": pick("/mnt/cad share/Idea Foundry"),
  "share": pick("/mnt/cad share"),
  "shared": pick("/mnt/cad shared/x"),
  "home": pick("/home/user/store"),
  "root": pick("/var/lib/x"),
  "bind": pick("/srv/exports/a"),
  "unmounted": (store.mount_for(store.parse_mountinfo("\\n".join(${JSON.stringify([...btrfs, autofs])})), "/mnt/cad share/Idea Foundry") or {}).get("fstype"),
}))`);
  assert.equal(out.count, 6, 'the two lines that do not parse are skipped');
  assert.ok(out.points.includes('/mnt/cad share'), 'an escaped space is unescaped');
  assert.deepEqual(out.nfs, { id: 412, parent: 61, device: '0:71', root: '/', point: '/mnt/cad share', fstype: 'nfs4', source: 'nas.example:/volume1/cad' });
  assert.deepEqual(out.mirror, ['nfs4', 412], 'a mirror in a subfolder of the share: the nfs4 entry on top of autofs');
  assert.deepEqual(out.share, ['nfs4', 412]);
  assert.deepEqual(out.shared, ['btrfs', 29], 'a mount point is matched by whole path components');
  assert.deepEqual(out.home, ['btrfs', 33], 'a btrfs subvolume is its own mount');
  assert.deepEqual(out.root, ['btrfs', 29]);
  assert.deepEqual(out.bind, ['btrfs', 90]);
  assert.equal(out.unmounted, 'autofs', 'only the automount point: not mounted');
});

test('the whole-file JSON shape check used to adopt large bodies, and save file names', { skip }, () => {
  const out = python(`
ok = lambda data: store.json_shape_ok(io.BytesIO(data))
checks = {
  "whole": ok(b'{"format":"idea-foundry-project","parts":[{"a":"x}\\\\\\"]"},{"b":[1,2]}]}\\n'),
  "bom": ok(b'\\xef\\xbb\\xbf {"a":1}'),
  "cut": ok(b'{"format":"idea-foundry-project","parts":[{"a":1},{"b":2}'),
  "cutInString": ok(b'{"a":"}'),
  "extra": ok(b'{"a":1}}'),
  "trailing": ok(b'{"a":1} x'),
  "mismatch": ok(b'{"a":[1}]'),
  "control": ok(b'{"a":"\\x01"}'),
  "array": ok(b'[1]'),
}
store.CHUNK = 2  # Escapes and strings across piece boundaries.
checks["smallPieces"] = ok(b'{"a":"\\\\\\\\","b":"\\\\"}"}') and not ok(b'{"a":"\\\\"}')
names = ["Gear - save 0007 - 2026-12-02 17.30.foundry.json", "Gear - save 0007 - 2026-12-02 17.30 (2).foundry.json",
         "._Gear - save 0007 - 2026-12-02 17.30.foundry.json", "Gear - save 0007 - 2026-12-02 17.30.foundry.json.bak",
         "copy of Gear - save 0007 - x.foundry.json", "A - save 12 - 2026-12-02 17.30.foundry.json"]
print(json.dumps({"checks": checks, "match": [bool(store.SAVE_FILE_RE.match(n)) for n in names],
  "dropping": [store.is_dropping(n) for n in ["._x", ".DS_Store", "Thumbs.db", "DESKTOP.INI", "x.stl"]],
  "nameOk": [store.name_ok(n) for n in ["a b.json", "a\\\\b", "a\\x07b", "a\\udcffb", ".."]],
  "exportOk": [store.export_name_ok(n) for n in ["part.stl", "part.STL", "._part.stl", "a:b.stl", "part.obj", "x.3mf", "part.step", "part.STEP"]]}))`);
  assert.deepEqual(out.checks, { whole: true, bom: true, cut: false, cutInString: false, extra: false, trailing: false, mismatch: false,
    control: false, array: false, smallPieces: true });
  // The whole name is matched: a ._ twin from a Mac matches too, but dot-files are never looked at as saves.
  assert.deepEqual(out.match, [true, true, true, false, false, false]);
  assert.deepEqual(out.dropping, [true, true, true, true, false]);
  assert.deepEqual(out.nameOk, [true, false, false, false, false]);
  assert.deepEqual(out.exportOk, [true, false, false, false, false, true, true, false], 'only names the export rules leave unchanged');
});

// --- The store with a mount table written by the test ---------------------------------------------------------
const timing = 'retry=0.1,retry_max=0.3,watchdog=5,supervise=0.2';
async function launch(options) {
  const store = await startStore({ sameDevice: false, ...options, env: { FOUNDRY_STORE_TEST_TIMING: timing, ...options.env } });
  running.push(store);
  return store;
}
const status = async (store) => (await call(store.port, 'GET', '/api/store/status')).json();
async function until(check, what, timeout = 30000) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await delay(50);
  }
}
const mirrorState = (store, state) => until(async () => {
  const { mirror } = await status(store);
  return mirror.state === state && (state !== 'ok' || mirror.pending === 0) && mirror;
}, `mirror state ${state}`);
const create = async (store, name) => {
  const res = await call(store.port, 'POST', '/api/store/projects', { headers: { 'X-Foundry-Name': name }, body: project(name) });
  assert.equal(res.status, 201, res.body.toString());
  return res.json();
};
const escape = (path) => path.replace(/\\/g, '\\134').replace(/ /g, '\\040');

// A data folder on a "btrfs" root and a share folder (with a space in its name) that the table says is an
// automount point, with or without the NFS share mounted on it. The mirror is a subfolder of the share.
function setup() {
  const data = realpathSync(tempDir());
  const share = realpathSync(tempDir('store share '));
  const mirror = markMirror(join(share, 'Idea Foundry'));
  const table = join(tempDir('store-mountinfo-'), 'mountinfo');
  const write = (...lines) => writeFileSync(table, `${lines.join('\n')}\n`);
  const root = '29 1 0:26 / / rw,relatime shared:1 - btrfs /dev/vda1 rw,subvolid=5';
  const auto = `61 29 0:52 / ${escape(share)} rw,relatime shared:40 - autofs systemd-1 rw,fd=37,direct`;
  const mounted = (id = 412, device = '0:71') => `${id} 61 ${device} / ${escape(share)} rw,relatime shared:220 - nfs4 nas.example:/cad rw,vers=4.2,hard`;
  return { data, share, mirror, table, write, root, auto, mounted, env: { FOUNDRY_STORE_TEST_MOUNTINFO: table } };
}

test('a marker on an automount point whose share is not mounted is unreachable; with the share on top it is ok', { skip }, async () => {
  const s = setup();
  s.write(s.root, s.auto);
  const store = await launch({ data: s.data, mirror: s.mirror, env: s.env });
  await create(store, 'Automount');
  const down = await mirrorState(store, 'unreachable');
  assert.match(down.lastError, /network drive is not mounted/);
  assert.ok(!down.lastError.includes(s.share), 'no host path in lastError');
  assert.deepEqual(readdirSync(s.mirror), ['.idea-foundry-mirror'], 'nothing is written to the local mount point');

  s.write(s.root, s.auto, s.mounted());
  await mirrorState(store, 'ok');
  assert.ok(existsSync(join(s.mirror, 'Projects', 'Automount', 'Automount.foundry.json')));

  // A local file system there (the share's folder holds a tmpfs, a USB disk ...): not a network drive.
  s.write(s.root, s.auto, `413 61 0:80 / ${escape(s.share)} rw - ext4 /dev/sdb1 rw`);
  await call(store.port, 'POST', '/api/store/mirror/reconcile', { body: '{}' });
  assert.match((await mirrorState(store, 'unreachable')).lastError, /local ext4 file system, not a network drive.*--mirror-fs-type ext4/);
  await store.kill();
  const extended = await launch({ data: s.data, mirror: s.mirror, env: s.env, args: ['--mirror-fs-type', 'ext4'] });
  await mirrorState(extended, 'ok');
  await extended.kill();

  // The same mount as --data (data and mirror on one file system): refused, also with a network type.
  s.write(`29 1 0:26 / / rw - nfs4 nas.example:/all rw`);
  const same = await launch({ data: s.data, mirror: s.mirror, env: s.env });
  assert.match((await mirrorState(same, 'unreachable')).lastError, /same disk as --data/);
  await same.kill();

  // Without a mount table (not Linux): the device comparison, which a mirror on the data's disk fails.
  const none = await launch({ data: s.data, mirror: s.mirror, env: { FOUNDRY_STORE_TEST_MOUNTINFO: join(s.share, 'no such file') } });
  assert.match((await mirrorState(none, 'unreachable')).lastError, /same disk as --data/);
});

test('the mount checked again before each project: when it changes in a pass, the pass stops and nothing more is written', { skip }, async () => {
  const s = setup();
  const fault = faults();
  s.write(s.root, s.auto, s.mounted());
  let store = await launch({ data: s.data, env: s.env });
  for (const name of ['A', 'B', 'C']) await create(store, name);
  await store.kill();

  // The start-up reconcile copies A, B, C in id order; hold it before its second project.
  fault.on('mirror-hold', 'before-project 2');
  store = await launch({ data: s.data, mirror: s.mirror, env: { ...s.env, ...fault.env } });
  await store.waitForOutput('TEST-HOOK mirror:before-project 2', 30000);
  const copied = readdirSync(join(s.mirror, 'Projects'));
  assert.equal(copied.length, 1, `one project copied before the hold: ${copied}`);
  const mirrorBefore = tree(s.mirror);
  s.write(s.root, s.auto); // The share drops: only the automount point is left.
  fault.off('mirror-hold');
  const down = await mirrorState(store, 'unreachable');
  assert.match(down.lastError, /not mounted/);
  assert.deepEqual(tree(s.mirror), mirrorBefore, 'nothing more is written once the mount changed');

  // Mounted again (a new mount id): the next pass checks from the start and copies the rest.
  s.write(s.root, s.auto, s.mounted(530, '0:91'));
  await mirrorState(store, 'ok');
  assert.deepEqual(readdirSync(join(s.mirror, 'Projects')).sort(), ['A', 'B', 'C']);
  await store.kill();

  // Remounted between two projects while still mounted (another mount, same type): the pass stops there too.
  store = await launch({ data: s.data, env: s.env });
  for (const name of ['D', 'E']) await create(store, name);
  await store.kill();
  fault.on('mirror-hold', 'before-project 2');
  store = await launch({ data: s.data, mirror: s.mirror, env: { ...s.env, ...fault.env } });
  await store.waitForOutput('TEST-HOOK mirror:before-project 2', 30000);
  s.write(s.root, s.auto, s.mounted(611, '0:95'));
  fault.on('mirror-hold', 'before-project 99'); // Release, and hold no more.
  await until(() => store.output.err.includes('changed while the store was copying'), 'the pass to stop on the new mount');
  await mirrorState(store, 'ok');
  assert.deepEqual(readdirSync(join(s.mirror, 'Projects')).sort(), ['A', 'B', 'C', 'D', 'E']);
});

test('a copy in flight stays with the folder it started in: a new folder at the mirror path gets nothing', { skip }, async () => {
  const s = setup();
  const fault = faults();
  s.write(s.root, s.auto, s.mounted());
  let store = await launch({ data: s.data, env: s.env });
  await create(store, 'Flight');
  await store.kill();
  fault.on('mirror-hold', 'copy');
  store = await launch({ data: s.data, mirror: s.mirror, env: { ...s.env, ...fault.env } });
  await store.waitForOutput('TEST-HOOK mirror:copy', 30000);
  // While a file is being written, the share is replaced by another folder at the same path (as when the
  // share drops and the bare mount point, with a stray marker, shows through).
  const away = join(s.share, 'away');
  renameSync(s.mirror, away);
  markMirror(s.mirror);
  fault.off('mirror-hold');
  const down = await mirrorState(store, 'unreachable');
  assert.match(down.lastError, /changed while the store was copying/);
  assert.deepEqual(readdirSync(s.mirror), ['.idea-foundry-mirror'], 'the new folder received nothing');
  const first = readdirSync(join(away, 'Projects', 'Flight', 'Earlier Saves'));
  assert.equal(first.length, 1, 'the file in flight was finished in the folder it started in');
  assert.ok(!readdirSync(join(away, 'Projects', 'Flight', 'Earlier Saves')).some((name) => name.startsWith('.~if-')));
  assert.deepEqual(readFileSync(join(away, 'Projects', 'Flight', 'Earlier Saves', first[0])), project('Flight'));
});
