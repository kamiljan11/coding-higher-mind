// Testy task-card-check (observe 2026-12-05). Uruchom: node test_task_card_check.js (0 sieci; fixture w os.tmpdir(), kasowany).
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseSteps, check } = require(path.join(__dirname, 'task-card-check.js'));

let failures = 0;
const ok = (name, cond, detail) => { if (cond) console.log('ok  ', name); else { failures++; console.log('FAIL', name, detail || ''); } };
const rules = (step) => step.findings.map((f) => f.rule);

const FULL = [
  '**1.1 Sprawdz wersje Node** Po co: instalator wymaga Node 24. Gotowe gdy: wersja >= 24.',
  'Kontrola: `node --version` = v24.x; nizsza = FAIL. Stop: wersja < 24. Powrót: nic do cofniecia.',
].join('\n');

// 1. kompletna karta, krok bez klasy ryzyka -> 0 findings
{
  const r = check(FULL);
  ok('kompletna karta: 1 krok, 0 brakow', r.steps.length === 1 && r.steps[0].findings.length === 0, JSON.stringify(r.steps));
}
// 2. brak pol -> lista brakow po nazwie
{
  const r = check('**2.1 Cos** Stop: x. Powrót: y.');
  const f = r.steps[0].findings.find((x) => x.rule === 'CARD-FIELD-MISSING');
  ok('brak pol: po_co, gotowe, kontrola wymienione', f && /po_co, gotowe, kontrola/.test(f.detail), JSON.stringify(f));
}
// 3. krok ryzykowny bez powrotu i bez znacznika -> NO-RETURN-NOT-MARKED; ze znacznikiem -> brak
{
  const base = 'Po co: wejscie na produkcje. Gotowe gdy: 443 odpowiada. Kontrola: `nmap -p443 host` = open. Stop: brak odpowiedzi.';
  const a = check(`**7.7 Otwarcie na internet** ${base} Powrót: —`);
  ok('ryzyko siec, powrot „—” -> NO-RETURN-NOT-MARKED', rules(a.steps[0]).includes('NO-RETURN-NOT-MARKED'), JSON.stringify(a.steps[0]));
  const b = check(`**7.7 Otwarcie na internet** BEZ POWROTU. ${base} Powrót: —`);
  ok('ze znacznikiem BEZ POWROTU -> brak NO-RETURN', !rules(b.steps[0]).includes('NO-RETURN-NOT-MARKED'), JSON.stringify(b.steps[0]));
  const c = check(`**7.7 Otwarcie na internet** ${base} Powrót: \`systemctl stop nginx\`.`);
  const d = check(`**7.7 Otwarcie na internet** ${base} Powrót: nic do cofnięcia.`);
  ok('powrot „nic do cofniecia” przy ryzyku -> NO-RETURN-NOT-MARKED', rules(d.steps[0]).includes('NO-RETURN-NOT-MARKED'), JSON.stringify(d.steps[0]));
  ok('konkretny powrot -> brak NO-RETURN', !rules(c.steps[0]).includes('NO-RETURN-NOT-MARKED'), JSON.stringify(c.steps[0]));
}
// 4. krok ryzykowny bez komendy -> RISKY-STEP-NO-COMMAND
{
  const r = check('**2.2 Zmiana sshd** Po co: bez hasel. Gotowe gdy: klucz dziala. Kontrola: logowanie dziala. Stop: x. Powrót: timer.');
  ok('ryzyko dostep bez komendy -> RISKY-STEP-NO-COMMAND', rules(r.steps[0]).includes('RISKY-STEP-NO-COMMAND'), JSON.stringify(r.steps[0]));
}
// 5. parser: naglowek Krok z podkrokami = kontener; naglowek Krok bez podkrokow = krok; `## 1. Zrodla` = sekcja, nie krok;
//    numerowany akapit w bloku kodu nie jest krokiem
{
  const text = [
    '## 1. Zrodla', 'tekst',
    '### Krok 0. Wejscie', '**0.1 A** Stop: x.', '**0.2 B** Stop: y.',
    '### Krok 4. Sprawdzenia', 'lista bez podkrokow. Stop: x.',
    '```', '**9.9 W kodzie** nie krok', '```',
  ].join('\n');
  const ids = parseSteps(text).map((s) => s.id);
  ok('parser: 0.1, 0.2, 4 (kontener i sekcja pominiete, kod pominiety)', JSON.stringify(ids) === '["0.1","0.2","4"]', JSON.stringify(ids));
  const s01 = parseSteps(text)[0];
  ok('parser: cialo 0.1 konczy sie przed 0.2', !/\*\*0\.2/.test(s01.body), s01.body);
}
// 6. --progress: zrobiony bez dowodu, zrobiony z dowodem, zmiana kolejnosci, pominiety z powodem
{
  const card = 'Po co: a. Gotowe gdy: b. Kontrola: `x` = 0. Stop: c. Powrót: d.';
  const text = [
    `**1.1 Pierwszy** ${card}`,
    `[x] **1.2 Drugi** ${card} Dowód: 2026-12-05 \`node t.js\` exit 0.`,
    `**1.3 Trzeci** Status: ZROBIONE ${card}`,
  ].join('\n');
  const p = check(text, { progress: true }).progress;
  const byId = (id) => p.filter((f) => f.id === id).map((f) => f.rule);
  ok('progress: 1.2 z dowodem, ale przed niezrobionym 1.1 -> ORDER-SKIP', JSON.stringify(byId('1.2')) === '["ORDER-SKIP"]', JSON.stringify(p));
  ok('progress: 1.3 bez dowodu -> DONE-WITHOUT-EVIDENCE + ORDER-SKIP', byId('1.3').includes('DONE-WITHOUT-EVIDENCE') && byId('1.3').includes('ORDER-SKIP'), JSON.stringify(p));
  const skipped = check(text.replace('**1.1 Pierwszy**', '**1.1 Pierwszy** Pominięty: IT zrobilo to samo.'), { progress: true }).progress;
  ok('progress: pominiety z powodem nie jest dziura w kolejnosci', !skipped.some((f) => f.id === '1.2'), JSON.stringify(skipped));
  ok('bez --progress: 0 sygnalow w trakcie', check(text).progress.length === 0);
}
// 7. CLI: exit 0 / 1 / 2 (brak pliku, 0 krokow)
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-card-'));
  try {
    const cli = (...a) => spawnSync('node', [path.join(__dirname, 'task-card-check.js'), ...a], { encoding: 'utf8' });
    fs.writeFileSync(path.join(dir, 'ok.md'), FULL);
    fs.writeFileSync(path.join(dir, 'bad.md'), '**1.1 X** Stop: y.');
    fs.writeFileSync(path.join(dir, 'empty.md'), '# Plan\nbez krokow\n');
    ok('cli: kompletna karta = exit 0', cli(path.join(dir, 'ok.md')).status === 0);
    const bad = cli(path.join(dir, 'bad.md'));
    ok('cli: braki = exit 1 i linia z regula', bad.status === 1 && /CARD-FIELD-MISSING/.test(bad.stdout), bad.stdout);
    const e = cli(path.join(dir, 'empty.md'));
    ok('cli: 0 krokow = exit 2 z powodem', e.status === 2 && /0 krokow/.test(e.stderr), e.stderr);
    ok('cli: brak pliku = exit 2', cli(path.join(dir, 'nie-ma.md')).status === 2);
    ok('cli: bez argumentu = exit 2', cli().status === 2);
    const j = JSON.parse(cli(path.join(dir, 'bad.md'), '--json').stdout);
    ok('cli --json: liczby i brak tresci krokow', j.steps === 1 && j.incomplete === 1 && !('body' in j.details[0]), JSON.stringify(j));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// 8. Regresje z pg-review 2026-12-05 (RUN ~/.cache/pg-review-20261205-0315-hm-tc)
{
  const card = 'Po co: a. Gotowe gdy: b. Kontrola: `nmap -p 443 x` = open. Stop: c.';
  // code-1 ReDoS: dluga seria spacji po etykiecie bez dwukropka
  const t0 = Date.now();
  check(`**1.1 A** Stop${' '.repeat(100000)}x\nPowrót${' '.repeat(100000)}y\nDowód${' '.repeat(100000)}z`, { progress: true });
  ok('code-1: 300k spacji po etykietach < 1 s', Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
  // code-2: wartosc pola w nastepnej linii
  const ml = check(`**1.1 Otwarcie portu na internet** ${card}\n**Powrót:**\n- \`ufw delete allow 443\`\n`);
  ok('code-2: Powrót w nastepnej linii = konkretny powrot', !rules(ml.steps[0]).includes('NO-RETURN-NOT-MARKED'), JSON.stringify(ml.steps[0].findings));
  const mlp = check(`[x] **1.1 A** ${card} Powrót: d.\n**Dowód:**\n2026-12-05 \`node t.js\` exit 0\n`, { progress: true }).progress;
  ok('code-2: Dowód w nastepnej linii jest czytany', mlp.length === 0, JSON.stringify(mlp));
  // code-3: Status: Done (wielkosc liter)
  const dc = check(`**1.1 A** ${card} Powrót: d.\nStatus: Done\nDowód: 2026-12-05 \`node t.js\`\n**1.2 B** ${card} Powrót: d.\nStatus: ZROBIONE\nDowód: 2026-12-05 \`node t.js\`\n`, { progress: true }).progress;
  ok('code-3: Status: Done = zrobiony (brak falszywego ORDER-SKIP)', !dc.some((f) => f.rule === 'ORDER-SKIP'), JSON.stringify(dc));
  // code-4 / ops-3: „brak potrzeby, …” = tresc; „tylko poprawki do przodu” = brak powrotu
  const bp = check(`**1.1 Rekord DNS** ${card} Powrót: brak potrzeby, rekord mozna zmienic \`dig x\`.`);
  ok('code-4: „brak potrzeby, …” to nie brak powrotu', !rules(bp.steps[0]).includes('NO-RETURN-NOT-MARKED'), JSON.stringify(bp.steps[0].findings));
  const fw = check(`**5.1 Import danych** ${card} Powrót: tylko poprawki do przodu.`);
  ok('ops-3: „tylko poprawki do przodu” przy ryzyku -> NO-RETURN-NOT-MARKED', rules(fw.steps[0]).includes('NO-RETURN-NOT-MARKED'), JSON.stringify(fw.steps[0].findings));
  // code-5: etykieta w srodku zdania malymi literami nie jest polem
  const mid = check('**1.3 Zwykly** Opis, ostateczny cel: jest; kryterium: x. Weryfikacja: y. stop: z. Powrót: nic.');
  const miss = (mid.steps[0].findings.find((f) => f.rule === 'CARD-FIELD-MISSING') || {}).detail || '';
  ok('code-5: „ostateczny cel:”, „kryterium:”, „stop:” w prozie = brak pol', /po_co/.test(miss) && /gotowe/.test(miss) && /stop/.test(miss), miss);
  // ops-2: Dowód bez komendy w samym polu (backtick tylko w Kontroli) = brak dowodu
  const weak = check(`**1.1 A** ${card} Powrót: d.\nStatus: ZROBIONE\nDowód: 2026-12-05 wyglada ok\n`, { progress: true }).progress;
  ok('ops-2: Dowód z data bez komendy -> DONE-WITHOUT-EVIDENCE', weak.some((f) => f.rule === 'DONE-WITHOUT-EVIDENCE'), JSON.stringify(weak));
  // ops-1: czesciowe parsowanie
  const pp = check(`**1.1 A** ${card} Powrót: d.\n\n1. otwarcie portu 22\n2. otwarcie portu 23\n- [ ] restart\n`);
  ok('ops-1: lista numerowana/checkbox poza krokami = unrecognized', JSON.stringify(pp.unrecognized) === '[3,4,5]', JSON.stringify(pp.unrecognized));
  const inside = check(`**5 Dane** ${card} Powrót: d.\n0. kopia\n1. import\n`);
  ok('ops-1: lista numerowana WEWNATRZ kroku nie jest PARTIAL-PARSE', inside.unrecognized.length === 0, JSON.stringify(inside.unrecognized));
  // ops-3: wysylka maila do klienta = klasa ryzyka
  const mail = check(`**8.1 Zaproszenia** ${card} Wysyłka zaproszeń do klientów. Powrót: —`);
  ok('ops-3: wysylka zaproszen -> klasa wysylka + NO-RETURN', mail.steps[0].risks.includes('wysylka') && rules(mail.steps[0]).includes('NO-RETURN-NOT-MARKED'), JSON.stringify(mail.steps[0]));
  // code-q: blok ~~~ jest ogrodzeniem
  const tf = parseSteps('**1.1 A** x\n~~~\n**9.9 W kodzie** y\n1. nie krok\n~~~\n').map((s) => s.id);
  ok('code-q: ~~~ ogradza kod (bez kroku 9.9)', JSON.stringify(tf) === '["1.1"]', JSON.stringify(tf));
  const tfu = check('**1.1 A** x\n~~~\n1. w kodzie\n~~~\n').unrecognized;
  ok('code-q: lista w bloku ~~~ nie jest PARTIAL-PARSE', tfu.length === 0, JSON.stringify(tfu));
}
// 10. Regresje pg-review r2
{
  const timed = (name, fn) => { const t = Date.now(); fn(); const ms = Date.now() - t; ok(`${name} < 500 ms (${ms} ms)`, ms < 500); };
  timed('code-r2-1: BOLD bez zamkniecia ** na 200k spacji', () => check(`**1 ${' '.repeat(200000)}x`));
  timed('code-r2-2: EMPTY_RETURN na wielolinijkowej wartosci z 100k kropek', () => check(`**1.1 A** Po co: a.\n**Powrót:**\ntylko do przodu${'.'.repeat(100000)}\nx`));
  timed('code-r2: etykieta z dlugim wcieciem i spacjami', () => check(`${('- Po co' + ' '.repeat(5000) + '\n').repeat(50)}**1.1 A** x`));
  const crlf = parseSteps('## Krok 1. Foo\r\nStop: x\r\n').map((s) => s.id);
  ok('code-r2-3: naglowek ## Krok w pliku CRLF', JSON.stringify(crlf) === '["1"]', JSON.stringify(crlf));
  const listCard = check('**1.1 A**\n- Po co: a\n- Gotowe gdy: b\n- Kontrola: `x` ok\n- Stop: c\n- Powrót: d\n').steps[0].findings;
  ok('code-r2-4: pola w punktach listy `- Po co:`', listCard.length === 0, JSON.stringify(listCard));
  const numCard = check('**1.1 A**\n\n1. Po co: a\n2. Gotowe gdy: b\n3. Kontrola: `x` ok\n4. Stop: c\n5. Powrót: d\n');
  ok('code-r2-5: karta jako lista numerowana po pustej linii nalezy do kroku', numCard.steps[0].findings.length === 0 && numCard.unrecognized.length === 0, JSON.stringify(numCard));
  const ind = check('- [x] **1.1 A**\n  Po co: a.\n  Gotowe gdy: b.\n  Kontrola: `ss -tln` ok.\n  Stop: c.\n  Powrót: `ufw delete allow 22`\n  Dowód: `ss -tln` 2026-12-05\n', { progress: true });
  ok('ops-r2-1: pola wciete pod checkboxem (karta i Dowód)', ind.steps[0].findings.length === 0 && ind.progress.length === 0, JSON.stringify(ind));
  const tbl = check('**1.1 A**\n| Po co: a | Gotowe gdy: b | Kontrola: `x` | Stop: c | Powrót: d |\n').steps[0].findings;
  ok('code-r2-4: pola w komorkach tabeli', tbl.length === 0, JSON.stringify(tbl));
  ok('code-r2-6: important / zaporowy to nie klasa ryzyka', check('**1.1 A** important note, koszt zaporowy').steps[0].risks.length === 0);
  ok('code-r2-6: import danych i zapora nadal w klasie', check('**1.1 A** import bazy, zapora sieciowa').steps[0].risks.join() === 'dane,dostep');
  const ver = check('[x] **1.1 A** Po co: a. Gotowe gdy: b. Kontrola: `x`. Stop: c. Powrót: d. Dowód: `apt install x` na Ubuntu 24.04', { progress: true }).progress;
  ok('code-r2-7: numer wersji 24.04 to nie data w Dowód', ver.some((f) => f.rule === 'DONE-WITHOUT-EVIDENCE'), JSON.stringify(ver));
  const pl = check('[x] **1.1 A** Po co: a. Gotowe gdy: b. Kontrola: `x`. Stop: c. Powrót: d. Dowód: `ls -l` 05.12.2026', { progress: true }).progress;
  ok('code-r2-7: DD.MM.RRRR i komenda `ls` = dowod', pl.length === 0, JSON.stringify(pl));
  const dnsStep = (r) => rules(check(`**1.1 T**\nPo co: x. Gotowe gdy: y. Kontrola: \`ls -l\`. Stop: z. Powrót: ${r}\nDNS rekord A \`dig x\`\n`).steps[0]);
  for (const r of ['brak, nie da sie', 'nic nie trzeba cofac', 'nie dotyczy', 'nie da się']) ok(`ops-r2-2: Powrót „${r}” = brak powrotu`, dnsStep(r).includes('NO-RETURN-NOT-MARKED'));
  ok('ops-r2-2: „brak potrzeby, rekord mozna zmienic” = tresc', !dnsStep('brak potrzeby, rekord mozna zmienic').includes('NO-RETURN-NOT-MARKED'));
}
// 11. Regresje pg-review r3
{
  let big = '**1. A**\n\n';
  for (let i = 0; i < 20000; i++) big += `1. item ${i}\n\n`;
  big += '1. Po co: x\n';
  const t = Date.now(); check(big); const ms = Date.now() - t;
  ok(`code-r3-1: ciecie listy liniowe (20k list, ${ms} ms < 1000)`, ms < 1000);
  const tpl = check('**1. K**\n\nPo co:\nGotowe gdy:\nKontrola:\nStop:\nPowrót:\n').steps[0].findings;
  ok('code-r3-2: pusty szablon karty = wszystkie pola brak', tpl.length === 1 && /po_co, gotowe, kontrola, stop, powrot/.test(tpl[0].detail), JSON.stringify(tpl));
  const ph = check('**1. K** Po co: TODO. Gotowe gdy: ?. Kontrola: `x`. Stop: c. Powrót: —').steps[0].findings;
  ok('code-r3-2: TODO / ? = brak; Powrót: — to deklaracja (obecne)', ph.length === 1 && /brak pol: po_co, gotowe$/.test(ph[0].detail), JSON.stringify(ph));
  const ml = check('**1.1 A**\n**Po co:**\nzeby dzialalo\n**Powrót:**\n`git revert`\n').steps[0].findings;
  ok('code-r3-2: wartosc w nastepnej linii nadal liczona', ml.length === 1 && /brak pol: gotowe, kontrola, stop$/.test(ml[0].detail), JSON.stringify(ml));
  let many = '';
  for (let i = 1; i <= 1200; i++) many += `**${i}. K**\n\n`;
  ok('code-r3-4: krok 1000+ rozpoznany', check(many).steps.length === 1200);
  const card = 'Po co: a. Gotowe gdy: b. Kontrola: `x` = 0. Stop: c.';
  const pr = check(`[x] **1.1 A** ${card} Powrót: d. Dowód: 2026-12-05 \`node t.js\`\n**1.2 B** ${card} Powrót: d.`, { progress: true });
  ok('ops-r3-1: wynik podaje liczbe krokow uznanych za zrobione', pr.done === 1, JSON.stringify(pr.done));
}
// 12. Regresje pg-review r4
{
  const blk = check('**1.1 A** Po co: a. Gotowe gdy: b. Stop: c. Powrót: d.\n**Kontrola:**\n\n```\nss -tln\n```\n').steps[0].findings;
  ok('code-r4-1: Kontrola, pusta linia, blok kodu = pole obecne', blk.length === 0, JSON.stringify(blk));
  const far = check('**1.1 A** Po co: a. Gotowe gdy: b. Stop: c. Powrót: d.\nKontrola:\n\n\n\nnie tresc karty\n').steps[0].findings;
  ok('code-r4-1: etykieta i tresc po 3 pustych liniach = brak', far.length === 1 && /kontrola/.test(far[0].detail), JSON.stringify(far));
}
// 9. CLI: PARTIAL-PARSE = exit 1 z linia
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-card-'));
  try {
    const p = path.join(dir, 'partial.md');
    fs.writeFileSync(p, `${FULL}\n\n1. otwarcie portu 22\n`);
    const r = spawnSync('node', [path.join(__dirname, 'task-card-check.js'), p], { encoding: 'utf8' });
    ok('cli: PARTIAL-PARSE = exit 1 i linia z numerem', r.status === 1 && /PARTIAL-PARSE: 1 linii .*linie 4/.test(r.stdout), r.stdout);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

console.log(failures ? `\n${failures} FAIL` : '\nwszystko ok');
process.exitCode = failures ? 1 : 0;
