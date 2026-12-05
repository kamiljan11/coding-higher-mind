#!/usr/bin/env python3
"""link-check.py: check every http(s) link in text files; made-up paths are the target (film gap 3, 2026-11-28).

Film block 6: the AI makes up sources. Until now links were checked only by a person or nobody
(bin/dep-exists.js checks packages, bin/ack-check.py checks quotes).

Usage:
  python3 bin/link-check.py <file...> [--json] [--no-cache] [--head-only] [--timeout S] [--budget S] [--dns-timeout S]

Per URL (HEAD; GET when HEAD is refused with 403/405/501; 10 s; 8 in parallel; results cached 24 h in
~/.claude/logs/link-check-cache.json):
  ok             2xx, or a redirect that keeps a real path
  not_found      404 / 410                                      -> error
  no_domain      the host does not resolve                      -> error
  redirect_home  a deep path that lands on the site's home page -> error (common sign of a made-up path)
  blocked        401 / 403 / 429 / 999 (robots, logins)         -> warning only
  unknown        timeout, 5xx, TLS, temporary DNS failure (offline), budget spent -> warning only, never cached
  malformed      URL without a host (broken text), or longer than 2048 characters (never cut to a prefix) -> skipped
  skipped        DNS gave no answer within --dns-timeout (default 5 s; a hung resolver must not hang a hook)
                 -> not fetched, reason in "detail"
  local          host resolves to loopback/private/link-local/CGNAT, or a non-http redirect -> not fetched (SSRF)
  private        github.com/<owner>/<repo> listed in ~/.claude/logs/private-repos.txt (404 for anonymous) -> skipped
  example        placeholder, not a source: RFC 2606 hosts (*.example, example.com/org/net), *.local, a template
                 character ($ { <) in the URL -> skipped (measured 2026-11-28: 6 of 7 errors on 276 vault links)
Every redirect hop is re-checked and the connection goes to the address that was checked (no second DNS lookup;
proxies from the environment are not used; every address of the name is checked and tried in order).
--head-only: no GET retry, a refused HEAD (403/405/501) = blocked (hook runs: a GET could use up a one-time link).
--json carries "verdict": ok | errors | unverified.
--budget S (default 90) caps the whole run; cache keys are hashed.
Exit: 0 no errors (warnings allowed), 1 at least one error, 2 usage or I/O error, or NO link verified: every link
unknown, skipped, local or malformed (no verdict; the summary names them).
"""
import concurrent.futures
import contextlib
import fcntl
import functools
import hashlib
import http.client
import ipaddress
import json
import math
import os
import re
import socket
import ssl
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import NoReturn

URL_RX = re.compile(r"https?://[^\s<>\"'`\[\]{}|\\^]+")
MAX_URL = 2048  # a longer URL is never fetched and never cut to a prefix (a prefix is not the author's link)
MAX_CHARS = 5_000_000  # per file; the rest is not scanned and the run says so
TRAIL = ".,;:!?*_~"
ERRORS = {"not_found", "no_domain", "redirect_home"}
CACHE_TTL = 24 * 3600
WORKERS = 8
UA = "Mozilla/5.0 (X11; Linux x86_64) link-check/1.0"


def die(msg) -> NoReturn:
    print(f"link-check: {msg}", file=sys.stderr)
    sys.exit(2)


def cache_path():
    return os.path.join(os.path.expanduser("~"), ".claude", "logs", "link-check-cache.json")


def long_label(u):
    """Short stand-in for a URL over MAX_URL (reports and JSON must not carry megabytes of one link): the start of
    the URL without its query (tokens live there), the length, and a hash that keeps two such URLs apart."""
    return f"{u.split('?')[0][:80]}...[{len(u)} characters, sha256 {hashlib.sha256(u.encode('utf-8', 'replace')).hexdigest()[:12]}]"


