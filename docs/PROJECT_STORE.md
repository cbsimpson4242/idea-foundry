# Project store

`deploy/store.py` is a small service that keeps every project and every save in one place on the
PC where the app is installed (the app host), and copies each change at once to a second folder,
normally on a network drive. `deploy/serve.py --store` forwards `/api/store/` to it, so every
machine that opens the app's address reaches the same store. It is standard-library Python 3,
binds `127.0.0.1` only and has no login: access control is the network (loopback, optionally with an HTTPS
reverse proxy reachable only from a trusted private network in front of `serve.py`). The app uses it whenever it is there (see *Projects in the project store* in [FEATURES.md](FEATURES.md); its
client is `src/store-client.js`), and this document is the contract it is written from (the module docstring of
`deploy/store.py` holds the same contract in brief).

**Running it.**

```bash
python3 deploy/store.py --data /path/to/store --mirror /path/to/network-drive/Idea-Foundry --port 5498
python3 deploy/serve.py /path/to/release --store http://127.0.0.1:5498
```

- `--data` (required, must exist) is the store on local disk. `--mirror` (optional) receives a
  copy of every committed change. `--port 0` picks a free port; the address is printed on stdout.
- The mirror counts as there only when its root holds a file named `.idea-foundry-mirror`. Create
  it once, by hand, with the network drive mounted (`touch /path/to/network-drive/Idea-Foundry/.idea-foundry-mirror`).
  The service never creates it, nor the mirror folder itself, so a mount point whose drive is not
  mounted (an empty folder on the local disk) shows as `unreachable` instead of quietly receiving
  the copies.
- The mirror must also be on a network drive. On Linux the service reads `/proc/self/mountinfo`
  and takes the mount in effect at the mirror folder: the longest mount point that holds it, and of
  several entries at that mount point the last one listed (an automounted NFS share appears as an
  `autofs` entry with an `nfs4` entry on top of it while it is mounted). That mount must be of a
  network type (`nfs`, `nfs4`, `cifs`, `smb3`, `smbfs`, `fuse.sshfs`, `ceph`, `9p`; add more with
  `--mirror-fs-type NAME`, repeatable) and must not be the mount of `--data`. An `autofs` entry alone
  means the share is not mounted, and the mirror shows as `unreachable`. Where there is no
  `/proc/self/mountinfo` (not Linux), the test is that the mirror folder is on another device than
  `--data`. `--mirror-same-device` turns these checks off (for tests or a deliberate single-disk
  setup, which would not survive that disk); the marker is still required.
- `--geometry-cache-mb MB` (default 4096) is the room for shared geometry cache entries (below):
  derived data, least recently used out. `0` turns them off.
- `--allow-host NAME` (repeatable) names another host the app is reached at, such as the HTTPS
  proxy's name. Requests may carry it as their `Host`, and pages served from that origin may write.
  Without it only loopback names are accepted.
- `serve.py --store` accepts only `http://127.0.0.1:<port>` or `http://localhost:<port>`.
  `--store-timeout` (default 60 s) is how long it waits on a silent store before answering 502.
  Without `--store`, `serve.py` answers `GET /api/store/status` with `200 {"store": false}` (so the
  app's question on every start is not an error in the browser's console) and every other
  `/api/store/` request with `404 {"store": false}`.
- Run as a service, it would be a unit like this (generic example; nothing is installed by this
  repository):

  ```ini
  [Unit]
  Description=Idea Foundry project store
  [Service]
  ExecStart=/usr/bin/python3 -I /path/to/deploy/store.py --data /path/to/store --mirror /path/to/network-drive/Idea-Foundry --port 5498
  Restart=on-failure
  [Install]
  WantedBy=default.target
  ```

  `SIGTERM` stops it at once. Every write is atomic, and a mirror call stuck on a hung network
  mount is never waited for. The unit expects the network drive to be mounted, but does not need
  to wait for it: until the share is mounted and the marker file is visible the mirror shows as
  `unreachable` and catches up when it appears. With a systemd automount, the service's first look
  at the folder mounts the share; it keeps the mirror folder open only while it copies, so the
  automount can still expire when idle.

**Folders.** The same layout is used under `--data` and `--mirror`, so a person browsing either
folder can find a project without the app:

```
Projects/<Folder>/<Folder>.foundry.json                     the latest save, byte for byte as the app sent it
Projects/<Folder>/Earlier Saves/<Folder> - save 0007 - 2026-12-02 17.30.foundry.json
Projects/<Folder>/Exports/<file>.stl | .3mf | .step         exported meshes and STEP files
Projects/<Folder>/.store/project.json                       the project record
Projects/<Folder>/.store/geometry/save-<n>.json             a linked part's built solids at save n (derived; not mirrored)
Deleted Projects/<Folder> - deleted 2026-12-02 17.30/       a deleted project, moved whole
```

- Every save, the latest included, has its own numbered file under `Earlier Saves`, written once
  and never changed. `<Folder>.foundry.json` is a second name for the newest one: a hard link
  where the file system allows it, a copy otherwise. Any of these files opens in the app with
  **File ▸ Open**, so the mirror alone is enough to recover a project. Times in file names are
  the app host's local time; times in JSON are UTC (ISO 8601). On the data disk the latest file
  is usually the same file as its save (a hard link), so editing it in place there would change
  that save too. The store never does that. The mirror holds separate copies, and it refuses to
  copy a file whose bytes no longer match the sha256 recorded for it.
- `<Folder>` is the project name made safe for Linux, Windows (SMB) and macOS. `/ \ : * ? " < > |`
  become `-`; control and invisible formatting characters are dropped; leading and trailing
  dots and spaces are removed. A reserved Windows device name (`CON`, `NUL`, `COM1` …, also before
  a dot) gets a leading `_`. The name is cut to 60 characters and 120 UTF-8 bytes, and becomes
  `Untitled` if nothing is left. Two projects whose folders would be equal ignoring case get
  ` (2)`, ` (3)` …. The project id, not the folder or the name, is the identity, and two projects
  never share a folder.
- After a rename, the folder and the latest file take the new name. Earlier save files keep the
  name the project had when they were written.
- A save file is never replaced: if its name is already taken (by a file put there by hand), the
  new save gets ` (2)`, ` (3)` … before `.foundry.json`.
