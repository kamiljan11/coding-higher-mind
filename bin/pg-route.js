#!/usr/bin/env node
'use strict';
// pg-route: model + effort for a task, from ONE table (pg/model-routes.json), for every Claude instance (ADR-0027, observe).
// uzytkownik 2026-12-18: models and thinking levels mixed as work goes, never haiku; same logic in every instance.
// Usage:
//   node pg-route.js "<task description>" [--agent <subagent_type>]   -> "<class> <model> <effort>" (+ --json)
//   node pg-route.js --mine [--days N] [--json] [--desc]   -> route telemetry (task descriptions only with --desc) from Claude Code transcripts of every profile
//                                                  (~/.claude*/projects): per Agent call class, model, effort asked,
//                                                  resolved model, tokens, time, tool uses, fix rounds (SendMessage to it)
//   node pg-route.js --eval [--days N] [--json]   -> per route: n, compliance with the table, fix-round rate, median
//                                                  tokens/time + suggestions (never edits the table: observe, ADR-0008)
// Exit: 0 ok, 2 tool error (bad table, unreadable input). 0 tokens: no model is called.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { StringDecoder } = require('string_decoder');

const HOME = os.homedir();
const TABLE = process.env.PG_ROUTES_TABLE || path.join(HOME, '.claude', 'pg', 'model-routes.json');
const EVAL_OUT = process.env.PG_ROUTES_EVAL_OUT || path.join(HOME, '.claude', 'logs', 'model-routes-eval.json');
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// task descriptions come from every profile (a client's too): printed only on --desc (security review of ADR-0027)
const SHOW_DESC = process.argv.includes('--desc');
// thresholds of the suggestions (eval): enough calls, then fix rounds too often -> stronger; almost never -> cheaper
const EVAL_MIN_N = 10;
const FIX_RATE_UP = 0.3;
const FIX_RATE_DOWN = 0.05;
const DOWN_MIN_N = 20;

function loadTable(file = TABLE) {
  const t = JSON.parse(fs.readFileSync(file, 'utf8'));
  const classes = t.classes || {};
  for (const [name, c] of Object.entries(classes)) {
    if (!t.models_allowed.includes(c.model)) throw new Error(`route ${name}: model ${c.model} not in models_allowed`);
    if (!EFFORTS.includes(c.effort) || !t.efforts_allowed.includes(c.effort)) throw new Error(`route ${name}: effort ${c.effort}`);
    if (!Array.isArray(c.match)) throw new Error(`route ${name}: match must be a list`);
  }
  if (!classes[t.default_class]) throw new Error(`default_class ${t.default_class} missing`);
  for (const p of t.precedence || []) if (!classes[p]) throw new Error(`precedence names unknown class ${p}`);
  return t;
}

// Class of a task: the subagent type when the table maps it, else the first class in precedence order whose match
// word occurs in the text (precedence puts the stronger routes first: when unsure, the higher class wins).
// A match word equals a whole word of the task; "stem*" matches words starting with the stem; a phrase matches on word
// boundaries. Substrings misrouted ("author" -> auth -> security/opus, code review r1 of ADR-0027).
// Polish (and other) diacritics folded on both sides: the table writes "platnos*", a task says "płatności" (code r2).
const fold = (x) => String(x || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/\p{M}/gu, '');
function matches(words, text, w) {
  const x = fold(w);
  if (x.endsWith('*')) return words.some((t) => t.startsWith(x.slice(0, -1)));
  if (x.includes(' ')) return ` ${words.join(' ')} `.includes(` ${x.trim()} `);
  return words.includes(x);
}
function classify(t, text, agentType) {
  if (agentType && t.agent_classes && t.agent_classes[agentType]) return t.agent_classes[agentType];
  const words = fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  for (const name of t.precedence) {
    if (t.classes[name].match.some((w) => matches(words, text, w))) return name;
  }
  return t.default_class;
}

function route(t, text, agentType) {
  const cls = classify(t, text, agentType);
  return { class: cls, model: t.classes[cls].model, effort: t.classes[cls].effort };
}

// ---------------------------------------------------------------- telemetry from transcripts (0 tokens)
function transcriptFiles(days) {
  const since = Date.now() - days * 86400e3;
  const out = [];
  for (const prof of fs.readdirSync(HOME).filter((d) => /^\.claude(-[^/]+)?$/.test(d))) {
    const proj = path.join(HOME, prof, 'projects');
    let slugs = [];
    try { slugs = fs.readdirSync(proj); } catch { continue; }
    for (const slug of slugs) {
      let files = [];
      try { files = fs.readdirSync(path.join(proj, slug)); } catch { continue; }
      for (const f of files) {
        if (!f.endsWith('.jsonl')) continue;
        const p = path.join(proj, slug, f);
        try { if (fs.statSync(p).mtimeMs >= since) out.push(p); } catch { /* vanished while listing */ }
      }
    }
  }
  return out;
}