def urls_in(text, too_long=None):
    """Distinct URLs in order; trailing punctuation and an unbalanced closing bracket are not part of the URL.
    A URL over MAX_URL is left out (its label is appended to `too_long` when given): checking its first 2048
    characters would be a verdict about a link the author never wrote (code review r6)."""
    out, seen = [], set()
    for m in URL_RX.finditer(text):
        u = m.group(0).rstrip(TRAIL)
        if len(u) > MAX_URL:  # also keeps the bracket loop below linear (security r3)
            label = long_label(u)
            if too_long is not None and label not in too_long:
                too_long.append(label)
            continue
        while u.endswith(")") and u.count(")") > u.count("("):  # markdown (url) / prose (see url)
            u = u[:-1].rstrip(TRAIL)
        if u not in seen:
            seen.add(u)
            out.append(u)
    return out


def private_repos(path=None):
    """Private GitHub repos (404 for anonymous requests): one owner/repo per line. Kept OUT of the repo (names of client
    repos must not reach the public export): ~/.claude/logs/private-repos.txt, refreshed with
    `infisical run --env=dev -- bash -c 'GH_TOKEN=$GITHUB_Token gh api
    "user/repos?visibility=private&per_page=100" --paginate -q ".[].full_name"' > ~/.claude/logs/private-repos.txt`."""
    path = path or os.path.join(os.path.expanduser("~"), ".claude", "logs", "private-repos.txt")
    try:
        with open(path, encoding="utf-8") as f:
            return {ln.strip().lower() for ln in f if ln.strip() and not ln.startswith("#")}
    except FileNotFoundError:
        return set()


EXAMPLE_HOST_RX = re.compile(r"(^|\.)(example|local)$|^example\.(com|org|net)$", re.IGNORECASE)


def is_example(url):
    host = urllib.parse.urlsplit(url).hostname or ""
    return bool(EXAMPLE_HOST_RX.search(host)) or any(c in url for c in "${<")


def is_private(url, private):
    p = urllib.parse.urlsplit(url)
    if p.hostname not in ("github.com", "www.github.com"):
        return False
    parts = [x for x in p.path.split("/") if x]
    return len(parts) >= 2 and f"{parts[0]}/{parts[1]}".lower() in private


class LocalTarget(Exception):
    """The host resolves to loopback, private, link-local, CGNAT or reserved space: never fetched (SSRF)."""


PERMIT_LOOPBACK = [False]  # tests only (--permit-loopback): the test server runs on 127.0.0.1
DNS_TIMEOUT = [5.0]  # --dns-timeout; getaddrinfo itself has no timeout (ops review r3)
HEAD_ONLY = [False]  # --head-only: no GET retry (a hook run must not use up one-time links: confirm, unsubscribe)
UNVERIFIED = {"unknown", "skipped", "local", "malformed"}  # no answer about the source itself


class DnsTimeout(Exception):
    """getaddrinfo gave no answer in time."""


class _Late(Exception):
    """The call did not finish within its wall-clock limit."""


def _within(seconds, fn, *args):
    """fn(*args) in a daemon thread, at most `seconds` of wall time. Socket timeouts cover one recv only, so a
    server sending 1 byte per 0.5 s or a hung resolver would hold a hook (security / ops review r3); a late call
    is left running in its daemon thread and dies with the process."""
    box = {}

    def work():
        try:
            box["ok"] = fn(*args)
        except (OSError, urllib.error.URLError, http.client.HTTPException, UnicodeError, ValueError, TypeError) as e:
            box["err"] = e  # re-raised in the caller's thread below

    t = threading.Thread(target=work, daemon=True)
    t.start()
    t.join(max(0.0, seconds))
    if t.is_alive():
        raise _Late(f"{seconds:g} s")
    if "err" in box:
        raise box["err"]
    if "ok" not in box:  # an exception outside the list ended the worker (its traceback is on stderr): no answer
        raise OSError("worker failed")
    return box["ok"]


