#!/usr/bin/env python3
"""Keep every Idea Foundry project and every save in one store, copied to a mirror folder.

One process, standard library only, bound to 127.0.0.1. deploy/serve.py forwards the
prefix /api/store/ to it unchanged (`serve.py --store http://127.0.0.1:<port>`). The
document docs/PROJECT_STORE.md describes the same contract for people; this docstring
is the reference the app's client is written from.

Running
    store.py --data /path/to/store --mirror /path/to/network/share/Idea\\ Foundry --port 5498
    --data DIR        the store on local disk (must exist). Required.
    --mirror DIR      a copy of every committed change, normally on a network drive. Optional.
                      It counts as there only when its root holds the file .idea-foundry-mirror,
                      created once by the operator (`touch .idea-foundry-mirror` in the mounted
                      share); the service never creates it, nor the mirror root.
                      It must also be on a network drive: the mount in effect at it in
                      /proc/self/mountinfo (the longest mount point holding it; of several at that
                      point the last listed, as an automounted NFS share sits on its autofs entry)
                      must be of a network type (nfs, nfs4, cifs, smb3, smbfs, fuse.sshfs, ceph, 9p)
                      and not the mount of --data; autofs alone means "not mounted". Without
                      /proc/self/mountinfo (not Linux): another device than --data.
    --mirror-fs-type NAME another file system type that counts as a network drive. Repeatable.
    --mirror-same-device  skip the mount checks (tests, single-disk setups); the marker is still
                      required. Without it a mirror that fails them counts as unreachable.
    --port N          0 picks a free port. The chosen address is printed on stdout.
    --allow-host NAME a host name the app is also reached at (the HTTPS proxy's name). Repeatable.
    --geometry-cache-mb MB  room for shared geometry cache entries (default 4096; 0: none kept).

Folders (identical under --data and --mirror)
    Projects/<Folder>/<Folder>.foundry.json            the latest save, byte-identical to the upload
    Projects/<Folder>/Earlier Saves/<Folder> - save 0007 - 2026-12-02 17.30.foundry.json
    Projects/<Folder>/Exports/<file>.stl | .3mf | .step
    Projects/<Folder>/.store/project.json              the project record (see below)
    Projects/<Folder>/.store/geometry/save-<n>.json    a part's built solids at save n (derived; see Linked parts)
    Deleted Projects/<Folder> - deleted 2026-12-02 17.30/   a deleted project, moved whole
  --data also has .store/ at the top: the lock, drafts, the mirror journal, temp files, and
  .store/displaced/<start time>/<path>: files start-up or a write found in the way and could not
  account for, moved there whole and never removed by the service. --mirror also has the marker,
  .store/drafts/<project id | unsaved>/<session>.foundry.json (a hidden copy of every draft),
  .store/displaced/ (a copy of the data disk's, added to and never pruned) and
  "Replaced by store/<time>/<path>" (mirror files changed by hand, moved aside before the service
  wrote its own copy).
  Every save, the latest included, is kept as its own "save N" file under Earlier Saves; the
  top-level <Folder>.foundry.json is a second name for the newest one (a hard link where the
  file system allows, else a copy). Save files are written once and never changed. Times in file
  names are the store host's local time; times in JSON are UTC ISO 8601. After a rename, earlier
  save files keep the name the project had when they were written. A save file name already in
  use gets " (2)", " (3)" ... before ".foundry.json"; an existing file is never replaced.
  <Folder> is the display name made safe for Linux, Windows (SMB) and macOS: no / \\ : * ? " < > |
  or control characters, no leading or trailing dots or spaces, no reserved Windows device name
  (CON, NUL, COM1 ...: prefixed with "_"), at most 60 characters and 120 UTF-8 bytes. Two projects
  whose folders would compare equal ignoring case get " (2)", " (3)" ... The project id, not
  the folder, is the identity.

project.json (machine-readable record; the commit record of every save)
    {format: "idea-foundry-store-project", version: 1, id, name, folder, created, deletedAt,
     saves: [{save, savedAt, bytes, sha256, machine, note, file, recovered?, uses?}],
     exports: {<name>: {bytes, sha256, savedAt}}}
  recovered: true marks a save adopted at start-up (see Start-up); its note says from where.
  uses: [{id, save}] the store projects that save's linked parts come from (X-Foundry-Uses); absent when none;
        null for a save adopted at start-up (not known: the app treats it as possibly anything).
  Every field is checked when the record is read; a record that fails is reported, not used.

API (all under /api/store/; JSON unless a body is a project or an export; every response has
Cache-Control: no-store and never any CORS header)
  Request rules
    Host must be 127.0.0.1, localhost, [::1] (any port) or an --allow-host name. serve.py adds
    X-Forwarded-Host (the Host it received); the same rule applies to it.
    Every POST, PUT and DELETE must carry "X-Foundry-Store: 1". When Origin is present its host
    must equal the request's (forwarded) host or be an --allow-host name. When Sec-Fetch-Site is
    present it must be "same-origin" or "none". OPTIONS is answered 403. Violations: 403.
    Bodies need Content-Length (chunked: 411). Content-Encoding may be gzip (decompressed while
    streaming; limits apply to the decompressed size) or identity (anything else: 415).
    X-Foundry-Name, X-Foundry-Machine and X-Foundry-Note are percent-encoded UTF-8. X-Foundry-Uses is percent-encoded
    JSON [{id, save}]: at most 500 distinct pairs of a project id (the id rule below) and a save number >= 1; else 400.
    Project ids match ^[a-z0-9]{16,32}$, draft session ids ^[A-Za-z0-9_-]{8,64}$, save numbers are
    1, 2, ... Anything else in a path: 400. Errors: {error: "<text>", ...} with a 4xx/5xx status.
    An answer sent before the whole body was read (413, 403 ...) ends the answer, then reads and
    drops the rest (16 MB at full speed, then at most 64 KB every 0.1 s, within 2 s) before closing,
    so the client sees it instead of a connection reset.
  Bodies
    A project body (save, draft) must be JSON whose first member is "format": "idea-foundry-project"
    (as src/project.js writes it; a UTF-8 BOM is allowed) and whose last character is "}"; else 400.
    GET of a body sends gzip (no Content-Length, connection closed at the end) when the client
    accepts it, with Vary: Accept-Encoding and an ETag ending -gz". A body whose file size is not
    the recorded size is not served: 500 {error, damaged: true}, and it is listed in problems.
  GET  status            {api: 1, mirror: {configured, state: ok|pending|unreachable|error|off, pending,
                          lastCopiedAt, lastError, lastReconcile, replaced: {files, bytes} | null},
                          data: {freeBytes, displaced: {files, bytes}, geometry: {files, bytes}},
                          problems: [{kind, project, folder, detail, count?}], problemCount, time,
                          statusError?}
                          state error: the copy thread stopped (it is restarted) or its last pass
                          failed inside the service (lastError says how); pending: copies waiting,
                          or a project or file that cannot be copied yet. problems (at most 100
                          shown, problemCount counts all) lists what a person should look at.
                          Serious kinds first, in their own space: damaged-save, damaged-export,
                          missing-save, stuck, skipped, unchecked, intent-cancelled, after-commit,
                          mirror (a project or file the mirror cannot copy), mirror-worker,
                          mirror-error, mirror-records, mirror-journal. Harmless kinds (unknown-file,
                          displaced, recovered, mirror-replaced) once per project and kind, with
                          count when several. A problem whose condition has gone (a clean copy, a
                          later successful step) is removed. Paths are relative to --data or
                          --mirror. replaced and displaced count "Replaced by store/" on the mirror
                          (null until a reconcile counted it) and .store/displaced/ on the data disk;
                          geometry counts the kept geometry of every project (recounted at most once a minute).
                          If the answer cannot be encoded, every string is made printable and
                          statusError says so: status never fails on its own content.
  GET  projects          {projects: [{id, name, folder, save, savedAt, bytes, machine, mirrored,
                          exports, draft: {session, machine, savedAt, baseSave} | null, problem, uses, usedInCount}]}
                          problem: null, or the text of that project's first problem. uses: the latest
                          save's uses ([] when none, null when not known); usedInCount: how many live projects'
                          latest saves use it.
  POST projects          body + X-Foundry-Name (required), X-Foundry-Machine, X-Foundry-Note,
                          X-Foundry-Session, X-Foundry-Uses -> 201 {id, name, folder, save: 1, savedAt}. The unsaved
                          draft of that session (drafts/<session>) is deleted.
  GET  projects/<id>     latest body; ETag "<id>-<save>", X-Foundry-Save, X-Foundry-Name,
                          X-Foundry-Saved-At, X-Foundry-Sha256, X-Foundry-Machine; If-None-Match -> 304.
                          Readable while deleted (X-Foundry-Deleted: 1), as are saves and exports.
  PUT  projects/<id>     body + X-Foundry-Base-Save: <n> | force (required, else 428),
                          X-Foundry-Machine, X-Foundry-Note, X-Foundry-Session, X-Foundry-Uses.
                          201 {id, save, savedAt} a new save (its uses recorded with it); 200 {id, save, savedAt, unchanged: true}
                          when the body equals the latest save (sha256), whatever the base, and
                          nothing is written;
                          409 {error, latest: {save, savedAt, machine}} when <n> is not the latest
                          save and nothing is written; "force" saves as the newest regardless.
                          Drafts of X-Foundry-Session for this project are deleted on success (201
                          or 200). 500 {error, uncertain: true}: the disk did not confirm the commit;
                          the project answers 503 until the service is restarted, which keeps the
                          save either way. A held project's numbered saves stay readable.
  GET  projects/<id>/saves        {saves: [{save, savedAt, bytes, sha256, machine, note, recovered?, uses?, geometry}]}
                                  uses: that save's own (absent when none, null when not known). geometry: whether
                                  that save's built solids are kept in the current format (below).
  GET  projects/<id>/saves/<n>    that save's body (same headers as the latest).
  POST projects/<id>/rename      {name} -> {id, name, folder}
  POST projects/<id>/duplicate   {name} -> 201 {id, name, folder, save: 1, savedAt, source: {id, save}}
  DELETE projects/<id>           -> {id, deleted: true, deletedAt, folder, usedInCount}; moved to Deleted Projects.
                                 Allowed while other projects use it (usedInCount says how many).
  GET  deleted                   {projects: [{id, name, folder, deletedAt, save, savedAt, bytes, usedInCount}]}
  POST deleted/<id>/restore      -> {id, name, folder}
  Writes to a deleted project: 410 {error, deleted: true}. Nothing is ever destroyed by the API.
  Drafts (unsaved work; one per session, overwritten each time; copied to the mirror's hidden .store/drafts/)
    PUT    projects/<id>/drafts/<session>  body + X-Foundry-Base-Save (optional), X-Foundry-Machine,
                                           X-Foundry-Name (optional: the project name, shown in lists)
                                           -> {session, machine, name, savedAt, baseSave, bytes}
    GET    projects/<id>/drafts            {drafts: [{session, machine, name, savedAt, baseSave, bytes}]}
    GET    projects/<id>/drafts/<session>  the body (X-Foundry-Base-Save, X-Foundry-Machine, X-Foundry-Saved-At)
    DELETE projects/<id>/drafts/<session>  {deleted: true}
    PUT|GET|DELETE drafts/<session>, GET drafts: the same for a project that was never saved.
    Drafts of saved projects older than 30 days are moved to .store/displaced/ at start-up. Drafts
    of never-saved projects never expire: they may be the only copy of that work.
  Exports
    PUT projects/<id>/exports/<file>  binary body; .stl, .3mf or .step only; the name is made safe like a
                                      folder name and returned; a name equal ignoring case
                                      overwrites -> 201 (new) or 200 {name, bytes, sha256, savedAt}.
                                      A file at that name the record does not account for is
                                      moved to .store/displaced/ first.
    GET projects/<id>/exports         {exports: [{name, bytes, sha256, savedAt}]}
    GET projects/<id>/exports/<file>  the file
  Linked parts
    GET  projects/<id>/used-in      {id, usedIn: [{id, name, save, pinned}]}: the live projects whose latest save
                                    uses this one (save: their latest save; pinned: the save of this one they use),
                                    by name. Answers for a deleted project too.
    PUT  projects/<id>/saves/<n>/geometry  a JSON document the app defines (the built solids of save n, format version 2:
                                    its first member "format": "idea-foundry-part-geometry", its second "project", whose
                                    first members "id" and "save" equal the address's; its last character "}"; at most
                                    64 MB decompressed; else 400 / 413) -> 201 {id, save, bytes, sha256} when none is kept
                                    (a kept file of an older format counts as none); 200 with unchanged: true when the same
                                    bytes are kept (nothing written); 409 {error, conflict: true} when different bytes are
                                    kept: the first one kept wins, unless X-Foundry-Replace-Geometry: 1 (the app proved the
                                    kept copy bad), then 200 and replaced. 404 for a save that does not exist, 410 while the
                                    project is deleted; 507 while less than GEOMETRY_RESERVE would be left. Streamed to
                                    .store/tmp first, then renamed into .store/geometry/ under the project's lock (atomic,
                                    fsynced); then the project's kept geometry is pruned to the saves still wanted (its
                                    latest, the one written, every save a live project's latest save uses): the one place
                                    the service deletes, only regular files named save-<n>.json in that folder.
    GET  projects/<id>/saves/<n>/geometry  that document (gzip when accepted; X-Foundry-Save, X-Foundry-Name,
                                    X-Foundry-Deleted while deleted); 404 {error, geometry: false} when none is kept (or
                                    the kept file is of an older format). HEAD says whether it exists.
    Geometry is never part of a save's identity: not in project.json, not in the change feed, not copied to the mirror
    (it is derived data the app re-creates when missing). It moves with its project folder (rename, delete, restore).
  GET  changes?since=<cursor>[&wait=<s>]  {cursor, reset, changes: [{id, kind, save, name}], retryAfter?}
       kind: created | saved | renamed | deleted | restored | export. Without since: the current
       cursor and no changes. reset: true when the cursor is from another run of the service or
       too old: list again. wait (0..25 s) holds the answer until a change arrives. With 32 long
       polls already waiting, the answer comes at once with retryAfter: 2 and Retry-After: 2: ask
       again after that many seconds.
  Shared geometry cache entries (EntryCache; the app's side is src/geometry-share.js)
    GET    projects/<id>/geometry-cache[?engine=&cacheFormat=&codec=]  {id, entries: [{key, engine, cacheFormat, codec,
                                    kind, steps, seal, size, costMs, bytes, sha256, save, savedAt, usedAt, machine}]},
                                    most recently used first ({entries: [], off: true} with --geometry-cache-mb 0).
    PUT    projects/<id>/geometry-cache/<hash16>.<steps>  opaque bytes (no Content-Encoding: kept as sent; at most 256 MB)
                                    with X-Foundry-Entry (percent-encoded JSON {engine, cacheFormat, codec, kind, steps,
                                    seal, size, costMs, save, sha256}: save is the project save the entry was built from,
                                    sha256 that of the bytes sent) -> 201 record; 200 unchanged (same bytes); 400
                                    {damaged: true} when the bytes do not match sha256; 409 {conflict: true} (other bytes:
                                    the first one kept wins) unless X-Foundry-Replace-Entry: 1; 409 {refused: true} for
                                    bytes proved bad; 410 deleted; 507 under GEOMETRY_RESERVE free or off.
    GET    projects/<id>/geometry-cache/<key>  the bytes (octet-stream, Content-Length, ETag "<sha256>", X-Foundry-Entry);
                                    404 {entry: false} when none. A read counts as a use. The bytes are checked against
                                    their sha256 as they are sent: damaged ones are cut short (the last chunk is never
                                    sent) and the entry removed, as is one whose header is found damaged.
    DELETE projects/<id>/geometry-cache/<key>  the app proved the entry bad [If-Match: "<sha256>": only while it holds
                                    those bytes, else 412] -> {deleted, refused}; those bytes are refused for the project
                                    from then on (also after a 404 or 412 when If-Match names them; the newest 64).
    Kept in .store/geometry-cache/<id>/<key>.entry (a 4096-byte JSON header, then the bytes), written via .store/tmp and
    renamed, and <id>/refused.json; at most 4 entries per project and --geometry-cache-mb in all, least recently used out
    (file times keep the order across restarts). Derived data under its own leaf lock: never in project.json or the feed,
    never mirrored, never taken by a save.
  POST mirror/reconcile  {deep?: bool} -> 202 {queued: true}; result in status.mirror.lastReconcile.
  Limits: project, draft and export bodies 400 MB (413); JSON requests 64 KB; display names 400
  characters; machine labels 100, notes 1000; 20 drafts per project, 50 unsaved drafts, 500
  exports per project (409 beyond); 100 request headers of 64 KB each (the http.server limits);
  32 waiting long polls; a request that sends nothing for 60 s is dropped; 507 when the data disk
  would have under 256 MB left (656 MB for a part's geometry; checked before an upload and again for
  every 8 MB it writes, since a gzip body grows past its Content-Length); X-Foundry-Uses at most 48 KB;
  JSON nested too deeply to parse is a 400 like any malformed JSON.

Order of operations (a crash at any point leaves the old state or the new one)
  Every file is written as a temp file (".~if-<random>.tmp") in its final folder or in
  --data/.store/tmp, flushed and fsynced, renamed into place with os.replace, and the folder fsynced.
  Upload: the body streams to .store/tmp with a running sha256 and size cap before any lock is taken.
  Create / duplicate: the whole project folder is built in .store/tmp and renamed into Projects/.
  Save N: (1) move the upload to Earlier Saves/<save N file> without replacing anything (a hard link
    and an unlink of the temp name; a check and a rename where hard links are refused); (2) write
    project.json listing save N: this is the commit; (3) point <Folder>.foundry.json at the save N
    file. If (2) fails, the save file is removed (never committed, never acknowledged); if the new
    project.json is in place but its folder fsync fails, nothing is removed: the project is stuck
    (503) until a restart. Steps after the commit (the latest file, the draft, the change feed, the
    mirror journal) never fail the request; a failure is logged and listed in problems.
  Export: rename into Exports/, then record it in project.json.
  Rename, delete, restore: (1) write an intent to .store/intents/<id>.json; (2) rename the folder
    (a case-only rename on a case-insensitive disk goes through a temp name); (3) write project.json
    (name, folder, deletedAt); (4) relink the latest file under its new name and remove the old name
    (only if it still equals the latest save and is a separate directory entry); (5) remove the intent.
  Start-up, under an exclusive lock on .store/lock: remove .store/tmp; finish every intent (steps
    2-5 are idempotent). An intent whose folder has not moved yet is finished only if no save was
    committed after it was written (its "save"; for an older intent, its file time); otherwise it is
    cancelled (the intent file moved to .store/displaced/, the project left where it is, problem
    intent-cancelled). An intent that cannot be finished holds its project (stuck, 503) until the
    next start. Then for every project folder remove the service's temp files and bring it to a
    committed state without deleting or overwriting anything it cannot account for:
    - Dot-files and OS droppings (.DS_Store, ._<name>, Thumbs.db, desktop.ini) are never adopted,
      displaced or counted.
    - Unlisted files in Earlier Saves whose whole name is a save file name are adopted, in order, as
      saves N = latest+1, latest+2 ... while each is the only file with its number, a whole project
      body (it starts like one and ends with "}"; up to 64 MB it parses as JSON, above that the
      whole file is scanned: strings closed, brackets matched, one object ending at the end) and not
      the bytes of a listed save: an upload renamed into place whose commit never happened (the
      client was never told; the body is complete and its sha256 is recorded now), or save files a
      mirror copied ahead of its record. Adopted entries carry recovered: true, the file's mtime as
      savedAt and no machine. A save-like name the record cannot hold (not UTF-8, a control
      character, a backslash) is left alone and reported. Every other unlisted "save N" file is moved
      to .store/displaced/; files that are not save files are left alone (reported).
    - A listed save whose file is missing or not its recorded bytes is put back (link or copy) from
      another file holding exactly those bytes; a damaged file in the way is displaced first.
    - A latest file that holds none of the listed saves (replaced by hand, or copied ahead of its
      record) is adopted as the next save when it is a whole project body, else moved to
      .store/displaced/; then the latest file is pointed at the latest save. A save or latest file
      whose size is not the record's is reported as damaged-save; nothing is changed.
    - Export files missing from project.json or newer than their record are recorded (re-hashed);
      records of missing exports are dropped. Only names the export-name rules leave unchanged are
      exports; other files there are reported once and left alone.
    A folder whose name is not UTF-8 or whose project.json is missing or fails the checks is skipped,
    left untouched and listed in problems; of two folders with one id, the one with the higher latest
    save (then the newer savedAt) is served and the other skipped, neither changed. When a repair
    step fails, the record is read again from disk and served as it is there (unchecked), or, if
    that fails too, the project is held (stuck) until the next start: a record older than the one on
    disk is never served. The project index is rebuilt from the folders; nothing else is trusted.

Mirror (one way: store -> mirror)
  One background thread does every mirror file system call; requests never touch the mirror. The
  journal is a file per project waiting to be copied (.store/mirror-pending/<id>, "drafts", "displaced");
  copying makes the mirror's copy of that project equal to the store's current state, so it is
  idempotent and repeated changes coalesce. A project is copied in this order: its saves oldest
  first, its exports, project.json, the latest file last; so the mirror's record never lists a save
  the mirror lacks, and a copy stopped part way is an older consistent state plus save files that
  start-up adopts after a restore from the mirror. A file is copied to a temp file beside its
  destination, fsynced, dropped from the client's page cache (posix_fadvise DONTNEED), read back and
  checked against the recorded size and sha256, then renamed into place. What was copied (size,
  mtime, sha256) is kept in .store/mirror-state.json; a file whose size or mtime differs is hashed
  again, and still counts as the service's own when its bytes are the recorded ones (or, for the
  latest file, any listed save; for project.json, a record of this project listing only the store's
  saves). A mirror file that is not what the service wrote there is moved to
  "Replaced by store/<time>/" before the service writes its own, never overwritten (the hidden draft
  copies are overwritten); a mirror copy whose record has saves the store does not have is left
  alone and that project waits (problems).
  Each pass checks the root (marker and mount), opens it, and reaches every mirror path through
  that open folder (/proc/self/fd/<n>/...), so a write in flight when the share drops goes to the
  share it started on or fails, and never lands in the bare mount point. Before each project the
  root, marker and mount are checked again; a change ends the pass (the rest of the project being
  copied at that moment still goes through the open folder; without /proc paths are by name).
  Failures are per project and per file: after a failed mirror call the root is checked again,
  and only if it is gone is the mirror unreachable. A project that cannot be copied (a folder the
  OS refuses, a copy that does not read back the same, its folder moved by hand, a file in the way)
  waits with its own backoff behind the others and is listed in problems while the others are
  copied, in the queue and in a reconcile; within a project every sound file is still copied. A
  store file that is unreadable or no longer matches its record is not copied (the mirror keeps
  whatever copy it has) and is listed as damaged; the record is still copied unless a save is
  missing on the mirror for a reason on the mirror's side. A full reconcile runs at start-up,
  hourly and on request; a deep one also hashes every save and export in the store against its
  record and lists mismatches, changing nothing. Files that exist only on the mirror are never read
  or deleted (reported as unknownOnMirror, orphaned draft and displaced copies too), except the
  service's own temp files; the only moves are project folders (and their latest file) the service
  wrote itself, on rename, delete and restore, and the moves into "Replaced by store/". Draft copies
  are removed when the draft is; displaced copies never are. "READ ME - Idea Foundry store.txt" is
  written at the mirror root only if absent. The mirror counts as unreachable while its root is
  missing, lacks the marker file, fails the mount checks (see --mirror), or changed during a pass. A
  mirror call that takes longer than 30 s shows the mirror as unreachable; shutdown never waits for
  it. No error ends the copy thread; if it ever stops it is restarted within 5 s, and status shows
  "error" until a pass succeeds.
"""

import argparse
import errno
import fcntl
import hashlib
import json
import math
import os
import re
import secrets
import shutil
import signal
import socket
import stat
import sys
import threading
import time
import traceback
import unicodedata
import zlib
from collections import deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlsplit

