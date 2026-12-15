'use strict';
// Text of a human prompt as the classifiers see it: no code blocks, quotes, envelopes (<task-notification> etc.) or pasted
// hook echoes, no diacritics (ASCII regexes: „płatności" did not hit `platnosc`, and `\bci\b` hit „płatno-ści").
// One owner for hooks/prompt-guard.js (rule lines, router, pressure, context) and bin/context-gate-report.js, so the
// report classifies exactly what the hook classified (moved unchanged from prompt-guard.js, 2026-12-14, ADR-0025).

function forClassify(text) {
  return String(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<(task-notification|agent-message|system-reminder|pasted_content|command-output|local-command-stdout)\b[\s\S]*?<\/\1>/gi, ' ')
    .split('\n')
    .filter((line) => !/^\s*>/.test(line) && !/Stop hook feedback|hookSpecificOutput|STOP ZABLOKOWANY|PreToolUse|PostToolUse|\[bash-guard:/.test(line))
    .join('\n')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l').replace(/Ł/g, 'L')
    .trim();
}

module.exports = { forClassify };