- `project.json` is `{format: "idea-foundry-store-project", version: 1, id, name, folder,
  created, deletedAt, saves: [{save, savedAt, bytes, sha256, machine, note, file, recovered?, uses?}],
  exports: {<name>: {bytes, sha256, savedAt}}}`. `recovered: true` marks a save that start-up
  adopted (see *Start-up* below); its note says why. `uses` (linked parts, below) is absent when the
  save links to nothing, and `null` for a save start-up adopted: what it links to is not known (the
  app treats it as possibly anything, and the next save records it again). Every field is checked
  when a record is read.
- `--data` has a top-level `.store/` folder for service state that is not project content: the
  lock, `tmp/`, rename and delete intents, drafts, the mirror journal (`mirror-pending/`), the
  mirror's copy records (`mirror-state.json`), the shared geometry cache entries
  (`geometry-cache/<project id>/<hash>.<steps>.entry`, derived data, below) and `displaced/<start time>/…`. That last one holds
  files the service found in its way and could not account for (see *Start-up*), moved there whole
  under their original path. The service never removes anything from it; look there when `status`
  lists a `displaced` problem (`status.data.displaced` counts its files and bytes).
- The mirror also has its marker file, a hidden `.store/drafts/<project id or unsaved>/<session>.foundry.json`
  copy of every draft, a hidden `.store/displaced/…` copy of the data disk's `.store/displaced/`
  (added to, never pruned), and `Replaced by store/<time>/…`: mirror files that were changed by
  hand, moved aside before the service wrote its own copy of that file (`status.mirror.replaced`
  counts its files and bytes).

**API.** Every address is under `/api/store/`. Answers are JSON unless they are a project or
export body, and always carry `Cache-Control: no-store` and no CORS header. An error is
`{error: "<text>", …}` with a 4xx or 5xx status.

*Request rules (all routes):*

- `Host` must be `127.0.0.1`, `localhost` or `[::1]` (any port), or an `--allow-host` name.
  `serve.py` passes the `Host` it received as `X-Forwarded-Host`, and the same rule applies to
  it. `X-Forwarded-Host` is only accepted on a request whose own `Host` is loopback.
- `POST`, `PUT` and `DELETE` must carry `X-Foundry-Store: 1`.
- If `Origin` is present, its host and port must equal the request's (forwarded) host, or it must
  be an `--allow-host` name. If `Sec-Fetch-Site` is present, it must be `same-origin` or `none`.
  `OPTIONS` (a CORS preflight) is answered 403. Breaking any of these rules gives 403.

  This is what stops a hostile web page. A page on another origin can only send requests without
  custom headers. A request with `X-Foundry-Store` needs a preflight, which is refused, and a
  request that arrives anyway carries the page's `Origin`. A page that rebinds its own DNS name to
  this host is same-origin to itself, but then carries its own name as `Host`.
- A body needs `Content-Length` (chunked: 411). It may be sent with `Content-Encoding: gzip`: it is
  decompressed while it streams, and the limits apply to the decompressed size. Any other
  encoding gives 415.
- `X-Foundry-Name`, `X-Foundry-Machine` and `X-Foundry-Note` are percent-encoded UTF-8
  (`encodeURIComponent`). `X-Foundry-Uses` (on `POST projects` and `PUT projects/<id>`) is
  percent-encoded JSON `[{id, save}]`: the store projects the save's linked parts come from, at
  most 500 distinct pairs of a valid project id and a save number of 1 or more (else 400). The
  header is at most 48 KB and must be a flat array of flat objects before it is parsed (else 400).
  It is recorded with that save in `project.json` (`uses`, absent when empty).
- JSON a client sends (request bodies, `X-Foundry-Uses`) that is nested too deeply to parse is
  refused with 400, like any other malformed JSON; so is such a file found on disk at start-up.
- Project ids match `^[a-z0-9]{16,32}$` and draft session ids match `^[A-Za-z0-9_-]{8,64}$`. Save
  numbers are `1`, `2` …. Any other path segment, an empty segment, `.` or `..` gives 400.
- A project body (a save or a draft) must be JSON whose first member is
  `"format": "idea-foundry-project"`, as `src/project.js` writes it (a UTF-8 BOM is allowed), and
  whose last character is `}`. Otherwise the answer is 400. The store does not otherwise look
  inside it.
- A GET of a body is sent gzip-compressed when the client accepts gzip. That answer has no
  `Content-Length` (the connection closes at its end), `Vary: Accept-Encoding`, and an `ETag`
  ending in `-gz"`. Bodies are always stored uncompressed. A body whose file on disk is not the
  size its record says is not served: `500 {error, damaged: true}`, and `status` lists it.
- An answer sent before the whole body was read (413, 403 …) is completed. The rest of the body is
  then read and dropped before the connection closes: 16 MB at full speed, then at most 64 KB every
  0.1 s, all within 2 s. The slow part stalls the sender, so it reads the answer and stops, and the
  client receives the answer instead of a connection reset. `serve.py` does the same.

*Status and projects:*