API_VERSION = 1
PREFIX = "/api/store/"
MAX_BODY = 400 * 1024 * 1024  # src/project.js MAX_PROJECT_BYTES; exports and drafts too.
MAX_JSON_REQUEST = 64 * 1024
MAX_NAME = 400
MAX_LABEL = 100
MAX_NOTE = 1000
MAX_DRAFTS = 20
MAX_UNSAVED_DRAFTS = 50
MAX_EXPORTS = 500
MAX_GEOMETRY = 64 * 1024 * 1024  # A part's built solids (the app's 50 MB import budget of BRep text, plus its JSON around it).
MAX_USES = 500  # Store projects one save may link to (X-Foundry-Uses).
FOLDER_CHARS = 60
FOLDER_BYTES = 120
FREE_RESERVE = 256 * 1024 * 1024
# A part's geometry is derived data: its upload is refused (507) while less than this would be left, so that after any geometry
# write a save of the largest size still fits above FREE_RESERVE. A cache can never make the store refuse a save.
GEOMETRY_RESERVE = FREE_RESERVE + MAX_BODY
# Shared geometry cache entries (EntryCache; derived data, like a part's geometry kept under GEOMETRY_RESERVE).
CACHE_DIR = "geometry-cache"  # --data/.store/geometry-cache/<project id>/<hash>.<steps>.entry
MAX_CACHE_ENTRY = 256 * 1024 * 1024  # Bytes of one entry as sent (compressed).
CACHE_ENTRIES_PER_PROJECT = 4
CACHE_LIMIT = 4 * 1024 * 1024 * 1024  # Bytes of every entry together (--geometry-cache-mb).
CACHE_HEADER = 4096  # Each entry file starts with its record as JSON, padded to this many bytes.
MAX_ENGINE = 512
ENTRY_RECORD_FORMAT = "idea-foundry-geometry-entry"
ENTRY_KEY_RE = re.compile(r"\A[0-9a-f]{16}\.[1-9][0-9]{0,6}\Z")
ENTRY_FILE_RE = re.compile(r"\A([0-9a-f]{16}\.[1-9][0-9]{0,6})\.entry\Z")
SEAL_RE = re.compile(r"\A[0-9a-f]{16}\Z")
MAX_ENTRY_HEADER = 2048  # Characters of X-Foundry-Entry, percent-encoded.
REFUSED_FILE = "refused.json"  # --data/.store/geometry-cache/<project id>/refused.json: the sha256 of entries proved bad
REFUSED_FORMAT = "idea-foundry-refused-entries"
REFUSED_PER_PROJECT = 64  # The newest are kept.
MAX_USES_HEADER = 48 * 1024  # Characters of X-Foundry-Uses, percent-encoded (500 pairs need at most about 42 KB).
SPACE_CHECK_EVERY = 8 * 1024 * 1024  # Free space is checked again after each 8 MB an upload writes.
DRAFT_MAX_AGE = 30 * 86400
CHUNK = 1024 * 1024
# After an answer sent before the body was read: read and drop DRAIN_BYTES at full speed, then at most
# DRAIN_TRICKLE every DRAIN_PAUSE s (which stalls the sender, so it reads the answer and closes), all within
# DRAIN_SECONDS; then close. Closing with unread data would reset the connection and lose the answer.
DRAIN_BYTES = 16 * 1024 * 1024
DRAIN_TRICKLE = 64 * 1024
DRAIN_PAUSE = 0.1
DRAIN_SECONDS = 2.0
FULL_CHECK_BYTES = 64 * 1024 * 1024  # A file adopted at start-up up to this size is parsed as JSON in full (TIMING full_check).
PROBLEMS_SHOWN = 100
GZIP_LEVEL = 1  # Project JSON shrinks about tenfold even at level 1, at several hundred MB/s.
CHANGES_KEPT = 10000
LONG_POLL_MAX = 25
MAX_WAITERS = 32
RETRY_AFTER = 2  # Seconds a long poll refused for too many waiters is told to wait.
RECORD_FORMAT = "idea-foundry-store-project"
README_NAME = "READ ME - Idea Foundry store.txt"
MARKER_NAME = ".idea-foundry-mirror"  # Created once by the operator at the mirror root; never by the service.
REPLACED_DIR = "Replaced by store"  # Mirror files the service found changed by hand are moved here, not overwritten.
DRAFTS_KEY = "drafts"  # The mirror journal's name for "the drafts changed"; not a valid project id.
DISPLACED_KEY = "displaced"  # ... and for "a file was moved into .store/displaced/".
LINK_UNSUPPORTED = (errno.EPERM, errno.EXDEV, errno.ENOTSUP, errno.EOPNOTSUPP, errno.EMLINK, errno.ENOSYS)
TMP_PREFIX = ".~if-"
TMP_SUFFIX = ".tmp"
UNSAVED = "unsaved"  # The drafts folder of projects never saved; not a valid project id.
UNKNOWN_USES = "unknown"  # _save_entry: what this save links to is not known (a save adopted at start-up): "uses": null.

ID_RE = re.compile(r"\A[a-z0-9]{16,32}\Z")  # \Z, not $: "$" also matches before a final newline.
SESSION_RE = re.compile(r"\A[A-Za-z0-9_-]{8,64}\Z")
SAVE_RE = re.compile(r"\A[1-9][0-9]{0,8}\Z")
SHA_RE = re.compile(r"\A[0-9a-f]{64}\Z")
# The whole name of a save file as the store writes it: "<folder> - save 0007 - 2026-12-02 17.30[ (2)].foundry.json".
SAVE_FILE_RE = re.compile(r"\A.+ - save ([0-9]{4,}) - [0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}\.[0-9]{2}(?: \([0-9]{1,3}\))?\.foundry\.json\Z", re.S)
PROJECT_HEAD = re.compile(rb'\A(?:\xef\xbb\xbf)?[ \t\r\n]*\{[ \t\r\n]*"format"[ \t\r\n]*:[ \t\r\n]*"idea-foundry-project"[ \t\r\n]*[,}]')
# A part's geometry document (format version 2 and later): its first member is the format, the second the project, whose first two
# members are the id and the save, so the service can check cheaply that a document is of the address it is put at. A kept file
# without this head (an older format) counts as absent.
_WS = rb"[ \t\r\n]*"
GEOMETRY_HEAD = re.compile(rb"\A" + _WS + rb"\{" + _WS + rb'"format"' + _WS + rb":" + _WS + rb'"idea-foundry-part-geometry"' + _WS + rb"," + _WS
                           + rb'"project"' + _WS + rb":" + _WS + rb"\{" + _WS + rb'"id"' + _WS + rb":" + _WS + rb'"([a-z0-9]{16,32})"' + _WS
                           + rb"," + _WS + rb'"save"' + _WS + rb":" + _WS + rb"([1-9][0-9]{0,8})" + _WS + rb"[,}]")
# The only names the service writes in a project's .store/geometry/, and the only ones its pruning may delete.
GEOMETRY_FILE_RE = re.compile(r"\Asave-([1-9][0-9]{0,8})\.json\Z")
# X-Foundry-Uses before it is parsed: a flat JSON array of flat objects (no nesting, so parsing is shallow and cheap).
FLAT_USES = re.compile(r"\A\s*\[\s*(?:\{[^{}\[\]]*\}\s*(?:,\s*\{[^{}\[\]]*\}\s*)*)?\]\s*\Z")
FORBIDDEN = re.compile(r'[<>:"/\\|?*\x00-\x1f\x7f]')
UNSAFE_PIECE = re.compile(r"[\x00-\x1f/\\]")
RESERVED = {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"} | {
    f"{kind}{digit}" for kind in ("COM", "LPT") for digit in "123456789\u00b9\u00b2\u00b3"
}
LOOPBACK = {"127.0.0.1", "localhost", "::1"}
EXPORT_TYPES = {".stl": "model/stl", ".3mf": "model/3mf", ".step": "model/step"}
# Mount types that count as a network drive for --mirror (extended with --mirror-fs-type).
NETWORK_FS_TYPES = {"nfs", "nfs4", "cifs", "smb3", "smbfs", "fuse.sshfs", "ceph", "9p"}
OS_DROPPINGS = {"thumbs.db", "desktop.ini"}  # Besides every dot-file (".DS_Store", "._<name>" ...).
MAX_SERIOUS = 500  # Serious problems kept (damaged, stuck, skipped ...); their own space, never taken by the rest.
MAX_GROUPS = 200  # Harmless problems (unknown, displaced, recovered, replaced files) are grouped per project and kind.
HARMLESS = {"unknown-file", "displaced", "mirror-replaced", "recovered"}


# --- Test-only hooks -------------------------------------------------------------------------
# TEST ONLY. tests/store.test.js sets these to stop the service at named points (to check what a
# crash there leaves behind), to shorten its timings and to make mirror calls hang. They are never
# set in an installation and do nothing when unset.
_TEST_HOOK = os.environ.get("FOUNDRY_STORE_TEST_HOOK", "")  # "<point>:exit" or "<point>:pause"
_TEST_STALL = os.environ.get("FOUNDRY_STORE_TEST_MIRROR_STALL", "")  # mirror calls wait while this file exists
_TEST_FAULTS = os.environ.get("FOUNDRY_STORE_TEST_FAULTS", "")  # a folder: fault <name> is on while <folder>/<name> exists
_TEST_MIRROR_STOP = int(os.environ.get("FOUNDRY_STORE_TEST_MIRROR_STOP_AFTER", "0") or 0)  # exit after N mirror copies
_TEST_MOUNTINFO = os.environ.get("FOUNDRY_STORE_TEST_MOUNTINFO", "")  # a file read instead of /proc/self/mountinfo
TIMING = {"retry": 5.0, "retry_max": 300.0, "watchdog": 30.0, "reconcile": 3600.0, "socket": 60.0, "supervise": 5.0,
          "full_check": float(FULL_CHECK_BYTES)}  # Lowered by tests.
for _item in filter(None, os.environ.get("FOUNDRY_STORE_TEST_TIMING", "").split(",")):
    _key, _, _value = _item.partition("=")
    if _key in TIMING:
        TIMING[_key] = float(_value)


def test_hook(point):
    """TEST ONLY: exit at once, or announce and hang, when FOUNDRY_STORE_TEST_HOOK names this point."""
    name, _, action = _TEST_HOOK.rpartition(":")
    if not _TEST_HOOK or name != point:
        return
    print(f"TEST-HOOK {point}", flush=True)
    if action == "exit":
        os._exit(99)
    while action == "pause":
        time.sleep(3600)


def test_stall():
    """TEST ONLY: hold a mirror call while the stall file exists, as a hung network mount would."""
    while _TEST_STALL and os.path.exists(_TEST_STALL):
        time.sleep(0.05)


def test_fault(name):
    """TEST ONLY: the content of fault file <name> in the faults folder, or None when it is off."""
    if not _TEST_FAULTS:
        return None
    try:
        with open(os.path.join(_TEST_FAULTS, name), "rb") as source:
            return source.read().decode("utf-8", "replace").strip()
    except OSError:
        return None


def test_fail(name, code=errno.EIO, path=None):
    """TEST ONLY: raise the OSError a failing disk would (naming path, as the OS does), while fault <name> is on."""
    if test_fault(name) is not None:
        if path is None:
            raise OSError(code, f"{os.strerror(code)} (test fault {name})")
        raise OSError(code, f"{os.strerror(code)} (test fault {name})", path)


def test_mirror_fault(what, args):
    """TEST ONLY: a mirror call fails with EACCES while fault mirror-eacces is on and one of its path
    arguments contains the fault file's text (one folder or file the OS refuses)."""
    text = test_fault("mirror-eacces")
    if text and any(isinstance(arg, str) and text in arg for arg in args):
        raise PermissionError(errno.EACCES, f"{os.strerror(errno.EACCES)} (test fault mirror-eacces)")


def test_hold(point, number=0):
    """TEST ONLY: announce a point of the mirror thread and wait there while fault mirror-hold names it
    (its text is "<point>" or "<point> <from number>")."""
    text = test_fault("mirror-hold")
    if not text:
        return
    name, _, start = text.partition(" ")
    if name != point or number < int(start or 0):
        return
    print(f"TEST-HOOK mirror:{point} {number}", flush=True)
    while test_fault("mirror-hold") == text:
        time.sleep(0.02)


# --- Small helpers ---------------------------------------------------------------------------
class StoreError(Exception):
    """A request that cannot be done; becomes a JSON error answer."""

    def __init__(self, status, message, **extra):
        super().__init__(message)
        self.status = status
        self.body = {"error": message, **extra}


class Unsafe(Exception):
    """A path inside the store that would leave it or pass through a symlink."""


def log(message):
    print(f"store: {message}", file=sys.stderr, flush=True)


def utc_now():
    return datetime.now(timezone.utc)


def iso(moment):
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def parse_iso(text):
    """Seconds since the epoch of an iso() time; 0 when it is not one."""
    try:
        return datetime.strptime(text, "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc).timestamp()
    except (TypeError, ValueError):
        return 0.0


def stamp(moment):
    """Local time for file names: 2026-12-02 17.30 (no colon, which Windows refuses)."""
    return moment.astimezone().strftime("%Y-%m-%d %H.%M")


def stamp_seconds(moment):
    return moment.astimezone().strftime("%Y-%m-%d %H.%M.%S")


ISO_RE = re.compile(r"\A[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z\Z")


def is_iso(text):
    return isinstance(text, str) and bool(ISO_RE.match(text)) and parse_iso(text) > 0


def printable(text):
    """A file name from the disk as text that JSON can carry (undecodable bytes shown as \\xNN). Every
    string taken from a directory listing passes through here before it reaches JSON or a problem."""
    text = str(text)
    try:
        return text.encode("utf-8", "surrogateescape").decode("utf-8", "backslashreplace")
    except UnicodeEncodeError:  # A lone surrogate that is not an undecodable byte.
        return text.encode("utf-8", "backslashreplace").decode("utf-8")


def json_safe(value):
    """value with every string made printable: the last resort before an answer is encoded."""
    if isinstance(value, str):
        return printable(value)
    if isinstance(value, dict):
        return {printable(key): json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(item) for item in value]
    return value


_ROOTS = []  # [(absolute root, its name in messages)]: --data and --mirror, longest first.
_ANCHOR_RE = re.compile(r"/proc/self/fd/[0-9]+/?")


def add_root(path, label):
    for root in {path, os.path.realpath(path)}:
        _ROOTS.append((root.rstrip(os.sep) or os.sep, label))
    _ROOTS.sort(key=lambda item: -len(item[0]))


def relative_text(text):
    """A message with the store's absolute paths made relative to their root (--data or --mirror), as it
    goes into problems, lastError and error answers; the service log keeps the full text."""
    text = _ANCHOR_RE.sub("", printable(text))  # The mirror thread reaches the mirror through its folder's fd.
    for root, label in _ROOTS:
        text = text.replace(root + os.sep, "").replace(root, label)
    return text


def error_text(error):
    """An exception as a short message without host paths."""
    if isinstance(error, StoreError):
        return relative_text(error.body["error"])
    if isinstance(error, OSError) and error.strerror:
        where = getattr(error, "filename", None)
        return relative_text(f"{error.strerror}: {where}" if where else error.strerror)
    return relative_text(str(error) or repr(error))


def name_ok(name):
    """Whether a name found on disk may be recorded as a file name in project.json: what parse_record
    accepts (no separator or control character, not empty, "." or ".."), and valid UTF-8."""
    if not isinstance(name, str) or name in ("", ".", "..") or UNSAFE_PIECE.search(name):
        return False
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def is_dropping(name):
    """Dot-files and the files operating systems leave in folders (".DS_Store", "._<name>" twins from a
    Mac, Thumbs.db, desktop.ini): start-up never adopts, displaces or counts them."""
    return name.startswith(".") or name.lower() in OS_DROPPINGS


def fold(name):
    return unicodedata.normalize("NFC", name).casefold()


def tmp_name():
    return f"{TMP_PREFIX}{secrets.token_hex(8)}{TMP_SUFFIX}"


TMP_RE = re.compile(r"\A" + re.escape(TMP_PREFIX) + r"[0-9a-f]{16}" + re.escape(TMP_SUFFIX) + r"\Z")


def is_tmp(name):
    """Exactly the names tmp_name() makes: the only files start-up and reconcile remove as temp files."""
    return bool(TMP_RE.match(name))


def new_id():
    alphabet = "abcdefghijklmnopqrstuvwxyz0123456789"
    return "".join(secrets.choice(alphabet) for _ in range(20))


def checked(root, *parts):
    """root/parts, refusing a component that is empty, '.', '..', holds a separator or control
    character, or is a symlink on disk. Every store path is built with this."""
    path = root
    exists = True
    for part in parts:
        for piece in part.split("/"):
            if piece in ("", ".", "..") or UNSAFE_PIECE.search(piece):
                raise Unsafe(f"unsafe path component {piece!r}")
            path = os.path.join(path, piece)
            if exists:
                try:
                    mode = os.lstat(path).st_mode
                except FileNotFoundError:
                    exists = False
                    continue
                if stat.S_ISLNK(mode):
                    raise Unsafe(f"symlink inside the store: {path}")
    return path


def fsync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def remove_quietly(path):
    try:
        os.unlink(path)
    except FileNotFoundError:
        pass


class ReplacedUnsynced(OSError):
    """os.replace put the new file in place, but its folder could not be fsynced: after a crash the
    folder may hold the old file or the new one. Callers must treat the write as possibly done."""


def write_atomic(path, data):
    """Write bytes so that path holds either its old content or all of data. Raises
    ReplacedUnsynced when the new content is in place but not confirmed on disk; any other error
    means path still holds its old content."""
    folder = os.path.dirname(path)
    tmp = os.path.join(folder, tmp_name())
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    try:
        with os.fdopen(fd, "wb") as out:
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp, path)
    except BaseException:
        remove_quietly(tmp)
        raise
    try:
        if os.path.basename(path) == "project.json":
            test_fail("record-dirsync")
        fsync_dir(folder)
    except OSError as error:
        raise ReplacedUnsynced(error.errno, f"{error.strerror or error} (after the new file was put in place)") from error


def place_new(source, target):
    """Rename source to target, failing with FileExistsError instead of replacing a file already
    there (a hard link and an unlink; where hard links are refused, a check and a rename, which is
    safe because the caller holds the only lock that writes into that folder)."""
    try:
        test_fail("link", errno.EPERM)
        os.link(source, target)
    except FileExistsError:
        raise
    except OSError as error:
        if error.errno not in LINK_UNSUPPORTED:
            raise
        if os.path.lexists(target):
            raise FileExistsError(errno.EEXIST, "a file of that name already exists", target) from None
        os.rename(source, target)
        return
    os.unlink(source)


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=1) + "\n").encode("utf-8")


def loads(data):
    """json.loads for text from a client or a file: a nesting too deep for the parser (RecursionError) is a ValueError like any
    other malformed JSON, so it is refused (400) or reported instead of failing the request (500) or start-up."""
    try:
        return json.loads(data)
    except RecursionError:
        raise ValueError("the JSON is nested too deeply") from None


def read_json(path, limit=16 * 1024 * 1024):
    with open(path, "rb") as source:
        data = source.read(limit + 1)
    if len(data) > limit:
        raise ValueError(f"{path} is too large")
    return loads(data)


def copy_file(source, target):
    """Copy to a new file target (must not exist), flushed and fsynced."""
    with open(source, "rb") as src:
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
        with os.fdopen(fd, "wb") as out:
            shutil.copyfileobj(src, out, CHUNK)
            out.flush()
            os.fsync(out.fileno())


def link_or_copy(source, target):
    """Make target a second name for source (or a copy where hard links are refused), atomically."""
    folder = os.path.dirname(target)
    tmp = os.path.join(folder, tmp_name())
    try:
        try:
            test_fail("link", errno.EPERM)
            os.link(source, tmp)
        except OSError as error:
            if error.errno not in LINK_UNSUPPORTED:
                raise
            copy_file(source, tmp)
        os.replace(tmp, target)
    except BaseException:
        remove_quietly(tmp)
        raise
    fsync_dir(folder)


def link_new(source, target):
    """Make target, which must not exist (else FileExistsError), a second name for source: a hard
    link, or an exclusive copy where hard links are refused."""
    try:
        test_fail("link", errno.EPERM)
        os.link(source, target)
        return
    except FileExistsError:
        raise
    except OSError as error:
        if error.errno not in LINK_UNSUPPORTED:
            raise
    tmp = os.path.join(os.path.dirname(target), tmp_name())
    try:
        copy_file(source, tmp)
        place_new(tmp, target)
    finally:
        remove_quietly(tmp)  # Gone already once placed.


