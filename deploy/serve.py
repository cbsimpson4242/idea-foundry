#!/usr/bin/env python3
"""Serve only a verified Idea Foundry static snapshot on the loopback interface.

Every file listed in the release manifest is checked against its SHA-256 before
the server starts. Content-hashed files under assets/ and cad/ are cached by the
browser for a year; everything else (index.html) is revalidated on each load and
answered with 304 when unchanged. Text and WebAssembly are sent gzip-compressed
to clients that accept it; each file is compressed once, in a background thread
at start-up or on first request, whichever comes first, and the result is kept.
A pre-compressed `<name>.br` listed in the manifest is used for clients that
accept Brotli; none is required.

With `--store http://127.0.0.1:<port>`, every request under /api/store/ (any method) is
forwarded to the project store service (deploy/store.py), streaming in both directions,
with the Host it arrived with passed on as X-Forwarded-Host. Without it, GET /api/store/status
answers 200 {"store": false}, so the app can tell there is no store here without an error in
the browser's console, and every other /api/store/ request answers 404 {"store": false}.
"""

import argparse
import gzip
import hashlib
import http.client
import json
import mimetypes
import re
import select
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

GZIP_LEVEL = 6  # On the 23 MB WebAssembly: 0.9 s; level 9 takes 1.5 s for a 0.4% smaller file.
# TrueType fonts (sketch text, loaded on demand) compress to about half.
COMPRESSIBLE = {".js", ".mjs", ".css", ".html", ".wasm", ".svg", ".json", ".txt", ".map", ".xml", ".ttf"}
# Vite and vite.config.js name emitted files `<name>-<hash>.<ext>`: an 8-character
# base64url hash (which may itself contain "-" or "_"), or 12 hex characters under cad/.
HASHED = re.compile(r"^(assets|cad)/(?:[^/]+/)*[^/]+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$")
IMMUTABLE = "public, max-age=31536000, immutable"
STORE_PREFIX = "/api/store/"
STORE_CHUNK = 256 * 1024
# After the store answers before the whole request body arrived (413, 409, 403 ...), the rest of the body
# is read and dropped: DRAIN_BYTES at full speed, then at most DRAIN_TRICKLE every DRAIN_PAUSE s (which stalls
# the sender, so it reads the answer and closes), all within DRAIN_SECONDS; then the connection closes.
# Closing with unread data would reset the connection, and the client could lose the answer.
DRAIN_BYTES = 16 * 1024 * 1024
DRAIN_TRICKLE = 64 * 1024
DRAIN_PAUSE = 0.1
DRAIN_SECONDS = 2.0
# Headers passed on to the store and back; hop-by-hop headers and cookies are not.
STORE_REQUEST_HEADERS = {
    "accept", "accept-encoding", "content-encoding", "content-length", "content-type", "if-match",
    "if-none-match", "origin", "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site", "user-agent",
}
STORE_RESPONSE_HEADERS = {
    "allow", "cache-control", "content-disposition", "content-encoding", "content-length", "content-type",
    "cross-origin-resource-policy", "etag", "last-modified", "retry-after", "vary",
}


class Asset:
    def __init__(self, name, data, digest, brotli=None):
        self.data = data
        self.etag = f'"{digest}"'
        # Fixed types for what the app loads by script (a system's MIME table may lack or differ on them; nosniff is sent).
        self.mime = {".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".ttf": "font/ttf"}.get(
            Path(name).suffix, mimetypes.guess_type(name)[0] or "application/octet-stream"
        )
        self.cache = IMMUTABLE if HASHED.match(name) else "no-cache"
        self.compressible = Path(name).suffix in COMPRESSIBLE
        self.brotli = brotli
        self._gzip = None
        self._lock = threading.Lock()

    def gzipped(self):
        """The gzip body, or None when it would not be smaller; computed once."""
        with self._lock:
            if self._gzip is None:
                body = gzip.compress(self.data, compresslevel=GZIP_LEVEL, mtime=0)
                self._gzip = body if len(body) < len(self.data) else b""
        return self._gzip or None

    def select(self, accept_encoding):
        """Return (body, content-encoding or None, etag) for this request."""
        if self.compressible:
            if self.brotli and accepts(accept_encoding, "br"):
                return self.brotli, "br", self.etag[:-1] + '-br"'
            if accepts(accept_encoding, "gzip") and self.gzipped():
                return self._gzip, "gzip", self.etag[:-1] + '-gz"'
        return self.data, None, self.etag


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


