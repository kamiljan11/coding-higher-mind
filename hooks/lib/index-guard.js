'use strict';
// Index-shrink rule (Higher Mind film gap 1, 2026-11-28). OBSERVE (ADR-0008): edit-guard logs would_block, never blocks.
// Incident: 2026-08-24 an archiver rebuilt `Claude Chats/_Index.md` from its own run's items only: 357 -> 16 rows,
// 317 notes lost their only inbound link, and the same run reported "0 orphans" because it measured against the broken
// index (Self-Evolution Log, cycle 29). The prose rule "build indexes from os.listdir, never from a delta" did not stop it.
// Rule (one owner = this file; edit-guard only calls it):
//   index file = basename contains "index", .md, inside the Obsidian vault;
//   shrink   : entries(new) < 90% of entries(on disk)                        -> any index file
//   coverage : entries(new) < 90% of the .md notes in its folder             -> only `_index.md` (folder catalogue); the
//              other *Index*.md are hand-curated hubs (measured 2026-11-28: 17 of 33 sit below 90% coverage by design)
//   conscious exception: first line of the new content `ALLOW_SHRINK=<reason>` (reason goes to the log).
// The only sanctioned way for automations to build a folder catalogue is bin/rebuild-index.py (writes from the listing).
const fs = require('fs');
const path = require('path');

const RATIO = 0.9;
const VAULT_RX = /(^|\/)obsidian\/main\//i; // laptop ~/Obsidian/MAIN (case-insensitive; Windows <backup-drive>:/memory-vault is gone since 2026-10-04)
const ALLOW_RX = /^\uFEFF?ALLOW_SHRINK=([^\r\n]*)/; // first line only

const norm = (p) => String(p || '').replace(/\\/g, '/');
const isIndexFile = (p) => /\.md$/i.test(p) && /index/i.test(path.basename(p)) && VAULT_RX.test(norm(p));
const isFolderCatalogue = (p) => /^_index\.md$/i.test(path.basename(p));

/** Distinct link targets of an index: [[wiki|alias]] / [[wiki#h]] and markdown links to .md files. */
function entries(text) {
  const out = new Set();
  // Classes exclude [ ] ( and newline: each match attempt stops at the next link start, so a pathological file stays
  // linear instead of rescanning to the end per '[[' (security review r2: 200 KB of '[' took 27 s > hook timeout 15 s).
  // Target normalised like bin/rebuild-index.py norm(): [[dir/X.md]], [[X\\|alias]] and [[X]] are one entry.
  const key = (t) => path.basename(t.trim().replace(/\\+$/, '').trim()).replace(/\.md$/i, '').toLowerCase();
  for (const m of String(text || '').matchAll(/\[\[([^\[\]|#\n]+)(?:[#|][^\[\]\n]*)?\]\]/g)) out.add(key(m[1]));
  for (const m of String(text || '').matchAll(/\]\(([^()[\]\s]+\.md)\)/gi)) {
    let t = m[1];
    try { t = decodeURIComponent(t); } catch (e) { /* malformed %-escape: count the raw target */ }
    out.add(key(t));
  }
  return out.size;
}

function folderNotes(file) {
  const dir = path.dirname(file);
  return fs.readdirSync(dir).filter((f) => /\.md$/i.test(f) && path.join(dir, f) !== file && !/^_index/i.test(f)).length;
}

/**
 * Verdict for writing `after` to `file` whose current content is `before` ('' = new file).
 * Returns null when the rule does not apply, else { event, reason, gate: 'INDEX_SHRINK' } with
 * event = ran | would_block | bypass. `notes` (count of .md in folder) is injectable for tests.
 */
function evaluate(file, before, after, notes) {
  if (!isIndexFile(file)) return null;
  const nAfter = entries(after);
  const nBefore = entries(before);
  const catalogue = isFolderCatalogue(file);
  const nNotes = catalogue ? (notes !== undefined ? notes : folderNotes(file)) : 0;
  const problems = [];
  if (nBefore > 0 && nAfter < RATIO * nBefore) problems.push(`entries ${nBefore} -> ${nAfter} (drop > ${Math.round((1 - RATIO) * 100)}%)`);
  if (catalogue && nNotes > 0 && nAfter < RATIO * nNotes) problems.push(`entries ${nAfter} < 90% of ${nNotes} notes in folder`);
  if (!problems.length) return { event: 'ran', reason: `index ok: ${nAfter} entries${catalogue ? ` / ${nNotes} notes` : ''}`, gate: 'INDEX_SHRINK' };
  const allow = String(after || '').slice(0, 400).match(ALLOW_RX);
  if (allow && allow[1].trim()) return { event: 'bypass', reason: `ALLOW_SHRINK: ${allow[1].trim().slice(0, 120)} (${problems.join('; ')})`, gate: 'INDEX_SHRINK' };
  return { event: 'would_block', reason: `index shrink: ${problems.join('; ')}`, gate: 'INDEX_SHRINK' };
}

module.exports = { evaluate, entries, isIndexFile, isFolderCatalogue, RATIO };