| Request | Answer |
| --- | --- |
| `GET status` | `{api: 1, mirror: {configured, state, pending, lastCopiedAt, lastError, lastReconcile, replaced}, data: {freeBytes, displaced, geometry, geometryCache}, problems, problemCount, time}`. `geometry` is `{files, bytes}` of the linked parts' solids the store keeps (below; counted again at most once a minute), which the Projects panel names once it passes 1 GB. `geometryCache` is `{entries, bytes, limit}` of the shared geometry cache entries (below). `state` is `ok`, `pending` (copies waiting, or a project or file that cannot be copied yet: `lastError` and `problems` say which), `unreachable` (the mirror folder is missing, lacks its marker file, is not on a mounted network drive or is on the data disk's mount, changed while a copy ran, or a call has not returned for 30 s), `error` (the copy thread stopped and is being restarted, or its last pass failed inside the service; `lastError` says how) or `off` (no `--mirror`). `replaced` and `displaced` are `{files, bytes}` of `Replaced by store/` on the mirror (`null` until the first reconcile has counted it) and of `.store/displaced/` on the data disk. `problems` is `[{kind, project, folder, detail, count?}]`, at most 100 shown (`problemCount` counts all). Serious kinds come first and have their own space: damaged or missing saves and exports (`damaged-save`, `damaged-export`, `missing-save`), held projects (`stuck`), skipped folders, projects start-up could not finish checking (`unchecked`), cancelled moves (`intent-cancelled`), steps after a commit that failed (`after-commit`), projects or files the mirror cannot copy (`mirror`), a stopped or failing copy thread, a journal or copy record that could not be written. Harmless kinds (`unknown-file`, `displaced`, `recovered`, `mirror-replaced`) are listed once per project and kind, with `count` when there are several (the service log lists each). A problem whose condition is known to have gone is removed: a project the mirror copies cleanly again, a damaged file whose copy now matches, a step after a commit that later works. Paths in problems, `lastError` and error answers are relative to `--data` or `--mirror`. Should the answer ever fail to encode, it is sent with every string made printable and a `statusError`. |
| `GET projects` | `{projects: [{id, name, folder, save, savedAt, bytes, machine, mirrored, exports, draft, problem, uses, usedInCount}]}`, sorted by name. `uses` is the latest save's list of linked parts (`[]` when none, `null` when not known: a save start-up adopted); `usedInCount` is how many live projects' latest saves use this project (a save whose uses are not known counts for none). `mirrored` is true when the latest save is on the mirror and nothing is waiting or failing. `exports` is a count. `draft` is the newest draft's `{session, machine, name, savedAt, baseSave}` or `null`. `problem` is `null` or the text of that project's first problem. Served from memory. |
| `POST projects` | Body plus `X-Foundry-Name` (required), `X-Foundry-Machine`, `X-Foundry-Note` and `X-Foundry-Session` (all optional). Creates the project and its save 1: `201 {id, name, folder, save: 1, savedAt}`. The unsaved draft of that session (`drafts/<session>`) is deleted. |
| `GET projects/<id>` | The latest body, with `ETag: "<id>-<save>"`, `X-Foundry-Save`, `X-Foundry-Name` (percent-encoded), `X-Foundry-Saved-At`, `X-Foundry-Sha256` and `X-Foundry-Machine`. `If-None-Match` gives 304. |
| `PUT projects/<id>` | Body plus `X-Foundry-Base-Save: <n>` or `force` (required, else 428), and optional `X-Foundry-Machine`, `X-Foundry-Note`, `X-Foundry-Session`. If `<n>` is the latest save: `201 {id, save, savedAt}`, a new save. If not: `409 {error, latest: {save, savedAt, machine}}`, and nothing is written. `force` saves as the newest regardless, keeping every earlier save. A body equal to the latest save (same sha256) gives `200 {id, save, savedAt, unchanged: true}` and writes nothing, whatever the base is (a client whose save was committed but whose answer was lost sends it again against its old base: that is its own save, not a conflict). A successful save (201 or 200) deletes this project's draft for `X-Foundry-Session`. `500 {error, uncertain: true}` means the disk did not confirm the commit: the project answers 503 until the service restarts, and the restart keeps the save either way. While a project is held like this, its numbered saves (`GET projects/<id>/saves/<n>`) can still be read. |
| `GET projects/<id>/saves` | `{id, name, saves: [{save, savedAt, bytes, sha256, machine, note, recovered?, uses?, geometry}]}`. `uses` is that save's own list of linked parts (absent when none, `null` when not known); the app checks Use Save for loops with it. `geometry` says whether that save's built solids are kept in the current format (below). |
| `GET projects/<id>/saves/<n>` | That save's body, with the same headers as the latest. |
| `POST projects/<id>/rename` | `{name}` → `{id, name, folder}` |
| `POST projects/<id>/duplicate` | `{name}` plus optional `X-Foundry-Machine` → `201 {id, name, folder, save: 1, savedAt, source: {id, save}}`. The new project's save 1 is the source's latest save. |
| `DELETE projects/<id>` | Moves the project to `Deleted Projects/`: `{id, deleted: true, deletedAt, folder, usedInCount}`. Allowed while other projects use it; `usedInCount` says how many (the app warns before it asks). |
| `GET deleted` | `{projects: [{id, name, folder, deletedAt, save, savedAt, bytes, usedInCount}]}` |
| `POST deleted/<id>/restore` | Moves it back (into a new folder if its name is taken): `{id, name, folder}`. |

A deleted project's bodies, saves and exports stay readable at the same addresses, with
`X-Foundry-Deleted: 1` (a linked part pinned to one of its saves keeps working). Writes to a
deleted project answer `410 {error, deleted: true}`. The service never permanently deletes
project data.

*Drafts* are unsaved work, kept so that a crash on one machine can be picked up on another. They
are not saves. There is one draft per session, overwritten each time. Each is also copied, one
way, to the mirror's hidden `.store/drafts/`, outside the project folders, and that copy is removed
when the draft is.

