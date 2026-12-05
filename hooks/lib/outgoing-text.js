'use strict';
// Outgoing texts (film gap 2, 2026-11-28): banned characters (long dash U+2014, en dash U+2013) in texts read by people.
// The ban lived in uzytkownik's preferences and the humanizer skill since 2026-08 and dashes kept coming back: prose rule,
// no automaton. OBSERVE (ADR-0008, ADR-0017): would_block + a message with line numbers to the agent, never blocks.
// Data (which folders, which characters) = pg/outgoing-text.json; this file = the rule. Used by post-edit-check.js
// (Edit/Write/desktop-commander) and post-bash-edit-check.js (writes through the shell, scar EDIT-BYPASSES-HOOK).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const LINK_TOOL = path.join(__dirname, '..', '..', 'bin', 'link-check.py');
const LINK_ERRORS = new Set(['not_found', 'no_domain', 'redirect_home']);
const MAX_LINKS_SHOWN = 10;
const LINK_MAX_BUFFER = 128 * 1024 * 1024; // link-check reads at most 5 mln characters per file
const CONFIG = path.join(__dirname, '..', '..', 'pg', 'outgoing-text.json');
const MAX_HITS = 20;

function load(file = CONFIG) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const slash = (p) => String(p || '').replace(/\\/g, '/');

