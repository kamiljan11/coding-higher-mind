#!/usr/bin/env python3
"""Tests of bin/link-check.py (film gap 3, 2026-11-28) against a local HTTP server: no network needed
except the optional real-link check (skipped offline)."""
import contextlib
import fcntl
import http.server
import importlib.util
import io
import json
import os
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import unittest.mock

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "link-check.py")
fails = []


def check(name: str, ok: object, detail: object = "") -> None:
    print(("ok   " if ok else "FAIL ") + name + ("" if ok else f" :: {str(detail)[-500:]}"))
    if not ok:
        fails.append(name)


HITS = []  # (method, path) of every request the test servers got


class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def _reply(self):
        p = self.path
        HITS.append((self.command, p))
        if p == "/ok" or p == "/":
            self.send_response(200)
        elif p == "/head-refused":
            self.send_response(405 if self.command == "HEAD" else 200)
        elif p == "/blocked":
            self.send_response(403)
        elif p == "/ratelimit":
            self.send_response(429)
        elif p == "/abs/2411.99999":
            self.send_response(302)
            self.send_header("Location", "/")
        elif p == "/to-file":
            self.send_response(302)
            self.send_header("Location", "file:///etc/hostname")
        elif p == "/dir/rel":
            self.send_response(302)
            self.send_header("Location", "../ok")
        elif p == "/to-private":
            self.send_response(302)
            self.send_header("Location", f"http://private.test:{self.connection.getsockname()[1]}/ok")
        elif p == "/noloc":
            self.send_response(302)
        elif p == "/moved":
            self.send_response(301)
            self.send_header("Location", "/ok")
        else:
            self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    do_HEAD = _reply
    do_GET = _reply


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{srv.server_address[1]}"
tmp = tempfile.mkdtemp(prefix="pg-linkcheck-")
env = dict(os.environ, HOME=tmp)


def run(text, *args, loopback=True):
    f = os.path.join(tmp, "src.md")
    with open(f, "w", encoding="utf-8") as fh:
        fh.write(text)
    r = subprocess.run([sys.executable, TOOL, f, "--json", *(["--permit-loopback"] if loopback else []), *args], capture_output=True, text=True, env=env, timeout=60, check=False)
    try:
        data = json.loads(r.stdout)
    except ValueError:
        data = {"results": []}
    return r, {x["url"]: x["status"] for x in data["results"]}


r, st = run(f"Zrodlo: {base}/ok.")
check("real path = ok, exit 0; trailing dot not part of the URL", r.returncode == 0 and st.get(f"{base}/ok") == "ok", r.stdout + r.stderr)
r, st = run(f"[paper]({base}/abs/2411.99999) i {base}/missing-paper")
check("invented path: 404 = not_found error, exit 1", r.returncode == 1 and st.get(f"{base}/missing-paper") == "not_found", st)
check("deep path redirected to home = redirect_home error", st.get(f"{base}/abs/2411.99999") == "redirect_home", st)
r, st = run(f"{base}/blocked {base}/ratelimit")
check("403 and 429 = blocked warning only, exit 0", r.returncode == 0 and st.get(f"{base}/blocked") == "blocked" and st.get(f"{base}/ratelimit") == "blocked", st)
r, st = run(f"{base}/head-refused {base}/moved")
check("HEAD 405 -> GET 200 = ok; 301 to a real path = ok", r.returncode == 0 and set(st.values()) == {"ok"}, st)
r, st = run("http://no-such-host-pg-test.invalid/paper")
check("host that does not resolve = no_domain error", r.returncode == 1 and st.get("http://no-such-host-pg-test.invalid/paper") == "no_domain", st)
r, st = run(f"{base}:1/unreachable".replace(f":{srv.server_address[1]}:1", ":1"))
check("connection refused only = unknown, no verdict: exit 2 (not 'all clear')", r.returncode == 2 and list(st.values()) == ["unknown"], st)
r, st = run(f"{base}/ok {base}:1/unreachable".replace(f":{srv.server_address[1]}:1", ":1"))
check("one unknown next to a checked link = warning, exit 0", r.returncode == 0 and sorted(st.values()) == ["ok", "unknown"], st)
r, st = run("http://:80/x")
check("only a URL without a host = malformed, nothing verified: exit 2, named in stderr (orchestrator r3)", r.returncode == 2 and list(st.values()) == ["malformed"] and "malformed" in r.stderr, (st, r.stderr))
r, st = run(f"{base}/missing-budget", "--budget", "0")
check("--budget 0 = nothing checked, exit 2", r.returncode == 2 and list(st.values()) == ["unknown"], st)
r, st = run(f"{base}/ssrf-probe", loopback=False)
check("SSRF: loopback target without --permit-loopback = local, not fetched; only link -> exit 2", r.returncode == 2 and st.get(f"{base}/ssrf-probe") == "local", st)
r, st = run(f"{base}/to-file")
check("SSRF: redirect to file:// = local, no crash; only link -> exit 2", r.returncode == 2 and st.get(f"{base}/to-file") == "local", (st, r.stderr))
r, st = run(f"{base}/zażółć")
check("non-ASCII path = checked (percent-encoded), no crash", r.returncode == 1 and st.get(f"{base}/zażółć") == "not_found", (st, r.stderr[-300:]))
garbage = socket.socket()
garbage.bind(("127.0.0.1", 0))
garbage.listen(5)
gport = garbage.getsockname()[1]