| Request | Answer |
| --- | --- |
| `PUT projects/<id>/drafts/<session>` | Body plus optional `X-Foundry-Base-Save: <n>`, `X-Foundry-Machine` and `X-Foundry-Name` (the project's name, for lists) → `{session, machine, name, savedAt, baseSave, bytes}` |
| `GET projects/<id>/drafts` | `{drafts: [{session, machine, name, savedAt, baseSave, bytes}]}`, newest first |
| `GET projects/<id>/drafts/<session>` | The body, with `X-Foundry-Base-Save`, `X-Foundry-Machine` and `X-Foundry-Saved-At` |
| `DELETE projects/<id>/drafts/<session>` | `{deleted: true}` (404 if there is none) |
| `PUT`, `GET`, `DELETE drafts/<session>` and `GET drafts` | The same, for a project that was never saved |

When the service starts, drafts of saved projects that are older than 30 days are moved to
`.store/displaced/`. Drafts of projects that were never saved never expire: they may be the only
copy of that work.

*Exports:*

| Request | Answer |
| --- | --- |
| `PUT projects/<id>/exports/<file>` | Binary body; `.stl`, `.3mf` or `.step` only (else 400). The name is made safe like a folder name, and a name equal ignoring case overwrites the existing file: `201` (new) or `200`, `{name, bytes, sha256, savedAt}`. A file at that name that the record does not account for is moved to `.store/displaced/` first. |
| `GET projects/<id>/exports` | `{exports: [{name, bytes, sha256, savedAt}]}` |
| `GET projects/<id>/exports/<file>` | The file (`model/stl`, `model/3mf` or `model/step`) |

*Linked parts:* a part is any store project inserted into another one (the app's *Linked parts*). The
store keeps, beside a save, the part's built solids as derived data, and answers what uses a project.

| Request | Answer |
| --- | --- |
| `PUT projects/<id>/saves/<n>/geometry` | A JSON document the app defines (`src/part-model.js`, format version 2: its first member `"format": "idea-foundry-part-geometry"`, its second `"project"`, an object whose first two members are `"id"` and `"save"`, equal to the address's; its last character `}`; else 400), at most 64 MB decompressed (413). `201 {id, save, bytes, sha256}` when none is kept (a kept file of an older format counts as none). `200` with `unchanged: true` when the same bytes are already kept (nothing is written). **The first geometry kept for a save wins:** different bytes answer `409 {error, conflict: true}` and change nothing, unless the request carries `X-Foundry-Replace-Geometry: 1` (any other value: 400), which the app sends only when it has just proved the kept copy bad (it does not read, is of an older format, says steps of the part failed, or was built from other content than the save's sha256); then `200` and the copy is replaced. 404 for a save that does not exist, 410 while the project is deleted. The body streams to `.store/tmp` first, with no lock held; it is then renamed into `Projects/<Folder>/.store/geometry/save-<n>.json` under the project's lock and the folder is `fsync`ed. 507 already when the upload would leave less than 656 MB free (256 MB plus one save of the largest size), so kept geometry can never make the store refuse a save. |
| `GET projects/<id>/saves/<n>/geometry` | That document (gzip when accepted), with `X-Foundry-Save`, `X-Foundry-Name` and `X-Foundry-Deleted` while deleted; `404 {error, geometry: false}` when none is kept, or when the kept file is of an older format or does not name this project and save (it counts as absent). `HEAD` says whether it exists. |
| `GET projects/<id>/used-in` | `{id, usedIn: [{id, name, save, pinned}]}`: the live projects whose **latest** save uses this one (`save`: their latest save; `pinned`: the save of this project they use), by name. It answers for a deleted project too. |

A save's geometry is never part of its identity: it is not in `project.json`, not in the change feed
and **not copied to the mirror** (copying it would mean hashing up to 64 MB per save into the
mirror's records, and the app re-creates it whenever it is missing). It moves with its project folder
(rename, delete, restore), a duplicate starts without it, and losing it only costs the time of one
rebuild.

**Pruning kept geometry.** It is derived data, so it is the one thing the service deletes: after each
geometry `PUT` is written, that project's kept geometry is pruned to the saves still wanted, which are
its latest save, the save just written, and every save that a live (not deleted) project's latest save
uses. Pruning removes only regular files directly in that project's `.store/geometry/` whose whole name
is `save-<n>.json` as the service writes it; anything else there (other names, folders, symbolic
links), and everything outside that folder, is never touched. A failure to prune is logged and never
fails the request. The app builds a pruned save's solids again if it ever needs them.

*Shared geometry cache entries:* the finished exact shapes of a document, as the app's geometry cache
keeps them in a browser (`src/geometry-cache.js`), shared through the store so that a project one
computer has built and saved opens on every other one without replaying its steps
(`src/geometry-share.js`). An entry is opaque bytes, gzip-compressed by the app and kept exactly as
sent, plus its index key: the engine build (`engine`, the content-hashed name of the release's
modeling worker and engine file), the cache format (`cacheFormat`), the app's encoding (`codec`), and
the hash and number of the document's step keys (its address, `<hash>.<steps>`: 16 lowercase hex
digits, a dot, the steps). Each entry also records where it came from: the project save it was built
from (`save`) and the label of the computer that sent it (`machine`). Entries are only useful between
browsers on the same release, since the engine build is part of the key: after an update every
project is built once again, on the first computer that opens it. Nothing clever is done about that.

| Request | Answer |
| --- | --- |
| `GET projects/<id>/geometry-cache[?engine=<e>&cacheFormat=<n>&codec=<n>]` | `{id, entries: [{key, engine, cacheFormat, codec, kind, steps, seal, size, costMs, bytes, sha256, save, savedAt, usedAt, machine}]}`, most recently used first, only those matching the query's fields when given. `kind` is `result` or `failure`; `seal` the app's 16-hex fingerprint of the entry's parts; `size` its decoded byte count; `costMs` how long its steps took to build; `bytes` and `sha256` those of the bytes kept; `save` the project save it was built from. `{id, entries: [], off: true}` when the store keeps none (`--geometry-cache-mb 0`). Answers for a deleted project too. |
| `PUT projects/<id>/geometry-cache/<hash>.<steps>` | The entry's bytes with `X-Foundry-Entry` (percent-encoded JSON `{engine, cacheFormat, codec, kind, steps, seal, size, costMs, save, sha256}`, at most 2,048 characters; `steps` must be the address's, `sha256` 64 hex digits; else 400) and optional `X-Foundry-Machine`. No `Content-Encoding` (415): the bytes are kept as sent. At most 256 MB, and never more than the whole room (413). **The bytes must match `sha256`:** else `400 {error, damaged: true}` and nothing is kept (they were damaged on the way). `201` with the entry's record when none is kept at that address; `200` with `unchanged: true` when the same bytes are (nothing written). **The first entry kept at an address wins:** other bytes answer `409 {error, conflict: true}`, unless `X-Foundry-Replace-Entry: 1` (any other value: 400), which the app sends only after Rebuild From Scratch; then `200` and replaced, but only by an entry built from the kept entry's save or a later one (else `409 {error, conflict: true}`). `save` must be a save the project has (404 before the body is read). 410 while the project is deleted, 507 when the upload would leave less than 656 MB free (as for a part's geometry) and `507 {error, off: true}` when the store keeps no entries. |
| `GET projects/<id>/geometry-cache/<hash>.<steps>` | The bytes (`application/octet-stream`, with `Content-Length`, never compressed again), `ETag: "<sha256>"` and `X-Foundry-Entry` (the record, percent-encoded JSON). `If-None-Match` gives 304; `HEAD` says whether it exists. `404 {error, entry: false}` when none is kept. A read makes it the most recently used. The bytes are checked against their sha256 as they are sent, and the last chunk is held back until the whole matches: bytes damaged on the store's disk are never sent whole (the connection is closed short) and the entry is removed. |

**What a client may do with entries, and no more:** list a project's entries, read one, add one at an
address that has none (the bytes must match the sha256 it sends and the save must exist), and replace
one with `X-Foundry-Replace-Entry: 1` by an entry built from the same save or a later one (the app does
this only for Rebuild From Scratch). There is no request to delete an entry or to have bytes refused:
**the service drops an entry only when its own check fails** (bytes that do not match their sha256
on the way in, a header or bytes found damaged on its disk) **or to make room** (below). Nothing one
computer finds wrong with an entry reaches the store; it stays in that browser (below). There is no
refusal list.

The store never looks inside an entry and the app never trusts one more than its own: it checks a
fetched entry exactly as it checks one from its own browser (format, engine build, every step key
in full, counts, the seal, shapes that read back) and rebuilds when anything is doubtful.

- *Kept:* in `--data/.store/geometry-cache/<project id>/<hash>.<steps>.entry`, one file per entry: a
  4,096-byte header (the entry's record as JSON, padded with spaces) and the bytes. The upload streams
  to `.store/tmp/` with a running sha256 and the size cap, without any lock; a body that ends before
  its `Content-Length` keeps nothing (400), and one whose sha256 is not the record's keeps nothing
  either. The header is written, the file `fsync`ed and renamed into place under the cache's own lock,
  and the folder `fsync`ed. An entry is whole or absent. Uploads of one address at the same time are
  decided under that lock: one is kept (201), the same bytes are `unchanged`, other bytes are 409.
- *Bounded:* at most 4 entries per project and `--geometry-cache-mb` (default 4,096 MB) in all; the
  least recently used go first (a read counts as a use; the file's time keeps the order across a
  restart). This is, with pruning a part's geometry, the only place the service deletes, and only
  files of its own names in that folder.
- *Never in the way of project data:* entries have their own folder and their own lock, which no save,
  draft, export or move takes, so a slow or failing entry never slows or fails a save; an upload's body
  is received with no lock held, so a save, a listing or a download of the same project goes ahead
  while a slow upload is still arriving (tested). Their uploads
  are refused (507) while less than 656 MB would be left, so a save of the largest size still fits.
  They are not in `project.json`, not in the change feed and **not copied to the mirror**; they do not
  move with a project folder (they are kept by project id) and stay readable while a project is
  deleted (its saves are). Losing them costs one rebuild.
- *Start-up* indexes the entries: a file of the service's own name whose header does not hold (not
  JSON, another address, not its record's size) is removed, as are the service's temp files there;
  anything else in that folder is left alone. A file found damaged while the service runs (its header,
  its size, or its bytes as they are sent) is removed at once and leaves the listing, so it never
  blocks a new upload to its address. A failure to index never stops start-up.

*What the app does with them* (`src/geometry-share.js`, in each document's modeling worker; nothing
without a store):

- *Upload:* only the entry of the document **as saved to the store** (a tab that is unchanged since
  its save, or that was opened from the store), once the cache has written it, while the worker is
  idle and the user is not in a command (a command that starts stops a running upload; it is tried
  again after). Unsaved states are never uploaded. One upload at a time per project in a browser, the
  newest saved state replacing one still waiting; nothing is sent when the store keeps an entry at
  that address already.
- *What a save uploads at most:* one entry, the saved state's, and only when the cache keeps it (its
  steps took 3 s or more to build, `WORTH_MS`, and it is at most 512 MB decoded, the browser's own
  room); at most 256 MB as sent (larger ones are not sent), typically a seventh of its decoded size
  (3.05 MB for the 21 MB entry measured below). Nothing when the store keeps that entry already (a
  document opened from the store and saved unchanged, or a save that only renames). Before sending,
  the app asks the store for the project's list once. Saves only ever change what is uploaded next:
  ten quick saves of a growing document upload the last one that is still the saved state when the
  worker is idle, not ten.
- *An upload never delays Save or Close:* it runs in the document's modeling worker after the save
  has finished, on its own connection; Save and the store's answer to it do not wait for it (the store
  receives it with no lock held, above), and closing the document ends the worker and the upload with
  it (nothing is kept from a body that did not arrive whole). Tested in the browser with an upload held
  back: Save and Close take as long as without one.
- *Fetch:* when a document opened through the store would rebuild steps and the store has a longer
  matching entry than the browser's own cache. The download is shown in the opening progress
  ("fetching the shapes built on Workshop PC (1.2 of 3.1 MB)"), stops when the document is closed,
  and gives up quietly (the document is rebuilt, no error shown) when the store does not answer within
  5 s, stalls for 15 s, or the fetch would not be worth it (below).
- *Asked once per opening, never from an edit:* the store is asked for a project's entries only while
  the document is being opened into a tab (from the store, or brought back by a reload), once per
  opening, never by an edit, commit, Undo, marker move or a replacement engine. An engine that
  replaces one in the middle of a session (after a crash, a Stop, Restart or a cancel it did not
  answer in time) does not ask the store either: it rebuilds, or reads the shapes kept on this
  computer, until the document is next opened. A store that did not answer, or a transfer that
  failed, is asked again at the next opening of the document, so a store that hangs costs an opening at most 5 s and never holds up an edit. With a
  store that never answers, editing a long document is as fast as with no store, also long after the
  30 s and 10 minutes after which earlier versions asked again (tested).
- *Said once when not used:* when the store had shapes for the document that the opening did not
  use, the status line says so once, with the opening's result, and why: *the project store's shapes
  were not used (the link to the store is slower than building the steps here); Engine ▸ Rebuild From
  Scratch replaces them with this computer's build*, or *this browser skips the project store's shapes
  as suspect (…)* when this browser skips the entry as wrong (below). Too large, too slow to fetch, cut
  short, damaged on the way, refused by a check or by the cache, or skipped for a read that crashed,
  hung or was interrupted all count. Tested in the browser with a download damaged on the way.
- *Fonts:* a document with sketch text reads kept or shared shapes while its font files load: the
  cache's keys depend on the recipe only and reading shapes needs no font. The evaluation itself waits
  for the fonts, because whether it touches the letters' outlines (a step after the kept ones, a
  profile of a sketch with text) cannot be told before it runs. Tested in the browser with the font
  files held back until the shapes were fetched and read. Every other request waits for its fonts in
  turn, and holds the engine's queue while it does: a request sent behind Rebuild From Scratch of a
  document with text, on a fresh engine that must fetch its fonts again, is answered only after the
  rebuild (tested in the browser).