/** Glob -> RegExp: `**` any depth, `*` one segment, `{a,b}` alternatives, `~` = home. */
function globRx(glob, home) {
  const g = slash(glob).replace(/^~(?=\/|$)/, slash(home));
  let rx = '';
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === '*' && g[i + 1] === '*') {
      rx += g[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += g[i + 2] === '/' ? 2 : 1;
    } else if (ch === '*') rx += '[^/]*';
    else if (ch === '{') rx += '(?:';
    else if (ch === '}') rx += ')';
    else if (ch === ',') rx += '|';
    else rx += ch.replace(/[.+?^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + rx + '$');
}

/** True when the file is an outgoing text by the config (include, not exclude, not source code). */
function isOutgoingFile(file, cfg = load(), home = os.homedir()) {
  const p = slash(path.resolve(String(file || '')));
  if (!p || (cfg.code_extensions || []).includes(path.extname(p).toLowerCase())) return false;
  if ((cfg.exclude || []).some((g) => globRx(g, home).test(p))) return false;
  return (cfg.include || []).some((g) => globRx(g, home).test(p));
}

/** Hits of banned characters: [{ line, col, id, name, fix }] (1-based), at most MAX_HITS. */
function scan(text, cfg = load()) {
  const hits = [];
  const lines = String(text || '').split('\n');
  for (let n = 0; n < lines.length && hits.length < MAX_HITS; n++) {
    for (const b of cfg.banned || []) {
      let col = lines[n].indexOf(b.char);
      while (col !== -1 && hits.length < MAX_HITS) {
        hits.push({ line: n + 1, col: col + 1, id: b.id, name: b.name, fix: b.fix });
        col = lines[n].indexOf(b.char, col + 1);
      }
    }
  }
  return hits;
}

/** Message for the agent: file, line numbers per character, how to fix. Never the text itself (it goes to the log too). */
function describe(file, hits) {
  const byId = new Map();
  for (const h of hits) {
    if (!byId.has(h.id)) byId.set(h.id, { name: h.name, fix: h.fix, lines: [] });
    const e = byId.get(h.id);
    if (!e.lines.includes(h.line)) e.lines.push(h.line);
  }
  const parts = [...byId.values()].map((e) => `${e.name}: linie ${e.lines.join(', ')} (zamiast: ${e.fix})`);
  return `[outgoing-text] Tekst wychodzacy ${file} ma zakazane znaki${hits.length >= MAX_HITS ? ` (pierwsze ${MAX_HITS})` : ''}: `
    + parts.join('; ') + '. Popraw teraz, zanim tekst trafi do uzytkownika (observe, ADR-0017).';
}

/** Full check of one saved file: null (not outgoing / unreadable handled by caller) or { event, reason, message }. */
function evaluate(file, cfg = load(), home = os.homedir()) {
  if (!isOutgoingFile(file, cfg, home)) return null;
  const hits = scan(fs.readFileSync(file, 'utf8'), cfg);
  if (!hits.length) return { event: 'ran', reason: 'outgoing text: no banned characters', message: null };
  const ids = [...new Set(hits.map((h) => h.id))].join('+');
  return { event: 'would_block', reason: `outgoing text: ${hits.length} banned (${ids})`, message: describe(file, hits) };
}

/** Why the tool gave no JSON: spawn error (ENOENT = no python3, ENOBUFS = output over the buffer, ETIMEDOUT),
 *  signal, or exit code. One word each, so gates.jsonl tells a missing interpreter from a timeout (ops r6). */
function toolFailure(r) {
  if (r.error && r.error.code) return r.error.code === 'ETIMEDOUT' ? 'timeout' : `spawn ${r.error.code}`;
  if (r.signal) return `signal ${r.signal}`;
  return r.status === null || r.status === undefined ? 'no exit code' : `exit ${r.status}`;
}

/**
 * Links of one saved outgoing text through bin/link-check.py (film gap 3, ADR-0018). OBSERVE: never blocks.
 * null = not an outgoing file, switched off in pg/outgoing-text.json (link_check.enabled) or no http link in the text.
 * Cost: one run capped by link_check.budget_s (default 6 s); answers are cached 24 h by the tool, so the next save of
 * the same text is fast. Log reason carries counts only; the URLs go to the agent's message, never to the log.
 */
function checkLinks(file, cfg = load(), home = os.homedir(), run = spawnSync) {
  const lc = cfg.link_check || {};
  if (!lc.enabled || !isOutgoingFile(file, cfg, home)) return null;
  if (!/https?:\/\//.test(fs.readFileSync(file, 'utf8'))) return null;
  const budget = Number(lc.budget_s) > 0 ? Number(lc.budget_s) : 6;
  // --head-only: a save must not GET a link (one-time confirm / unsubscribe links); a refused HEAD = blocked, no verdict.
  // maxBuffer: one JSON row per link, the 1 MiB default cut ~15k links and the check went silent (security r6).
  const r = run('python3', [LINK_TOOL, file, '--json', '--head-only', '--budget', String(budget), '--timeout', String(Math.min(4, budget))],
    { encoding: 'utf8', timeout: (budget + 4) * 1000, maxBuffer: LINK_MAX_BUFFER });
  let d = null;
  try { d = JSON.parse(r.stdout || ''); } catch (e) { d = null; }
  if (!d || !d.verdict || !Array.isArray(d.results)) {
    return { event: 'skipped', reason: `link-check: blad narzedzia (${toolFailure(r)})`, message: null };
  }
  if (d.verdict === 'unverified') return { event: 'skipped', reason: `link-check: 0 of ${d.checked} links verified`, message: null };
  const bad = d.results.filter((x) => LINK_ERRORS.has(x.status));
  if (!bad.length) return { event: 'ran', reason: `links: ${d.checked} checked, 0 dead, ${d.unverified || 0} not verified`, message: null };
  const shown = bad.slice(0, MAX_LINKS_SHOWN).map((x) => `${x.status} ${x.url}`).join('; ');
  return {
    event: 'would_block',
    reason: `links: ${bad.length} dead of ${d.checked}`,
    message: `[link-check] Tekst wychodzacy ${file} ma ${bad.length} link(i) bez pokrycia${bad.length > MAX_LINKS_SHOWN ? ` (pierwsze ${MAX_LINKS_SHOWN})` : ''}: ${shown}. `
      + 'Sprawdz zrodlo i popraw albo usun link, zanim tekst trafi do uzytkownika (observe, ADR-0018).',
  };
}

module.exports = { load, globRx, isOutgoingFile, scan, describe, evaluate, checkLinks, toolFailure, CONFIG, MAX_HITS };