def _serve_garbage():
    for _ in range(4):
        try:
            c, _a = garbage.accept()
            c.recv(1000)
            c.sendall(b"GARBAGE\r\n\r\n")
            c.close()
        except OSError:
            return


threading.Thread(target=_serve_garbage, daemon=True).start()
r, st = run(f"http://127.0.0.1:{gport}/x")
check("malformed HTTP reply = unknown, never a crash or exit 1", r.returncode == 2 and list(st.values()) == ["unknown"], (st, r.stderr[-300:]))
r, st = run(f"{base}/ssrf-probe3 {base}/ssrf-probe2", loopback=False)
check("all links local (refused) = exit 2, summary says 'local'", r.returncode == 2 and set(st.values()) == {"local"} and "local" in r.stderr, (st, r.stderr))
drip = socket.socket()
drip.bind(("127.0.0.1", 0))
drip.listen(5)
dport = drip.getsockname()[1]


def _serve_drip():
    for _ in range(4):
        try:
            c, _a = drip.accept()
            c.recv(1000)
            for b in b"HTTP/1.1 200 OK\r\nX-A: " + b"a" * 200:
                c.sendall(bytes([b]))
                time.sleep(0.2)
            c.close()
        except OSError:
            return


threading.Thread(target=_serve_drip, daemon=True).start()
t0 = time.monotonic()
r, st = run(f"http://127.0.0.1:{dport}/slow", "--budget", "2", "--timeout", "3")
took = time.monotonic() - t0
check("server dripping 1 byte / 0.2 s: --budget 2 holds (< 6 s), unknown, exit 2 (security r3)", took < 6 and r.returncode == 2 and list(st.values()) == ["unknown"], (took, st))
r, _ = run("no links here")
check("file without links = exit 0", r.returncode == 0, r.stdout)
r = subprocess.run([sys.executable, TOOL], capture_output=True, text=True, env=env, check=False)
check("no arguments = exit 2 (tool error, not a verdict)", r.returncode == 2, r.returncode)
for bad in (["--dns-timeout", "0"], ["--dns-timeout", "nan"], ["--budget", "-1"], ["--timeout", "inf"]):
    r = subprocess.run([sys.executable, TOOL, os.path.join(tmp, "src.md"), *bad], capture_output=True, text=True, env=env, check=False)
    check(f"{' '.join(bad)} = rejected as a usage error, exit 2 (ops r4)", r.returncode == 2 and "must be a finite number" in r.stderr, r.stderr)
