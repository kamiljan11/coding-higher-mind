#!/usr/bin/env node
'use strict';
// pg-scars: does the scar register (pg/cases.md) still learn from what happens? 0 tokens, read-only, observe (ADR-0028).
// uzytkownik 2026-12-18: "te blizny nam ulepszaja Higher Minda". Measured that day: 610 fixed blocker/major review findings
// in 7 days (all profiles), 483 of their rule_ids absent from cases.md; LESSONS.md grew every day while cases.md stood
// still since 15.12. Writing a scar depended on an agent remembering to. This tool names the candidates instead:
//   1. a rule_id fixed as blocker/major in >= MIN_RUNS review runs (logs/review-outcomes.jsonl) and not in cases.md
//   2. a LESSONS.md row older than LESSON_DAYS without a link: `cases:<RULE-ID>`, `gate:<file>` or `rule:<README section>`
//   3. a cases.md row whose Status is "—" (judgement only) for more than STALE_DAYS: a scar that never became a gate
// Usage: node pg-scars.js [--days N] [--json]    Exit: 0 report (also with candidates: observe), 2 tool error.
// Fed into: session-context (one line for orchestrator sessions) and pg-self-check (a note, never red).
const fs = require('fs');
const os = require('os');
const path = require('path');

const C = process.env.PG_SCARS_ROOT || path.join(os.homedir(), '.claude');
const MIN_RUNS = 2;          // the same rule fixed in two separate review runs = a pattern, not a one-off
const LESSON_DAYS = 3;       // a lesson gets three days to be promoted or linked
const SHOW = 15;             // candidates printed per kind (the JSON has all)

function readLines(p) { return fs.readFileSync(p, 'utf8').split('\n'); }

// a rule_id counts as registered only as a whole id (TEST must not hide behind NO-TEST-NEW-LOGIC; code review r2)
function registered(cases, id) {
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Z0-9_-])${esc}([^A-Z0-9_-]|$)`).test(cases);
}

function recurringUnregistered(days, cases) {
  const since = new Date(Date.now() - days * 86400e3).toISOString();
  const runs = new Map();
  const log = path.join(C, 'logs', 'review-outcomes.jsonl');
  if (!fs.existsSync(log)) return [];   // no review run on this machine yet: no candidates, not a tool error
  for (const line of readLines(log)) {
    if (!line) continue;
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (String(r.ts || '') < since || r.outcome !== 'fixed' || !['blocker', 'major'].includes(r.severity) || !r.rule_id) continue;
    if (registered(cases, r.rule_id)) continue;
    if (!runs.has(r.rule_id)) runs.set(r.rule_id, { runs: new Set(), repos: new Set(), roles: new Set() });
    const e = runs.get(r.rule_id);
    e.runs.add(r.run_key); e.repos.add(r.repo); (r.roles || []).forEach((x) => e.roles.add(x));
  }
  return [...runs].filter(([, e]) => e.runs.size >= MIN_RUNS)
    .map(([id, e]) => ({ rule_id: id, runs: e.runs.size, repos: [...e.repos], roles: [...e.roles] }))
    .sort((a, b) => b.runs - a.runs);
}

// LESSONS rows: "| <n> | failure | rule |" under a heading that carries a date (YYYY-MM-DD); the row's own date wins.
function unlinkedLessons(file) {
  const out = [];
  let headDate = null;
  for (const line of readLines(file)) {
    if (/^#+ /.test(line)) headDate = (line.match(/(\d{4}-\d{2}-\d{2})/) || [])[1] || null;   // a heading without a date resets it
    const row = line.match(/^\|\s*(\d+[a-z]?)\s*\|(.*)\|\s*$/);
    if (!row) continue;
    const date = (row[2].match(/(\d{4}-\d{2}-\d{2})/) || [])[1] || headDate;
    if (!date || /\b(cases|gate|rule):\S/.test(row[2])) continue;   // explicit link only: cases:<ID>, gate:<file>, rule:<README section> (ADR-0028)
    const ageDays = (Date.now() - Date.parse(date)) / 86400e3;
    if (ageDays >= LESSON_DAYS) out.push({ lesson: row[1], date, text: row[2].trim().slice(0, 90) });
  }
  return out;
}

function judgementOnly(cases) {
  return cases.split('\n').filter((l) => /^\|\s*[A-Z][A-Z0-9-]+\s*\|/.test(l) && /\|\s*—[^|]*\|\s*$/.test(l))
    .map((l) => l.split('|')[1].trim());
}

function main(argv) {
  const json = argv.includes('--json');
  const di = argv.indexOf('--days');
  const days = di >= 0 ? Number(argv[di + 1]) : 7;
  if (!Number.isFinite(days) || days <= 0) { process.stderr.write('pg-scars: --days must be a positive number\n'); return 2; }
  let cases, rep;
  try {
    cases = fs.readFileSync(path.join(C, 'pg', 'cases.md'), 'utf8');
    rep = { at: new Date().toISOString(), days,
      recurring_not_in_cases: recurringUnregistered(days, cases),
      lessons_not_promoted: unlinkedLessons(path.join(C, 'pg', 'orchestrator', 'LESSONS.md')),
      cases_judgement_only: judgementOnly(cases) };
  } catch (e) { process.stderr.write(`pg-scars: ${e.message}\n`); return 2; }
  if (json) { process.stdout.write(JSON.stringify(rep, null, 1) + '\n'); return 0; }
  const r = rep.recurring_not_in_cases, l = rep.lessons_not_promoted;
  process.stdout.write(`pg-scars (${days} d): ${r.length} recurring review rules not in cases.md, ${l.length} lessons without a case/gate link, ${rep.cases_judgement_only.length} cases still judgement-only\n`);
  for (const x of r.slice(0, SHOW)) process.stdout.write(`  RULE   ${x.rule_id} (${x.runs} runs; ${x.roles.join(',')}; ${x.repos.slice(0, 3).join(',')})\n`);
  for (const x of l.slice(0, SHOW)) process.stdout.write(`  LESSON #${x.lesson} ${x.date} ${x.text}\n`);
  process.stdout.write('  -> per candidate: a row in pg/cases.md (rule_id, pattern, count, detection, status) or `cases:<ID>` / `gate:<file>` in the lesson row\n');
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { recurringUnregistered, unlinkedLessons, judgementOnly, registered };