def file_sha(path):
    digest = hashlib.sha256()
    with open(path, "rb") as source:
        for chunk in iter(lambda: source.read(CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def project_body_ok(path, size):
    """Whether a file found on disk is a whole project body: it starts like one and ends with "}";
    up to FULL_CHECK_BYTES it also parses as a JSON object, and above that json_shape_ok() scans it
    whole. Used before adopting a file that no record lists, so a truncated or foreign file is set
    aside instead."""
    with open(path, "rb") as source:
        head = source.read(65536)
        if not PROJECT_HEAD.match(head):
            return False
        source.seek(max(0, size - 4096))
        tail = source.read().rstrip(b" \t\r\n")
        if not tail.endswith(b"}"):
            return False
        source.seek(0)
        if size <= TIMING["full_check"]:
            try:
                value = loads(source.read().decode("utf-8-sig"))
            except ValueError:
                return False
            return isinstance(value, dict) and value.get("format") == "idea-foundry-project"
        return json_shape_ok(source)


_SHAPE_IN_STRING = re.compile(rb'["\\\x00-\x1f]')
_SHAPE_OUTSIDE = re.compile(rb'["{}\[\]]')
_SHAPE_MAX_DEPTH = 100000


def json_shape_ok(source):
    """Scan a whole file in 1 MB pieces, in bounded memory (the standard library has no streaming JSON
    parser). Outside strings it follows { } [ ] with a stack and checks that each closer matches its
    opener; inside strings it follows backslash escapes and refuses raw control characters. The file
    must be one object (after an optional BOM and whitespace) that closes exactly at its end, with
    only whitespace after it.
    What this proves: the file was not cut off part way (a truncated body that happens to end in "}"
    leaves an object or array open, or a string unclosed) and its structure is balanced. What it does
    not prove: that numbers, literals, commas and colons between the structural characters are valid
    JSON. A file that fails is set aside, not adopted."""
    stack = bytearray()
    in_string = escaped = started = closed = False
    first = True
    while True:
        chunk = source.read(CHUNK)
        if not chunk:
            break
        if first:
            first = False
            if chunk.startswith(b"\xef\xbb\xbf"):
                chunk = chunk[3:]
        pos, end = 0, len(chunk)
        if escaped and pos < end:
            pos, escaped = pos + 1, False
        while pos < end:
            if closed:
                if chunk[pos:].strip(b" \t\r\n"):
                    return False
                break
            if not started:
                rest = chunk[pos:].lstrip(b" \t\r\n")
                if not rest:
                    break
                if rest[:1] != b"{":
                    return False
                pos = end - len(rest)
                started = True
            if in_string:
                match = _SHAPE_IN_STRING.search(chunk, pos)
                if match is None:
                    break
                char = match.group()
                if char == b'"':
                    in_string = False
                    pos = match.end()
                elif char == b"\\":
                    if match.end() < end:
                        pos = match.end() + 1
                    else:
                        escaped, pos = True, end
                else:
                    return False  # A raw control character inside a string.
                continue
            match = _SHAPE_OUTSIDE.search(chunk, pos)
            if match is None:
                break
            char = match.group()
            pos = match.end()
            if char == b'"':
                in_string = True
            elif char in (b"{", b"["):
                stack += char
                if len(stack) > _SHAPE_MAX_DEPTH:
                    return False
            else:
                if not stack or stack[-1:] != (b"{" if char == b"}" else b"["):
                    return False
                del stack[-1]
                closed = not stack
    return started and closed and not in_string and not escaped


def unescape_mount(text):
    """A path field of /proc/self/mountinfo: the kernel writes space, tab, newline and backslash as
    \\040, \\011, \\012 and \\134."""
    return re.sub(r"\\([0-7]{3})", lambda match: chr(int(match.group(1), 8)), text)


def parse_mountinfo(text):
    """[{id, parent, device, root, point, fstype, source}] from the text of /proc/self/mountinfo (see
    proc(5)): "36 35 98:0 /mnt1 /mnt/parent rw,noatime master:1 - ext3 /dev/root rw,errors=continue".
    The optional fields before the " - " separator vary in number; lines that do not parse are skipped."""
    entries = []
    for line in text.split("\n"):
        fields = line.split(" ")
        if len(fields) < 10 or not fields[0].isdigit():
            continue
        try:
            dash = fields.index("-", 6)
        except ValueError:
            continue
        if len(fields) < dash + 3:
            continue
        entries.append({"id": int(fields[0]), "parent": int(fields[1]) if fields[1].isdigit() else -1, "device": fields[2],
                        "root": unescape_mount(fields[3]), "point": unescape_mount(fields[4]), "fstype": fields[dash + 1],
                        "source": unescape_mount(fields[dash + 2])})
    return entries


def mount_for(entries, path):
    """The mount in effect at an absolute, resolved path: the entry with the longest mount point that is
    path or one of its parent folders; of several entries at that mount point, the last one listed (the
    one mounted on top, as an automounted NFS share sits on its autofs entry). None when none matches."""
    best = None
    for entry in entries:
        point = entry["point"]
        if path == point or point == "/" or path.startswith(point.rstrip("/") + "/"):
            if best is None or len(point) >= len(best["point"]):
                best = entry
    return best


def same_entry(folder, name, other):
    """Whether two different names in one folder are one directory entry (a case-insensitive disk),
    rather than two entries (two names, or two hard links to the same file)."""
    if name == other:
        return True
    try:
        if not os.path.samestat(os.lstat(os.path.join(folder, name)), os.lstat(os.path.join(folder, other))):
            return False
    except FileNotFoundError:
        return False
    names = os.listdir(folder)
    return not (name in names and other in names)


def same_content(path, other, entry):
    """Whether other holds the bytes recorded in entry, path being a file known to hold them."""
    try:
        theirs = os.lstat(other)
    except FileNotFoundError:
        return False
    if not stat.S_ISREG(theirs.st_mode):
        return False
    ours = os.stat(path)
    if (ours.st_dev, ours.st_ino) == (theirs.st_dev, theirs.st_ino):
        return True
    return theirs.st_size == entry["bytes"] and file_sha(other) == entry["sha256"]


def clean_text(value, limit, what):
    """A display string: NFC, control and invisible formatting characters removed, spaces collapsed."""
    value = unicodedata.normalize("NFC", value)
    out = []
    for char in value:
        category = unicodedata.category(char)
        if category in ("Cc", "Zl", "Zp") or char.isspace():
            out.append(" ")
        elif category in ("Cf", "Cs", "Cn") and char != "\u200d":  # keep the emoji joiner
            continue
        else:
            out.append(char)
    value = " ".join("".join(out).split())
    if len(value) > limit:
        raise StoreError(400, f"the {what} is longer than {limit} characters")
    return value


def cap(text, chars, size):
    text = text[:chars]
    while len(text.encode("utf-8")) > size:
        text = text[:-1]
    return text.rstrip(" .")


def safe_file_stem(name, chars=FOLDER_CHARS, size=FOLDER_BYTES):
    """A name usable as a file or folder name on Linux, Windows and macOS (possibly empty)."""
    text = FORBIDDEN.sub("-", clean_text(name, 10 * MAX_NAME, "name"))
    text = cap(text.strip(" ."), chars, size).lstrip(" .")
    if text and text.split(".")[0].strip().upper() in RESERVED:
        text = "_" + text
    return text


def folder_base(name):
    return safe_file_stem(name) or "Untitled"


def unique_name(base, taken):
    if fold(base) not in taken:
        return base
    for number in range(2, 1000000):
        candidate = f"{base} ({number})"
        if fold(candidate) not in taken:
            return candidate
    raise StoreError(507, "no free folder name")


def export_name(raw):
    if raw in (".", "..") or any(char in raw for char in "/\\\x00"):
        raise StoreError(400, "an export name cannot contain a path")
    stem, dot, extension = raw.rpartition(".")
    extension = "." + extension.lower()
    if not dot or extension not in EXPORT_TYPES:
        raise StoreError(400, "exports must be .stl, .3mf or .step files")
    stem = safe_file_stem(stem, 100, 200)
    if not stem:
        raise StoreError(400, "the export needs a name")
    return stem + extension


def export_name_ok(name):
    """Whether a file name in Exports/ is one the store could have written: the export-name rules leave
    it unchanged (and it is .stl, .3mf or .step, in lower case)."""
    if not name_ok(name):
        return False
    try:
        return export_name(name) == name
    except StoreError:
        return False


def header_text(handler, name, limit, what):
    """A percent-encoded UTF-8 request header as clean text ('' when absent)."""
    raw = handler.headers.get(name)
    if raw is None:
        return ""
    if not raw.isascii():
        raise StoreError(400, f"{name} must be percent-encoded UTF-8")
    try:
        text = unquote(raw, errors="strict")
    except UnicodeDecodeError:
        raise StoreError(400, f"{name} is not valid UTF-8") from None
    return clean_text(text, limit, what)


def accepts(header, coding):
    """Whether an Accept-Encoding header allows a content coding (RFC 9110 12.5.3)."""
    weights = {}
    for item in (header or "").split(","):
        name, _, params = item.strip().partition(";")
        match = re.search(r"q=([0-9.]+)", params)
        try:
            weights[name.strip().lower()] = float(match.group(1)) if match else 1.0
        except ValueError:
            weights[name.strip().lower()] = 0.0
    return weights.get(coding, weights.get("*", 0.0)) > 0


def none_match(header, etag):
    """Weak comparison of If-None-Match against an entity tag (RFC 9110 13.1.2)."""
    if header.strip() == "*":
        return True
    return etag.strip('"') in re.findall(r'(?:W/)?"([^"]*)"', header)


def split_host(value):
    """(hostname, port or None) of a Host header value or URL netloc; None when malformed."""
    value = value.strip().lower()
    match = re.fullmatch(r"\[([0-9a-f:.]+)\](?::([0-9]{1,5}))?|([a-z0-9.-]+)(?::([0-9]{1,5}))?", value)
    if not match:
        return None
    if match.group(1) is not None:
        return match.group(1), match.group(2)
    return match.group(3).rstrip("."), match.group(4)


# --- The store -------------------------------------------------------------------------------
def is_deleted(record):
    return record["location"].startswith("Deleted Projects/")


def latest_name(record):
    return record["folder"] + ".foundry.json"


def persisted(record):
    return {key: record[key] for key in ("format", "version", "id", "name", "folder", "created", "deletedAt", "saves", "exports")}


def uses_list(value):
    """The store projects one save links to, [{id, save}] (X-Foundry-Uses, and a save entry's "uses"): a list of at most
    MAX_USES distinct pairs of a project id and a save number; ValueError otherwise. Returns a clean copy."""
    if not isinstance(value, list) or len(value) > MAX_USES:
        raise ValueError(f"uses must be a list of at most {MAX_USES} projects")
    clean, seen = [], set()
    for item in value:
        if not isinstance(item, dict) or set(item) != {"id", "save"}:
            raise ValueError("each use is {id, save}")
        pid, number = item["id"], item["save"]
        if not isinstance(pid, str) or not ID_RE.match(pid):
            raise ValueError("a use names a bad project id")
        if not isinstance(number, int) or isinstance(number, bool) or number < 1 or number > 999999999:
            raise ValueError("a use names a bad save number")
        if (pid, number) not in seen:
            seen.add((pid, number))
            clean.append({"id": pid, "save": number})
    return clean


def parse_record(data):
    """A project record from project.json; ValueError unless every field is what the store writes."""
    record = loads(data)
    if not isinstance(record, dict) or record.get("format") != RECORD_FORMAT or record.get("version") != 1:
        raise ValueError("not a store project record")
    if not isinstance(record.get("id"), str) or not ID_RE.match(record["id"]):
        raise ValueError("bad project id")
    if not isinstance(record.get("name"), str) or not record["name"] or not isinstance(record.get("folder"), str):
        raise ValueError("bad name")
    if FORBIDDEN.search(record["folder"]) or record["folder"] in ("", ".", ".."):
        raise ValueError("bad folder")
    saves = record.get("saves")
    if not isinstance(saves, list) or not saves:
        raise ValueError("no saves")
    files = set()
    for index, entry in enumerate(saves):
        if not isinstance(entry, dict) or not isinstance(entry.get("save"), int) or isinstance(entry["save"], bool):
            raise ValueError("bad save entry")
        if entry["save"] < 1 or (index and entry["save"] != saves[index - 1]["save"] + 1):
            raise ValueError("save numbers out of order")
        if not isinstance(entry.get("bytes"), int) or isinstance(entry["bytes"], bool) or entry["bytes"] < 0:
            raise ValueError(f"bad size of save {entry['save']}")
        if not isinstance(entry.get("sha256"), str) or not SHA_RE.match(entry["sha256"]):
            raise ValueError(f"bad hash of save {entry['save']}")
        if not is_iso(entry.get("savedAt")):
            raise ValueError(f"bad savedAt of save {entry['save']}")
        if not name_ok(entry.get("file")) or entry["file"] in files:
            raise ValueError(f"bad file name of save {entry['save']}")
        files.add(entry["file"])
        for key in ("machine", "note"):
            if not isinstance(entry.setdefault(key, ""), str):
                raise ValueError(f"bad {key} of save {entry['save']}")
        if not isinstance(entry.get("recovered", False), bool):
            raise ValueError(f"bad recovered flag of save {entry['save']}")
        if "uses" in entry and entry["uses"] is not None:  # null: not known (a save adopted at start-up)
            entry["uses"] = uses_list(entry["uses"])
    exports = record.setdefault("exports", {})
    if not isinstance(exports, dict):
        raise ValueError("bad exports")
    for name, entry in exports.items():
        if not name_ok(name) or not isinstance(entry, dict):
            raise ValueError("bad export entry")
        if not isinstance(entry.get("bytes"), int) or isinstance(entry["bytes"], bool) or entry["bytes"] < 0 \
                or not isinstance(entry.get("sha256"), str) or not SHA_RE.match(entry["sha256"]) or not is_iso(entry.get("savedAt")):
            raise ValueError(f"bad export entry {name!r}")
    if record.setdefault("deletedAt", None) is not None and not is_iso(record["deletedAt"]):
        raise ValueError("bad deletedAt")
    if not is_iso(record.setdefault("created", saves[0]["savedAt"])):
        raise ValueError("bad created")
    return record


class Upload:
    """A request body streamed to a temp file in the store's file system."""

    def __init__(self, path, size, sha256):
        self.path, self.size, self.sha256 = path, size, sha256

    def discard(self):
        remove_quietly(self.path)


class Changes:
    """A counter of committed changes, kept in memory, so open clients can poll cheaply."""

    def __init__(self):
        self.boot = secrets.token_hex(4)
        self.seq = 0
        self.items = deque(maxlen=CHANGES_KEPT)
        self.cond = threading.Condition()
        self.waiters = 0

    def cursor(self):
        return f"{self.boot}.{self.seq}"

    def add(self, pid, kind, save=None, name=None):
        with self.cond:
            self.seq += 1
            self.items.append({"seq": self.seq, "id": pid, "kind": kind, "save": save, "name": name})
            self.cond.notify_all()

    def since(self, cursor, wait):
        boot, _, number = (cursor or "").partition(".")
        with self.cond:
            if not cursor:
                return {"cursor": self.cursor(), "reset": False, "changes": []}
            oldest = self.items[0]["seq"] if self.items else self.seq + 1
            if boot != self.boot or not number.isdigit() or int(number) > self.seq or int(number) < oldest - 1:
                return {"cursor": self.cursor(), "reset": True, "changes": []}
            seen = int(number)
            if wait > 0 and seen == self.seq and self.waiters >= MAX_WAITERS:
                # Too many long polls already: answer now, and say when to ask again, so clients do not spin.
                return {"cursor": self.cursor(), "reset": False, "changes": [], "retryAfter": RETRY_AFTER}
            if wait > 0 and seen == self.seq:
                self.waiters += 1
                try:
                    self.cond.wait_for(lambda: self.seq > seen, timeout=wait)
                finally:
                    self.waiters -= 1
            oldest = self.items[0]["seq"] if self.items else self.seq + 1
            if seen < oldest - 1:
                return {"cursor": self.cursor(), "reset": True, "changes": []}
            changes = [{key: item[key] for key in ("id", "kind", "save", "name")} for item in self.items if item["seq"] > seen]
            return {"cursor": self.cursor(), "reset": False, "changes": changes}


class Store:
    """The project folders under --data and the in-memory index built from them.

    Locks: `self.lock` (structure: create, duplicate, rename, delete, restore) is always taken
    before a project's lock, never after. Saves, drafts and exports take only the project's
    lock. Changes.cond, Mirror.lock and drafts_lock are leaves: nothing is acquired under them."""

    def __init__(self, data, allow_hosts=()):
        self.data = os.path.realpath(data)
        self.state = os.path.join(self.data, ".store")
        self.tmp = os.path.join(self.state, "tmp")
        self.intents = os.path.join(self.state, "intents")
        self.drafts_dir = os.path.join(self.state, "drafts")
        self.allow_hosts = {host.lower().rstrip(".") for host in allow_hosts}
        self.lock = threading.Lock()
        self.drafts_lock = threading.Lock()
        self.records = {}  # id -> record dict; replaced whole on every change, never mutated
        self.plocks = {}  # id -> threading.Lock
        self.drafts = {}  # project id or UNSAVED -> {session: meta}; replaced whole
        self.stuck = {}  # id -> reason; an interrupted move or uncertain save that start-up will finish
        self.changes = Changes()
        self.mirror = None
        self._lock_file = None
        self.problems = {}  # (kind, project, folder, tag) -> problem: serious kinds, MAX_SERIOUS of them
        self.groups = {}  # (kind, project, folder) -> {"item", "count", "seen"}: harmless kinds, grouped
        self.problems_dropped = 0
        self.problems_lock = threading.Lock()  # A leaf.
        self.run_stamp = stamp_seconds(utc_now())  # Names this run's folder under .store/displaced/.
        self.displaced_files = 0  # What .store/displaced/ holds (status data.displaced).
        self.displaced_bytes = 0
        self.geometry_tally = None  # (monotonic time, {files, bytes}) of kept geometry (status data.geometry), or None
        self.entry_cache = EntryCache(self, CACHE_LIMIT)  # Shared geometry cache entries; indexed by open()

    # Problems -----------------------------------------------------------------------------
    def problem(self, kind, detail, project=None, folder=None, tag=None):
        """Remember something a person should look at; shown in GET status (and on the project in
        GET projects). Serious kinds (damaged, missing, stuck, skipped, unchecked, mirror, after-commit
        ...) have their own space and are listed first; harmless kinds (HARMLESS: unknown, displaced,
        recovered and replaced files) are grouped per project and kind with a count, so they can never
        crowd out a serious one. `tag` names the condition for clear_problem() (default: the detail)."""
        item = {"kind": kind, "project": project, "folder": relative_text(folder) if folder else None,
                "detail": relative_text(detail)}
        with self.problems_lock:
            if kind in HARMLESS:
                key = (kind, project, None if project else item["folder"])
                group = self.groups.get(key)
                if group is not None:
                    if item["detail"] in group["seen"]:
                        return
                    group["count"] += 1
                    if len(group["seen"]) < 1000:
                        group["seen"].add(item["detail"])
                elif len(self.groups) >= MAX_GROUPS:
                    self.problems_dropped += 1
                else:
                    self.groups[key] = {"item": item, "count": 1, "seen": {item["detail"]}}
            else:
                key = (kind, project, item["folder"], tag if tag is not None else item["detail"])
                if key in self.problems:
                    return
                if len(self.problems) >= MAX_SERIOUS:
                    self.problems_dropped += 1
                    return
                self.problems[key] = item
        log(f"problem ({kind}) {item['folder'] or project or ''}: {item['detail']}")

    def clear_problem(self, kind, project, tag):
        """The condition a serious problem reported has gone (a file copies cleanly again ...)."""
        with self.problems_lock:
            for key in [key for key in self.problems if key[0] == kind and key[1] == project and key[3] == tag]:
                del self.problems[key]

    def all_problems(self):
        """(problems, dropped): serious ones first, then the harmless groups."""
        with self.problems_lock:
            items = list(self.problems.values())
            groups = [dict(group["item"], count=group["count"],
                           detail=f"{group['item']['detail']} (and {group['count'] - 1} more like it; the service log lists each)")
                      if group["count"] > 1 else dict(group["item"]) for group in self.groups.values()]
            dropped = self.problems_dropped
        for pid, reason in list(self.stuck.items()):
            record = self.records.get(pid)
            items.append({"kind": "stuck", "project": pid, "folder": record and record["location"],
                          "detail": f"{relative_text(reason)}; restart the store service to finish it"})
        if self.mirror:
            items.extend(self.mirror.problems())
        return items + groups, dropped

    def project_problem(self, pid):
        if pid in self.stuck:
            return f"{relative_text(self.stuck[pid])}; restart the store service to finish it"
        with self.problems_lock:
            mine = next((item["detail"] for item in self.problems.values() if item["project"] == pid), None) \
                or next((group["item"]["detail"] for group in self.groups.values() if group["item"]["project"] == pid
                         and group["item"]["kind"] not in ("recovered", "unknown-file")), None)
        if mine:
            return mine
        return self.mirror.project_error(pid) if self.mirror else None

    def displace(self, path, rel, reason, project=None):
        """Move a file the store cannot account for out of the way, into
        .store/displaced/<this run's start time>/<rel>. Displaced files are never removed by the service."""
        base = self.ensure_dir(".store", "displaced", self.run_stamp)
        target = os.path.join(base, *rel.split("/"))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        candidate, number = target, 1
        while os.path.lexists(candidate):
            number += 1
            candidate = f"{target} ({number})"
        test_fail("repair-displace", path=path)  # TEST ONLY
        os.rename(path, candidate)  # Within the data disk; nothing is at candidate.
        fsync_dir(os.path.dirname(candidate))
        fsync_dir(os.path.dirname(path))
        where = os.path.relpath(candidate, self.data)
        self.problem("displaced", f"{rel} was moved to {where}: {reason}", project=project, folder=os.path.dirname(rel))
        try:
            size = os.lstat(candidate).st_size if not os.path.isdir(candidate) else 0
        except OSError:
            size = 0
        self.displaced_files += 1
        self.displaced_bytes += size
        self.mark_mirror(DISPLACED_KEY)
        return candidate

    def _count_displaced(self):
        files = size = 0
        for folder, _, names in os.walk(self.path(".store", "displaced")):
            for name in names:
                try:
                    info = os.lstat(os.path.join(folder, name))
                except OSError:
                    continue
                if stat.S_ISREG(info.st_mode):
                    files += 1
                    size += info.st_size
        self.displaced_files, self.displaced_bytes = files, size

    # Paths ------------------------------------------------------------------------------
    def path(self, *parts):
        return checked(self.data, *parts)

    def record_path(self, record, *parts):
        return self.path(record["location"], *parts)

    def save_path(self, record, entry):
        return self.record_path(record, "Earlier Saves", entry["file"])

    def ensure_dir(self, *parts):
        path = self.path(*parts)
        os.makedirs(path, exist_ok=True)
        self.path(*parts)  # Refuse a symlink that appeared on the way.
        return path

    # Start-up ---------------------------------------------------------------------------
    def open(self):
        if not os.path.isdir(self.data):
            raise SystemExit(f"store: the data folder does not exist: {self.data}")
        for parts in (("Projects",), ("Deleted Projects",), (".store",), (".store", "tmp"), (".store", "intents"),
                      (".store", "drafts"), (".store", "mirror-pending")):
            self.ensure_dir(*parts)
        self._lock_file = open(self.path(".store", "lock"), "a+")
        try:
            fcntl.flock(self._lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise SystemExit("store: another store service is already using this data folder") from None
        self._lock_file.seek(0)
        self._lock_file.truncate()
        self._lock_file.write(f"{os.getpid()}\n")
        self._lock_file.flush()
        self._clear_tmp()
        self._finish_intents()
        self._scan()
        self._load_drafts()
        self._count_displaced()
        self.entry_cache.open()

    def _clear_tmp(self):
        for name in os.listdir(self.tmp):
            path = os.path.join(self.tmp, name)
            if os.path.isdir(path) and not os.path.islink(path):
                shutil.rmtree(path)
            else:
                os.unlink(path)
        fsync_dir(self.tmp)

    def _finish_intents(self):
        """Finish every interrupted rename, delete or restore. An intent whose folder has not moved yet
        is completed only if no save was committed after it was written (its "save", or for an older
        intent its file time); otherwise it is cancelled: the intent file is moved to .store/displaced/,
        the project stays where it is, and problems says so. An intent that cannot be completed holds
        its project (503, listed in problems) until the next start; it is never replayed later unseen."""
        for name in sorted(os.listdir(self.intents)):
            path = os.path.join(self.intents, name)
            if is_tmp(name):
                os.unlink(path)
                continue
            pid = name[:-len(".json")] if name.endswith(".json") and ID_RE.match(name[:-len(".json")]) else None
            kind = "move"
            try:
                intent = read_json(path)
                if not isinstance(intent, dict) or intent.get("id") != pid:
                    raise ValueError("it is not an intent the store wrote")
                kind = intent.get("kind") if intent.get("kind") in ("rename", "delete", "restore") else "move"
                test_fail("intent", path=path)  # TEST ONLY
                newer = self._newer_than_intent(intent, path)
                if newer is not None:
                    self.displace(path, f".store/intents/{name}", f"the interrupted {kind} was cancelled", project=pid)
                    self.problem("intent-cancelled", f"an interrupted {kind} was not finished: save {newer} was committed after it "
                                 "was asked for, so the project stays where it is (do it again if it is still wanted)",
                                 project=pid, folder=intent.get("from"))
                    continue
                self._apply_move(intent)
                log(f"finished an interrupted {kind} of project {pid}")
            except Exception as error:
                log(f"could not finish the interrupted operation in {name}: {error}\n{traceback.format_exc()}")
                if pid:
                    self.stuck[pid] = f"an interrupted {kind} could not be finished ({error_text(error)})"
                else:
                    self.problem("stuck", f".store/intents/{name} could not be used ({error_text(error)}); it is left there",
                                 folder=".store/intents")

    def _newer_than_intent(self, intent, path):
        """The number of a save committed after the intent was written, while its folder is still where
        the move starts (the move itself has not happened); else None."""
        source, target = intent.get("from"), intent.get("to")
        if not isinstance(source, str) or not isinstance(target, str) or source == target:
            return None
        try:
            if not os.path.lexists(self.path(source)):
                return None
            record = self._load(source)
        except (OSError, ValueError, Unsafe):
            return None  # _apply_move decides.
        if record["id"] != intent["id"]:
            return None
        latest = record["saves"][-1]
        if isinstance(intent.get("save"), int) and not isinstance(intent["save"], bool):
            return latest["save"] if latest["save"] > intent["save"] else None
        written = os.stat(path).st_mtime
        newer = [entry for entry in record["saves"] if parse_iso(entry["savedAt"]) > written]
        return newer[-1]["save"] if newer else None

    def _scan(self):
        found = {}  # id -> [(where, record)]
        for top in ("Projects", "Deleted Projects"):
            for name in sorted(os.listdir(self.path(top))):
                if name.startswith("."):
                    continue
                where = f"{top}/{name}"
                try:
                    name.encode("utf-8")
                except UnicodeEncodeError:
                    self.problem("skipped", "the folder name is not valid UTF-8; the folder is left untouched and not served", folder=where)
                    continue
                try:
                    folder = self.path(top, name)
                except Unsafe:
                    self.problem("skipped", "a symlink; it is not followed and not served", folder=where)
                    log(f"ignoring the symlink {where}")
                    continue
                if not os.path.isdir(folder):
                    continue
                try:
                    record = self._load(where)
                except FileNotFoundError:
                    self.problem("skipped", "it has no .store/project.json; the folder is left untouched and not served", folder=where)
                    continue
                except Exception as error:  # Corrupt, hand-edited, unreadable: that folder only.
                    self.problem("skipped", f"its .store/project.json cannot be used ({error_text(error)}); the folder is left "
                                 "untouched and not served", folder=where)
                    continue
                found.setdefault(record["id"], []).append((where, record))
        for pid, copies in sorted(found.items()):
            # Two folders with one id (a restore next to a stale copy): serve the one with the newer latest
            # save, then the newer savedAt; report the other and touch neither.
            where, record = max(copies, key=lambda item: (item[1]["saves"][-1]["save"], parse_iso(item[1]["saves"][-1]["savedAt"])))
            for other, theirs in copies:
                if other != where:
                    self.problem("skipped", f"project {pid} is already at {where}, which is served (its latest save is "
                                 f"{record['saves'][-1]['save']}, this copy's is {theirs['saves'][-1]['save']}); this copy is left "
                                 "untouched and not served", folder=other)
            if pid in self.stuck:  # An interrupted move that could not be finished: left as it is until the next start.
                self.records[pid] = record
                self.plocks[pid] = threading.Lock()
                continue
            try:
                record = self._repair(record)
            except Exception as error:
                log(f"could not check {where}:\n{traceback.format_exc()}")
                # Repair may already have rewritten project.json (an adopted save): never serve a record older
                # than the one on disk. Read it again; if even that fails, hold the project until the next start.
                try:
                    test_fail("repair-reload", path=self.path(where, ".store", "project.json"))  # TEST ONLY
                    reloaded = self._load(where)
                    if reloaded["id"] != pid:
                        raise ValueError("it now holds another project")
                except Exception as again:
                    self.stuck[pid] = (f"start-up could not check it ({error_text(error)}) nor read its record again "
                                       f"({error_text(again)})")
                else:
                    record = reloaded
                    self.problem("unchecked", f"start-up could not finish checking it ({error_text(error)}); it is served as "
                                 "its record on disk lists it", project=pid, folder=where)
            self.records[pid] = record
            self.plocks[pid] = threading.Lock()

    def _load(self, location):
        with open(self.path(location, ".store", "project.json"), "rb") as source:
            record = parse_record(source.read(16 * 1024 * 1024))
        record["location"] = location
        return record

    def _repair(self, record):
        """Bring one project folder to a committed state (see the module docstring). Nothing is
        deleted: a file the record cannot account for is adopted as a save when it is a whole
        project body numbered right after the record's latest save, and set aside otherwise."""
        for parts in ((), (".store",), ("Earlier Saves",), ("Exports",)):
            try:
                folder = self.record_path(record, *parts)
                names = os.listdir(folder)
            except FileNotFoundError:
                continue
            for name in names:
                if is_tmp(name):  # The service's own temp files (".~if-<random>.tmp"), never acknowledged.
                    os.unlink(os.path.join(folder, name))
        record = self._adopt_saves(record)
        test_fail("repair-latest", path=self.record_path(record, latest_name(record)))  # TEST ONLY
        record = self._adopt_latest(record)
        for entry in record["saves"]:
            if not os.path.isfile(self.save_path(record, entry)):
                self.problem("missing-save", f"save {entry['save']} is missing ({entry['file']})", project=record["id"],
                             folder=record["location"])
        record = self._repair_exports(record)
        top, _, name = record["location"].partition("/")
        if top == "Projects" and record["folder"] != name:
            log(f"{record['location']}: the folder was renamed outside the store; adopting its name")
            old = latest_name(record)
            record = dict(record, folder=name)
            self._write_record(record)
            self._ensure_latest(record, old)
        elif os.path.isfile(self.save_path(record, record["saves"][-1])):
            test_fail("repair-ensure-latest", path=self.record_path(record, latest_name(record)))  # TEST ONLY
            self._ensure_latest(record)
        self._check_sizes(record)
        return record

    def _check_sizes(self, record):
        """Report (never change) a save file or latest file whose size is not its record's: an edit in
        place, which start-up cannot otherwise see (the deep reconcile's hash check is the thorough test)."""
        for entry in record["saves"]:
            try:
                size = os.stat(self.save_path(record, entry)).st_size
            except FileNotFoundError:
                continue
            if size != entry["bytes"]:
                self.problem("damaged-save", f"save {entry['save']} ({entry['file']}) has {size} bytes on disk, {entry['bytes']} "
                             "recorded; it is not served", project=record["id"], folder=record["location"],
                             tag=f"Earlier Saves/{entry['file']}")
        latest = record["saves"][-1]
        try:
            size = os.stat(self.record_path(record, latest_name(record))).st_size
        except FileNotFoundError:
            return
        if size != latest["bytes"]:
            self.problem("damaged-save", f"the latest file {latest_name(record)} has {size} bytes, but save {latest['save']} has "
                         f"{latest['bytes']}: it was changed in place", project=record["id"], folder=record["location"],
                         tag=latest_name(record))

    def _recovered_entry(self, number, path, name, how, digest=None):
        info = os.stat(path)
        return {"save": number, "savedAt": iso(datetime.fromtimestamp(info.st_mtime, timezone.utc)), "bytes": info.st_size,
                "sha256": digest or file_sha(path), "machine": "", "note": f"Recovered by the store at start-up: {how}", "file": name,
                "recovered": True, "uses": None}  # What it links to is not known: the app treats it as "may use anything".

    def _save_intact(self, record, entry):
        """Whether a listed save's own file is there and holds its recorded bytes (hashes it)."""
        path = self.save_path(record, entry)
        try:
            info = os.lstat(path)
        except FileNotFoundError:
            return False
        return stat.S_ISREG(info.st_mode) and info.st_size == entry["bytes"] and file_sha(path) == entry["sha256"]

    def _restore_save(self, record, entry, source, where):
        """Put back the file of a listed save that is missing or damaged, from another file that holds
        exactly its recorded bytes: a second name for it (link or copy); the other file stays where it is.
        A damaged file at that name is set aside first, never overwritten."""
        target = self.save_path(record, entry)
        rel = f"{record['location']}/Earlier Saves/{entry['file']}"
        if os.path.lexists(target):
            self.displace(target, rel, f"its bytes are not what the record says for save {entry['save']}; {where} has them",
                          project=record["id"])
        link_new(source, target)
        fsync_dir(os.path.dirname(target))
        self.problem("recovered", f"the file of save {entry['save']} was missing or damaged; it was restored from {where}",
                     project=record["id"], folder=record["location"])

    def _listed_with(self, record, digest):
        """The newest listed save whose recorded sha256 is digest, or None."""
        return next((entry for entry in reversed(record["saves"]) if entry["sha256"] == digest), None)

    def _adopt_saves(self, record):
        """Unlisted files in Earlier Saves: whole project bodies numbered latest+1, latest+2 ... are
        adopted as committed saves (an interrupted save, or a mirror copied up to a point); every
        other unlisted save file is set aside; files that are not save files are left alone. Dot-files
        and OS droppings are ignored; a save-like name that cannot be recorded is reported and left."""
        saves_dir = self.record_path(record, "Earlier Saves")
        if not os.path.isdir(saves_dir):
            return record
        listed = {entry["file"] for entry in record["saves"]}
        unlisted = {}
        for name in sorted(os.listdir(saves_dir)):
            path = os.path.join(saves_dir, name)
            if name in listed or is_dropping(name) or not stat.S_ISREG(os.lstat(path).st_mode):
                continue
            match = SAVE_FILE_RE.match(name)
            if not match:
                self.problem("unknown-file", f"Earlier Saves/{name} is not a save file the store wrote; it is left where it is",
                             project=record["id"], folder=record["location"])
                continue
            if not name_ok(name):
                self.problem("unknown-file", f"Earlier Saves/{name} is named like a save, but that name cannot be recorded (not "
                             "UTF-8, or a control character or backslash in it); it is left where it is",
                             project=record["id"], folder=record["location"])
                continue
            unlisted.setdefault(int(match.group(1)), []).append(name)
        digests = {}
        for names in unlisted.values():
            for name in names:
                path = os.path.join(saves_dir, name)
                size = os.stat(path).st_size
                if any(entry["bytes"] == size for entry in record["saves"]):
                    digests[name] = file_sha(path)
        # A listed save whose file is missing or damaged, held exactly by an unlisted file: put it back.
        for name, digest in sorted(digests.items()):
            entry = self._listed_with(record, digest)
            if entry is not None and not self._save_intact(record, entry):
                self._restore_save(record, entry, os.path.join(saves_dir, name), f"Earlier Saves/{name}")
        adopted = []
        number = record["saves"][-1]["save"] + 1
        while len(unlisted.get(number, ())) == 1:
            name = unlisted[number][0]
            path = os.path.join(saves_dir, name)
            if name in digests and self._listed_with(record, digests[name]) is not None:
                break  # The bytes of a listed save: never adopted as a newer one.
            if not project_body_ok(path, os.stat(path).st_size):
                break
            adopted.append(self._recovered_entry(number, path, name, "the save file was on disk but not in the project record"))
            del unlisted[number]
            number += 1
        if adopted:
            record = dict(record, saves=record["saves"] + adopted)
            self._write_record(record)
            numbers = ", ".join(str(entry["save"]) for entry in adopted)
            self.problem("recovered", f"save {numbers} was on disk but not in the record; adopted as a save", project=record["id"],
                         folder=record["location"])
        for number, names in sorted(unlisted.items()):
            for name in names:
                if name in digests and self._listed_with(record, digests[name]) is not None:
                    why = f"it holds the same bytes as save {self._listed_with(record, digests[name])['save']}"
                elif number == record["saves"][-1]["save"] + 1 and len(names) == 1:
                    why = "it is not a whole project body"
                else:
                    why = "the project record does not list it"
                self.displace(os.path.join(saves_dir, name), f"{record['location']}/Earlier Saves/{name}", why, project=record["id"])
        return record

    def _adopt_latest(self, record):
        """A latest file that holds none of the listed saves (edited or replaced outside the store,
        or copied by a mirror ahead of its record) is adopted as the next save when it is a whole
        project body, and set aside otherwise; it is never overwritten. One that holds the bytes of a
        listed save whose own file is missing or damaged puts that save's file back instead."""
        path = self.record_path(record, latest_name(record))
        try:
            info = os.lstat(path)
        except FileNotFoundError:
            return record
        if not stat.S_ISREG(info.st_mode) or self._accounted(record, path) is not None:
            return record
        if any(entry["bytes"] == info.st_size for entry in record["saves"]):
            entry = self._listed_with(record, file_sha(path))
            if entry is not None:  # The latest file is the last good copy of that save: put it back, never adopt it.
                self._restore_save(record, entry, path, "the latest file")
                return record
        rel = f"{record['location']}/{latest_name(record)}"
        if not project_body_ok(path, info.st_size):
            self.displace(path, rel, "it is not a whole project body and matches no save", project=record["id"])
            return record
        saves_dir = self.ensure_dir(record["location"], "Earlier Saves")
        number = record["saves"][-1]["save"] + 1
        moment = datetime.fromtimestamp(info.st_mtime, timezone.utc)
        for attempt in range(1, 100):
            suffix = f" ({attempt})" if attempt > 1 else ""
            name = f"{record['folder']} - save {number:04d} - {stamp(moment)}{suffix}.foundry.json"
            try:
                link_new(path, os.path.join(saves_dir, name))
                break
            except FileExistsError:
                continue
        else:
            raise StoreError(500, "no free save file name")
        fsync_dir(saves_dir)
        entry = self._recovered_entry(number, os.path.join(saves_dir, name), name, "the latest file held a save the record did not list")
        record = dict(record, saves=record["saves"] + [entry])
        self._write_record(record)
        self.problem("recovered", f"the latest file held unrecorded work; adopted as save {number}", project=record["id"],
                     folder=record["location"])
        return record

    def _repair_exports(self, record):
        """Record export files missing from the record or newer than it; drop records of exports that are
        gone. Only names the export-name rules produce unchanged (.stl, .3mf or .step) are exports: dot-files and
        OS droppings are ignored, anything else is reported once and left alone."""
        exports_dir = self.record_path(record, "Exports")
        on_disk, foreign = {}, []
        if os.path.isdir(exports_dir):
            for name in sorted(os.listdir(exports_dir)):
                if is_dropping(name):
                    continue
                path = os.path.join(exports_dir, name)
                if not (os.path.isfile(path) and not os.path.islink(path)):
                    continue
                if not export_name_ok(name):
                    foreign.append(name)
                    continue
                on_disk[name] = os.stat(path)
        if foreign:
            shown = ", ".join(foreign[:3]) + (f" and {len(foreign) - 3} more" if len(foreign) > 3 else "")
            self.problem("unknown-file", f"Exports/ holds {len(foreign)} file(s) that are not exports the store wrote ({shown}); "
                         "they are left where they are", project=record["id"], folder=record["location"])
        exports = {}
        for name, info in on_disk.items():
            entry = record["exports"].get(name)
            # A file newer than its record was replaced by an export that crashed before recording it.
            if entry and entry.get("bytes") == info.st_size and info.st_mtime <= parse_iso(entry.get("savedAt")) + 0.002:
                exports[name] = entry
            else:
                test_fail("repair-exports", path=os.path.join(exports_dir, name))  # TEST ONLY
                saved = datetime.fromtimestamp(info.st_mtime, timezone.utc)
                exports[name] = {"bytes": info.st_size, "sha256": file_sha(os.path.join(exports_dir, name)), "savedAt": iso(saved)}
        if exports != record["exports"]:
            record = dict(record, exports=exports)
            self._write_record(record)
        return record

    def _accounted(self, record, path):
        """The listed save whose bytes the file at path holds (the same file, or equal size and sha256
        while that save's own file is there and intact), or None."""
        info = os.lstat(path)
        if not stat.S_ISREG(info.st_mode):
            return None
        for entry in reversed(record["saves"]):
            try:
                if os.path.samestat(info, os.stat(self.save_path(record, entry))):
                    return entry
            except FileNotFoundError:
                continue
        digest = None
        for entry in reversed(record["saves"]):
            if entry["bytes"] == info.st_size:
                digest = digest or file_sha(path)
                # Only while that save's own file holds its bytes: else this file may be their only copy.
                if digest == entry["sha256"] and self._save_intact(record, entry):
                    return entry
        return None

    def _ensure_latest(self, record, old_name=None):
        """Point <Folder>.foundry.json at the latest save; drop an old name that holds the same bytes.
        A file in the way that holds none of the listed saves is set aside first, never replaced."""
        entry = record["saves"][-1]
        source = self.save_path(record, entry)
        target = self.record_path(record, latest_name(record))
        folder = os.path.dirname(target)
        found = self._accounted(record, target) if os.path.lexists(target) else False
        if found is None:
            self.displace(target, f"{record['location']}/{latest_name(record)}",
                          "the latest file held bytes that are not any save of the project", project=record["id"])
        if not found or found["sha256"] != entry["sha256"]:
            link_or_copy(source, target)  # Replaces only a file that holds a listed save.
        if old_name and old_name != latest_name(record):
            old = self.record_path(record, old_name)
            if not os.path.lexists(old):
                return
            if same_entry(folder, old_name, latest_name(record)):
                # A case-only rename on a case-insensitive disk: one entry, renamed through a temp name.
                step = os.path.join(folder, tmp_name())
                os.rename(old, step)
                os.rename(step, target)
                fsync_dir(folder)
            elif same_content(source, old, entry):
                os.unlink(old)  # A second name of the latest save, which stays under the new name.
                fsync_dir(folder)

    def _load_drafts(self):
        """Drafts of saved projects older than 30 days, and draft files whose record is unreadable or
        missing, are set aside into .store/displaced/; drafts of never-saved projects never expire."""
        cutoff = time.time() - DRAFT_MAX_AGE
        for key in sorted(os.listdir(self.drafts_dir)):
            folder = os.path.join(self.drafts_dir, key)
            if os.path.islink(folder) or not os.path.isdir(folder) or not (key == UNSAVED or ID_RE.match(key)):
                continue
            drafts = {}
            aside = []
            for name in sorted(os.listdir(folder)):
                session = name[:-5]
                if is_tmp(name):
                    os.unlink(os.path.join(folder, name))  # The service's own temp file of an interrupted write.
                    continue
                if not name.endswith(".json") or not SESSION_RE.match(session):
                    continue
                try:
                    meta = read_json(os.path.join(folder, name))
                    if not isinstance(meta, dict) or meta.get("session") != session or not isinstance(meta.get("body"), str) \
                            or UNSAFE_PIECE.search(meta["body"]) or not meta["body"].endswith(".body") \
                            or not isinstance(meta.get("bytes"), int) or not SHA_RE.match(str(meta.get("sha256"))) \
                            or not is_iso(meta.get("savedAt")):
                        raise ValueError("its record is not what the store writes")
                    body = os.path.join(folder, meta["body"])
                    if not os.path.isfile(body):
                        raise ValueError("its body is missing")
                    if key != UNSAVED and os.stat(body).st_mtime < cutoff:
                        aside += [(name, "older than 30 days"), (meta["body"], "older than 30 days")]
                        continue
                    drafts[session] = meta
                except (OSError, ValueError, KeyError, TypeError) as error:
                    aside.append((name, str(error)))
            referenced = {meta["body"] for meta in drafts.values()}
            listed = {item for item, _ in aside}
            for name in sorted(os.listdir(folder)):
                if name.endswith(".body") and name not in referenced and name not in listed:
                    aside.append((name, "no draft record refers to it (an interrupted draft write)"))
            for name, why in aside:
                if os.path.lexists(os.path.join(folder, name)):
                    self.displace(os.path.join(folder, name), f".store/drafts/{key}/{name}", f"a draft {why}",
                                  project=key if key != UNSAVED else None)
            if drafts:
                self.drafts[key] = drafts

    # Lookup -------------------------------------------------------------------------------
    def plock(self, pid):
        lock = self.plocks.get(pid)
        if lock is None:
            raise StoreError(404, "no such project")
        return lock

    def record(self, pid, live=True, stuck_ok=False):
        """The project's record; 404, 410 for a write to a deleted project, 503 while it is held (stuck_ok:
        a read that is safe even then, such as one numbered save, whose file never changes)."""
        record = self.records.get(pid)
        if record is None:
            raise StoreError(404, "no such project")
        if pid in self.stuck and not stuck_ok:
            raise StoreError(503, "an operation on this project was interrupted; restart the store service to finish it")
        if live and is_deleted(record):
            raise StoreError(410, "the project is deleted", deleted=True)
        return record

    def free_bytes(self, written=0):
        fake = test_fault("free")  # TEST ONLY: a pretend amount of free space, less what this upload wrote.
        if fake:
            return int(fake) - written
        return shutil.disk_usage(self.data).free

    def check_space(self, length, written=0, reserve=FREE_RESERVE):
        """507 unless `length` more bytes leave `reserve` free (FREE_RESERVE; GEOMETRY_RESERVE for derived data); `written` is
        what the caller has already written (counted only by the test hook: the real free space already shows it)."""
        if self.free_bytes(written) < length + reserve:
            raise StoreError(507, "the store's disk is full")

    def new_temp(self):
        return os.path.join(self.path(".store", "tmp"), tmp_name())

    def users(self):
        """{project id: [(using record, the save of that project it uses)]} from every live project's latest save."""
        found = {}
        for record in list(self.records.values()):
            if is_deleted(record):
                continue
            for use in record["saves"][-1].get("uses") or []:  # null (not known) pins nothing
                if use["id"] != record["id"]:
                    found.setdefault(use["id"], []).append((record, use["save"]))
        return found

    def used_in(self, pid):
        """The live projects whose latest save links to `pid`: [{id, name, save, pinned}] (`save`: that project's latest save,
        `pinned`: the save of `pid` it uses), by name."""
        self.record(pid, live=False, stuck_ok=True)
        rows = [{"id": record["id"], "name": record["name"], "save": record["saves"][-1]["save"], "pinned": pinned}
                for record, pinned in self.users().get(pid, [])]
        rows.sort(key=lambda row: (fold(row["name"]), row["id"], row["pinned"]))
        return rows

    def summary(self, record, users=None):
        latest = record["saves"][-1]
        drafts = self.drafts.get(record["id"]) or {}
        newest = max(drafts.values(), key=lambda meta: meta["savedAt"], default=None)
        return {
            "id": record["id"], "name": record["name"], "folder": record["folder"], "save": latest["save"],
            "savedAt": latest["savedAt"], "bytes": latest["bytes"], "machine": latest.get("machine", ""),
            "mirrored": bool(self.mirror and self.mirror.mirrored(record)), "exports": len(record["exports"]),
            "draft": public_draft(newest, full=False) if newest else None, "problem": self.project_problem(record["id"]),
            "uses": None if "uses" in latest and latest["uses"] is None else [dict(use) for use in latest.get("uses", [])],
            "usedInCount": len({user["id"] for user, _ in (users if users is not None else self.users()).get(record["id"], [])}),
        }

    def list_projects(self, deleted=False):
        records = [record for record in list(self.records.values()) if is_deleted(record) == deleted]
        records.sort(key=lambda record: (fold(record["name"]), record["id"]))
        users = self.users()
        if not deleted:
            return [self.summary(record, users) for record in records]
        return [{"id": r["id"], "name": r["name"], "folder": r["location"].partition("/")[2], "deletedAt": r["deletedAt"],
                 "save": r["saves"][-1]["save"], "savedAt": r["saves"][-1]["savedAt"], "bytes": r["saves"][-1]["bytes"],
                 "usedInCount": len({user["id"] for user, _ in users.get(r["id"], [])})}
                for r in records]

    def open_save(self, pid, number=None):
        """(file object, record, entry) for the latest save or save `number`; opened under the lock so
        a concurrent rename cannot pull the file away mid-read."""
        with self.plock(pid):
            record = self.record(pid, live=False, stuck_ok=number is not None)
            if number is None:
                entry = record["saves"][-1]
            else:
                entry = next((item for item in record["saves"] if item["save"] == number), None)
                if entry is None:
                    raise StoreError(404, "no such save")
            return open_regular(self.save_path(record, entry)), record, entry

    # Writing ------------------------------------------------------------------------------
    def _write_record(self, record):
        write_atomic(self.record_path(record, ".store", "project.json"), json_bytes(persisted(record)))

    def _allocate(self, top, base, own=None):
        taken = {fold(name) for name in os.listdir(self.path(top)) if name != own}
        return unique_name(base, taken)

    def _save_entry(self, number, upload, machine, note, folder, moment, uses=None):
        entry = {"save": number, "savedAt": iso(moment), "bytes": upload.size, "sha256": upload.sha256,
                 "machine": machine, "note": note, "file": f"{folder} - save {number:04d} - {stamp(moment)}.foundry.json"}
        if uses == UNKNOWN_USES:
            entry["uses"] = None
        elif uses:
            entry["uses"] = [dict(use) for use in uses]
        return entry

    def create(self, name, upload, machine, note, session=None, uses=None):
        """A new project whose save 1 is the upload."""
        with self.lock:
            record = self._create_locked(name, upload, machine, note, place_new, uses)
        if session:
            self.after_commit("drop the draft", record["id"], self._drop_draft_locked, UNSAVED, session)
        self.changes.add(record["id"], "created", 1, name)
        self.mark_mirror(record["id"])
        return record

    def after_commit(self, what, pid, function, *args):
        """Run a step that follows a commit: it may fail, but it never fails the request (the
        commit stands, and start-up or the hourly reconcile is the backstop). True when it worked; the
        problem a failure of the same step reported earlier is then cleared."""
        tag = f"{what} {args[-1]}" if what == "drop the draft" else what  # One draft's failure, not another's.
        try:
            function(*args)
        except Exception as error:
            log(f"after a commit, could not {what} for project {pid}:\n{traceback.format_exc()}")
            self.problem("after-commit", f"a change was saved, but the store could not {what} afterwards ({error_text(error)})",
                         project=pid, tag=tag)
            return False
        self.clear_problem("after-commit", pid, tag)
        return True

    def _create_locked(self, name, upload, machine, note, install, uses=None):
        """Build the folder in .store/tmp and rename it into Projects/ (holding self.lock).
        install(source, target) moves or links the body into place."""
        pid = new_id()
        while pid in self.records:
            pid = new_id()
        folder = self._allocate("Projects", folder_base(name))
        moment = utc_now()
        entry = self._save_entry(1, upload, machine, note, folder, moment, uses)
        record = {"format": RECORD_FORMAT, "version": 1, "id": pid, "name": name, "folder": folder,
                  "created": entry["savedAt"], "deletedAt": None, "saves": [entry], "exports": {}}
        stage = self.path(".store", "tmp", f"{TMP_PREFIX}new-{pid}")
        for sub in ("Earlier Saves", ".store"):
            os.makedirs(os.path.join(stage, sub))
        save_file = os.path.join(stage, "Earlier Saves", entry["file"])
        install(upload.path, save_file)
        fsync_dir(os.path.dirname(save_file))
        write_atomic(os.path.join(stage, ".store", "project.json"), json_bytes(record))
        link_or_copy(save_file, os.path.join(stage, latest_name(record)))
        fsync_dir(stage)
        test_hook("create:staged")
        target = self.path("Projects", folder)
        if os.path.lexists(target):
            raise StoreError(500, "the new project folder already exists")
        os.rename(stage, target)
        fsync_dir(self.path("Projects"))
        record["location"] = f"Projects/{folder}"
        self.plocks[pid] = threading.Lock()
        self.records[pid] = record
        return record

    def save(self, pid, upload, base, machine, note, session, uses=None):
        """(status, record, entry). See the module docstring for the order of operations."""
        with self.plock(pid):
            try:
                record = self.record(pid)
                latest = record["saves"][-1]
                if upload.sha256 == latest["sha256"]:
                    if session:  # A successful save, like any other: the session's draft goes.
                        self.after_commit("drop the draft", pid, self._drop_draft, pid, session)
                    return 200, record, latest
                if base != "force" and base != latest["save"]:
                    raise StoreError(409, "the project has a newer save", latest={
                        "save": latest["save"], "savedAt": latest["savedAt"], "machine": latest.get("machine", "")})
                saves_dir = self.ensure_dir(record["location"], "Earlier Saves")
                entry = self._save_entry(latest["save"] + 1, upload, machine, note, record["folder"], utc_now(), uses)
                save_file = self._place_save(upload.path, saves_dir, entry)
            finally:
                upload.discard()  # Nothing left if it was moved; removed if not.
            try:
                fsync_dir(saves_dir)
                test_hook("save:file-written")
                new = dict(record, saves=record["saves"] + [entry])
                self._write_record(new)  # The commit.
            except ReplacedUnsynced as error:
                # project.json listing the save is in place but not confirmed on disk: the save may or may
                # not be committed. Keep every file; start-up settles it (the save is listed, or adopted).
                self.stuck[pid] = "a save could not be confirmed on disk"
                log(f"{record['location']}: save {entry['save']} is in place but not confirmed: {error}")
                raise StoreError(500, "the save could not be confirmed on disk; restart the store service, which keeps it either way",
                                 uncertain=True) from None
            except BaseException:
                remove_quietly(save_file)  # project.json was not replaced: this save was never committed.
                raise
            test_hook("save:committed")
            self.records[pid] = new
            self.after_commit("update the latest file", pid, self._ensure_latest, new)
            if session:
                self.after_commit("drop the draft", pid, self._drop_draft, pid, session)
        self.changes.add(pid, "saved", entry["save"], new["name"])
        self.mark_mirror(pid)
        return 201, new, entry

    def _place_save(self, source, saves_dir, entry):
        """Move the upload to its save file name without ever replacing a file already there: a
        name in use gets " (2)", " (3)" ... before .foundry.json. Updates entry["file"]."""
        stem = entry["file"][:-len(".foundry.json")]
        for attempt in range(1, 100):
            name = f"{stem} ({attempt}).foundry.json" if attempt > 1 else entry["file"]
            try:
                place_new(source, os.path.join(saves_dir, name))
            except FileExistsError:
                continue
            entry["file"] = name
            return os.path.join(saves_dir, name)
        raise StoreError(500, "no free save file name")

    def duplicate(self, pid, name, machine):
        with self.lock, self.plock(pid):
            source = self.record(pid, live=False)
            entry = source["saves"][-1]
            body = Upload(self.save_path(source, entry), entry["bytes"], entry["sha256"])  # Linked, never moved.
            note = f"Duplicate of {source['name']}, save {entry['save']}"
            uses = UNKNOWN_USES if "uses" in entry and entry["uses"] is None else entry.get("uses")
            record = self._create_locked(name, body, machine, note, link_or_copy, uses)
        self.changes.add(record["id"], "created", 1, name)
        self.mark_mirror(record["id"])
        return record, source, entry

    # Moves (rename, delete, restore) -------------------------------------------------------
    def _move(self, record, kind, target, name, folder, deleted_at):
        intent = {"kind": kind, "id": record["id"], "from": record["location"], "to": target, "name": name,
                  "folder": folder, "deletedAt": deleted_at, "oldLatest": latest_name(record),
                  "save": record["saves"][-1]["save"], "at": iso(utc_now())}
        intent_path = self.path(".store", "intents", f"{record['id']}.json")
        write_atomic(intent_path, json_bytes(intent))
        test_hook("move:intent-written")
        try:
            return self._apply_move(intent)
        except BaseException:
            self.stuck[record["id"]] = kind
            raise

    def _apply_move(self, intent):
        """Steps 2-5 of a move; safe to repeat after a crash at any point."""
        pid = intent["id"]
        if not ID_RE.match(pid) or intent["from"].partition("/")[0] not in ("Projects", "Deleted Projects") \
                or intent["to"].partition("/")[0] not in ("Projects", "Deleted Projects"):
            raise ValueError("malformed intent")
        source, target = self.path(intent["from"]), self.path(intent["to"])
        top, _, name = intent["to"].partition("/")
        # A case-only rename ("Gear" -> "GEAR") on a case-insensitive disk: both names are the one folder,
        # so it is renamed through a temp name that start-up also finishes from.
        step = self.path(top, f"{TMP_PREFIX}move-{pid}{TMP_SUFFIX}")
        if source != target and os.path.lexists(source) and os.path.lexists(target) \
                and os.path.dirname(source) == os.path.dirname(target) \
                and same_entry(os.path.dirname(source), os.path.basename(source), name):
            os.rename(source, step)
            fsync_dir(os.path.dirname(source))
        if os.path.lexists(step) and not os.path.lexists(target):
            os.rename(step, target)
            fsync_dir(os.path.dirname(target))
        elif os.path.lexists(source) and not os.path.lexists(target):
            os.rename(source, target)
            fsync_dir(os.path.dirname(source))
            fsync_dir(os.path.dirname(target))
        elif not os.path.lexists(target):
            raise ValueError(f"neither {intent['from']} nor {intent['to']} exists")
        test_hook("move:folder-moved")
        record = self._load(intent["to"])
        if record["id"] != pid:
            raise ValueError(f"{intent['to']} holds another project")
        new = dict(record, name=intent["name"], folder=intent["folder"], deletedAt=intent["deletedAt"])
        if persisted(new) != persisted(record):
            self._write_record(new)
        test_hook("move:record-written")
        self._ensure_latest(new, intent["oldLatest"])
        intent_path = self.path(".store", "intents", f"{pid}.json")
        os.unlink(intent_path)
        fsync_dir(os.path.dirname(intent_path))
        return new

    def rename(self, pid, name):
        with self.lock, self.plock(pid):
            record = self.record(pid)
            own = record["location"].partition("/")[2]
            folder = self._allocate("Projects", folder_base(name), own=own)
            new = self._move(record, "rename", f"Projects/{folder}", name, folder, None)
            self.records[pid] = new
        self.changes.add(pid, "renamed", new["saves"][-1]["save"], name)
        self.mark_mirror(pid)
        return new

    def delete(self, pid):
        with self.lock, self.plock(pid):
            record = self.record(pid)
            moment = utc_now()
            folder = self._allocate("Deleted Projects", f"{record['folder']} - deleted {stamp(moment)}")
            new = self._move(record, "delete", f"Deleted Projects/{folder}", record["name"], record["folder"], iso(moment))
            self.records[pid] = new
        self.changes.add(pid, "deleted", new["saves"][-1]["save"], new["name"])
        self.mark_mirror(pid)
        return new

    def restore(self, pid):
        with self.lock, self.plock(pid):
            record = self.record(pid, live=False)
            if not is_deleted(record):
                raise StoreError(409, "the project is not deleted")
            folder = self._allocate("Projects", folder_base(record["name"]))
            new = self._move(record, "restore", f"Projects/{folder}", record["name"], folder, None)
            self.records[pid] = new
        self.changes.add(pid, "restored", new["saves"][-1]["save"], new["name"])
        self.mark_mirror(pid)
        return new

    # Drafts -------------------------------------------------------------------------------
    def _draft_lock(self, key):
        return self.drafts_lock if key == UNSAVED else self.plock(key)

    def put_draft(self, key, session, upload, base, machine, name=""):
        try:
            with self._draft_lock(key):
                return self._put_draft_locked(key, session, upload, base, machine, name)
        finally:
            upload.discard()
            self.mark_drafts()

    def _put_draft_locked(self, key, session, upload, base, machine, name=""):
        if key != UNSAVED:
            self.record(key)
        drafts = self.drafts.get(key) or {}
        limit = MAX_UNSAVED_DRAFTS if key == UNSAVED else MAX_DRAFTS
        if session not in drafts and len(drafts) >= limit:
            raise StoreError(409, f"at most {limit} drafts are kept here; delete one first", limit=limit)
        folder = self.ensure_dir(".store", "drafts", key)
        body = f"{session}-{secrets.token_hex(6)}.body"
        place_new(upload.path, os.path.join(folder, body))  # A fresh random name.
        fsync_dir(folder)
        test_hook("draft:body-written")
        meta = {"session": session, "machine": machine, "name": name, "savedAt": iso(utc_now()), "baseSave": base,
                "bytes": upload.size, "sha256": upload.sha256, "body": body}
        confirmed = True
        try:
            write_atomic(os.path.join(folder, f"{session}.json"), json_bytes(meta))
        except ReplacedUnsynced:
            confirmed = False  # The new record is in place; the old body is kept in case a crash brings the old one back.
        except BaseException:
            remove_quietly(os.path.join(folder, body))  # Never recorded, never acknowledged.
            raise
        old = drafts.get(session)
        self.drafts[key] = {**drafts, session: meta}
        if confirmed and old and old["body"] != body:
            remove_quietly(os.path.join(folder, old["body"]))  # Overwritten, as drafts are; the new body is in place.
        return meta

    def get_draft(self, key, session):
        with self._draft_lock(key):
            if key != UNSAVED:
                self.record(key, live=False)
            meta = (self.drafts.get(key) or {}).get(session)
            if meta is None:
                raise StoreError(404, "no such draft")
            return open_regular(self.path(".store", "drafts", key, meta["body"])), meta

    def delete_draft(self, key, session):
        with self._draft_lock(key):
            if key != UNSAVED:
                self.record(key, live=False)
            if not self._drop_draft(key, session):
                raise StoreError(404, "no such draft")

    def _drop_draft_locked(self, key, session):
        with self._draft_lock(key):
            return self._drop_draft(key, session)

    def _drop_draft(self, key, session):
        """Remove one draft (asked for, or replaced by a save); the caller holds its lock."""
        drafts = self.drafts.get(key) or {}
        meta = drafts.get(session)
        if meta is None:
            return False
        test_fail("drop-draft")
        folder = self.path(".store", "drafts", key)
        self.drafts[key] = {name: value for name, value in drafts.items() if name != session}
        remove_quietly(os.path.join(folder, f"{session}.json"))  # The meta first: a body alone is set aside at start-up.
        remove_quietly(os.path.join(folder, meta["body"]))
        fsync_dir(folder)
        self.mark_drafts()
        return True

    def list_drafts(self, key):
        if key != UNSAVED:
            self.record(key, live=False)
        drafts = sorted((self.drafts.get(key) or {}).values(), key=lambda meta: meta["savedAt"], reverse=True)
        return [public_draft(meta) for meta in drafts]

    # Exports ------------------------------------------------------------------------------
    def put_export(self, pid, name, upload):
        try:
            with self.plock(pid):
                record = self.record(pid)
                existing = next((known for known in record["exports"] if fold(known) == fold(name)), None)
                if existing is None and len(record["exports"]) >= MAX_EXPORTS:
                    raise StoreError(409, f"at most {MAX_EXPORTS} exports are kept per project", limit=MAX_EXPORTS)
                name = existing or name
                folder = self.ensure_dir(record["location"], "Exports")
                path = os.path.join(folder, name)
                if os.path.lexists(path):
                    info = os.lstat(path)
                    known = record["exports"].get(name)
                    if not stat.S_ISREG(info.st_mode):
                        raise StoreError(500, "something that is not a file is in the way of this export")
                    if not known or known["bytes"] != info.st_size or info.st_mtime > parse_iso(known["savedAt"]) + 0.002:
                        self.displace(path, f"{record['location']}/Exports/{name}", "an export file the store had not recorded "
                                      "was in the way of a new export of that name", project=pid)
                os.replace(upload.path, path)  # Replaces only the recorded export of this name (the API overwrites exports).
                fsync_dir(folder)
                test_hook("export:file-written")
                entry = {"bytes": upload.size, "sha256": upload.sha256, "savedAt": iso(utc_now())}
                new = dict(record, exports={**record["exports"], name: entry})
                try:
                    self._write_record(new)
                except ReplacedUnsynced:
                    self.stuck[pid] = "an export could not be confirmed on disk"
                    raise
                self.records[pid] = new
        finally:
            upload.discard()
        self.changes.add(pid, "export", new["saves"][-1]["save"], name)
        self.mark_mirror(pid)
        return (200 if existing else 201), name, entry

    def open_export(self, pid, name):
        with self.plock(pid):
            record = self.record(pid, live=False)
            known = next((item for item in record["exports"] if fold(item) == fold(name)), None)
            if known is None:
                raise StoreError(404, "no such export")
            return open_regular(self.record_path(record, "Exports", known)), known, record["exports"][known]

    # A part's built solids per save (derived data) -------------------------------------
    def geometry_path(self, record, number):
        return self.record_path(record, ".store", "geometry", f"save-{number}.json")

    def has_geometry(self, record, number):
        """Whether save `number`'s geometry is kept in this format (an older format counts as absent)."""
        try:
            path = self.geometry_path(record, number)
            return stat.S_ISREG(os.lstat(path).st_mode) and self._geometry_current(path, record["id"], number)
        except (OSError, Unsafe):
            return False

    def _save_of(self, record, number):
        entry = next((item for item in record["saves"] if item["save"] == number), None)
        if entry is None:
            raise StoreError(404, "no such save")
        return entry

    def _geometry_current(self, path, pid, number):
        """Whether the kept file at `path` is a geometry document of this format for save `number` of `pid` (its head says so).
        A file without that head (an older format, or not what the address says) counts as absent."""
        with open(path, "rb") as source:
            match = GEOMETRY_HEAD.match(source.read(4096))
        return bool(match) and match.group(1).decode() == pid and int(match.group(2)) == number

    def put_geometry(self, pid, number, upload, replace=False):
        """Keep the upload as save `number`'s geometry: (status, unchanged). 201 when none is kept (or the kept file is of an older
        format: absent); 200 unchanged when the same bytes are kept (nothing written); 409 when different bytes are kept: the first
        geometry kept for a save wins, unless `replace` (the app proved the kept copy bad), then 200. Written atomically: the
        upload is in .store/tmp, on the same disk, and is renamed into place. Then the project's kept geometry is pruned."""
        try:
            with self.plock(pid):
                record = self.record(pid)
                self._save_of(record, number)
                folder = self.ensure_dir(record["location"], ".store", "geometry")
                path = self.geometry_path(record, number)
                status = 201
                if os.path.lexists(path):
                    info = os.lstat(path)
                    if not stat.S_ISREG(info.st_mode):
                        raise StoreError(500, "something that is not a file is in the way of this geometry")
                    if self._geometry_current(path, pid, number):
                        if info.st_size == upload.size and file_sha(path) == upload.sha256:
                            return 200, True
                        if not replace:
                            raise StoreError(409, "other geometry is already kept for this save; the first one kept wins (send "
                                             "X-Foundry-Replace-Geometry: 1 to replace a copy proved bad)", conflict=True)
                        status = 200
                os.replace(upload.path, path)
                fsync_dir(folder)
                self.geometry_tally = None
                self.prune_geometry(record, number)
                return status, False
        finally:
            upload.discard()

    def prune_geometry(self, record, number):
        """Delete the project's kept geometry of saves nobody wants any more: all but the latest save, save `number` (just
        written), and every save a live project's latest save uses. Geometry is derived data the app re-creates whenever it is
        missing, and this is the one place the service deletes: only regular files named exactly save-<n>.json (the service's own
        names) directly in this project's .store/geometry/; anything else there, and everything elsewhere, is never touched.
        Runs after the write, under the project's lock; a failure is logged and never fails the request."""
        try:
            wanted = {record["saves"][-1]["save"], number} | {pinned for _, pinned in self.users().get(record["id"], [])}
            folder = self.record_path(record, ".store", "geometry")
            removed = 0
            for name in os.listdir(folder):
                match = GEOMETRY_FILE_RE.match(name)
                if not match or int(match.group(1)) in wanted:
                    continue
                path = os.path.join(folder, name)
                if not stat.S_ISREG(os.lstat(path).st_mode):
                    continue
                os.unlink(path)
                removed += 1
            if removed:
                fsync_dir(folder)
        except (OSError, Unsafe) as error:
            log(f"{record['location']}: could not prune kept geometry: {error}")

    def geometry_totals(self):
        """{files, bytes} of the kept geometry of every project (status data.geometry), counted again at most once a minute or
        after a geometry write."""
        tally = self.geometry_tally
        if tally is not None and time.monotonic() - tally[0] < 60:
            return tally[1]
        files = size = 0
        for record in list(self.records.values()):
            try:
                folder = self.record_path(record, ".store", "geometry")
                names = os.listdir(folder)
            except (OSError, Unsafe):
                continue
            for name in names:
                if not GEOMETRY_FILE_RE.match(name):
                    continue
                try:
                    info = os.lstat(os.path.join(folder, name))
                except OSError:
                    continue
                if stat.S_ISREG(info.st_mode):
                    files += 1
                    size += info.st_size
        totals = {"files": files, "bytes": size}
        self.geometry_tally = (time.monotonic(), totals)
        return totals

    def open_geometry(self, pid, number):
        """(file object, record) of save `number`'s geometry, opened under the project's lock; 404 when there is none, or when
        the kept file is of an older format (or not of this address): absent, so the app builds it again."""
        with self.plock(pid):
            record = self.record(pid, live=False, stuck_ok=True)
            self._save_of(record, number)
            path = self.geometry_path(record, number)
            try:
                fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
            except FileNotFoundError:
                raise StoreError(404, "no geometry is kept for this save", geometry=False) from None
            source = os.fdopen(fd, "rb")
            match = GEOMETRY_HEAD.match(source.read(4096))
            if not (match and match.group(1).decode() == pid and int(match.group(2)) == number):
                source.close()
                raise StoreError(404, "the geometry kept for this save is of an older format", geometry=False)
            source.seek(0)
            return source, record

    # Mirror support ----------------------------------------------------------------------
    def mark_mirror(self, pid):
        """Queue a project for the mirror. Runs after a commit, so it never fails the request."""
        if self.mirror:
            try:
                self.mirror.mark(pid)
            except Exception as error:
                log(f"could not queue project {pid} for the mirror: {error}")

    def mark_drafts(self):
        self.mark_mirror(DRAFTS_KEY)

    def drafts_snapshot(self):
        """What the mirror's hidden .store/drafts/ must hold: [(relative path, source, size, sha256)]."""
        files = []
        for key, drafts in sorted(list(self.drafts.items())):
            for session, meta in sorted(drafts.items()):
                files.append((f".store/drafts/{key}/{session}.foundry.json", self.path(".store", "drafts", key, meta["body"]),
                              meta["bytes"], meta["sha256"]))
        return files

    def mirror_snapshot(self, pid):
        """What the mirror's copy of a project must hold: (relative path, source, size, sha256)."""
        lock = self.plocks.get(pid)
        if lock is None:
            return None
        with lock:
            record = self.records.get(pid)
            if record is None:
                return None
            if pid in self.stuck:
                raise ProjectSyncError("an interrupted operation waits for a restart")
            try:
                with open_regular(self.record_path(record, ".store", "project.json")) as source:
                    record_bytes = source.read()
            except StoreError:
                raise ProjectSyncError(f"its record {record['location']}/.store/project.json is missing from the store "
                                       "(was the folder moved or removed by hand?)") from None
            latest = record["saves"][-1]
            # The copy order: saves oldest first, exports, the record, the latest file last. So the mirror's
            # record never lists a save the mirror lacks, and a copy stopped part way is an older consistent
            # state plus save files that start-up adopts after a restore.
            files = [("save", f"Earlier Saves/{entry['file']}", self.save_path(record, entry), entry["bytes"], entry["sha256"])
                     for entry in record["saves"]]
            for name, entry in sorted(record["exports"].items()):
                files.append(("export", f"Exports/{name}", self.record_path(record, "Exports", name), entry["bytes"], entry["sha256"]))
            files.append(("record", ".store/project.json", record_bytes, len(record_bytes), hashlib.sha256(record_bytes).hexdigest()))
            files.append(("latest", latest_name(record), self.save_path(record, latest), latest["bytes"], latest["sha256"]))
            return {"location": record["location"], "latest": latest_name(record), "sha": latest["sha256"], "files": files,
                    "saves": {entry["save"]: entry["sha256"] for entry in record["saves"]}, "save": latest["save"]}


# --- Shared geometry cache entries (derived data) -------------------------------------------
class EntryCache:
    """The app's geometry cache entries, kept so that a project one computer has built opens on another without a rebuild
    (src/geometry-share.js). An entry is opaque bytes (the app's gzip-compressed encoding) plus its index key: the engine build,
    the cache format and the encoding version, and the step-key hash and step count (its address, <hash>.<steps>). The store never
    looks inside the bytes and never trusts them more than the app does: the app checks every entry it fetches as it checks one of
    its own.

    Kept in --data/.store/geometry-cache/<project id>/<hash>.<steps>.entry: a CACHE_HEADER-byte header (the entry's record as
    JSON, padded with spaces) and the bytes. One file per entry, written to .store/tmp and renamed into place, so an entry is
    either whole or absent. Derived data: never in project.json or the change feed, never copied to the mirror, and the one
    other place the service deletes (least recently used out, beyond CACHE_ENTRIES_PER_PROJECT per project or `limit` bytes in
    all). Its own lock (a leaf) and folder: a save never waits for it, and an upload is refused (507) while less than
    GEOMETRY_RESERVE would be left, so it can never make the store refuse a save. `limit` 0 turns it off.

    An upload carries the sha256 of its bytes, which must match what arrives (a body damaged on the way is refused), and a read
    checks the bytes against it as they are sent: an entry found damaged is removed at once (its last bytes are held back and the
    connection closed, so the app sees a transfer that failed, never a whole body). An entry the app proved bad is deleted with
    its sha256 (If-Match) and that sha256 is refused for the project from then on (the newest REFUSED_PER_PROJECT, kept in
    REFUSED_FILE), so the same bytes are never offered again."""

    def __init__(self, store, limit):
        self.store = store
        self.limit = limit
        self.lock = threading.Lock()  # A leaf: nothing else is acquired under it.
        self.entries = {}  # (project id, key) -> record (with "used": epoch seconds); replaced whole, never mutated
        self.total = 0
        self.refused = {}  # project id -> [sha256, ...] proved bad, oldest first

    def folder(self, pid=None):
        return self.store.path(".store", CACHE_DIR, *([pid] if pid else []))

    def open(self):
        """Index what is kept. A file of the service's own name whose header does not hold, or whose size is not its record's,
        is removed (derived data); temp files are removed; anything else is left alone. Never stops start-up."""
        try:
            root = self.store.ensure_dir(".store", CACHE_DIR)
            for pid in sorted(os.listdir(root)):
                folder = os.path.join(root, pid)
                if not ID_RE.match(pid) or not stat.S_ISDIR(os.lstat(folder).st_mode):
                    continue
                refused = self._read_refused(folder, pid)
                if refused:
                    self.refused[pid] = refused
                for name in sorted(os.listdir(folder)):
                    path = os.path.join(folder, name)
                    try:
                        if is_tmp(name):
                            os.unlink(path)
                            continue
                        match = ENTRY_FILE_RE.match(name)
                        if not match or not stat.S_ISREG(os.lstat(path).st_mode):
                            continue
                        with open_entry_file(path) as source:
                            record = self._read_header(source, pid, match.group(1))
                            used = os.fstat(source.fileno()).st_mtime
                        if record is None:
                            log(f"geometry cache: {pid}/{name} is not whole; removed")
                            os.unlink(path)
                            continue
                        self.entries[(pid, record["key"])] = dict(record, used=used)
                        self.total += record["bytes"]
                    except (OSError, Unsafe) as error:
                        log(f"geometry cache: could not read {pid}/{name}: {error}")
        except (OSError, Unsafe) as error:
            log(f"geometry cache: could not index {CACHE_DIR}: {error}")
        self._evict(None, 0)

    @staticmethod
    def _read_refused(folder, pid):
        """The refused sha256 list kept in `folder` ([] when there is none, or it is not one: then it is logged and left)."""
        path = os.path.join(folder, REFUSED_FILE)
        try:
            with open_entry_file(path) as source:
                value = loads(source.read(64 * 1024 + 1))
        except FileNotFoundError:
            return []
        except (OSError, ValueError) as error:
            log(f"geometry cache: could not read {pid}/{REFUSED_FILE}: {error}")
            return []
        found = value.get("sha256") if isinstance(value, dict) and value.get("format") == REFUSED_FORMAT else None
        if not isinstance(found, list) or not all(isinstance(sha, str) and SHA_RE.match(sha) for sha in found):
            log(f"geometry cache: {pid}/{REFUSED_FILE} is not a list of refused entries; ignored")
            return []
        return found[-REFUSED_PER_PROJECT:]

    def _refuse(self, pid, sha):
        """Under the lock: refuse `sha` for `pid` from now on (written atomically; kept in memory even when the write fails)."""
        known = self.refused.get(pid, [])
        if sha in known:
            return
        self.refused[pid] = (known + [sha])[-REFUSED_PER_PROJECT:]
        try:
            folder = self.store.ensure_dir(".store", CACHE_DIR, pid)
            write_atomic(os.path.join(folder, REFUSED_FILE), json.dumps({"format": REFUSED_FORMAT, "sha256": self.refused[pid]}).encode("ascii"))
        except (OSError, Unsafe) as error:
            log(f"geometry cache: could not write {pid}/{REFUSED_FILE}: {error}")

    def _forget(self, pid, key, record):
        """Under the lock: an entry found damaged leaves the index and the disk (derived data)."""
        current = self.entries.get((pid, key))
        if current is not None and current["sha256"] == record["sha256"]:
            self.entries.pop((pid, key))
            self.total -= current["bytes"]
            remove_quietly(self.store.path(".store", CACHE_DIR, pid, f"{key}.entry"))
            log(f"geometry cache: {pid}/{key} was damaged; removed")

    def forget_damaged(self, pid, key, record):
        with self.lock:
            self._forget(pid, key, record)

    @staticmethod
    def _read_header(source, pid, key):
        """The record in an entry file's header if it is whole (its own address, its size), else None."""
        head = source.read(CACHE_HEADER)
        size = os.fstat(source.fileno()).st_size
        try:
            record = loads(head.rstrip(b" \n"))
        except ValueError:
            return None
        if not isinstance(record, dict) or record.get("format") != ENTRY_RECORD_FORMAT or record.get("project") != pid \
                or record.get("key") != key or len(head) != CACHE_HEADER:
            return None
        try:
            fields = entry_fields(record)
        except StoreError:
            return None
        if not (isinstance(record.get("bytes"), int) and size == CACHE_HEADER + record["bytes"] and is_iso(record.get("savedAt"))):
            return None
        return dict(fields, format=ENTRY_RECORD_FORMAT, project=pid, key=key, bytes=record["bytes"], savedAt=record["savedAt"],
                    machine=record.get("machine") if isinstance(record.get("machine"), str) else "")

    def list(self, pid, engine=None, cache_format=None, codec=None):
        """The project's entries (public records), most recently used first; only those of `engine` and the formats when given."""
        with self.lock:
            found = [record for (owner, _), record in self.entries.items() if owner == pid
                     and (engine is None or record["engine"] == engine) and (cache_format is None or record["cacheFormat"] == cache_format)
                     and (codec is None or record["codec"] == codec)]
        return [public_entry(record) for record in sorted(found, key=lambda record: -record["used"])]

    def receive(self, handler, pid, key, fields, machine):
        """Stream the body (kept exactly as sent: it must not carry a Content-Encoding) to a temp file behind a placeholder header,
        with the size cap and the free-space margin; then write the header. -> (temp path, record)."""
        length = handler.content_length()
        if (handler.headers.get("Content-Encoding") or "identity").strip().lower() != "identity":
            raise StoreError(415, "a geometry entry is kept exactly as sent: send it without Content-Encoding")
        cap = min(MAX_CACHE_ENTRY, self.limit)
        if length > cap:
            raise StoreError(413, f"a geometry entry may have at most {cap // (1024 * 1024)} MB")
        self.store.check_space(length, reserve=GEOMETRY_RESERVE)
        path = self.store.new_temp()
        digest, size, next_check = hashlib.sha256(), 0, SPACE_CHECK_EVERY
        try:
            with open(path, "xb") as out:
                out.write(b" " * CACHE_HEADER)
                while handler.body_left > 0:
                    chunk = handler.rfile.read(min(CHUNK, handler.body_left))
                    if not chunk:
                        raise StoreError(400, "the body ended early")
                    handler.body_left -= len(chunk)
                    size += len(chunk)
                    digest.update(chunk)
                    out.write(chunk)
                    if size >= next_check:
                        next_check += SPACE_CHECK_EVERY
                        out.flush()
                        self.store.check_space(0, written=size, reserve=GEOMETRY_RESERVE)
                test_hook("entry:received")
                if digest.hexdigest() != fields["sha256"]:
                    raise StoreError(400, "the entry's bytes do not match its sha256: they were damaged on the way; send it again", damaged=True)
                record = dict(fields, format=ENTRY_RECORD_FORMAT, project=pid, key=key, bytes=size, savedAt=iso(utc_now()), machine=machine)
                head = json.dumps(record, ensure_ascii=True).encode("ascii")
                if len(head) > CACHE_HEADER - 1:
                    raise StoreError(400, "the geometry entry's record is too long")
                out.seek(0)
                out.write(head.ljust(CACHE_HEADER - 1) + b"\n")
                out.flush()
                os.fsync(out.fileno())
        except BaseException:
            remove_quietly(path)
            raise
        return path, record

    def put(self, pid, key, path, record, replace=False):
        """Keep the received entry: (status, body). 201 when none is kept at this address; 200 unchanged when the same bytes are;
        409 conflict when other bytes are (the first one kept wins: both were made from the same steps on the same engine
        build), unless `replace` (the app proved the kept one bad). Least recently used entries go first to make room."""
        try:
            with self.lock:
                if record["sha256"] in self.refused.get(pid, ()):
                    raise StoreError(409, "these bytes were proved bad as a geometry entry of this project and are refused", refused=True)
                old = self.entries.get((pid, key))
                if old is not None and not replace:
                    if old["sha256"] == record["sha256"]:
                        return 200, dict(public_entry(old), unchanged=True)
                    raise StoreError(409, "another entry is already kept at this address; the first one kept wins (send "
                                     "X-Foundry-Replace-Entry: 1 to replace an entry proved bad)", conflict=True)
                self._evict(pid, record["bytes"], keep=key)
                folder = self.store.ensure_dir(".store", CACHE_DIR, pid)
                os.replace(path, self.store.path(".store", CACHE_DIR, pid, f"{key}.entry"))
                fsync_dir(folder)
                if old is not None:
                    self.total -= old["bytes"]
                self.entries[(pid, key)] = dict(record, used=time.time())
                self.total += record["bytes"]
                return (200 if old is not None else 201), public_entry(record)
        finally:
            remove_quietly(path)

    def _evict(self, pid, incoming, keep=None):
        """Under the lock: remove least recently used entries until `pid` has room for one more (unless it replaces `keep`) and
        `incoming` bytes fit in the limit. A file that cannot be removed is logged and forgotten (start-up indexes it again)."""
        def drop(item):
            owner, key = item
            record = self.entries.pop(item)
            self.total -= record["bytes"]
            try:
                os.unlink(self.store.path(".store", CACHE_DIR, owner, f"{key}.entry"))
            except FileNotFoundError:
                pass
            except (OSError, Unsafe) as error:
                log(f"geometry cache: could not remove {owner}/{key}: {error}")

        if pid is not None:
            own = sorted((item for item in self.entries if item[0] == pid and item[1] != keep), key=lambda item: self.entries[item]["used"])
            while len(own) + 1 > CACHE_ENTRIES_PER_PROJECT:
                drop(own.pop(0))
        others = sorted((item for item in self.entries if item != (pid, keep)), key=lambda item: self.entries[item]["used"])
        replaced = self.entries[(pid, keep)]["bytes"] if (pid, keep) in self.entries else 0
        while others and self.total - replaced + incoming > self.limit:
            drop(others.pop(0))

    def open_entry(self, pid, key):
        """(file object positioned at the bytes, record) of a kept entry, which now counts as just used; 404 {entry: false} when
        none is kept (or its file is not whole any more: then it is forgotten)."""
        with self.lock:
            record = self.entries.get((pid, key))
            if record is None:
                raise StoreError(404, "no geometry entry is kept at this address", entry=False)
            path = self.store.path(".store", CACHE_DIR, pid, f"{key}.entry")
            try:
                source = open_entry_file(path)
            except FileNotFoundError:
                self.entries.pop((pid, key))
                self.total -= record["bytes"]
                raise StoreError(404, "no geometry entry is kept at this address", entry=False) from None
            if self._read_header(source, pid, key) != {k: v for k, v in record.items() if k != "used"}:
                source.close()
                self._forget(pid, key, record)  # Damaged while the service runs: it must not block a new upload to this address.
                raise StoreError(404, "the geometry entry kept at this address is not whole", entry=False)
            self.entries[(pid, key)] = dict(record, used=time.time())
            try:
                os.utime(path)  # Least recently used survives a restart: start-up reads the file time.
            except OSError:
                pass
            return source, record

    def delete(self, pid, key, sha=None):
        """Remove an entry the app proved bad (only if it still holds `sha`, when given: 412 when it holds other bytes). The bytes
        it held (`sha`, or the kept entry's) are refused for the project from then on, also when no entry is kept here any more
        (404): a computer that reports an entry bad after it was evicted still stops it from coming back."""
        with self.lock:
            record = self.entries.get((pid, key))
            refused = sha or (record or {}).get("sha256")
            if refused and self.limit:
                self._refuse(pid, refused)
            if record is None:
                raise StoreError(404, "no geometry entry is kept at this address", entry=False)
            if sha is not None and sha != record["sha256"]:
                raise StoreError(412, "the geometry entry at this address has other bytes now")
            self.entries.pop((pid, key))
            self.total -= record["bytes"]
            remove_quietly(self.store.path(".store", CACHE_DIR, pid, f"{key}.entry"))

    def totals(self):
        with self.lock:
            return {"entries": len(self.entries), "bytes": self.total, "limit": self.limit}


def open_entry_file(path):
    """Open a kept geometry entry for reading, refusing a symlink as the last component (FileNotFoundError when it is gone)."""
    return os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb")


def entry_fields(value):
    """The index fields of an entry record (X-Foundry-Entry, or a kept header), checked: 400 on anything else."""
    if not isinstance(value, dict):
        raise StoreError(400, "X-Foundry-Entry must be a JSON object")
    engine, kind, seal = value.get("engine"), value.get("kind"), value.get("seal")
    numbers = [value.get(name) for name in ("cacheFormat", "codec", "steps", "size", "save")]
    cost, sha = value.get("costMs"), value.get("sha256")
    if not (isinstance(engine, str) and 0 < len(engine) <= MAX_ENGINE and engine.isprintable()):
        raise StoreError(400, f"the entry's engine must be printable text of 1 to {MAX_ENGINE} characters")
    if kind not in ("result", "failure") or not (isinstance(seal, str) and SEAL_RE.match(seal)):
        raise StoreError(400, "the entry's kind must be result or failure, and its seal 16 hex digits")
    if not all(type(number) is int and 0 < number < 2 ** 40 for number in numbers):
        raise StoreError(400, "the entry's cacheFormat, codec, steps, size and save must be whole numbers above 0")
    if not (type(cost) in (int, float) and math.isfinite(cost) and 0 <= cost < 1e10):
        raise StoreError(400, "the entry's costMs must be a number of 0 or more")
    if not (isinstance(sha, str) and SHA_RE.match(sha)):
        raise StoreError(400, "the entry's sha256 (of the bytes sent) must be 64 hex digits")
    return {"engine": engine, "cacheFormat": numbers[0], "codec": numbers[1], "steps": numbers[2], "size": numbers[3], "save": numbers[4],
            "kind": kind, "seal": seal, "costMs": cost, "sha256": sha}


def public_entry(record):
    return {key: record[key] for key in ("key", "engine", "cacheFormat", "codec", "kind", "steps", "seal", "size", "costMs", "bytes",
                                         "sha256", "save", "savedAt", "machine")} | {"usedAt": iso(datetime.fromtimestamp(record.get("used", 0), timezone.utc)) if record.get("used") else record["savedAt"]}


def public_draft(meta, full=True):
    keys = ("session", "machine", "name", "savedAt", "baseSave", "bytes") if full else ("session", "machine", "name", "savedAt", "baseSave")
    return {key: meta.get(key, "" if key == "name" else None) for key in keys}


def open_regular(path):
    """Open a file for reading, refusing a symlink as the last component (checked() did the rest)."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except FileNotFoundError:
        raise StoreError(500, "a file of this project is missing from the store") from None
    return os.fdopen(fd, "rb")


# --- The mirror ------------------------------------------------------------------------------
class MirrorIOError(Exception):
    """A file system call on the mirror failed. Whether the mirror as a whole is unreachable is then
    decided by checking its root again (_sync_one): while the root, its marker and its mount are as
    they were, the failure belongs to that project or file alone."""


class ProjectSyncError(Exception):
    """One project cannot be copied now; the others still are."""


class MirrorFileError(ProjectSyncError):
    """One file could not be written to the mirror (its copy did not read back the same): that file
    fails, and the rest of its project is still copied."""


class SourceDamaged(ProjectSyncError):
    """A file in the store cannot be read or is not what its record says: it is not copied, and the
    mirror's own copy of it (if any) is kept."""


def read_mountinfo():
    """The mount table of this process, or None where there is none (not Linux)."""
    try:
        with open(_TEST_MOUNTINFO or "/proc/self/mountinfo", "rb") as source:  # TEST ONLY: a substitute file.
            return parse_mountinfo(source.read().decode("utf-8", "surrogateescape"))
    except OSError:
        return None


JOURNAL_KEYS = {DRAFTS_KEY: "the drafts", DISPLACED_KEY: "the displaced files"}


class Mirror:
    """Copies the store to --mirror from one background thread (see the module docstring)."""

    def __init__(self, store, root, same_device=False, fs_types=()):
        self.store = store
        self.root = os.path.abspath(root)  # No realpath: that would touch the mount on the main thread.
        self.same_device = same_device
        self.fs_types = NETWORK_FS_TYPES | {name.lower() for name in fs_types}
        self.state_path = os.path.join(store.state, "mirror-state.json")
        self.pending_dir = os.path.join(store.state, "mirror-pending")
        self.lock = threading.Lock()  # A leaf: guards the fields read by status() and mark().
        self.wake = threading.Event()
        self.pending = {}  # id (or a JOURNAL_KEYS key) -> generation of the newest change waiting
        self.generation = 0
        self.placed = {}  # id -> {"dir", "latest", "sha"}: where the project is on the mirror and what was copied
        self.files = {}  # mirror-relative path -> [size, mtime_ns, sha256] of a file this service wrote
        self.busy_since = None
        self.reachable = None
        self.reconciling = False
        self.reconcile_wanted = {"deep": False}  # The start-up pass.
        self.last_error = None
        self.last_copied_at = None
        self.last_reconcile = None
        self.copies = 0
        self.dirty = False
        self.dirs_ok = set()  # Mirror folders checked in this pass (cleared with every new root handle).
        self.readme_checked = False
        self.thread = None
        self.project_errors = {}  # id (or a JOURNAL_KEYS key) -> why its last copy failed
        self.backoff = {}  # id -> (monotonic time of its next try, its delay): a failing project waits behind the others
        self.internal_error = None  # An unexpected error in the last pass.
        self.persist_error = None  # The copy records could not be written.
        self.journal_error = None  # A journal entry could not be written (the change is queued in memory only).
        self.died = None  # The copy thread stopped and was restarted; cleared by the next good pass.
        self.restarts = 0
        self.aside_stamp = None  # This pass's folder under REPLACED_DIR.
        self.replaced = None  # {"files", "bytes"} under REPLACED_DIR, counted by each reconcile.
        self.identity = None  # What the root was when this pass opened it (mount, device and inode).
        self.real_root = None
        self.root_fd = None
        self.anchor = self.root  # Every mirror path starts here: /proc/self/fd/<root_fd> while a pass runs.
        self.project_number = 0  # Projects looked at in this pass (the test hold).

    def load(self):
        """Read the journal and the copy records (local disk, on the main thread)."""
        try:
            state = read_json(self.state_path, 256 * 1024 * 1024)
            self.placed = {pid: dict(info) for pid, info in state.get("placed", {}).items() if ID_RE.match(pid)}
            self.files = {path: list(info) for path, info in state.get("files", {}).items()
                          if isinstance(path, str) and isinstance(info, list) and len(info) == 3}
        except FileNotFoundError:
            pass
        except (ValueError, AttributeError, TypeError) as error:
            log(f"the mirror's copy records are unreadable ({error}); every file will be checked again")
        for name in sorted(os.listdir(self.pending_dir)):
            if ID_RE.match(name) or name in JOURNAL_KEYS:
                self.generation += 1
                self.pending[name] = self.generation
            else:
                os.unlink(os.path.join(self.pending_dir, name))  # Not a journal entry (a temp file of this service).

    def start(self):
        self._spawn()
        threading.Thread(target=self._supervise, name="mirror-supervisor", daemon=True).start()

    def _spawn(self):
        self.thread = threading.Thread(target=self._guarded, name="mirror", daemon=True)
        self.thread.start()

    def _guarded(self):
        try:
            self.run()
        except BaseException as error:  # run() handles every Exception; this is anything else.
            log(f"mirror: the copy thread stopped: {error!r}\n{traceback.format_exc()}")
            with self.lock:
                self.died = relative_text(f"the mirror copy thread stopped ({error!r}) and is restarted")
                self.busy_since = None

    def _supervise(self):
        """Restart the copy thread if it ever ends (a hung one stays: it cannot be stopped, and two
        must never run at once)."""
        while True:
            time.sleep(TIMING["supervise"])
            if not self.thread.is_alive():
                with self.lock:
                    self.restarts += 1
                log("mirror: restarting the copy thread")
                self._spawn()

    # Request-thread side -----------------------------------------------------------------
    def mark(self, pid):
        """Queue a project (or a JOURNAL_KEYS key) for copying. Never raises: if the journal file cannot
        be written the change is still queued in memory, and status says so."""
        with self.lock:
            self.generation += 1
            fresh = pid not in self.pending
            self.pending[pid] = self.generation
            self.backoff.pop(pid, None)  # A new change is tried at once, even after failures.
            if fresh:
                try:
                    test_fail("mirror-journal")
                    with open(os.path.join(self.pending_dir, pid), "w"):
                        pass
                    fsync_dir(self.pending_dir)
                except Exception as error:
                    self.journal_error = (f"the mirror journal could not be written ({error_text(error)}); the copy is queued "
                                          "in memory only, and the reconcile at start-up and every hour also finds it")
                    log(f"mirror: {self.journal_error}")
        self.wake.set()

    def request_reconcile(self, deep):
        with self.lock:
            self.reconcile_wanted = {"deep": bool(deep or (self.reconcile_wanted or {}).get("deep"))}
        self.wake.set()

    def mirrored(self, record):
        with self.lock:
            if record["id"] in self.pending or record["id"] in self.project_errors:
                return False
            placed = self.placed.get(record["id"])
        return bool(placed) and placed.get("dir") == record["location"] and placed.get("sha") == record["saves"][-1]["sha256"]

    def project_error(self, pid):
        with self.lock:
            text = self.project_errors.get(pid)
        return f"the mirror cannot copy it: {text}" if text else None

    def alive(self):
        return self.thread is None or self.thread.is_alive()

    def problems(self):
        items = []
        with self.lock:
            worker = self.died or (None if self.alive() else "the mirror copy thread is not running; it is restarted")
            for kind, text in (("mirror-worker", worker), ("mirror-error", self.internal_error),
                               ("mirror-records", self.persist_error), ("mirror-journal", self.journal_error)):
                if text:
                    items.append({"kind": kind, "project": None, "folder": None, "detail": text})
            for pid, text in sorted(self.project_errors.items()):
                place = self.placed.get(pid, {}).get("dir")
                items.append({"kind": "mirror", "project": None if pid in JOURNAL_KEYS else pid, "folder": place,
                              "detail": f"the mirror cannot copy {JOURNAL_KEYS.get(pid, 'it')}: {text}"})
        return items

    def status(self):
        with self.lock:
            stalled = self.busy_since is not None and time.monotonic() - self.busy_since > TIMING["watchdog"]
            error = self.last_error
            if not self.alive() or self.died:
                state = "error"
                error = self.died or "the mirror copy thread is not running"
            elif stalled or self.reachable is False:
                state = "unreachable"
                if stalled:
                    error = f"a mirror call has not returned for {int(time.monotonic() - self.busy_since)} s"
            elif self.internal_error or self.persist_error:
                state = "error"
                error = self.internal_error or self.persist_error
            elif self.pending or self.reconciling or self.reachable is None or self.reconcile_wanted:
                state = "pending"
            else:
                state = "ok"
            return {"configured": True, "state": state, "pending": len(self.pending), "lastCopiedAt": self.last_copied_at,
                    "lastError": error, "lastReconcile": self.last_reconcile, "replaced": self.replaced}

    # Worker side --------------------------------------------------------------------------
    def run(self):
        """The copy loop. No Exception ends it: every one is caught, shown in status, and the pass is
        tried again with backoff. A project that fails waits with its own backoff behind the others."""
        delay = TIMING["retry"]
        next_reconcile = time.monotonic() + TIMING["reconcile"]
        while True:
            self.wake.clear()
            self.aside_stamp = None
            self.project_number = 0
            try:
                if test_fault("mirror-die") is not None:
                    raise SystemExit("test fault mirror-die")  # TEST ONLY: what an escaping error would do.
                self._open_root()
                try:
                    self._ensure_readme()
                    with self.lock:
                        wanted = self.reconcile_wanted is not None
                    if wanted or time.monotonic() >= next_reconcile:
                        self._reconcile()
                        next_reconcile = time.monotonic() + TIMING["reconcile"]
                    failures = self._drain()
                finally:
                    self._close_root()
                persisted = self._persist()
                with self.lock:
                    self.reachable = True
                    self.last_error = "; ".join(failures[:5]) + (f" (and {len(failures) - 5} more)" if len(failures) > 5 else "") \
                        or None
                    self.internal_error = None
                    if persisted:
                        self.died = None
                    retry = min([until for until, _ in self.backoff.values()], default=next_reconcile)
                if persisted:
                    delay = TIMING["retry"]
                    self.wake.wait(max(0.05, min(retry, next_reconcile) - time.monotonic()))
                    continue
            except MirrorIOError as error:
                text = relative_text(str(error))
                if text != self.last_error:
                    log(f"mirror: unreachable: {error}")
                with self.lock:
                    self.reachable = False
                    self.last_error = text
                self.dirs_ok.clear()
                self.readme_checked = False
            except Exception as error:
                log(f"mirror: {error}\n{traceback.format_exc()}")
                with self.lock:
                    self.internal_error = relative_text(f"internal error: {error}")
            self._persist()
            self.wake.wait(delay)
            delay = min(delay * 2, TIMING["retry_max"])

    def _drain(self):
        """Copy every queued project, oldest change first, skipping those that wait after a failure.
        Returns the failures, of this pass and of those still waiting."""
        failed = {}
        while True:
            now = time.monotonic()
            with self.lock:
                waiting = sorted((gen, pid) for pid, gen in self.pending.items()
                                 if pid not in failed and self.backoff.get(pid, (0.0, 0.0))[0] <= now)
            if not waiting:
                break
            gen, pid = waiting[0]
            if self._sync_one(pid, failed):
                self._clear(pid, gen)
        self._persist()
        with self.lock:
            waiting = [f"{pid}: {self.project_errors[pid]}" for pid in sorted(self.pending)
                       if pid not in failed and pid in self.project_errors]
        return list(failed.values()) + waiting

    def _sync_one(self, pid, failed, deep=False):
        """Copy one project (or the drafts, or the displaced files). The mirror's root, marker and mount
        are checked again first; a change there ends the pass. Any other failure is that project's alone:
        it is listed, and it waits (backoff, behind the others) while the rest are copied."""
        self.project_number += 1
        test_hold("before-project", self.project_number)  # TEST ONLY
        self._verify()
        try:
            if pid == DRAFTS_KEY:
                self._sync_drafts(deep)
            elif pid == DISPLACED_KEY:
                self._sync_displaced(deep)
            else:
                self._sync(pid, deep)
        except MirrorIOError as error:
            self._verify()  # Root, marker or mount gone: this ends the pass, and the mirror is unreachable.
            failure, text = error, relative_text(str(error))  # Else one folder or file the OS refused.
        except Exception as error:
            failure, text = error, error_text(error)
        else:
            with self.lock:
                self.project_errors.pop(pid, None)
                self.backoff.pop(pid, None)
            return True
        if not isinstance(failure, (ProjectSyncError, StoreError, OSError, Unsafe, MirrorIOError)):
            log(f"mirror: {pid}: {traceback.format_exc()}")
        failed[pid] = f"{pid}: {text}"
        with self.lock:
            self.project_errors[pid] = text
            _, previous = self.backoff.get(pid, (0.0, 0.0))
            wait = min(max(previous * 2, TIMING["retry"]), TIMING["retry_max"])
            self.backoff[pid] = (time.monotonic() + wait, wait)
            if pid in self.pending:  # Behind every other waiting project.
                self.generation += 1
                self.pending[pid] = self.generation
        return False

    def _clear(self, pid, gen):
        with self.lock:
            if self.pending.get(pid) == gen:
                del self.pending[pid]
                remove_quietly(os.path.join(self.pending_dir, pid))  # The journal entry of a finished copy.

    def _persist(self):
        """Write the copy records; True once they are on disk. Never raises: a failure is retried a
        few times, then shown in status and tried again on the next pass (the records only save
        re-reading files; losing them costs a re-hash, never a copy)."""
        if not self.dirty:
            return True
        failure = None
        for attempt in range(3):
            try:
                with self.lock:
                    state = {"version": 1, "placed": dict(self.placed), "files": dict(self.files)}
                data = json.dumps(state, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
                test_fail("mirror-state")
                try:
                    write_atomic(self.state_path, data)
                except ReplacedUnsynced:
                    pass  # In place; the next write confirms it.
            except Exception as error:
                failure = error
                time.sleep(0.05 * (attempt + 1))
                continue
            self.dirty = False
            with self.lock:
                self.persist_error = None
            return True
        with self.lock:
            self.persist_error = f"the mirror's copy records (.store/mirror-state.json) could not be written: {error_text(failure)}"
        log(f"mirror: {self.persist_error}")
        return False

    def _io(self, what, function, *args):
        """Every mirror file system call goes through here, so a hung one shows in status()."""
        with self.lock:
            self.busy_since = time.monotonic()
        try:
            test_stall()
            test_mirror_fault(what, args)  # TEST ONLY
            return function(*args)
        except OSError as error:
            raise MirrorIOError(f"{what}: {error.strerror or error}") from error
        finally:
            with self.lock:
                self.busy_since = None

    def _mpath(self, rel):
        path = self.anchor
        for piece in rel.split("/"):
            if piece in ("", ".", "..") or UNSAFE_PIECE.search(piece):
                raise ProjectSyncError(f"unsafe mirror path {printable(rel)!r}")
            path = os.path.join(path, piece)
        return path

    def _lstat(self, path):
        try:
            return self._io("stat", os.lstat, path)
        except MirrorIOError as error:
            if isinstance(error.__cause__, FileNotFoundError):
                return None
            raise

    # The root: is this really the network drive? ------------------------------------------
    def _check_root(self):
        """The mirror counts as there only when its root holds the operator's marker file (so an
        unmounted mount point is not mistaken for it) and, unless --mirror-same-device, the mount in
        effect at the root is a network file system (an autofs entry alone means the share is not
        mounted) and not the mount of --data. Without /proc/self/mountinfo (not Linux) the test is the
        older one: another device than --data. Returns the root's identity (its mount, device and
        inode); touching the path first mounts an automounted share."""
        root = self._stat_or_none(self.root)
        if root is None:
            raise MirrorIOError("the mirror folder is not there (is the network drive mounted?)")
        if not stat.S_ISDIR(root.st_mode):
            raise MirrorIOError("the mirror path is not a folder")
        if self.real_root is None:
            self.real_root = self._io("resolve the mirror folder", os.path.realpath, self.root)
        mounts = read_mountinfo()
        mount = None
        if mounts is not None:
            mount = mount_for(mounts, self.real_root)
            if not self.same_device:
                local = mount_for(mounts, self.store.data)
                if mount is None:
                    raise MirrorIOError("the mirror folder's mount is not in the mount table, so it is not taken to be the network drive")
                if local is not None and (local["id"] == mount["id"] or local["device"] == mount["device"]):
                    raise MirrorIOError("the mirror folder is on the same disk as --data, so it would not survive that disk (is the "
                                        "network drive mounted? Start with --mirror-same-device if this is intended)")
                if mount["fstype"] == "autofs":
                    raise MirrorIOError("the network drive is not mounted: only its automount point is there (is the server "
                                        "reachable?)")
                if mount["fstype"].lower() not in self.fs_types:
                    raise MirrorIOError(f"the mirror folder is on a local {mount['fstype']} file system, not a network drive (is "
                                        f"the network drive mounted? If {mount['fstype']} is a network file system, start with "
                                        f"--mirror-fs-type {mount['fstype']})")
        elif not self.same_device and root.st_dev == os.stat(self.store.data).st_dev:
            raise MirrorIOError("the mirror folder is on the same disk as --data, so it would not survive that disk (is the "
                                "network drive mounted? Start with --mirror-same-device if this is intended)")
        marker = self._lstat(os.path.join(self.root, MARKER_NAME))
        if marker is None or not stat.S_ISREG(marker.st_mode):
            raise MirrorIOError(f"the mirror folder has no {MARKER_NAME} file, so it is not taken to be the mirror (is the "
                                f"network drive mounted? If this is the right folder, create that file in it once)")
        where = (mount["id"], mount["device"], mount["fstype"], mount["source"], mount["point"]) if mount else None
        return where, (root.st_dev, root.st_ino)

    def _stat_or_none(self, path):
        try:
            return self._io("stat", os.stat, path)
        except MirrorIOError as error:
            if isinstance(error.__cause__, FileNotFoundError):
                return None
            raise

    def _open_root(self):
        """Check the root and open it for this pass. Every mirror path is then reached through that
        open folder (/proc/self/fd/<fd>/...), never by name from the top: if the share is unmounted
        while a pass runs, a call in flight goes on to the share it started on or fails; it cannot
        land in the bare mount point on the local disk. Closed at the end of the pass, so an idle
        automount can still expire."""
        self.real_root = None
        identity = self._check_root()
        fd = self._io("open the mirror folder", os.open, self.root, os.O_RDONLY | os.O_DIRECTORY)
        try:
            opened = self._io("stat", os.fstat, fd)
            if (opened.st_dev, opened.st_ino) != identity[1]:
                raise MirrorIOError("the mirror folder changed while it was being checked")
            anchor = f"/proc/self/fd/{fd}"
            self.anchor = anchor if self._io("stat", os.path.isdir, anchor) else self.root  # No /proc: by name.
        except BaseException:
            os.close(fd)
            raise
        self.root_fd = fd
        self.identity = identity
        self.dirs_ok.clear()

    def _close_root(self):
        fd, self.root_fd, self.anchor = self.root_fd, None, self.root
        self.dirs_ok.clear()
        if fd is not None:
            try:
                self._io("close the mirror folder", os.close, fd)
            except MirrorIOError:
                pass

    def _verify(self):
        """Before each project, and after any failed mirror call: the root, its marker and its mount must
        be what this pass opened. If not, the folder cache is dropped and the pass ends (MirrorIOError);
        the next pass checks from the start."""
        try:
            identity = self._check_root()
        except MirrorIOError:
            self.dirs_ok.clear()
            raise
        if identity != self.identity:
            self.dirs_ok.clear()
            raise MirrorIOError("the mirror folder changed while the store was copying to it (the network drive was unmounted "
                                "or mounted again); the copy stops and starts over")

    def _ensure_readme(self):
        if self.readme_checked:
            return
        path = os.path.join(self.anchor, README_NAME)
        if self._lstat(path) is None:
            try:
                fd = self._io("create the README", os.open, path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
            except MirrorIOError as error:
                if not isinstance(error.__cause__, FileExistsError):
                    raise
            else:
                try:
                    self._write_all(fd, README_TEXT.encode("utf-8"))
                    self._io("fsync", os.fsync, fd)
                finally:
                    self._io("close", os.close, fd)
        self.readme_checked = True

    def _ensure_dirs(self, rel):
        path = self.anchor
        for piece in rel.split("/"):
            parent, path = path, os.path.join(path, piece)
            if path in self.dirs_ok:
                continue
            info = self._lstat(path)
            if info is None:
                try:
                    self._io("create a folder", os.mkdir, path)
                except MirrorIOError as error:
                    if not isinstance(error.__cause__, FileExistsError):
                        raise
                self._io("fsync", fsync_dir, parent)
            elif stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
                raise ProjectSyncError(f"{rel} on the mirror is not a plain folder; it is left alone")
            self.dirs_ok.add(path)

    def _write_all(self, fd, data):
        view = memoryview(data)
        while view:
            view = view[self._io("write", os.write, fd, view):]

    def _drop_cache(self, fd):
        """Ask the kernel to forget its cached pages of a file, so reading it back goes to the server
        (an NFS client would otherwise answer from its own page cache)."""
        if hasattr(os, "posix_fadvise"):
            try:
                self._io("fadvise", os.posix_fadvise, fd, 0, 0, os.POSIX_FADV_DONTNEED)
            except MirrorIOError:
                pass  # Not supported here: the read-back still checks what the client holds.

    def _hash(self, path, drop_cache=False):
        digest = hashlib.sha256()
        size = 0
        fd = self._io("open", os.open, path, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            if drop_cache:
                self._drop_cache(fd)
            while True:
                chunk = self._io("read", os.read, fd, CHUNK)
                if not chunk:
                    break
                size += len(chunk)
                digest.update(chunk)
        finally:
            self._io("close", os.close, fd)
        if drop_cache and test_fault("mirror-readback") and test_fault("mirror-readback") in path:
            digest.update(b"TEST ONLY: a copy that does not read back the same")
        return size, digest.hexdigest()

    def _ensure_file(self, rel, source, size, sha, deep, own=None):
        """Copy one file unless the mirror already holds exactly it. Returns 1 if copied. A file at
        that name that is not what this service wrote there is moved aside first, never overwritten.
        What this service wrote is known by its copy record (size and mtime), or, when the mtime has
        drifted or the records are lost, by its bytes: those it recorded for that path, or those
        own(target, (size, sha256)) accepts (an earlier save in the latest file, an earlier record).
        The hidden draft copies are overwritten, never moved aside."""
        target = self._mpath(rel)
        info = self._lstat(target)
        if info is not None and not stat.S_ISREG(info.st_mode):
            raise ProjectSyncError(f"{rel} on the mirror is not a plain file; it is left alone")
        if info is not None:
            known = self.files.get(rel)
            ours = known is not None and known[:2] == [info.st_size, info.st_mtime_ns]
            if ours and known[2] == sha and not deep:
                return 0
            current = None
            if info.st_size == size or not ours or deep:
                current = self._hash(target)
                if current == (size, sha):
                    self._record(rel, info, sha)
                    return 0
            if ours and current is not None and current != (known[0], known[2]):
                ours = False  # Changed in place, keeping its size and time.
            if not ours and current is not None:
                ours = (known is not None and current == (known[0], known[2])) or bool(own and own(target, current))
            if not ours and rel.startswith(".store/drafts/"):
                ours = True  # The hidden draft copies are the service's alone: overwritten, never moved aside.
            if not ours:
                self._set_aside(rel, target)
        self._ensure_dirs(os.path.dirname(rel))
        self._copy(source, target, size, sha)
        self._record(rel, self._io("stat", os.stat, target), sha)
        with self.lock:
            self.last_copied_at = iso(utc_now())
        self.copies += 1
        if _TEST_MIRROR_STOP and self.copies >= _TEST_MIRROR_STOP:
            print(f"TEST-HOOK mirror:copied {self.copies}", flush=True)  # TEST ONLY: stop part way through a copy.
            os._exit(99)
        return 1

    def _record(self, rel, info, sha):
        self.files[rel] = [info.st_size, info.st_mtime_ns, sha]
        self.dirty = True

    def _set_aside(self, rel, target):
        """Move a mirror file this service did not write, or that was changed since, to
        Replaced by store/<time>/<rel>. The service never deletes such a file."""
        if self.aside_stamp is None:
            self.aside_stamp = stamp_seconds(utc_now())
        dest_rel = f"{REPLACED_DIR}/{self.aside_stamp}/{rel}"
        self._ensure_dirs(os.path.dirname(dest_rel))
        dest, shown, number = self._mpath(dest_rel), dest_rel, 1
        while self._lstat(dest) is not None:
            number += 1
            dest, shown = f"{self._mpath(dest_rel)} ({number})", f"{dest_rel} ({number})"
        size = self._io("stat", os.lstat, target).st_size
        self._io("rename", os.rename, target, dest)  # Nothing is at dest.
        self._io("fsync", fsync_dir, os.path.dirname(dest))
        self._io("fsync", fsync_dir, os.path.dirname(target))
        self.files.pop(rel, None)
        self.dirty = True
        with self.lock:
            counted = self.replaced or {"files": 0, "bytes": 0}
            self.replaced = {"files": counted["files"] + 1, "bytes": counted["bytes"] + size}
        self.store.problem("mirror-replaced", f"{rel} on the mirror was not what the store last wrote there; it was moved to {shown}")

    def _source_chunks(self, source):
        if isinstance(source, bytes):
            yield source
            return
        name = printable(os.path.basename(source))
        try:
            reader = open(source, "rb")
        except OSError as error:
            raise SourceDamaged(f"{name} cannot be read from the store ({error.strerror or error}); it is not copied") from error
        with reader:
            while True:
                try:
                    chunk = reader.read(CHUNK)
                except OSError as error:
                    raise SourceDamaged(f"{name} cannot be read from the store ({error.strerror or error}); it is not copied") from error
                if not chunk:
                    return
                yield chunk

    def _copy(self, source, target, size, sha):
        """Temp file beside the target, fsync, read back and compare, then rename into place."""
        folder = os.path.dirname(target)
        tmp = os.path.join(folder, tmp_name())
        fd = self._io("create", os.open, tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
        try:
            test_hold("copy")  # TEST ONLY
            digest, written = hashlib.sha256(), 0
            for chunk in self._source_chunks(source):
                digest.update(chunk)
                written += len(chunk)
                self._write_all(fd, chunk)
            self._io("fsync", os.fsync, fd)
            self._drop_cache(fd)
        except BaseException:
            self._io("close", os.close, fd)
            self._discard(tmp)
            raise
        self._io("close", os.close, fd)
        name = printable(os.path.basename(target))
        if (written, digest.hexdigest()) != (size, sha):
            self._discard(tmp)
            raise SourceDamaged(f"{name} in the store is not what its record says (size or sha256 differs); it is not copied")
        if self._hash(tmp, drop_cache=True) != (size, sha):
            self._discard(tmp)
            raise MirrorFileError(f"the copy of {name} on the mirror did not read back the same; it is tried again later")
        self._io("rename", os.replace, tmp, target)  # The target is absent, this service's own, or was just moved aside.
        self._io("fsync", fsync_dir, folder)

    def _discard(self, tmp):
        try:
            self._io("remove a temp file", os.unlink, tmp)  # This service's own temp file.
        except MirrorIOError:
            pass  # Removed by the next reconcile.

    def _rekey(self, old, new):
        for path in [path for path in self.files if path == old or path.startswith(old + "/")]:
            self.files[new + path[len(old):]] = self.files.pop(path)
        self.dirty = True

    def _place(self, pid, **fields):
        with self.lock:
            new = {**self.placed.get(pid, {}), **fields}
            if new == self.placed.get(pid):
                return
            self.placed[pid] = new
        self.dirty = True

    def _sync(self, pid, deep=False):
        """Make the mirror's copy of one project equal to the store's. Idempotent. Every sound file
        is copied even when another one fails; the failures are reported together."""
        snapshot = self.store.mirror_snapshot(pid)
        if snapshot is None:
            return
        target = snapshot["location"]
        with self.lock:
            placed = dict(self.placed.get(pid, {}))
        if placed.get("dir") and placed["dir"] != target:
            self._move(pid, placed["dir"], target)
        elif placed.get("dir") != target:
            self._claim(pid, target)
            self._place(pid, dir=target, sha=None)
            self._persist()  # Claimed before any copy, so a restart knows the folder is ours.
        self._check_not_older(pid, target, snapshot)
        old_latest = placed.get("latest")
        if old_latest and old_latest != snapshot["latest"]:
            self._move_file(f"{target}/{old_latest}", f"{target}/{snapshot['latest']}")
            self._place(pid, latest=snapshot["latest"])
        shas = set(snapshot["saves"].values())
        owners = {"latest": lambda path, current: current[1] in shas,
                  "record": lambda path, current: self._own_record(path, pid, snapshot)}
        failures, save_missing, record_done = [], False, True
        for kind, rel, source, size, sha in snapshot["files"]:
            if kind == "record" and save_missing:
                failures.append("its record is not copied while a save is missing on the mirror")
                record_done = False
                continue
            if kind == "latest" and not record_done:
                continue
            try:
                if deep and kind in ("save", "export"):
                    self._verify_source(pid, rel, source, size, sha)
                copied = self._ensure_file(f"{target}/{rel}", source, size, sha, deep, owners.get(kind))
                if kind in ("save", "export") and (copied or deep):
                    self.store.clear_problem(f"damaged-{kind}", pid, rel)  # Its bytes were just read and matched.
            except SourceDamaged as error:
                # The store's own copy is bad: the mirror keeps whatever it has, and the record (which lists
                # the save, as the store's does) is still copied, so every other save stays restorable.
                failures.append(str(error))
                if kind != "latest":
                    self.store.problem(f"damaged-{kind}", f"{rel}: {error}", project=pid, folder=target, tag=rel)
            except (ProjectSyncError, MirrorIOError) as error:
                if isinstance(error, MirrorIOError):
                    self._verify()  # The mirror itself gone: the pass ends. Else this file alone failed.
                    error = f"{rel}: {relative_text(str(error))}"
                failures.append(str(error))
                save_missing = save_missing or kind == "save"
                record_done = record_done and kind != "record"
        if failures:
            self._place(pid, dir=target)
            self._persist()
            raise ProjectSyncError("; ".join(failures[:3]) + (f" (and {len(failures) - 3} more)" if len(failures) > 3 else ""))
        self._place(pid, dir=target, latest=snapshot["latest"], sha=snapshot["sha"])
        self._persist()

    def _own_record(self, path, pid, snapshot):
        """Whether a mirror project.json is one this service wrote for this project: same id, and every
        save it lists is the store's save of that number."""
        fd = self._io("open", os.open, path, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            data = self._io("read", os.read, fd, 16 * 1024 * 1024)
        finally:
            self._io("close", os.close, fd)
        try:
            theirs = parse_record(data)
        except ValueError:
            return False
        return theirs["id"] == pid and all(snapshot["saves"].get(entry["save"]) == entry["sha256"] for entry in theirs["saves"])

    def _verify_source(self, pid, rel, source, size, sha):
        """Deep reconcile: check the store's own file against its recorded sha256 (nothing is changed)."""
        try:
            ok = os.stat(source).st_size == size and file_sha(source) == sha
        except OSError as error:
            raise SourceDamaged(f"{printable(os.path.basename(source))} cannot be read from the store ({error.strerror or error})") from error
        if ok:
            return
        if rel.startswith("Exports/"):
            record = self.store.records.get(pid) or {}
            if (record.get("exports", {}).get(rel[len("Exports/"):]) or {}).get("sha256") != sha:
                return  # Replaced by a newer export meanwhile; the next pass copies that.
        raise SourceDamaged(f"{printable(os.path.basename(source))} in the store no longer matches its recorded sha256")

    def _check_not_older(self, pid, target, snapshot):
        """Refuse to write over a mirror copy that has saves the store does not (the store was
        restored from something older, or the two differ): that project waits, untouched."""
        rel = f"{target}/.store/project.json"
        path = self._mpath(rel)
        info = self._lstat(path)
        if info is None or not stat.S_ISREG(info.st_mode):
            return
        known = self.files.get(rel)
        if known is not None and known[:2] == [info.st_size, info.st_mtime_ns]:
            return  # The record this service wrote last.
        fd = self._io("open", os.open, path, os.O_RDONLY | os.O_NOFOLLOW)
        try:
            data = self._io("read", os.read, fd, 16 * 1024 * 1024)
        finally:
            self._io("close", os.close, fd)
        try:
            theirs = parse_record(data)
        except ValueError:
            return  # Not a record this service can read: it is moved aside when the store's is copied.
        if theirs["id"] != pid:
            return
        for entry in theirs["saves"]:
            if entry["save"] > snapshot["save"] or snapshot["saves"].get(entry["save"]) != entry["sha256"]:
                raise ProjectSyncError(
                    f"the mirror's copy has a save {entry['save']} that the store does not have; it is left alone (restore the "
                    "store from the mirror, or move the mirror's folder of this project away)")

    def _copy_each(self, items, deep):
        """Copy (rel, source, size, sha) items one by one; the failures, each that file's alone."""
        failures = []
        for rel, source, size, sha in items:
            try:
                self._ensure_file(rel, source, size, sha, deep)
            except MirrorIOError as error:
                self._verify()
                failures.append(f"{rel}: {relative_text(str(error))}")
            except ProjectSyncError as error:
                failures.append(str(error))
        return failures

    def _sync_drafts(self, deep=False):
        """Copy every draft to the mirror's hidden .store/drafts/<project or unsaved>/<session>.foundry.json,
        and remove the copies (this service's own files) of drafts that are gone."""
        items = self.store.drafts_snapshot()
        failures = self._copy_each(items, deep)
        wanted = {rel for rel, *_ in items}
        for rel in [rel for rel in self.files if rel.startswith(".store/drafts/") and rel not in wanted]:
            target = self._mpath(rel)
            info = self._lstat(target)
            known = self.files.pop(rel)
            self.dirty = True
            if info is not None and stat.S_ISREG(info.st_mode) and [info.st_size, info.st_mtime_ns] == known[:2]:
                self._io("remove a draft copy", os.unlink, target)  # This service's copy of a draft that is gone.
        if failures:
            raise ProjectSyncError("; ".join(failures[:3]))

    def _sync_displaced(self, deep=False):
        """Copy .store/displaced/ to the mirror's hidden .store/displaced/: one way and add-only (nothing
        is ever removed there), so a file start-up set aside survives the loss of the data disk."""
        base = self.store.path(".store", "displaced")
        items, failures = [], []
        for folder, dirs, names in os.walk(base):
            dirs.sort()
            for name in sorted(names):
                path = os.path.join(folder, name)
                rel = ".store/displaced/" + os.path.relpath(path, base).replace(os.sep, "/")
                if not all(name_ok(piece) for piece in rel.split("/")):
                    failures.append(f"{printable(rel)} cannot be copied: its name is not valid UTF-8 or has a control character")
                    continue
                try:
                    info = os.lstat(path)
                    if not stat.S_ISREG(info.st_mode):
                        continue
                    known = self.files.get(rel)
                    # These files never change once moved there: the recorded hash stands unless the size moved.
                    sha = known[2] if known is not None and known[0] == info.st_size and not deep else file_sha(path)
                except OSError as error:
                    failures.append(f"{printable(rel)} cannot be read from the store ({error.strerror or error})")
                    continue
                items.append((rel, path, info.st_size, sha))
        failures += self._copy_each(items, deep)
        if failures:
            raise ProjectSyncError("; ".join(failures[:3]) + (f" (and {len(failures) - 3} more)" if len(failures) > 3 else ""))

    def _claim(self, pid, target):
        """Refuse to write into a mirror folder this service did not create."""
        path = self._mpath(target)
        info = self._lstat(path)
        if info is None:
            return
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
            raise ProjectSyncError(f"{target} on the mirror is not a plain folder; it is left alone")
        record = self._mpath(f"{target}/.store/project.json")
        try:
            if self._lstat(record) is not None:
                fd = self._io("open", os.open, record, os.O_RDONLY | os.O_NOFOLLOW)
                try:
                    data = self._io("read", os.read, fd, 16 * 1024 * 1024)
                finally:
                    self._io("close", os.close, fd)
                if loads(data).get("id") == pid:
                    return
        except (ValueError, AttributeError):
            pass
        raise ProjectSyncError(f"the mirror already has a folder {target} that this store did not write; it is left alone")

    def _move(self, pid, old, new):
        source, target = self._mpath(old), self._mpath(new)
        if self._lstat(source) is not None and self._lstat(target) is None:
            self._ensure_dirs(os.path.dirname(new))
            self._io("rename", os.rename, source, target)  # A folder this service wrote; nothing is at target.
            self._io("fsync", fsync_dir, os.path.dirname(source))
            self._io("fsync", fsync_dir, os.path.dirname(target))
            self._rekey(old, new)
        elif self._lstat(target) is not None:
            self._claim(pid, new)
        self._place(pid, dir=new)
        self._persist()

    def _move_file(self, old, new):
        source, target = self._mpath(old), self._mpath(new)
        if old in self.files and self._lstat(source) is not None and self._lstat(target) is None:
            self._io("rename", os.rename, source, target)  # The latest file this service wrote; nothing is at target.
            self._io("fsync", fsync_dir, os.path.dirname(target))
            self._rekey(old, new)

    def _reconcile(self):
        with self.lock:
            wanted = self.reconcile_wanted or {"deep": False}
            self.reconcile_wanted = None
            self.reconciling = True
        before, failed = self.copies, {}
        self.readme_checked = False
        try:
            self._ensure_readme()
            ids = sorted(list(self.store.records))
            for pid in ids + [DRAFTS_KEY, DISPLACED_KEY]:
                with self.lock:
                    gen = self.pending.get(pid)
                if self._sync_one(pid, failed, deep=wanted["deep"]):
                    if gen is not None:
                        self._clear(pid, gen)
                elif gen is None:
                    with self.lock:  # Not copied: it stays queued (and retried), so status never says ok.
                        self.generation += 1
                        self.pending[pid] = self.generation
            unknown, errors = self._unknown()
        except BaseException:
            with self.lock:
                self.reconcile_wanted = self.reconcile_wanted or wanted
            raise
        finally:
            with self.lock:
                self.reconciling = False
        self._persist()
        result = {"at": iso(utc_now()), "deep": wanted["deep"], "projects": len(ids), "copied": self.copies - before,
                  "errors": list(failed.values()) + errors, "unknownOnMirror": unknown[:500], "unknownCount": len(unknown)}
        with self.lock:
            self.last_reconcile = result
            self.journal_error = None  # Every project was just looked at.

    def _unknown(self):
        """Mirror paths this service did not write: reported, never read or removed (including copies of
        drafts and displaced files that no record lists). Also counts what "Replaced by store" holds.
        Returns (unknown paths, folders that could not be listed)."""
        unknown, errors = [], []
        with self.lock:
            known_dirs = {info.get("dir") for info in self.placed.values()}
        for name in sorted(self._io("list", os.listdir, self.anchor)):
            if name not in ("Projects", "Deleted Projects", README_NAME, MARKER_NAME, ".store", REPLACED_DIR):
                unknown.append(printable(name))
        if self._lstat(os.path.join(self.anchor, ".store")) is not None:
            self._walk(".store", os.path.join(self.anchor, ".store"), unknown, errors, 0, 8)
        replaced = [0, 0]
        if self._lstat(os.path.join(self.anchor, REPLACED_DIR)) is not None:
            self._tally(os.path.join(self.anchor, REPLACED_DIR), replaced, errors, REPLACED_DIR)
        with self.lock:
            self.replaced = {"files": replaced[0], "bytes": replaced[1]}
        for top in ("Projects", "Deleted Projects"):
            folder = os.path.join(self.anchor, top)
            if self._lstat(folder) is None:
                continue
            for name in sorted(self._io("list", os.listdir, folder)):
                rel = f"{top}/{name}"
                if rel in known_dirs:
                    self._walk(rel, os.path.join(folder, name), unknown, errors, 0, 3)
                else:
                    unknown.append(printable(rel) + "/")
        return unknown, errors

    def _list(self, path, rel, errors):
        """A folder's names, or None when the OS refuses (reported; the mirror itself is checked first)."""
        try:
            return sorted(self._io("list", os.listdir, path))
        except MirrorIOError as error:
            self._verify()
            errors.append(f"{printable(rel)}/ cannot be listed: {relative_text(str(error))}")
            return None

    def _walk(self, rel, path, unknown, errors, depth, limit):
        for name in self._list(path, rel, errors) or ():
            child, child_path = f"{rel}/{name}", os.path.join(path, name)
            info = self._lstat(child_path)
            if info is None:
                continue
            if stat.S_ISDIR(info.st_mode) and depth < limit:
                self._walk(child, child_path, unknown, errors, depth + 1, limit)
            elif is_tmp(name) and stat.S_ISREG(info.st_mode):
                self._discard(child_path)  # A temp file of an interrupted copy.
            elif child not in self.files:
                unknown.append(printable(child) + ("/" if stat.S_ISDIR(info.st_mode) else ""))

    def _tally(self, path, total, errors, rel):
        for name in self._list(path, rel, errors) or ():
            info = self._lstat(os.path.join(path, name))
            if info is None:
                continue
            if stat.S_ISDIR(info.st_mode):
                self._tally(os.path.join(path, name), total, errors, f"{rel}/{name}")
            elif stat.S_ISREG(info.st_mode):
                total[0] += 1
                total[1] += info.st_size


README_TEXT = """Idea Foundry store: a copy
==========================

This folder is a copy of the Idea Foundry project store, written by the store service each time a
project is saved, renamed, deleted or exported. Nothing here is read back by the service.

Projects/<Name>/<Name>.foundry.json      the latest save of a project. Open it in Idea Foundry with
                                         File > Open to recover the project from this copy.
Projects/<Name>/Earlier Saves/           every save, numbered; any of them can be opened the same way.
Projects/<Name>/Exports/                 STL, 3MF and STEP files exported from the project.
Projects/<Name>/.store/project.json      the project's record (id, name and the list of saves).
Deleted Projects/                        deleted projects, kept whole.

Files you add here are left alone, but the service does not copy them anywhere. If a file the
service wrote was changed here by hand, the service moves that file into "Replaced by store/<time>/"
before writing its own copy, so nothing here is overwritten.

.idea-foundry-mirror                     the marker that tells the service this is the mirror (created
                                         once by whoever set it up; the service never creates it).
.store/drafts/                           unsaved work (drafts) of each project, as a hidden copy.
.store/displaced/                        files the service found in its way in the store and set aside
                                         (never removed; look here if the store lists a displaced file).
"""


# --- HTTP ------------------------------------------------------------------------------------
ROUTES = [
    ("GET", ("status",), "status"),
    ("GET", ("projects",), "list_projects"),
    ("POST", ("projects",), "create"),
    ("GET", ("projects", "{id}"), "get_latest"),
    ("PUT", ("projects", "{id}"), "save"),
    ("DELETE", ("projects", "{id}"), "delete"),
    ("GET", ("projects", "{id}", "saves"), "list_saves"),
    ("GET", ("projects", "{id}", "saves", "{n}"), "get_save"),
    ("GET", ("projects", "{id}", "saves", "{n}", "geometry"), "get_geometry"),
    ("PUT", ("projects", "{id}", "saves", "{n}", "geometry"), "put_geometry"),
    ("GET", ("projects", "{id}", "used-in"), "used_in"),
    ("GET", ("projects", "{id}", "geometry-cache"), "list_entries"),
    ("GET", ("projects", "{id}", "geometry-cache", "{key}"), "get_entry"),
    ("PUT", ("projects", "{id}", "geometry-cache", "{key}"), "put_entry"),
    ("DELETE", ("projects", "{id}", "geometry-cache", "{key}"), "delete_entry"),
    ("POST", ("projects", "{id}", "rename"), "rename"),
    ("POST", ("projects", "{id}", "duplicate"), "duplicate"),
    ("GET", ("projects", "{id}", "drafts"), "list_drafts"),
    ("GET", ("projects", "{id}", "drafts", "{session}"), "get_draft"),
    ("PUT", ("projects", "{id}", "drafts", "{session}"), "put_draft"),
    ("DELETE", ("projects", "{id}", "drafts", "{session}"), "delete_draft"),
    ("GET", ("projects", "{id}", "exports"), "list_exports"),
    ("GET", ("projects", "{id}", "exports", "{file}"), "get_export"),
    ("PUT", ("projects", "{id}", "exports", "{file}"), "put_export"),
    ("GET", ("deleted",), "list_deleted"),
    ("POST", ("deleted", "{id}", "restore"), "restore"),
    ("GET", ("drafts",), "list_drafts"),
    ("GET", ("drafts", "{session}"), "get_draft"),
    ("PUT", ("drafts", "{session}"), "put_draft"),
    ("DELETE", ("drafts", "{session}"), "delete_draft"),
    ("GET", ("changes",), "changes"),
    ("POST", ("mirror", "reconcile"), "reconcile"),
]


def match_route(method, segments):
    """(handler name, params) or a StoreError: 404 unknown path, 405 known path, other method."""
    allowed = []
    for route_method, pattern, name in ROUTES:
        if len(pattern) != len(segments):
            continue
        params = {}
        for want, got in zip(pattern, segments):
            if want.startswith("{"):
                params[want[1:-1]] = got
            elif want != got:
                break
        else:
            if route_method == method or (method == "HEAD" and route_method == "GET"):
                return name, params
            allowed.append(route_method)
    if allowed:
        raise StoreError(405, "method not allowed here", allow=sorted(set(allowed)))
    raise StoreError(404, "no such store address")


def check_params(params):
    if "id" in params and not ID_RE.match(params["id"]):
        raise StoreError(400, "bad project id")
    if "session" in params and not SESSION_RE.match(params["session"]):
        raise StoreError(400, "bad draft session id")
    if "n" in params:
        if not SAVE_RE.match(params["n"]):
            raise StoreError(400, "bad save number")
        params["n"] = int(params["n"])
    if "file" in params:
        params["file"] = export_name(params["file"])
    if "key" in params and not ENTRY_KEY_RE.match(params["key"]):
        raise StoreError(400, "bad geometry entry address (<16 hex digits>.<steps>)")
    return params


class Handler(BaseHTTPRequestHandler):
    server_version = "IdeaFoundryStore/1"
    store = None  # Set by main().

    def setup(self):
        self.timeout = TIMING["socket"]  # A request that sends nothing for this long is dropped.
        super().setup()

    def do_GET(self):
        self.dispatch()

    do_HEAD = do_POST = do_PUT = do_DELETE = do_PATCH = do_OPTIONS = do_GET

    # Plumbing --------------------------------------------------------------------------
    def dispatch(self):
        self.body_left = 0
        self.responded = False
        try:
            self.body_left = self.content_length(required=False) or 0
            url = urlsplit(self.path)
            if not url.path.startswith(PREFIX):
                raise StoreError(404, "no such store address")
            self.check_request()
            segments = url.path[len(PREFIX):].split("/")
            try:
                segments = [unquote(segment, errors="strict") for segment in segments]
            except UnicodeDecodeError:
                raise StoreError(400, "the address is not valid UTF-8") from None
            if any(segment in ("", ".", "..") for segment in segments):
                raise StoreError(400, "bad store address")
            name, params = match_route(self.command, segments)
            try:
                self.query = parse_qs(url.query, max_num_fields=10)
            except ValueError:
                raise StoreError(400, "too many query fields") from None
            getattr(self, "route_" + name)(**check_params(params))
        except StoreError as error:
            self.fail(error.status, error.body)
        except Unsafe as error:
            log(str(error))
            self.fail(500, {"error": "the store refused an unsafe path"})
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True
        except OSError as error:
            log(f"{self.command} {self.path}: {error}")
            status = 507 if error.errno in (errno.ENOSPC, errno.EDQUOT) else 500
            self.fail(status, {"error": f"the store could not do that: {error.strerror or error}"})
        except Exception:
            log(f"{self.command} {self.path}:\n{traceback.format_exc()}")
            self.fail(500, {"error": "internal error in the store"})
        finally:
            self.discard_body()

    def fail(self, status, body):
        if self.responded:
            self.close_connection = True  # Part of a body was sent; the client sees a short read.
            return
        headers = {"Allow": ", ".join(body.pop("allow"))} if "allow" in body else {}
        self.send_json(status, body, headers)

    def check_request(self):
        """Why a hostile web page cannot use the store: a page on another origin can only make a
        browser send "simple" requests without custom headers; anything carrying X-Foundry-Store
        needs a CORS preflight, which is refused here (403, no Access-Control-Allow-* ever), so the
        browser never sends the real request. A request that gets here anyway still carries the
        page's Origin (or Sec-Fetch-Site), which must name this host. A page that rebinds its own
        DNS name to 127.0.0.1 is same-origin to itself, but then Host names that page's domain,
        which is not loopback or an --allow-host name. No CORS headers means no page on another
        origin can read any answer, GET included; Sec-Fetch-Site and Origin refuse them early."""
        host = self.effective_host()
        if self.command == "OPTIONS":
            raise StoreError(403, "cross-origin requests are not allowed")
        origin = self.headers.get("Origin")
        if origin is not None:
            parts = urlsplit(origin)
            theirs = split_host(parts.netloc) if parts.scheme in ("http", "https") else None
            if theirs is None or not (same_host(theirs, host, parts.scheme) or theirs[0] in self.store.allow_hosts):
                raise StoreError(403, "requests from another origin are not allowed")
        site = self.headers.get("Sec-Fetch-Site")
        if site is not None and site not in ("same-origin", "none"):
            raise StoreError(403, "requests from another site are not allowed")
        if self.command not in ("GET", "HEAD") and self.headers.get("X-Foundry-Store") != "1":
            raise StoreError(403, "store requests must carry X-Foundry-Store: 1")

    def effective_host(self):
        host = split_host(self.headers.get("Host") or "")
        if host is None or not self.allowed_host(host[0]):
            raise StoreError(403, "this host name is not served")
        forwarded = self.headers.get("X-Forwarded-Host")
        if forwarded is None:
            return host
        if host[0] not in LOOPBACK:
            raise StoreError(403, "X-Forwarded-Host is only accepted from the local proxy")
        forwarded = split_host(forwarded.split(",")[0])
        if forwarded is None or not self.allowed_host(forwarded[0]):
            raise StoreError(403, "this host name is not served")
        return forwarded

    def allowed_host(self, name):
        return name in LOOPBACK or name in self.store.allow_hosts

    def content_length(self, required=True):
        if self.headers.get("Transfer-Encoding"):
            raise StoreError(411, "send the body with Content-Length, not chunked")
        value = self.headers.get("Content-Length")
        if value is None:
            if required:
                raise StoreError(411, "Content-Length is required")
            return None
        if not re.fullmatch(r"[0-9]{1,12}", value.strip()):
            raise StoreError(400, "bad Content-Length")
        return int(value)

    def discard_body(self):
        """After an answer that left part of the body unread: end the answer (shutdown for writing),
        then drain the rest within the DRAIN_* bounds before the connection closes, so the client
        receives the answer instead of a connection reset."""
        if self.body_left <= 0:
            return
        self.close_connection = True
        left, drained = self.body_left, 0
        deadline = time.monotonic() + DRAIN_SECONDS
        try:
            self.wfile.flush()
            self.connection.shutdown(socket.SHUT_WR)
            while left > 0:
                if drained >= DRAIN_BYTES:
                    time.sleep(DRAIN_PAUSE)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                self.connection.settimeout(remaining)
                chunk = self.rfile.read1(min(CHUNK if drained < DRAIN_BYTES else DRAIN_TRICKLE, left))
                if not chunk:
                    break
                left -= len(chunk)
                drained += len(chunk)
        except (OSError, ValueError):
            pass

    def send_json(self, status, body, headers=None):
        self.send_data(status, encode_json(body), headers)

    def send_data(self, status, data, headers=None):
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.responded = True
        if self.command != "HEAD":
            self.wfile.write(data)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    def send_body(self, source, size, content_type, etag, headers, compressible, damaged=None):
        """Stream an open file; gzip when the client accepts it and the type is worth it. A file whose
        size is not the recorded one is not served (500), and damaged(actual size) reports it."""
        with source:
            actual = os.fstat(source.fileno()).st_size
            if actual != size:
                if damaged:
                    damaged(actual)
                raise StoreError(500, f"this file in the store has {actual} bytes, but its record says {size}; it is not served",
                                 damaged=True)
            encoding = compressible and accepts(self.headers.get("Accept-Encoding"), "gzip")
            if encoding:
                etag = etag[:-1] + '-gz"'
            if none_match(self.headers.get("If-None-Match", ""), etag):
                self.send_response(304)
                self.send_header("ETag", etag)
                self.end_headers()
                self.responded = True
                return
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("ETag", etag)
            if compressible:
                self.send_header("Vary", "Accept-Encoding")
            for key, value in headers.items():
                self.send_header(key, value)
            if encoding:
                self.send_header("Content-Encoding", "gzip")
                self.close_connection = True  # The end of the body is the end of the connection.
            else:
                self.send_header("Content-Length", str(size))
            self.end_headers()
            self.responded = True
            if self.command == "HEAD":
                return
            packer = zlib.compressobj(GZIP_LEVEL, zlib.DEFLATED, 31) if encoding else None
            for chunk in iter(lambda: source.read(CHUNK), b""):
                self.wfile.write(packer.compress(chunk) if packer else chunk)
            if packer:
                self.wfile.write(packer.flush())

    def receive(self, project, geometry=None):
        """Stream the body to a temp file: (Upload). Never holds more than one chunk in memory. `project`: the body must be a
        project; `geometry`: (id, save) of a part's geometry document, which must say it is of them (its own head, the smaller
        cap MAX_GEOMETRY and the larger free-space margin GEOMETRY_RESERVE)."""
        limit = MAX_GEOMETRY if geometry else MAX_BODY
        reserve = GEOMETRY_RESERVE if geometry else FREE_RESERVE
        length = self.content_length()
        coding = (self.headers.get("Content-Encoding") or "identity").strip().lower()
        if coding not in ("identity", "gzip"):
            raise StoreError(415, "bodies may be sent plain or gzip-compressed only")
        if length > limit:
            raise StoreError(413, f"the body is larger than {limit // (1024 * 1024)} MB")
        self.store.check_space(length, reserve=reserve)
        path = self.store.new_temp()
        next_check = SPACE_CHECK_EVERY
        inflater = zlib.decompressobj(31) if coding == "gzip" else None
        digest, size, head, last = hashlib.sha256(), 0, b"", b""
        try:
            with open(path, "xb") as out:
                announced = False
                while self.body_left > 0:
                    chunk = self.rfile.read(min(CHUNK, self.body_left))
                    if not chunk:
                        raise StoreError(400, "the body ended early")
                    self.body_left -= len(chunk)
                    for piece in inflate(inflater, chunk) if inflater else (chunk,):
                        size += len(piece)
                        if size > limit:
                            raise StoreError(413, f"the body is larger than {limit // (1024 * 1024)} MB")
                        digest.update(piece)
                        out.write(piece)
                        if size >= next_check:  # A gzip body can grow far past its Content-Length.
                            next_check += SPACE_CHECK_EVERY
                            out.flush()
                            self.store.check_space(0, written=size, reserve=reserve)
                        if len(head) < 65536:
                            head += piece[:65536 - len(head)]
                        tail = piece.rstrip(b" \t\r\n")
                        if tail:
                            last = tail[-1:]
                    if not announced:
                        announced = True
                        test_hook("upload:receiving")
                if inflater and (not inflater.eof or inflater.unused_data):
                    raise StoreError(400, "the gzip body is incomplete or has trailing data")
                out.flush()
                os.fsync(out.fileno())
        except zlib.error:
            remove_quietly(path)
            raise StoreError(400, "the gzip body is not valid") from None
        except BaseException:
            remove_quietly(path)
            raise
        if project and not (PROJECT_HEAD.match(head) and last == b"}"):
            remove_quietly(path)
            raise StoreError(400, "the body is not an Idea Foundry project (format idea-foundry-project)")
        if geometry:
            match = GEOMETRY_HEAD.match(head)
            if not (match and last == b"}"):
                remove_quietly(path)
                raise StoreError(400, "the body is not a part's geometry of this format (idea-foundry-part-geometry, its "
                                 "first members format, then project with its id and save)")
            if (match.group(1).decode(), int(match.group(2))) != geometry:
                remove_quietly(path)
                raise StoreError(400, "the geometry is of another project or save than its address")
        return Upload(path, size, digest.hexdigest())

    def read_json(self):
        length = self.content_length()
        if length > MAX_JSON_REQUEST:
            raise StoreError(413, "the request is too large")
        if (self.headers.get("Content-Encoding") or "identity").lower() != "identity":
            raise StoreError(415, "send this request uncompressed")
        data = self.rfile.read(length)
        self.body_left = 0
        try:
            value = loads(data or b"{}")
        except ValueError:
            raise StoreError(400, "the request is not valid JSON") from None
        if not isinstance(value, dict):
            raise StoreError(400, "the request must be a JSON object")
        return value

    def project_name(self, value):
        if not isinstance(value, str):
            raise StoreError(400, "a project name is required")
        name = clean_text(value, MAX_NAME, "name")
        if not name:
            raise StoreError(400, "a project name is required")
        return name

    def base_save(self, required):
        value = (self.headers.get("X-Foundry-Base-Save") or "").strip()
        if not value:
            if required:
                raise StoreError(428, "X-Foundry-Base-Save is required: the save this body was based on, or force")
            return None
        if value == "force" and required:
            return "force"
        if not SAVE_RE.match(value):
            raise StoreError(400, "bad X-Foundry-Base-Save")
        return int(value)

    def uses_header(self):
        """X-Foundry-Uses: percent-encoded JSON [{id, save}] of the store projects this save links to; None when absent."""
        value = self.headers.get("X-Foundry-Uses")
        if value is None:
            return None
        if len(value) > MAX_USES_HEADER:
            raise StoreError(400, f"bad X-Foundry-Uses (longer than {MAX_USES_HEADER} characters)")
        try:
            text = unquote(value.strip(), errors="strict")
            if not FLAT_USES.match(text):
                raise ValueError("it is not a flat list of {id, save}")
            return uses_list(loads(text))
        except (ValueError, UnicodeDecodeError) as error:
            raise StoreError(400, f"bad X-Foundry-Uses ({error})") from None

    def session_header(self):
        value = self.headers.get("X-Foundry-Session")
        if value is not None and not SESSION_RE.match(value):
            raise StoreError(400, "bad X-Foundry-Session")
        return value

    def save_headers(self, record, entry):
        headers = {"X-Foundry-Save": str(entry["save"]), "X-Foundry-Name": quote(record["name"], safe=""),
                   "X-Foundry-Saved-At": entry["savedAt"], "X-Foundry-Sha256": entry["sha256"],
                   "X-Foundry-Machine": quote(entry.get("machine", ""), safe=""),
                   "Content-Disposition": f"attachment; filename*=UTF-8''{quote(entry['file'], safe='')}"}
        if is_deleted(record):
            headers["X-Foundry-Deleted"] = "1"
        return headers

    # Routes ----------------------------------------------------------------------------
    def route_status(self):
        """The owner's health signal: it never fails on its own content. Should an answer not encode,
        every string in it is made printable; should even that fail, a minimal answer says so."""
        try:
            mirror = self.store.mirror.status() if self.store.mirror else {
                "configured": False, "state": "off", "pending": 0, "lastCopiedAt": None, "lastError": None, "lastReconcile": None,
                "replaced": None}
            problems, dropped = self.store.all_problems()
            body = {"api": API_VERSION, "mirror": mirror,
                    "data": {"freeBytes": self.store.free_bytes(),
                             "displaced": {"files": self.store.displaced_files, "bytes": self.store.displaced_bytes},
                             "geometry": self.store.geometry_totals(), "geometryCache": self.store.entry_cache.totals()},
                    "problems": problems[:PROBLEMS_SHOWN], "problemCount": len(problems) + dropped, "time": iso(utc_now())}
            if test_fault("status-encode") is not None:
                body["problems"].append({"kind": "test", "project": None, "folder": "\udcff\ud800", "detail": "TEST ONLY"})
        except Exception as error:
            log(f"status:\n{traceback.format_exc()}")
            body = {"api": API_VERSION, "mirror": None, "problems": [], "problemCount": 0, "time": iso(utc_now()),
                    "statusError": f"the store could not put its status together ({error_text(error)})"}
        try:
            data = encode_json(body)
        except (UnicodeError, ValueError, TypeError) as error:
            log(f"status: the answer could not be encoded ({error}); sending it with every string made printable")
            try:
                data = encode_json(dict(json_safe(body), statusError=f"part of the status could not be encoded ({error})"))
            except Exception as again:
                data = encode_json({"api": API_VERSION, "mirror": None, "problems": [], "problemCount": 0, "time": iso(utc_now()),
                                    "statusError": f"the status could not be encoded ({printable(str(again))})"})
        self.send_data(200, data)

    def route_list_projects(self):
        self.send_json(200, {"projects": self.store.list_projects()})

    def route_list_deleted(self):
        self.send_json(200, {"projects": self.store.list_projects(deleted=True)})

    def route_create(self):
        name = self.project_name(header_text(self, "X-Foundry-Name", MAX_NAME, "name"))
        machine = header_text(self, "X-Foundry-Machine", MAX_LABEL, "machine label")
        note = header_text(self, "X-Foundry-Note", MAX_NOTE, "note")
        session = self.session_header()
        uses = self.uses_header()
        upload = self.receive(project=True)
        try:
            record = self.store.create(name, upload, machine, note, session, uses)
        finally:
            upload.discard()
        entry = record["saves"][0]
        self.send_json(201, {"id": record["id"], "name": record["name"], "folder": record["folder"], "save": 1,
                             "savedAt": entry["savedAt"]})

    def route_save(self, id):
        self.store.record(id)  # Refuse early, before reading a large body.
        base = self.base_save(required=True)
        machine = header_text(self, "X-Foundry-Machine", MAX_LABEL, "machine label")
        note = header_text(self, "X-Foundry-Note", MAX_NOTE, "note")
        session = self.session_header()
        uses = self.uses_header()
        upload = self.receive(project=True)
        status, record, entry = self.store.save(id, upload, base, machine, note, session, uses)
        body = {"id": id, "save": entry["save"], "savedAt": entry["savedAt"]}
        if status == 200:
            body["unchanged"] = True
        self.send_json(status, body)

    def route_get_latest(self, id):
        self.send_save(*self.store.open_save(id))

    def route_get_save(self, id, n):
        self.send_save(*self.store.open_save(id, n))

    def send_save(self, source, record, entry):
        def damaged(actual):
            self.store.problem("damaged-save", f"save {entry['save']} ({entry['file']}) has {actual} bytes on disk, "
                               f"{entry['bytes']} recorded; it is not served", project=record["id"], folder=record["location"],
                               tag=f"Earlier Saves/{entry['file']}")

        self.send_body(source, entry["bytes"], "application/json", f'"{record["id"]}-{entry["save"]}"',
                       self.save_headers(record, entry), compressible=True, damaged=damaged)

    def route_list_saves(self, id):
        record = self.store.record(id, live=False)
        saves = [{key: entry.get(key) for key in ("save", "savedAt", "bytes", "sha256", "machine", "note")}
                 | ({"recovered": True} if entry.get("recovered") else {}) | ({"uses": entry["uses"]} if "uses" in entry else {})
                 | {"geometry": self.store.has_geometry(record, entry["save"])} for entry in record["saves"]]
        self.send_json(200, {"id": id, "name": record["name"], "saves": saves})

    def route_rename(self, id):
        name = self.project_name(self.read_json().get("name"))
        record = self.store.rename(id, name)
        self.send_json(200, {"id": id, "name": record["name"], "folder": record["folder"]})

    def route_duplicate(self, id):
        name = self.project_name(self.read_json().get("name"))
        machine = header_text(self, "X-Foundry-Machine", MAX_LABEL, "machine label")
        record, source, entry = self.store.duplicate(id, name, machine)
        self.send_json(201, {"id": record["id"], "name": record["name"], "folder": record["folder"], "save": 1,
                             "savedAt": record["saves"][0]["savedAt"], "source": {"id": source["id"], "save": entry["save"]}})

    def route_delete(self, id):
        record = self.store.delete(id)
        self.send_json(200, {"id": id, "deleted": True, "deletedAt": record["deletedAt"],
                             "folder": record["location"].partition("/")[2], "usedInCount": len({row["id"] for row in self.store.used_in(id)})})

    def route_used_in(self, id):
        self.send_json(200, {"id": id, "usedIn": self.store.used_in(id)})

    def route_put_geometry(self, id, n):
        replace = self.headers.get("X-Foundry-Replace-Geometry")
        if replace not in (None, "1"):
            raise StoreError(400, "bad X-Foundry-Replace-Geometry (1, or absent)")
        self.store._save_of(self.store.record(id), n)  # Refuse early, before reading a large body.
        upload = self.receive(project=False, geometry=(id, n))
        status, unchanged = self.store.put_geometry(id, n, upload, replace=replace == "1")
        body = {"id": id, "save": n, "bytes": upload.size, "sha256": upload.sha256}
        if unchanged:
            body["unchanged"] = True
        self.send_json(status, body)

    def route_get_geometry(self, id, n):
        source, record = self.store.open_geometry(id, n)
        info = os.fstat(source.fileno())
        headers = {"X-Foundry-Save": str(n), "X-Foundry-Name": quote(record["name"], safe="")}
        if is_deleted(record):
            headers["X-Foundry-Deleted"] = "1"
        self.send_body(source, info.st_size, "application/json", f'"{id}-{n}-geometry-{info.st_size}-{info.st_mtime_ns}"', headers,
                       compressible=True)

    # Shared geometry cache entries (EntryCache) -----------------------------------------------
    def entry_query(self, name, number=False):
        values = self.query.get(name)
        if not values:
            return None
        if len(values) != 1 or (number and not re.fullmatch(r"[1-9][0-9]{0,8}", values[0])):
            raise StoreError(400, f"bad {name}")
        return int(values[0]) if number else values[0]

    def route_list_entries(self, id):
        self.store.record(id, live=False, stuck_ok=True)
        cache = self.store.entry_cache
        entries = cache.list(id, self.entry_query("engine"), self.entry_query("cacheFormat", True), self.entry_query("codec", True)) if cache.limit else []
        self.send_json(200, {"id": id, "entries": entries, **({} if cache.limit else {"off": True})})

    def route_get_entry(self, id, key):
        self.store.record(id, live=False, stuck_ok=True)
        source, record = self.store.entry_cache.open_entry(id, key)
        with source:
            etag = f'"{record["sha256"]}"'
            if none_match(self.headers.get("If-None-Match", ""), etag):
                self.send_response(304)
                self.send_header("ETag", etag)
                self.end_headers()
                self.responded = True
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(record["bytes"]))
            self.send_header("ETag", etag)
            self.send_header("X-Foundry-Entry", quote(json.dumps(public_entry(record), ensure_ascii=True), safe=""))
            self.end_headers()
            self.responded = True
            if self.command == "HEAD":
                return
            # Checked against its sha256 as it is sent; the last chunk is held back until the whole matches, so bytes damaged on
            # disk never reach the app as a whole body (it sees a transfer that failed) and the entry is removed.
            left, digest, held = record["bytes"], hashlib.sha256(), b""
            while left > 0:
                chunk = source.read(min(CHUNK, left))
                if not chunk:
                    break
                left -= len(chunk)
                digest.update(chunk)
                if held:
                    self.wfile.write(held)
                held = chunk
            if left > 0 or digest.hexdigest() != record["sha256"]:
                self.store.entry_cache.forget_damaged(id, key, record)
                self.close_connection = True  # The client sees a short body.
                return
            self.wfile.write(held)

    def route_put_entry(self, id, key):
        self.store.record(id, stuck_ok=True)
        cache = self.store.entry_cache
        if not cache.limit:
            raise StoreError(507, "this store keeps no geometry entries (--geometry-cache-mb 0)", off=True)
        raw = self.headers.get("X-Foundry-Entry")
        if raw is None or len(raw) > MAX_ENTRY_HEADER:
            raise StoreError(400, f"X-Foundry-Entry (the entry's record, percent-encoded JSON of at most {MAX_ENTRY_HEADER} characters) is required")
        try:
            fields = entry_fields(loads(unquote(raw, errors="strict")))
        except (ValueError, UnicodeDecodeError):
            raise StoreError(400, "X-Foundry-Entry is not percent-encoded JSON") from None
        if fields["steps"] != int(key.split(".")[1]):
            raise StoreError(400, "the entry's steps are not those of its address")
        replace = self.headers.get("X-Foundry-Replace-Entry")
        if replace not in (None, "1"):
            raise StoreError(400, "X-Foundry-Replace-Entry must be 1")
        machine = header_text(self, "X-Foundry-Machine", MAX_LABEL, "machine label")
        path, record = cache.receive(self, id, key, fields, machine)
        status, body = cache.put(id, key, path, record, replace=replace == "1")
        self.send_json(status, body)

    def route_delete_entry(self, id, key):
        self.store.record(id, live=False, stuck_ok=True)
        match = self.headers.get("If-Match")
        sha = None
        if match is not None:
            found = re.fullmatch(r'\s*"([0-9a-f]{64})"\s*', match)
            if not found:
                raise StoreError(400, 'If-Match must be the entry\'s ETag ("<sha256>")')
            sha = found.group(1)
        self.store.entry_cache.delete(id, key, sha)
        self.send_json(200, {"deleted": True, "refused": True})

    def route_restore(self, id):
        record = self.store.restore(id)
        self.send_json(200, {"id": id, "name": record["name"], "folder": record["folder"]})

    def route_list_drafts(self, id=UNSAVED):
        self.send_json(200, {"drafts": self.store.list_drafts(id)})

    def route_get_draft(self, session, id=UNSAVED):
        source, meta = self.store.get_draft(id, session)
        headers = {"X-Foundry-Base-Save": str(meta.get("baseSave") or ""), "X-Foundry-Saved-At": meta["savedAt"],
                   "X-Foundry-Machine": quote(meta.get("machine") or "", safe="")}
        def damaged(actual):
            self.store.problem("damaged-draft", f"draft {session} has {actual} bytes on disk, {meta['bytes']} recorded",
                               project=None if id == UNSAVED else id)

        self.send_body(source, meta["bytes"], "application/json", f'"draft-{meta["sha256"][:32]}"', headers, compressible=True,
                       damaged=damaged)

    def route_put_draft(self, session, id=UNSAVED):
        if id != UNSAVED:
            self.store.record(id)
        base = self.base_save(required=False)
        machine = header_text(self, "X-Foundry-Machine", MAX_LABEL, "machine label")
        name = header_text(self, "X-Foundry-Name", MAX_NAME, "name")
        upload = self.receive(project=True)
        meta = self.store.put_draft(id, session, upload, base, machine, name)
        self.send_json(200, public_draft(meta))

    def route_delete_draft(self, session, id=UNSAVED):
        self.store.delete_draft(id, session)
        self.send_json(200, {"deleted": True})

    def route_list_exports(self, id):
        record = self.store.record(id, live=False)
        exports = [{"name": name, **entry} for name, entry in sorted(record["exports"].items())]
        self.send_json(200, {"exports": exports})

    def route_get_export(self, id, file):
        source, name, entry = self.store.open_export(id, file)
        headers = {"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name, safe='')}"}
        content_type = EXPORT_TYPES[os.path.splitext(name)[1].lower()]
        def damaged(actual):
            self.store.problem("damaged-export", f"export {name} has {actual} bytes on disk, {entry['bytes']} recorded "
                               "(start-up records it again)", project=id, tag=f"Exports/{name}")

        self.send_body(source, entry["bytes"], content_type, f'"{entry["sha256"][:32]}"', headers, compressible=False,
                       damaged=damaged)

    def route_put_export(self, id, file):
        self.store.record(id)
        upload = self.receive(project=False)
        status, name, entry = self.store.put_export(id, file, upload)
        self.send_json(status, {"name": name, **entry})

    def route_changes(self):
        cursor = (self.query.get("since") or [""])[0]
        try:
            wait = min(max(float((self.query.get("wait") or ["0"])[0]), 0.0), LONG_POLL_MAX)
        except ValueError:
            raise StoreError(400, "bad wait") from None
        answer = self.store.changes.since(cursor, wait)
        self.send_json(200, answer, {"Retry-After": str(answer["retryAfter"])} if "retryAfter" in answer else None)

    def route_reconcile(self):
        if not self.store.mirror:
            raise StoreError(409, "no mirror is configured")
        deep = bool(self.read_json().get("deep")) if self.body_left else False
        self.store.mirror.request_reconcile(deep)
        self.send_json(202, {"queued": True, "deep": deep})


def encode_json(body):
    return (json.dumps(body, ensure_ascii=False) + "\n").encode("utf-8")


def inflate(inflater, data):
    """Decompress in bounded pieces, so a small compressed body cannot expand in memory."""
    while data:
        piece = inflater.decompress(data, CHUNK)
        data = inflater.unconsumed_tail
        if piece:
            yield piece
        if inflater.eof:
            break


def same_host(theirs, ours, scheme):
    default = "443" if scheme == "https" else "80"
    return theirs[0] == ours[0] and (theirs[1] or default) == (ours[1] or default)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data", required=True, help="the store folder on local disk (must exist)")
    parser.add_argument("--mirror", help="a folder that receives a copy of every change, e.g. on a network drive")
    parser.add_argument("--port", type=int, default=5498, help="0 picks a free port")
    parser.add_argument("--allow-host", action="append", default=[], help="another host name the app is reached at")
    parser.add_argument("--mirror-same-device", action="store_true",
                        help="accept a mirror on the same disk as --data, or on a local file system (tests, single-disk setups); "
                             "otherwise it counts as unreachable")
    parser.add_argument("--mirror-fs-type", action="append", default=[], metavar="NAME",
                        help="another file system type that counts as a network drive for --mirror (as /proc/self/mountinfo "
                             f"names it; the default set is {', '.join(sorted(NETWORK_FS_TYPES))})")
    parser.add_argument("--geometry-cache-mb", type=int, default=CACHE_LIMIT // (1024 * 1024), metavar="MB",
                        help="room for the shared geometry cache entries (derived data, least recently used out); 0 turns it off")
    args = parser.parse_args()
    if args.geometry_cache_mb < 0:
        raise SystemExit("store: --geometry-cache-mb must be 0 or more")
    store = Store(args.data, args.allow_host)
    store.entry_cache.limit = args.geometry_cache_mb * 1024 * 1024
    add_root(store.data, "the --data folder")
    if args.mirror:
        mirror = os.path.abspath(args.mirror)
        if mirror == store.data or mirror.startswith(store.data + os.sep) or store.data.startswith(mirror + os.sep):
            raise SystemExit("store: --mirror and --data must be separate folders")
        _ROOTS.append((mirror, "the --mirror folder"))  # No realpath: that would touch the mount on the main thread.
        _ROOTS.sort(key=lambda item: -len(item[0]))
    store.open()
    if args.mirror:
        store.mirror = Mirror(store, args.mirror, same_device=args.mirror_same_device, fs_types=args.mirror_fs_type)
        store.mirror.load()
    Handler.store = store

    class Server(ThreadingHTTPServer):
        daemon_threads = True
        request_queue_size = 128  # Many clients long-poll at once; the default backlog of 5 makes connects wait.

    server = Server(("127.0.0.1", args.port), Handler)

    def stop(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, stop)
    mirror_text = "with a mirror" if store.mirror else "without a mirror"
    print(f"Idea Foundry store ({len(store.records)} projects, {mirror_text}) on http://127.0.0.1:{server.server_address[1]}/",
          flush=True)
    if store.mirror:
        store.mirror.start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        sys.stdout.flush()
        sys.stderr.flush()
        # Every write is atomic, so stopping mid-request is safe; and a mirror call stuck on a hung
        # network mount cannot be interrupted, so do not wait for any thread.
        os._exit(0)


if __name__ == "__main__":
    main()