r = subprocess.run([sys.executable, TOOL, os.path.join(tmp, "absent.md")], capture_output=True, text=True, env=env, check=False)
check("missing file = exit 2", r.returncode == 2, r.returncode)

# cache: second run answers from logs/link-check-cache.json under HOME, unknown results are not cached
run(f"{base}/ok")
cache = os.path.join(tmp, ".claude", "logs", "link-check-cache.json")
check("cache written under HOME/.claude/logs", os.path.exists(cache))
srv.shutdown()
r, st = run(f"{base}/ok")
check("cached result used when the server is gone", st.get(f"{base}/ok") == "ok", st)
with open(cache, encoding="utf-8") as fh:
    raw = fh.read()
check("cache keys hashed: no URL on disk", "127.0.0.1" not in raw and "/ok" not in raw, raw[:200])
with open(cache, "w", encoding="utf-8") as fh:
    fh.write('{"x": 1}')
r, _ = run("no links but a bad cache http://no-such-host-pg-test.invalid/a")
check("cache of the wrong shape = ignored, no crash", r.returncode == 1, r.stderr[-300:])

# private repos list: github.com/<owner>/<repo> skipped
spec = importlib.util.spec_from_file_location("lc", TOOL)
assert spec is not None and spec.loader is not None
lc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lc)
check("private repo match", lc.is_private("https://github.com/acme/secret/blob/main/x", {"acme/secret"}) and not lc.is_private("https://github.com/acme/open", {"acme/secret"}))
check("placeholders skipped (example host, .local, template)", lc.is_example("https://hooks.example/b") and lc.is_example("http://scoring.local/x") and lc.is_example("https://api.partner.is/bookings/$") and not lc.is_example("https://arxiv.org/abs/2411.1"))
check("urls_in keeps balanced parentheses (Wikipedia)", lc.urls_in("see https://en.wikipedia.org/wiki/Foo_(bar).") == ["https://en.wikipedia.org/wiki/Foo_(bar)"], lc.urls_in("see https://en.wikipedia.org/wiki/Foo_(bar)."))
with unittest.mock.patch("socket.getaddrinfo", side_effect=socket.gaierror(socket.EAI_AGAIN, "temporary")):
    v = lc.classify("https://arxiv.org/abs/2401.00001")
check("temporary DNS failure (offline) = unknown, not no_domain", v["status"] == "unknown", v)
lc.DNS_TIMEOUT[0] = 0.5
t0 = time.monotonic()
with unittest.mock.patch("socket.getaddrinfo", side_effect=lambda *a: time.sleep(5)):
    v = lc.classify("https://arxiv.org/abs/2401.00002")
check("hung resolver: skipped after --dns-timeout with a reason, no hang (ops r3)", v["status"] == "skipped" and "DNS" in v.get("detail", "") and time.monotonic() - t0 < 2, v)
check("skipped is never cached", "skipped" not in lc.CACHEABLE)
lc.DEADLINE[0] = time.monotonic() - 1
v = lc.classify("https://arxiv.org/abs/2401.00003")
lc.DEADLINE[0] = float("inf")
check("budget spent before DNS = unknown/budget, not skipped (code r4)", v["status"] == "unknown" and "budget" in v.get("detail", ""), v)
try:
    lc._within(2, lambda: {}["missing"])
    died = None
except OSError as e:
    died = str(e)
check("worker dying with an unlisted exception = OSError (no silent None) (code r4)", died == "worker failed", died)
check("unknown is never cached", "unknown" not in lc.CACHEABLE and "local" not in lc.CACHEABLE)
check("urls_in: markdown link and trailing punctuation", lc.urls_in("see (https://a.example/x), https://b.example/y.") == ["https://a.example/x", "https://b.example/y"], lc.urls_in("see (https://a.example/x), https://b.example/y."))