- *Nothing a browser finds is told to the store.* A transfer that fails, is cut short or arrives
  damaged, and memory the browser could not get, say nothing about the entry: the document is rebuilt
  and the entry tried again later. Whole bytes that match the store's sha256 and then do not decode,
  fail a check, or whose shapes the cache refuses to read are skipped **by that browser only** (its
  own IndexedDB database, for that engine build: a new release starts afresh, and two releases open
  in one browser keep their own marks side by side, a release's marks untouched for 30 days being
  dropped); every other computer still uses the entry. That database is at version 2 (marks keyed by
  engine build and sha256): opening it upgrades a version 1 database of the first release with shared
  geometry, and **drops its marks** (they only ever cost a fetch: an entry skipped there is fetched
  and checked once more). While another tab holds the database at an older version and does not give
  way, or once a newer release has upgraded it, the marks of that engine live in memory instead,
  quietly, and a connection that opens only later is closed at once; a tab still running the first
  release gets a VersionError on each use of the marks, which that build catches (its engine then
  keeps no marks; nothing is shown). Tested in the browser with real IndexedDB. An entry another tab's cache evicted before it
  was read is a plain miss.
- *An engine that goes while reading fetched shapes:* the read is marked in the browser (with a Web
  Lock held while it reads) before the shapes go to OCCT's reader, until the cache has read them (or
  refused them), and the page knows which entry its engine is reading. The mark comes down before the
  evaluation goes on: an engine that goes later (replaying the remaining steps, meshing, waiting for
  fonts) is not held against the entry, a crash there included. When the engine goes with the mark
  up, the next engine is told why: one the page closed or replaced on its own account (Rebuild From
  Scratch, closing the document, the step reuse switch, the replacement of an engine that did not
  answer a cancel within the grace period or before a newer request) is no evidence against the entry;
  one the user stopped (Stop, Restart) is not either the first time, but a read of the same entry
  stopped twice in a row (one that hangs every time) makes that browser skip it; one that crashed or became unusable
  (out of memory, say) makes that browser skip the entry at once; one nobody knows of (the tab was
  reloaded or closed, or crashed whole) counts as an interruption, and two in a row make that browser
  skip it. A read that finishes starts the counts again. Either way that page fetches nothing more for
  the project, and the store keeps the entry for everyone else (tested: closing, Stop once and twice,
  reload and out of memory during the read, each leaving the entry usable by another computer; Stop
  after the read, twice, and the grace replacement after a cancel during the read, counting nothing).