// Streams the file in 4 MiB chunks: transcripts reach 50+ MB and --eval read thousands of them whole (2.9 GB RSS, ops
// review). keep(line) is a cheap substring test before JSON.parse.
function readJsonl(p, keep) {
  const rows = [];
  const fd = fs.openSync(p, 'r');
  const buf = Buffer.alloc(4 << 20);
  let rest = '';
  const dec = new StringDecoder('utf8');   // keeps a multi-byte character cut by the chunk edge for the next chunk
  const take = (line) => {
    if (!line || (keep && !keep(line))) return;
    try { rows.push(JSON.parse(line)); } catch { /* a line cut by a crash: skip it */ }
  };
  try {
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) {
      const lines = (rest + dec.write(buf.subarray(0, n))).split('\n');
      rest = lines.pop();
      lines.forEach(take);
    }
    take(rest + dec.end());
  } finally { fs.closeSync(fd); }
  return rows;
}

// One subagent transcript: tokens (input + cache writes + output; cache reads apart) and wall time
function subagentStats(sessionFile, agentId) {
  const p = path.join(sessionFile.replace(/\.jsonl$/, ''), 'subagents', `agent-${agentId}.jsonl`);
  if (!fs.existsSync(p)) return null;
  const rows = readJsonl(p, (l) => l.includes('"assistant"') || l.includes('"timestamp"'));
  let tokens = 0, cacheRead = 0, toolUses = 0, subModel = null;
  for (const r of rows) {
    const m = r.message || {};
    if (r.type !== 'assistant') continue;
    const u = m.usage || {};
    tokens += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
    cacheRead += u.cache_read_input_tokens || 0;
    subModel = m.model || subModel;
    if (Array.isArray(m.content)) toolUses += m.content.filter((c) => c.type === 'tool_use').length;
  }
  const ts = rows.map((r) => Date.parse(r.timestamp)).filter(Number.isFinite);
  return { tokens, cacheRead, toolUses, sub_model: subModel, seconds: ts.length ? Math.round((Math.max(...ts) - Math.min(...ts)) / 1000) : null };
}

function mine(t, days) {
  mine.unreadable = 0;   // transcripts that could not be read: reported, so a broken read is not "no data" (ops review)
  const calls = [];
  for (const file of transcriptFiles(days)) {
    let rows;
    try { rows = readJsonl(file, (l) => l.includes('"Agent"') || l.includes('SendMessage') || l.includes('"agentId"')); } catch { mine.unreadable++; continue; }
    const byUse = new Map();
    const resumes = new Map();
    for (const r of rows) {
      const m = r.message || {};
      if (r.type === 'assistant' && Array.isArray(m.content)) {
        for (const c of m.content) {
          if (c.type !== 'tool_use') continue;
          if (c.name === 'Agent') {
            const i = c.input || {};
            const want = route(t, `${i.description || ''} ${i.subagent_type || ''}`, i.subagent_type);
            byUse.set(c.id, { ts: r.timestamp, description: SHOW_DESC ? String(i.description || '').slice(0, 80) : undefined,
              agent: i.subagent_type || 'general-purpose', asked_model: i.model || null, asked_effort: i.effort || null,
              ...want, parent_model: m.model || null });
          } else if (c.name === 'SendMessage' && c.input && c.input.to) {
            resumes.set(c.input.to, (resumes.get(c.input.to) || 0) + 1);
          }
        }
      }
      const tur = r.toolUseResult;
      if (tur && typeof tur === 'object' && tur.agentId && Array.isArray(m.content)) {
        const id = (m.content.find((c) => c && c.tool_use_id) || {}).tool_use_id;
        const call = byUse.get(id);
        if (call) { call.agent_id = tur.agentId; call.resolved_model = tur.resolvedModel || null; }
      }
    }
    for (const call of byUse.values()) {
      if (call.agent === 'fork') continue;   // a fork runs on the parent's model by design: not a routing decision
      const st = call.agent_id ? subagentStats(file, call.agent_id) : null;
      calls.push({ ...call, fix_rounds: resumes.get(call.agent_id) || 0, ...(st || {}),
        resolved_model: call.resolved_model || (st && st.sub_model) || null });
    }
  }
  return calls;
}

const family = (id) => (String(id || '').match(/opus|sonnet|haiku|fable/) || [null])[0];
const median = (xs) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