# connection pinned to the checked address (DNS rebinding, ADR-0018): the name is looked up once per hop, and a
# resolver that answers differently the second time cannot move the connection
srv2 = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
threading.Thread(target=srv2.serve_forever, daemon=True).start()
port2 = srv2.server_address[1]
real_gai = socket.getaddrinfo
lookups = []


def rebinding_gai(host, port, *a, **k):
    if host != "rebind.test":
        return real_gai(host, port, *a, **k)
    lookups.append(host)
    ip = "127.0.0.1" if len(lookups) == 1 else "127.0.0.9"  # second answer: nothing listens there
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port))]


lc.PERMIT_LOOPBACK[0] = True
lc.DNS_TIMEOUT[0] = 5.0
with unittest.mock.patch("socket.getaddrinfo", side_effect=rebinding_gai):
    v = lc.classify(f"http://rebind.test:{port2}/ok")
check("connection goes to the checked IP: 1 lookup of the name, status ok (rebinding)", v["status"] == "ok" and len(lookups) == 1, (v, lookups))
lookups.clear()


def public_then_private(host, port, *a, **k):
    if host != "rebind.test":
        return real_gai(host, port, *a, **k)
    lookups.append(host)
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.5", port))]


lc.PERMIT_LOOPBACK[0] = False
with unittest.mock.patch("socket.getaddrinfo", side_effect=public_then_private):
    v = lc.classify(f"http://rebind.test:{port2}/ok")
check("name resolving to a private address = local, never connected", v["status"] == "local", v)


def gai_for(table):
    """getaddrinfo answering the test names from `table` (name -> list of IPs), everything else for real."""
    def fake(host, port, *a, **k):
        if host not in table:
            return real_gai(host, port, *a, **k)
        return [(socket.AF_INET6, socket.SOCK_STREAM, 6, "", (ip, port, 0, 0)) if ":" in ip
                else (socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port)) for ip in table[host]]
    return fake


# every validated address is tried in order (code review r6): a dead first record must not give `unknown`
lc.PERMIT_LOOPBACK[0] = True
with unittest.mock.patch("socket.getaddrinfo", side_effect=gai_for({"multi.test": ["::1", "127.0.0.9", "127.0.0.1"]})):
    v = lc.classify(f"http://multi.test:{port2}/ok")
check("dead IPv6 and dead first A record, live last one = ok (all addresses tried)", v["status"] == "ok", v)
with unittest.mock.patch("socket.getaddrinfo", side_effect=gai_for({"multi.test": ["::1", "127.0.0.9"]})):
    v = lc.classify(f"http://multi.test:{port2}/ok")
check("no address accepts the connection = unknown (never an error verdict)", v["status"] == "unknown", v)

# an address that never answers (dead route) gets only its share of the hop time; the live one after it still wins
real_conn = socket.create_connection
shares = []


def slow_first(addr, timeout=None, *a, **k):
    if addr[0] == "127.0.0.9":
        shares.append(timeout)
        time.sleep(timeout or 0)
        raise TimeoutError("timed out")
    return real_conn(addr, timeout, *a, **k)


t0 = time.monotonic()
with unittest.mock.patch("socket.getaddrinfo", side_effect=gai_for({"multi.test": ["127.0.0.9", "127.0.0.1"]})), \
        unittest.mock.patch("socket.create_connection", side_effect=slow_first):
    v = lc.classify(f"http://multi.test:{port2}/ok", timeout=2.0)
check("first address times out, second is alive = ok within the hop (time is shared)", v["status"] == "ok" and shares and shares[0] <= 1.05 and time.monotonic() - t0 < 2.0, (v, shares, time.monotonic() - t0))
lc.PERMIT_LOOPBACK[0] = False
with unittest.mock.patch("socket.getaddrinfo", side_effect=gai_for({"multi.test": ["93.184.216.34", "fec0::1"]})):
    v = lc.classify(f"http://multi.test:{port2}/ok")