def _resolve(host, port):
    if DEADLINE[0] - time.monotonic() <= 0:
        raise TimeoutError("budget")  # budget spent: unknown, not a DNS verdict (code r4)
    left = DEADLINE[0] - time.monotonic()
    limit = min(DNS_TIMEOUT[0], left)
    try:
        return _within(limit, socket.getaddrinfo, host, port)
    except _Late:
        if left < DNS_TIMEOUT[0]:
            raise TimeoutError("budget") from None  # the run budget cut the lookup short (ops r4)
        raise DnsTimeout(f"no DNS answer for {host} in {limit:g} s") from None


CGNAT = ipaddress.ip_network("100.64.0.0/10")


def _is_local(ip):
    """Loopback, private, link-local, CGNAT, reserved... An IPv4-mapped IPv6 address (::ffff:a.b.c.d) is judged
    as the IPv4 address the kernel will really connect to: `in CGNAT` is always False for an IPv6 object, so
    ::ffff:100.64.x.x used to pass (security review r7)."""
    inner = getattr(ip, "ipv4_mapped", None)
    if inner is not None:
        return _is_local(inner)
    if ip.is_loopback and PERMIT_LOOPBACK[0]:
        return False
    return (ip.is_loopback or ip.is_private or ip.is_link_local or ip.is_reserved or ip.is_multicast
            or ip.is_unspecified or getattr(ip, "is_site_local", False)  # fec0::/10 (security r6)
            or (ip.version == 4 and ip in CGNAT))