def load(release):
    manifest = json.loads((release / "manifest.json").read_text())
    root = (release / "www").resolve()
    files = {}
    for name, expected in manifest["assets"].items():
        path = root / name
        if path.is_symlink() or not path.resolve().is_relative_to(root):
            raise ValueError(f"Invalid asset path: {name}")
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"Asset checksum mismatch: {name}")
        files[name] = (data, expected)
    assets = {}
    for name, (data, digest) in files.items():
        brotli = files[name + ".br"][0] if name + ".br" in files else None
        assets["/" + name] = Asset(name, data, digest, brotli)
    assets["/"] = assets["/index.html"]
    return manifest["release"], assets


def store_address(value):
    """The --store target: only a loopback http address is accepted."""
    match = re.fullmatch(r"http://(127\.0\.0\.1|localhost):([0-9]{1,5})/?", value)
    if not match or not 0 < int(match.group(2)) < 65536:
        raise argparse.ArgumentTypeError("--store must be http://127.0.0.1:<port> or http://localhost:<port>")
    return int(match.group(2))  # localhost may resolve to ::1; the store listens on 127.0.0.1.


def forwarded(name, allowed):
    name = name.lower()
    return name in allowed or name.startswith("x-foundry-")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("release", type=Path)
    parser.add_argument("--port", type=int, default=5497, help="0 picks a free port")
    parser.add_argument("--store", type=store_address, help="forward /api/store/ to this loopback store service")
    parser.add_argument("--store-timeout", type=float, default=60.0, help="seconds without progress before 502")
    args = parser.parse_args()
    release, assets = load(args.release.resolve())

    class Handler(BaseHTTPRequestHandler):
        def end_headers(self):
            # Sent on every response, errors and 304 included.
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Idea-Foundry-Release", release)
            super().end_headers()

        def is_store(self):
            return urlsplit(self.path).path.startswith(STORE_PREFIX)

        def store_json(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)

        def forward(self):
            """Pass one request to the store and its answer back, a chunk at a time."""
            self.close_connection = True
            if args.store is None:
                # GET status is how the app asks whether there is a store: a plain answer, not an error a
                # browser logs on every start. Every other store address is 404.
                ask = self.command in ("GET", "HEAD") and urlsplit(self.path).path == STORE_PREFIX + "status"
                self.store_json(200 if ask else 404, {"store": False})
                return
            length = self.headers.get("Content-Length")
            if self.headers.get("Transfer-Encoding") or (length is not None and not re.fullmatch(r"[0-9]{1,12}", length)):
                self.store_json(411, {"error": "send the body with Content-Length"})
                return
            self.connection.settimeout(args.store_timeout)
            store = http.client.HTTPConnection("127.0.0.1", args.store, timeout=args.store_timeout)
            uploader = None
            self.answered = threading.Event()
            self.drain_until = None
            try:
                url = urlsplit(self.path)
                store.putrequest(self.command, url.path + (f"?{url.query}" if url.query else ""),
                                 skip_host=True, skip_accept_encoding=True)
                store.putheader("Host", f"127.0.0.1:{args.store}")
                for name, value in self.headers.items():
                    if forwarded(name, STORE_REQUEST_HEADERS):
                        store.putheader(name, value)
                store.putheader("X-Forwarded-Host", self.headers.get("Host", ""))
                store.endheaders()
                if int(length or 0):
                    # The body is copied by a thread so that an early answer from the store (413, 409,
                    # 403 ...) reaches the client at once instead of waiting for a body it will not read.
                    uploader = threading.Thread(target=self.pump, args=(store.sock, int(length)), daemon=True)
                    uploader.start()
                    while uploader.is_alive() and not select.select([store.sock], [], [], 0.25)[0]:
                        pass
                response = store.getresponse()
            except (OSError, http.client.HTTPException):
                self.store_json(502, {"error": "the project store is not answering", "store": True})
                self.finish_upload(store, uploader)
                return
            try:
                self.send_response(response.status, response.reason)
                for name, value in response.getheaders():
                    if forwarded(name, STORE_RESPONSE_HEADERS):
                        self.send_header(name, value)
                self.end_headers()
                if self.command != "HEAD":
                    while True:
                        chunk = response.read(STORE_CHUNK)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
            except (OSError, http.client.HTTPException):
                pass  # Headers are out; the client sees the connection close early.
            finally:
                self.finish_upload(store, uploader)

        def pump(self, sock, left):
            """Copy the request body to the store. Once the answer is out (answered), the rest is only
            read and dropped, within the DRAIN_* bounds."""
            drained = 0
            to_store = True
            try:
                while left > 0:
                    size = STORE_CHUNK
                    if self.answered.is_set():
                        to_store = False
                        if drained >= DRAIN_BYTES:
                            time.sleep(DRAIN_PAUSE)
                            size = DRAIN_TRICKLE
                        if time.monotonic() >= self.drain_until:
                            return
                    chunk = self.rfile.read1(min(size, left))
                    if not chunk:
                        return
                    left -= len(chunk)
                    if to_store and not self.answered.is_set():
                        try:
                            sock.sendall(chunk)
                        except OSError:
                            to_store = False  # The store stopped reading; keep draining until the answer is out.
                    else:
                        drained += len(chunk)
            except (OSError, ValueError):
                return  # The client went away, or the main thread ended the drain.

        def finish_upload(self, store, uploader):
            """After the answer: end it (shutdown for writing), stop the uploader (its store writes fail
            at once; a client still sending is drained within the bounds), join it, and only then close
            the store connection, so no socket is closed while the other thread may still use it."""
            if uploader is not None and uploader.is_alive():
                self.drain_until = time.monotonic() + DRAIN_SECONDS
                self.answered.set()
                for sock, how in ((self.connection, socket.SHUT_WR), (store.sock, socket.SHUT_RDWR)):
                    try:
                        if sock is not None:
                            if sock is self.connection:
                                self.wfile.flush()
                            sock.shutdown(how)
                    except OSError:
                        pass
                uploader.join(DRAIN_SECONDS + 0.5)
                if uploader.is_alive():
                    try:
                        self.connection.shutdown(socket.SHUT_RD)  # Wakes a read still waiting on the client.
                    except OSError:
                        pass
                    uploader.join(5)
            store.close()

        def do_GET(self):
            if self.is_store():
                self.forward()
                return
            asset = assets.get(urlsplit(self.path).path)
            if asset is None:
                self.send_error(404)
                return
            body, encoding, etag = asset.select(self.headers.get("Accept-Encoding"))
            unchanged = none_match(self.headers.get("If-None-Match", ""), etag)
            self.send_response(304 if unchanged else 200)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", asset.cache)
            if asset.compressible:
                self.send_header("Vary", "Accept-Encoding")
            if not unchanged:
                self.send_header("Content-Type", asset.mime)
                if encoding:
                    self.send_header("Content-Encoding", encoding)
                self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            if not unchanged and self.command != "HEAD":
                self.wfile.write(body)

        do_HEAD = do_GET

        def do_POST(self):
            if self.is_store():
                self.forward()
                return
            self.send_error(405, "Read-only static application")

        do_PUT = do_POST
        do_DELETE = do_POST
        do_PATCH = do_POST

        def do_OPTIONS(self):
            if self.is_store():
                self.forward()
                return
            self.send_error(501, "Unsupported method ('OPTIONS')")

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    # Compress ahead of the first requests, smallest first; requests never wait on another file.
    def warm():
        for asset in sorted(set(assets.values()), key=lambda a: len(a.data)):
            if asset.compressible:
                asset.gzipped()

    threading.Thread(target=warm, daemon=True).start()
    print(f"Serving {release} on http://127.0.0.1:{server.server_address[1]}/", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