check("site-local IPv6 (fec0::/10) among the answers = local (security r6)", v["status"] == "local" and "fec0" in v.get("detail", ""), v)
for mapped in ("::ffff:100.64.0.1", "::ffff:100.100.100.200", "::ffff:10.0.0.1", "::ffff:127.0.0.1", "100.64.0.1"):
    with unittest.mock.patch("socket.getaddrinfo", side_effect=gai_for({"multi.test": [mapped]})):
        v = lc.classify(f"http://multi.test:{port2}/ok")
    check(f"{mapped} = local (CGNAT / private also when written as IPv4-mapped IPv6) (security r7)", v["status"] == "local", v)
with unittest.mock.patch("socket.getaddrinfo", side_effect=gai_for({"multi.test": ["93.184.216.34", "10.0.0.5"]})):
    v = lc.classify(f"http://multi.test:{port2}/ok")
check("public first, private second = local (every address is checked)", v["status"] == "local", v)

# redirects: relative Location is joined to the current URL; a 3xx without Location ends the walk without a verdict
lc.PERMIT_LOOPBACK[0] = True
v = lc.classify(f"http://127.0.0.1:{port2}/dir/rel")
check("relative Location is followed (../ok)", v["status"] == "ok" and v.get("final", "").endswith("/ok"), v)
v = lc.classify(f"http://127.0.0.1:{port2}/noloc")
check("3xx without Location = no error verdict, no crash", v["status"] not in lc.ERRORS and v["code"] == 302, v)

# SSRF per hop: a public-looking page that redirects to a name resolving to a private address is not followed
HITS.clear()
with unittest.mock.patch("socket.getaddrinfo", side_effect=gai_for({"private.test": ["10.0.0.5"]})):
    v = lc.classify(f"http://127.0.0.1:{port2}/to-private")
check("redirect to a name with a private address = local, the second hop is never requested", v["status"] == "local" and "10.0.0.5" in v.get("detail", "") and [p for _, p in HITS] == ["/to-private"], (v, HITS))

# --head-only (hook runs): a refused HEAD is not retried with GET
HITS.clear()
lc.HEAD_ONLY[0] = True
v = lc.classify(f"http://127.0.0.1:{port2}/head-refused")
lc.HEAD_ONLY[0] = False
check("--head-only: HEAD 405 = blocked, no GET sent", v["status"] == "blocked" and ("GET", "/head-refused") not in HITS and ("HEAD", "/head-refused") in HITS, (v, HITS))
HITS.clear()
v = lc.classify(f"http://127.0.0.1:{port2}/head-refused")
check("without --head-only: HEAD 405 is retried with GET = ok", v["status"] == "ok" and ("GET", "/head-refused") in HITS, (v, HITS))
lc.PERMIT_LOOPBACK[0] = False
srv2.shutdown()

# TLS with a pinned address: the certificate is checked against the NAME from the URL, not the IP
pem = os.path.join(tmp, "tls.pem")
made = subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=good.test",
                       "-addext", "subjectAltName=DNS:good.test", "-keyout", pem + ".key", "-out", pem],
                      capture_output=True, text=True, timeout=60, check=False) if shutil.which("openssl") else None
if made is not None and made.returncode == 0:
    srv3 = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    sctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    sctx.load_cert_chain(pem, pem + ".key")
    srv3.socket = sctx.wrap_socket(srv3.socket, server_side=True)
    threading.Thread(target=srv3.serve_forever, daemon=True).start()
    port3 = srv3.server_address[1]
    lc.PERMIT_LOOPBACK[0] = True
    with unittest.mock.patch.dict(os.environ, {"SSL_CERT_FILE": pem}), \
            unittest.mock.patch("socket.getaddrinfo", side_effect=gai_for({"good.test": ["127.0.0.1"], "bad.test": ["127.0.0.1"]})):
        good = lc.classify(f"https://good.test:{port3}/ok")
        bad = lc.classify(f"https://bad.test:{port3}/ok")
    lc.PERMIT_LOOPBACK[0] = False
    check("https, pinned address: certificate for the name in the URL = ok", good["status"] == "ok", good)
    check("https, pinned address: certificate for another name = unknown (never ok)", bad["status"] == "unknown", bad)
    srv3.shutdown()