def _check_host(url):
    """The IPs to connect to, in resolver order. Raises socket.gaierror (DNS) or LocalTarget (ANY address of the
    name is local); called before EVERY hop, redirects included. The caller connects only to these addresses
    (no second lookup: DNS rebinding, ADR-0018)."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https"):
        raise LocalTarget(f"scheme {parts.scheme}")
    ips = []
    for info in _resolve(parts.hostname or "", parts.port or (443 if parts.scheme == "https" else 80)):
        raw = str(info[4][0])
        ip = ipaddress.ip_address(raw.split("%")[0])
        if _is_local(ip):
            raise LocalTarget(str(ip))
        if raw not in ips:
            ips.append(raw)
    if not ips:
        raise socket.gaierror(socket.EAI_NONAME, "no address")
    return ips


def _connect_any(ips, port, timeout):
    """First address that accepts the connection, as socket.create_connection does for a name: a dead IPv6 route
    or one dead A record must not turn a healthy site into `unknown` (code review r6)."""
    last = OSError("no address")
    end = None if timeout is None else time.monotonic() + timeout
    for i, ip in enumerate(ips):
        # the time is SHARED: an address that does not answer (dead IPv6 route) may use only its part of it,
        # otherwise it eats the whole hop and the live addresses after it are never tried (code review r7)
        share = None if end is None else max(0.05, (end - time.monotonic()) / (len(ips) - i))
        try:
            return socket.create_connection((ip, port), share)
        except OSError as e:
            last = e
    raise last


class _PinnedHTTP(http.client.HTTPConnection):
    """Connects to the addresses _check_host accepted; Host header and URL stay as written."""

    def __init__(self, *args, pinned, **kwargs):
        super().__init__(*args, **kwargs)
        self._pinned = pinned

    def connect(self):
        self.sock = _connect_any(self._pinned, self.port, self.timeout)
        self.sock.settimeout(self.timeout)  # the connect share was for connecting; reads get the full timeout


class _PinnedHTTPS(http.client.HTTPSConnection):
    """Same for TLS: the certificate is still checked against the host name from the URL."""

    def __init__(self, *args, pinned, **kwargs):
        super().__init__(*args, **kwargs)
        self._pinned = pinned
        self._ctx = ssl.create_default_context()

    def connect(self):
        sock = _connect_any(self._pinned, self.port, self.timeout)
        sock.settimeout(self.timeout)
        self.sock = self._ctx.wrap_socket(sock, server_hostname=self.host)


class _PinHTTP(urllib.request.HTTPHandler):
    def __init__(self, ips):
        super().__init__()
        self.ips = ips

    def http_open(self, req):
        return self.do_open(functools.partial(_PinnedHTTP, pinned=self.ips), req)


class _PinHTTPS(urllib.request.HTTPSHandler):
    def __init__(self, ips):
        super().__init__()
        self.ips = ips

    def https_open(self, req):
        return self.do_open(functools.partial(_PinnedHTTPS, pinned=self.ips), req)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _request(url, method, timeout):
    """(status, final_url) following up to 5 redirects by hand (the final URL decides redirect_home)."""
    current = url
    for _ in range(6):
        left = DEADLINE[0] - time.monotonic()  # the budget is checked on every hop, not only once per URL
        if left <= 0:
            raise TimeoutError("budget")
        ips = _check_host(current)
        # no proxy: through a proxy the pinned address would be the wrong peer and the host check would mean nothing
        opener = urllib.request.build_opener(_NoRedirect, _PinHTTP(ips), _PinHTTPS(ips), urllib.request.ProxyHandler({}))
        req = urllib.request.Request(current, method=method, headers={"User-Agent": UA, "Range": "bytes=0-0"} if method == "GET" else {"User-Agent": UA})
        def fetch(rq, t, op=opener):
            """(status, Location). The error response is closed here, in the thread that opened it."""
            try:
                with op.open(rq, timeout=t) as r:
                    return r.status, None
            except urllib.error.HTTPError as e:
                loc = e.headers.get("Location") if e.headers else None
                e.close()
                return e.code, loc

        try:
            hop = min(timeout, max(0.0, DEADLINE[0] - time.monotonic()))
            code, loc = _within(hop, fetch, req, hop)
        except _Late:
            raise TimeoutError("hop wall time") from None
        if code in (301, 302, 303, 307, 308) and loc:
            current = urllib.parse.urljoin(current, loc)
            continue
        return code, current
    return 310, current  # too many redirects


def classify(url, timeout=10.0):
    if time.monotonic() > DEADLINE[0]:
        return {"url": url, "status": "unknown", "code": None, "detail": "budget"}
    if not urllib.parse.urlsplit(url).hostname:
        return {"url": url, "status": "malformed", "code": None}  # broken text, not a made-up source
    safe = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%~")  # non-ASCII path -> percent-encoded
    try:
        code, final = _request(safe, "HEAD", timeout)
        if code in (403, 405, 501) and not HEAD_ONLY[0]:
            code, final = _request(safe, "GET", timeout)
    except LocalTarget as e:
        return {"url": url, "status": "local", "code": None, "detail": str(e)}
    except DnsTimeout as e:
        return {"url": url, "status": "skipped", "code": None, "detail": str(e)}
    except socket.gaierror as e:
        # only "this name does not exist" is a verdict; EAI_AGAIN (offline, resolver down) is not an answer
        nx = {getattr(socket, n) for n in ("EAI_NONAME", "EAI_NODATA") if hasattr(socket, n)}
        return {"url": url, "status": "no_domain" if e.errno in nx else "unknown", "code": None, "detail": f"dns {e.errno}"}
    except (urllib.error.URLError, http.client.HTTPException, ssl.SSLError, OSError, UnicodeError, ValueError, TypeError) as e:
        return {"url": url, "status": "unknown", "code": None, "detail": type(e).__name__}
    if not isinstance(code, int):
        return {"url": url, "status": "unknown", "code": None, "detail": "no status"}
    src, dst = urllib.parse.urlsplit(url), urllib.parse.urlsplit(final)
    deep = src.path.strip("/") != "" or bool(src.query)
    landed_home = dst.path.strip("/") == "" and not dst.query
    if code in (404, 410):
        status = "not_found"
    elif code in (401, 403, 429, 999) or (HEAD_ONLY[0] and code in (405, 501)):
        status = "blocked"
    elif 200 <= code < 300 and deep and landed_home and final != safe:
        status = "redirect_home"
    elif 200 <= code < 400:
        status = "ok"
    else:
        status = "unknown"
    out = {"url": url, "status": status, "code": code}
    if final != safe:
        out["final"] = final
    return out


DEADLINE = [float("inf")]
CACHEABLE = {"ok", "not_found", "blocked", "redirect_home", "no_domain"}


def cache_key(url):
    """Hashed key: URLs with tokens in the query never land on disk in plain text."""
    return hashlib.sha256(url.encode("utf-8")).hexdigest()[:32]


def load_cache(use):
    if not use:
        return {}
    try:
        with open(cache_path(), encoding="utf-8") as f:
            data = json.load(f)
        now = time.time()
        if not isinstance(data, dict):
            return {}
        return {k: v for k, v in data.items()
                if isinstance(v, dict) and isinstance(v.get("result"), dict) and isinstance(v.get("at"), (int, float))
                and 0 <= now - v["at"] < CACHE_TTL}  # a date in the future is not "fresh forever"
    except (OSError, ValueError):
        return {}


@contextlib.contextmanager
def _cache_lock(path):
    """Exclusive lock on `path`, tried for 1 s. A lock that cannot be opened or taken is only reported: the save
    goes on without it (a cache must never stop or slow a hook; worst case is the old last-writer-wins)."""
    opened = False
    try:
        with open(path, "a", encoding="utf-8") as lock:  # closing the file releases the lock
            opened = True
            for _ in range(20):
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except OSError:
                    time.sleep(0.05)
            else:
                print("link-check: cache lock busy, saving without it", file=sys.stderr)
            yield
    except OSError as e:
        if opened:
            raise  # an error of the save itself, reported by save_cache
        print(f"link-check: cache lock not available ({e.__class__.__name__}), saving without it", file=sys.stderr)
        yield


def save_cache(new):
    """Add this run's answers to the cache file. The file is read again under a lock and the new entries are laid
    over it: two runs at once (every save of an outgoing text starts one) used to overwrite each other's answers
    with their own older copy."""
    p = cache_path()
    try:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with _cache_lock(p + ".lock"):
            merged = load_cache(True)
            merged.update(new)
            fd, tmp = tempfile.mkstemp(prefix=".link-check-", dir=os.path.dirname(p))
            try:
                with os.fdopen(fd, "w", encoding="utf-8") as f:
                    json.dump(merged, f)
                os.replace(tmp, p)
            except BaseException:
                os.unlink(tmp)
                raise
    except OSError as e:
        print(f"link-check: cache not saved: {e}", file=sys.stderr)


def parse_args(argv):
    opts = {"json": False, "cache": True, "timeout": 10.0, "budget": 90.0}
    files, i = [], 0
    while i < len(argv):
        a = argv[i]
        if a == "--json":
            opts["json"] = True
        elif a == "--no-cache":
            opts["cache"] = False
        elif a == "--permit-loopback":
            PERMIT_LOOPBACK[0] = True
        elif a == "--head-only":
            HEAD_ONLY[0] = True
        elif a in ("--timeout", "--budget", "--dns-timeout"):
            if i + 1 >= len(argv):
                die(f"{a} needs a value")
            try:
                val = float(argv[i + 1])
            except ValueError:
                die(f"{a} {argv[i + 1]!r}: not a number")
            if not math.isfinite(val) or val < 0 or (val == 0 and a != "--budget"):
                die(f"{a} {argv[i + 1]!r}: must be a finite number > 0 (--budget may be 0)")  # ops r4
            opts[a[2:]] = val
            i += 1
        elif a.startswith("--"):
            die(f"unknown option {a}")
        else:
            files.append(a)
        i += 1
    if not files:
        die("usage: link-check.py <file...> [--json] [--no-cache] [--head-only] [--timeout S] [--budget S] [--dns-timeout S]")
    if "dns-timeout" in opts:
        DNS_TIMEOUT[0] = opts["dns-timeout"]
    return files, opts


def main(argv):
    files, o = parse_args(argv)
    found, long_found = {}, {}
    for path in files:
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                text = f.read(MAX_CHARS + 1)
            if len(text) > MAX_CHARS:
                print(f"link-check: {path}: only the first {MAX_CHARS} characters scanned", file=sys.stderr)
                # cut at the last whitespace: a URL split by the limit would be checked as a prefix (code r6)
                cut = max(text.rfind(c, 0, MAX_CHARS + 1) for c in " \n\t\r")
                text = text[:cut] if cut > 0 else ""
            too_long = []
            for u in urls_in(text, too_long):
                found.setdefault(u, []).append(path)
            for label in too_long:
                long_found.setdefault(label, []).append(path)
        except OSError as e:
            die(f"{path}: {e}")
    DEADLINE[0] = time.monotonic() + o["budget"]
    private = private_repos()
    cache = load_cache(o["cache"])
    results, todo, fresh = [], [], {}
    for u in found:
        if is_example(u):
            results.append({"url": u, "status": "example", "code": None})
        elif is_private(u, private):
            results.append({"url": u, "status": "private", "code": None})
        elif cache_key(u) in cache:
            results.append(dict(cache[cache_key(u)]["result"], url=u, cached=True))
        else:
            todo.append(u)
    with concurrent.futures.ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for r in pool.map(lambda u: classify(u, o["timeout"]), todo):
            results.append(r)
            # unknown/local: no answer, never remembered as a fact. `blocked` from a --head-only run is not an
            # answer either: a full run would retry with GET, and must not read this from the cache (review r7)
            if r["status"] in CACHEABLE and not (HEAD_ONLY[0] and r["status"] == "blocked"):
                stored = {k: v for k, v in r.items() if k not in ("url", "final")}
                fresh[cache_key(r["url"])] = {"at": time.time(), "result": stored}
    if o["cache"] and fresh:
        save_cache(fresh)  # only this run's answers: the rest of the file belongs to whoever wrote it last
    for r in results:
        r["files"] = found[r["url"]]
    for label, paths in long_found.items():
        results.append({"url": label, "status": "malformed", "code": None, "detail": f"longer than {MAX_URL} characters, not fetched", "files": paths})
    errors = [r for r in results if r["status"] in ERRORS]
    unchecked = [r for r in results if r["status"] == "unknown"]
    unverified = [r for r in results if r["status"] in UNVERIFIED]
    if o["json"]:
        # verdict lets a caller tell "nothing verified" (exit 2) from a tool error (exit 2, no JSON) (ops r4)
        verdict = "errors" if errors else "unverified" if unverified and len(unverified) == len(results) else "ok"
        print(json.dumps({"verdict": verdict, "checked": len(results), "errors": len(errors), "unchecked": len(unchecked), "unverified": len(unverified), "results": results}, ensure_ascii=False))
    else:
        for r in sorted(results, key=lambda r: (r["status"] not in ERRORS, r["status"] == "ok", r["url"])):
            if r["status"] != "ok":
                print(f"{r['status']:<13} {r.get('code') or '-':<4} {r['url']}" + (f" -> {r['final']}" if r.get("final") else ""))
        kinds = ", ".join(f"{k} {sum(r['status'] == k for r in unverified)}" for k in sorted({r["status"] for r in unverified}))
        print(f"link-check: {len(results)} links, {len(errors)} errors, {len(unchecked)} unchecked (no answer)" + (f"; not verified: {kinds}" if kinds else ""))
    if errors:
        return 1
    if unverified and len(unverified) == len(results):
        why = ", ".join(sorted({r["status"] for r in unverified}))
        print(f"link-check: no link verified ({why}): no verdict", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception as e:  # noqa: BLE001  tool error = exit 2, never exit 1 (= "dead link found")
        print(f"link-check: tool error: {type(e).__name__}: {e}", file=sys.stderr)
        sys.exit(2)