function evaluate(t, calls) {
  const groups = new Map();
  for (const c of calls) {
    const used = family(c.resolved_model || c.asked_model || c.parent_model) || 'unknown';
    const effort = c.asked_effort || 'session';
    const key = `${c.class}|${used}|${effort}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const routes = [];
  for (const [key, cs] of groups) {
    const [cls, model, effort] = key.split('|');
    const want = t.classes[cls];
    routes.push({ class: cls, model, effort, n: cs.length,
      matches_table: model === want.model && effort === want.effort,
      fix_rate: +(cs.filter((c) => c.fix_rounds > 0).length / cs.length).toFixed(2),
      median_tokens: median(cs.map((c) => c.tokens)), median_s: median(cs.map((c) => c.seconds)) });
  }
  const total = calls.length;
  const compliant = calls.filter((c) => family(c.resolved_model || c.asked_model) === c.model && c.asked_effort === c.effort).length;
  const suggestions = [];
  for (const [cls, want] of Object.entries(t.classes)) {
    const mine_ = routes.filter((r) => r.class === cls && r.model === want.model && r.effort === want.effort);
    const n = mine_.reduce((a, r) => a + r.n, 0);
    if (n < EVAL_MIN_N) continue;
    const fix = mine_.reduce((a, r) => a + r.fix_rate * r.n, 0) / n;
    const i = EFFORTS.indexOf(want.effort);
    if (fix > FIX_RATE_UP) {
      suggestions.push(i < EFFORTS.indexOf('high')
        ? { class: cls, change: `effort ${want.effort} -> ${EFFORTS[i + 1]}`, why: `fix rounds in ${Math.round(fix * 100)} % of ${n} calls` }
        : { class: cls, change: want.model === 'sonnet' ? 'model sonnet -> opus' : 'review the task split (opus high still fails)', why: `fix rounds in ${Math.round(fix * 100)} % of ${n} calls` });
    } else if (fix < FIX_RATE_DOWN && n >= DOWN_MIN_N && i > 0) {
      suggestions.push({ class: cls, change: `effort ${want.effort} -> ${EFFORTS[i - 1]}`, why: `fix rounds in ${Math.round(fix * 100)} % of ${n} calls` });
    }
  }
  const haiku = calls.filter((c) => family(c.resolved_model || c.asked_model) === 'haiku').length;
  return { calls: total, compliance: total ? +(compliant / total).toFixed(2) : null, haiku_calls: haiku,
    no_effort_given: calls.filter((c) => !c.asked_effort).length, routes, suggestions };
}

function main(argv) {
  const json = argv.includes('--json');
  const di = argv.indexOf('--days');
  const days = di >= 0 ? Number(argv[di + 1]) : 7;
  const ai = argv.indexOf('--agent');
  const agentType = ai >= 0 ? argv[ai + 1] : null;
  let t;
  try { t = loadTable(); } catch (e) { process.stderr.write(`pg-route: table ${TABLE}: ${e.message}\n`); return 2; }
  if (argv.includes('--mine') || argv.includes('--eval')) {
    if (!Number.isFinite(days) || days <= 0) { process.stderr.write('pg-route: --days must be a positive number\n'); return 2; }
    const calls = mine(t, days);
    if (argv.includes('--mine')) {
      process.stdout.write(json ? JSON.stringify(calls, null, 1) + '\n'
        : calls.map((c) => `${c.ts} ${c.class} want=${c.model}/${c.effort} got=${family(c.resolved_model) || '?'}/${c.asked_effort || '-'} fix=${c.fix_rounds} tok=${c.tokens ?? '?'}${c.description ? ' ' + c.description : ''}`).join('\n') + '\n');
      return 0;
    }
    const ev = { at: new Date().toISOString(), days, unreadable_transcripts: mine.unreadable, ...evaluate(t, calls) };
    try { fs.writeFileSync(EVAL_OUT, JSON.stringify(ev, null, 1) + '\n'); } catch (e) {
      process.stderr.write(`pg-route: cannot write ${EVAL_OUT}: ${e.message}\n`);   // a stale file must not pass for this run
      return 2;
    }
    if (!ev.calls && mine.unreadable) { process.stderr.write(`pg-route: 0 Agent calls and ${mine.unreadable} unreadable transcripts\n`); return 2; }
    if (!ev.calls) process.stderr.write(`pg-route: no Agent call found in ${days} d of transcripts (check ~/.claude*/projects)\n`);
    if (json) { process.stdout.write(JSON.stringify(ev, null, 1) + '\n'); return 0; }
    process.stdout.write(`pg-route eval (${days} d): ${ev.calls} Agent calls, table followed in ${ev.compliance === null ? '-' : Math.round(ev.compliance * 100) + ' %'}, haiku ${ev.haiku_calls}, without effort ${ev.no_effort_given}\n`);
    for (const r of ev.routes.sort((a, b) => b.n - a.n)) {
      process.stdout.write(`  ${r.class.padEnd(13)} ${r.model.padEnd(7)} ${r.effort.padEnd(8)} n=${String(r.n).padEnd(4)} fix=${r.fix_rate} tok~${r.median_tokens ?? '?'} s~${r.median_s ?? '?'}${r.matches_table ? '' : '  (off-table)'}\n`);
    }
    for (const s of ev.suggestions) process.stdout.write(`  SUGGEST ${s.class}: ${s.change} (${s.why})\n`);
    return 0;
  }
  const text = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--agent' && argv[i - 1] !== '--days').join(' ');
  const r = route(t, text, agentType);
  process.stdout.write(json ? JSON.stringify(r) + '\n' : `${r.class} ${r.model} ${r.effort}\n`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { loadTable, classify, route, evaluate, mine, family, EFFORTS };