else:
    print("skip https pinned test (no openssl on this machine)")

# a URL over MAX_URL is never cut to a prefix and never fetched (code review r6)
srv4 = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
threading.Thread(target=srv4.serve_forever, daemon=True).start()
base4 = f"http://127.0.0.1:{srv4.server_address[1]}"
long_url = f"{base4}/ok/" + "a" * 3000 + "/end"
got_long = []
check("urls_in: over-long URL left out, reported once with its length", lc.urls_in(f"see {long_url} and {long_url} ok", got_long) == [] and len(got_long) == 1 and str(len(long_url)) in got_long[0], got_long)
HITS.clear()
r, st = run(f"see {long_url} ok")
d = json.loads(r.stdout)
check("only an over-long URL: malformed, exit 2 (no verdict), nothing requested", r.returncode == 2 and d["verdict"] == "unverified" and [x["status"] for x in d["results"]] == ["malformed"] and not HITS, (r.returncode, r.stdout[:300], HITS))
HITS.clear()
r, st = run(f"see {long_url} and {base4}/ok")
d = json.loads(r.stdout)
check("over-long URL next to a good one: exit 0, long one malformed, its prefix not requested", r.returncode == 0 and sorted(x["status"] for x in d["results"]) == ["malformed", "ok"] and all(len(p) < 100 for _, p in HITS), (r.returncode, r.stdout[:300], HITS[:3]))
r, st = run(f"{base4}/head-refused", "--head-only")
check("--head-only run: refused HEAD = blocked", st.get(f"{base4}/head-refused") == "blocked", st)
r, st = run(f"{base4}/head-refused")
check("full run after a --head-only run: GET is sent, status ok (blocked from head-only is not cached) (review r7)", st.get(f"{base4}/head-refused") == "ok", (st, r.stdout[:200]))
r, st = run(f"{base4}/head-refused", "--head-only")
check("--head-only run after a full run: reads the fuller answer from the cache", st.get(f"{base4}/head-refused") == "ok", st)
two = []
lc.urls_in("http://h.test/" + "a" * 3000 + "x http://h.test/" + "a" * 3000 + "y", two)
check("two over-long URLs with the same start and length = two labels", len(two) == 2 and two[0] != two[1], two)
# parallel runs must not lose each other's cache entries (each save of an outgoing text starts a run)
home_p = tempfile.mkdtemp(prefix="pg-linkcheck-par-")
procs = []
for k in range(8):
    fk = os.path.join(home_p, f"s{k}.md")
    with open(fk, "w", encoding="utf-8") as fh:
        fh.write(f"{base4}/missing-par-{k}")
    procs.append(subprocess.Popen([sys.executable, TOOL, fk, "--json", "--permit-loopback"], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, env=dict(os.environ, HOME=home_p)))
errs = [pr.communicate(timeout=60)[1] for pr in procs]
with open(os.path.join(home_p, ".claude", "logs", "link-check-cache.json"), encoding="utf-8") as fh:
    stored = json.load(fh)
want = {lc.cache_key(f"{base4}/missing-par-{k}") for k in range(8)}
check("8 runs at once: all 8 answers are in the cache (no lost update)", want <= set(stored), (len(stored), errs))
with unittest.mock.patch.object(lc, "cache_path", return_value=os.path.join(home_p, "c2.json")):
    lc.save_cache({"a": {"at": time.time(), "result": {"status": "ok", "code": 200}}})
    lc.save_cache({"b": {"at": time.time(), "result": {"status": "ok", "code": 200}}})
    both = lc.load_cache(True)