- *Rebuild From Scratch* (Engine menu): every step of the open document is built again on a fresh
  engine, reading neither the shapes kept on this computer nor shared ones; this computer's entries of
  the document are deleted, nothing more is fetched for the project in that page, and when the saved
  document's entry is uploaded it replaces the store's entry at that address. This is the only way an
  entry is removed or replaced from a client.

*Trust.* Shared entries add a way to change what a project shows without changing the project:
**anyone who can write to the store can put an entry whose step keys match a project but whose shapes
are wrong** (another size, another hole), and every computer that opens the project would show those
shapes and export them (STEP, STL) without any new save appearing in the project's history, until the
entry is replaced or evicted. The app's checks find damaged entries, not forged ones: the step keys
and the seal are computed from the entry itself. This is the same trust the store already asks for
(whoever can write to it can also write a project), but it is less visible. To keep it visible:

- each entry records the save it was built from and the label of the computer that sent it, and the
  status after opening says so: "Opened "Bracket" · save 12 · 309 steps · shapes from Workshop PC
  (save 12)", instead of "shapes kept from last time";
- Rebuild From Scratch shows the model as this computer builds it, and its build replaces the shared
  entry;
- an entry can only be added where none is, or replaced through Rebuild From Scratch by one built from
  the same save or a later one: no client can delete an entry or keep other computers from using it,
  and one computer's failed read never removes an entry for the others;
- a store that should not be trusted this way can turn shared entries off (`--geometry-cache-mb 0`).

*Measured* (`npm run bench:geometry-share`: the built app, a real store on the same machine, Chromium's
network emulation for the link; a generated project of 27 drilled and patterned blocks, 297 steps):

- *Entry size:* 21,090,047 bytes in the browser's cache (27 bodies), 22,460,628 bytes encoded, **3,052,373
  bytes sent and kept by the store** (gzip: 7.4 times smaller). A fetched entry counts 23,079,839 bytes
  in the receiving browser's cache: parts the builder's entry shares are carried once per use.
- *Cold rebuild* (a browser with nothing kept, the store with no entry): 11.4 to 11.6 s from Open to a
  settled page, every one of the 297 steps replayed.

| Link (both ways) | Upload (in the background) | Download | Open from the store | Replayed |
| --- | --- | --- | --- | --- |
| unthrottled (same machine) | 0.52 s | 0.36 s | 1.8 s | 0 |
| 100 Mbit/s | 0.73 s | 0.62 s | 2.0 s | 0 |
| 20 Mbit/s | 1.7 s | 1.6 s | 3.1 s | 0 |
| 5 Mbit/s | 5.4 s | 5.2 s | 6.9 s | 0 |
| 2 Mbit/s | 12.7 s | given up after 1.5 s | 13.4 s (rebuilt) | 297 |