check("save_cache adds to the file instead of replacing it", set(both) == {"a", "b"}, both)
c3 = os.path.join(home_p, "c3.json")
with open(c3 + ".lock", "a", encoding="utf-8") as held, unittest.mock.patch.object(lc, "cache_path", return_value=c3), \
        contextlib.redirect_stderr(io.StringIO()) as note:
    fcntl.flock(held, fcntl.LOCK_EX)  # another run holds the lock and never lets go
    t0 = time.monotonic()
    lc.save_cache({"z": {"at": time.time(), "result": {"status": "ok", "code": 200}}})
    waited = time.monotonic() - t0
    kept = lc.load_cache(True)
check("busy cache lock: waits about 1 s, says so on stderr, still saves (never hangs a hook)", 0.7 < waited < 1.7 and "lock busy" in note.getvalue() and "z" in kept, (waited, note.getvalue(), kept))
c4 = os.path.join(home_p, "c4.json")
os.makedirs(c4 + ".lock")  # the lock file cannot be opened (a directory sits there)
with unittest.mock.patch.object(lc, "cache_path", return_value=c4), contextlib.redirect_stderr(io.StringIO()) as note:
    lc.save_cache({"q": {"at": time.time(), "result": {"status": "ok", "code": 200}}})
    kept = lc.load_cache(True)
check("cache lock cannot be opened: note on stderr, the cache is still saved", "lock not available" in note.getvalue() and "q" in kept, (note.getvalue(), kept))
srv4.shutdown()
tok = []
lc.urls_in("http://h.test/p?token=SECRET" + "a" * 3000, tok)
check("label of an over-long URL carries no query string", "SECRET" not in tok[0] and "h.test/p" in tok[0], tok)
check("JSON row of an over-long URL is short", all(len(x["url"]) < 200 for x in d["results"]), [len(x["url"]) for x in d["results"]])

t0 = time.monotonic()
n = len(lc.urls_in("https://a.test/x" + ")" * 200000 + " " + " ".join(f"https://a.test/{i}" for i in range(20000))))
check("urls_in stays fast on 200k brackets and 20k links (< 3 s)", time.monotonic() - t0 < 3 and n >= 20000, (time.monotonic() - t0, n))
r, st = run("http://no-such-host-pg-test.invalid/v")
check("JSON verdict = errors when a link is dead", json.loads(r.stdout)["verdict"] == "errors", r.stdout[:200])
r, st = run(f"{base}/ssrf-probe9", loopback=False)
check("JSON verdict = unverified when nothing was verified (exit 2 with JSON, not a tool error)", r.returncode == 2 and json.loads(r.stdout)["verdict"] == "unverified", r.stdout[:200])
big = os.path.join(tmp, "big.md")
with open(big, "w", encoding="utf-8") as fh:
    fh.write("x" * (lc.MAX_CHARS + 10) + " http://no-such-host-pg-test.invalid/tail")
r = subprocess.run([sys.executable, TOOL, big, "--json"], capture_output=True, text=True, env=env, timeout=60, check=False)
with open(big, "w", encoding="utf-8") as fh:
    fh.write("x " * ((lc.MAX_CHARS - 20) // 2) + " http://no-such-host-pg-test.invalid/" + "a" * 100 + " end")
r2 = subprocess.run([sys.executable, TOOL, big, "--json"], capture_output=True, text=True, env=env, timeout=60, check=False)
check("URL split by the MAX_CHARS limit is not checked as a prefix", r2.returncode == 0 and json.loads(r2.stdout)["checked"] == 0, (r2.returncode, r2.stdout[:200]))
check("file over MAX_CHARS: the rest is not scanned and stderr says so", r.returncode == 0 and "only the first" in r.stderr and json.loads(r.stdout)["checked"] == 0, (r.returncode, r.stderr[-200:]))

print(f"\n{len(fails)} FAIL" if fails else "\nall ok")
sys.exit(1 if fails else 0)