"Download" is the fetch itself (list, transfer, sha256, decode, checks, into the browser's cache);
"Open" is from Open to a settled page, about 1.5 s more than the download (reading the shapes and
preparing the display), against 11.5 s for the cold rebuild. Uploads only cost background traffic.
**For this project fetching stops being worth it at about 2.5 Mbit/s** (3.05 MB in about 10 s). The app
decides this for every entry, from the build time recorded with it (`costMs`) and its decoded size
(reading counted at 60 ms per MB, `READ_MS_PER_MB`, from these measurements): before a fetch starts
when this engine has measured the link already (an earlier transfer), else from the transfer's own
pace after 1.5 s. Below that speed it rebuilds; on a first fetch over a slow link that costs the 1.5 s
it took to tell (13.4 s instead of 11.5 s above).

*Changes and the mirror:*

| Request | Answer |
| --- | --- |
| `GET changes?since=<cursor>&wait=<s>` | `{cursor, reset, changes: [{id, kind, save, name}]}`. `kind` is `created`, `saved`, `renamed`, `deleted`, `restored` or `export`. Without `since`, the answer is the current cursor and no changes. `reset: true` means the cursor is from an earlier run of the service, or older than the last 10,000 changes: list the projects again. `wait` (0 to 25 s, optional) holds the answer until a change arrives, so both plain polling and long polling work. When 32 long polls are already waiting, the answer comes at once with `retryAfter: 2` and a `Retry-After: 2` header: ask again after that many seconds. |
| `POST mirror/reconcile` | `{deep?: true}` → `202 {queued: true}`; 409 without a mirror. The result appears in `status.mirror.lastReconcile`: `{at, deep, projects, copied, errors, unknownOnMirror, unknownCount}`. |

*Limits:* project, draft and export bodies 400 MB (413; the same as `MAX_PROJECT_BYTES`); shared
geometry cache entries 256 MB, 4 per project, `--geometry-cache-mb` in all (above); JSON
requests 64 KB; names 400 characters; machine labels 100; notes 1,000; 20 drafts per project and
50 unsaved drafts; 500 exports per project (409 beyond these counts); 100 request headers of at
most 64 KB each; 32 waiting long polls. A request that sends nothing for 60 s is dropped. The
answer is 507 when an upload would leave less than 256 MB free on the data disk (656 MB for a
linked part's geometry, above). This is checked
before the upload and again for every 8 MB it writes, since a gzip body can grow far past its
`Content-Length`; the partial upload is removed.

**Consistency.** A crash at any point leaves either the old state or the new one:

- Every file is first written as a temp file (`.~if-<random>.tmp`), flushed, `fsync`ed and renamed
  into place with `os.replace`, and then its folder is `fsync`ed.
- An upload streams to `.store/tmp/` with a running sha256 and the size cap before any lock is
  taken. Nothing is held in memory but one 1 MB chunk.
- *Create and duplicate* build the whole project folder in `.store/tmp/` and rename it into
  `Projects/` in one step.
- *Save N:* (1) the upload is moved to `Earlier Saves/<save N file>` without replacing anything
  (a hard link and an unlink of the temp name, or a check and a rename where hard links are
  refused); (2) `project.json` is rewritten listing save N, which is the commit; (3)
  `<Folder>.foundry.json` is re-pointed at the save N file. If (2) fails, the save file is removed:
  it was never committed or acknowledged. If the new `project.json` is in place but its folder
  cannot be `fsync`ed, the outcome is uncertain, so nothing is removed and the project is held
  (503) until a restart. The steps after the commit (the latest file, the session's draft, the
  change feed, the mirror journal) never fail the request. A failure there is logged and listed in
  `problems`; start-up and the hourly reconcile are the backstop.
- *Export:* the file is renamed into `Exports/`, then recorded in `project.json`.
- *Rename, delete and restore:* (1) an intent `.store/intents/<id>.json` records the move; (2) the
  folder is renamed (a case-only rename on a case-insensitive disk goes through a temp name); (3)
  `project.json` gets the new name, folder and `deletedAt`; (4) the latest file is linked under its
  new name, and the old name is removed only if it still holds the latest save and is a separate
  directory entry (on a case-insensitive disk it is renamed instead); (5) the intent is removed.
- *Concurrency:* one lock per project serialises its saves, drafts and exports, so two saves
  against the same base cannot both succeed. A structure lock, always taken before a project's
  lock, covers create, duplicate, rename, delete and restore. Readers open files under the
  project's lock and never see a partial file. An exclusive `flock` on `.store/lock` stops a
  second service from using the same folder.
- *Start-up* removes `.store/tmp/` and finishes every intent (steps 2 to 5 are safe to repeat).
  An intent whose folder has not moved yet is finished only if no save was committed after it was
  written (the intent records the latest save; for an intent of an earlier version, its file time
  decides). Otherwise it is cancelled: the intent file is moved to `.store/displaced/`, the project
  stays where it is, and `problems` lists `intent-cancelled`. An intent that cannot be finished
  holds its project (503 for writes, `stuck` in `problems`) until the next start; it is never
  replayed later unnoticed. Then, for every project folder, start-up removes the service's own temp
  files and brings the folder to a committed state. It never deletes or overwrites a file it cannot
  account for:
  - Dot-files and the files operating systems leave in folders (`.DS_Store`, a Mac's `._<name>`
    twins, `Thumbs.db`, `desktop.ini`) are never adopted, displaced or counted, anywhere.
  - Files in `Earlier Saves` whose whole name is a save file name (`<folder> - save 0007 - <date
    time>[ (2)].foundry.json`) but are not in `project.json` are *adopted* as saves, in order, when
    they are numbered latest + 1, latest + 2 …, each is the only file with its number, each is a
    whole project body, and none holds the bytes of a listed save. A whole body starts like one and
    ends with `}`; up to 64 MB it also parses as JSON, and above that the whole file is scanned in
    bounded memory: every string closed, every `{` and `[` closed by its match, and the one
    top-level object closing exactly at the end (this proves the file was not cut off; it does not
    check numbers and punctuation in between). Such a file is an upload that was renamed into
    place but whose commit never happened, or a save a mirror had copied before its record. The
    client was never told that upload succeeded, but the body is complete and its sha256 is
    recorded now, so keeping it is harmless (sending the same body again answers 200). An adopted
    save has `recovered: true`, the file's time as `savedAt` and no machine label. A save-like name
    that the record could not hold (not UTF-8, or with a control character or backslash) is left
    where it is and reported. Every other such file (a duplicate number, a gap, a truncated or
    foreign file) is moved to `.store/displaced/`. Files that are not named like save files are left
    where they are and only reported.
  - When a listed save's own file is missing, or does not hold its recorded bytes, and another file
    (an unlisted save file, or the latest file) holds exactly those bytes, the save's file is put
    back from it under its recorded name, as a second name or a copy; a damaged file in the way is
    moved to `.store/displaced/` first. Bytes of a listed save are never adopted as a newer save.
  - A latest file that holds none of the listed saves (replaced by hand, or copied by a mirror
    ahead of its record) is adopted as the next save if it is a whole project body, and moved to
    `.store/displaced/` otherwise. Then the latest file is pointed at the latest save. Editing the
    latest file *in place* on the data disk changes its save too (they are one file); start-up
    compares each save file's and the latest file's size with the record and lists a mismatch as
    `damaged-save`, changing nothing, and a deep reconcile also finds a change that kept the size.
  - It records export files that are missing from the record or newer than it, and drops records
    of exports that are gone. Only names the export-name rules leave unchanged (`.stl`, `.3mf` or `.step`)
    are exports; anything else in `Exports/` is left alone and reported once per project.
  - A folder whose name is not valid UTF-8, or whose `project.json` is missing or fails the checks,
    is skipped. It is left untouched, not served, and listed in `problems`; the other projects load
    as usual. Of two folders with the same project id (a restore next to a stale copy), the one
    with the higher latest save (then the newer `savedAt`) is served and the other is skipped the
    same way; neither is changed.
  - If a step of this repair fails (a file that cannot be read, an `fsync` that fails), the
    project's record is read again from disk, since repair may already have rewritten it, and
    served as it is there (`unchecked` in `problems`); a record older than the one on disk is never
    served. If even that fails, the project is held (503, `stuck`) until the next start, and only
    its numbered saves can be read.

  The index is rebuilt from the folders. Symlinks inside the store are never followed: a path with
  one is refused.

**Mirror.** The copy is strictly one way, store to mirror:

- One background thread makes every mirror file system call; a request never touches the mirror,
  so a save succeeds and answers promptly whether the mirror is there, missing or hung. No error
  ends that thread. If it ever stops, it is restarted within 5 s, and `status` shows `error` until
  a pass succeeds. A copy record or journal entry that cannot be written is retried, and `status`
  says so meanwhile.
- Each pass first checks the mirror folder (the marker, and the mount described under *Running
  it*), then opens it and reaches every mirror path through that open folder
  (`/proc/self/fd/<n>/…`), never by name from the top. Before each project the folder, its marker
  and its mount are checked again; if anything changed (the share was unmounted, or mounted again),
  the pass stops and the next one starts from the check. A file being written when the share drops
  goes on to the share it started on or fails; it cannot land in the bare mount point on the local
  disk. What remains: the rest of the project being copied at that moment is written the same
  way, through the open folder, before the next check, and without `/proc` (not Linux) paths are
  reached by name, so there a share that drops between the check and a write is not noticed until
  the next project.
- The journal is one file per project waiting to be copied (`.store/mirror-pending/<id>`), so a
  restart resumes. Copying a project makes the mirror's copy equal to the store's current state,
  which is idempotent, keeps each project in order, and folds repeated saves into one copy.
- A project is copied in a fixed order: its saves, oldest first; its exports; `project.json`; and
  its latest file last. So the mirror's record never lists a save the mirror lacks, and a copy that
  stops part way leaves an older, consistent state plus whole save files. If the data disk is lost
  and `--data` is restored from the mirror, start-up adopts those files, and no save that reached
  the mirror is lost.
- Each file is written to a temp file beside its destination and `fsync`ed. Its cached pages are
  then dropped (`posix_fadvise(DONTNEED)`, where available), so the read-back comes from the server
  and not the NFS client's cache. It is read back and checked against the recorded size and sha256,
  and only then renamed into place.
- What was copied (size, mtime, sha256) is kept in `.store/mirror-state.json`. A file whose size or
  mtime differs is hashed again; a deep reconcile hashes every file.
- Failures are kept per project and per file. A failed mirror call first has the mirror folder
  checked again: if the folder, its marker or its mount is gone, the mirror is `unreachable`.
  Otherwise the failure is that file's or project's alone (a folder the OS refuses, a file in use,
  a name the server will not take, a copy that does not read back the same). A project that cannot
  be copied waits, with its own backoff (5 s doubling to 5 minutes, at once after a new change),
  behind every other project, and is listed in `problems` while every other project is copied,
  in the queue and in a reconcile; it might also have been moved or removed by hand while the
  service runs, or the mirror might have a file in its way. Within a project, every sound file is
  still copied. A store file that cannot be read, or no longer matches its recorded size
  and sha256, is not copied: the mirror keeps whatever copy it has, and the file is listed as
  damaged. The record is still copied, since it lists that save just as the store's does. It is
  held back only when a save is missing on the mirror for a reason on the mirror's side.
- A mirror file that is not what the service last wrote there, for example one changed by hand, is
  never overwritten. It is moved to `Replaced by store/<time>/<its path>` at the mirror root before
  the service writes its own copy, and listed in `problems`. A file whose time no longer matches
  the copy record (a server or tool that rewrites times, copy records restored from elsewhere or
  lost) still counts as the service's own when its bytes are the ones recorded for it, or, for the
  latest file, any listed save, or, for `project.json`, a record of the same project that lists
  only the store's saves. The hidden draft copies are the service's alone: they are overwritten,
  never moved aside. When the mirror's copy of a project has
  saves that the store does not have (the store was restored from something older), that project is
  left alone on the mirror and listed in `problems` until a person decides.
- When the mirror folder is missing (or lacks its marker file) or a call fails, `status` says `unreachable`, the store
  retries with backoff (5 s doubling to 5 minutes, sooner after a new change) and catches up when
  the folder comes back. A call that has not returned for 30 s also shows as `unreachable`.
  Python cannot interrupt a hung NFS call, so it can only ever stall the mirror thread.
- A full reconcile runs at start-up, hourly and on `POST mirror/reconcile`. It queues anything in
  the store that is missing or different on the mirror. A deep reconcile (`{deep: true}`) hashes
  every file on both sides. It also checks the store's own saves and exports against their recorded
  sha256 and lists any mismatch as damaged, changing nothing.
- Files that exist only on the mirror are never read back into the store and never deleted. They
  are listed as `unknownOnMirror` (including draft and displaced copies under the hidden `.store/`
  that no copy record lists); the only exception is the service's own leftover temp files. A
  folder on the mirror that cannot be listed is named in `lastReconcile.errors`.
  The service only moves a project folder (and its latest file) that it wrote itself, on rename,
  delete and restore, and moves changed files into `Replaced by store/`. A mirror folder in the way
  that the service did not write is left alone, and that project waits (`lastError` and `problems`
  say why). The copy of a deleted draft is removed.
- `READ ME - Idea Foundry store.txt` is written at the mirror root only if no such file exists.

**Tests.** `tests/store.test.js`, `tests/store-mirror.test.js` and the store cases in
`tests/serve.test.js` run `store.py` and `serve.py` on free ports with temp folders
(`tests/store-repair.test.js`, `tests/store-startup.test.js`, `tests/store-restore.test.js` and
`tests/store-casefold.test.js` cover start-up repair, restoring from an interrupted mirror and
case-insensitive disks; `tests/store-mirror-faults.test.js` single mirror files that fail, odd names
and drifted times; `tests/store-mount.test.js` the mount check; `tests/store-geometry-cache.test.js` the shared geometry
cache entries). Test-only environment hooks stop
the service between the steps of a save or a move or after a number of mirror copies, hold the copy
thread before a project or a file, give it a mount table to read, shorten its timings (and the
full-parse size), simulate a hung mirror, and switch on faults: refused hard links, a failed
`fsync`, a full disk, an unwritable journal or copy record, a stopping copy thread, a failing step
of start-up repair or of an intent, a mirror file the OS refuses, a copy that does not read back
the same. These variables do nothing when unset. `tests/store-parts.test.js` covers linked parts (geometry per save, `uses`, `used-in`, the
request rules on the new routes); `tests/linked-parts.test.js` and `tests/part-geometry.test.js` the
app's rules and the exact worker; `npm run test:browser:linked-parts`
(`tests/linked-parts-browser-runner.js`) runs the whole feature through the real page against a real
store, with two browser contexts as two computers, then without a store
(`LINKED_PARTS_EVIDENCE=<folder>` also writes screenshots).

