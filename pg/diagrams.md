# Diagramy architektury — katalog widokow, kontrakt, swiezosc (wlasciciel tematu)

Wlasciciel: ten plik (wersjonowany w PG). Skill `diagrams` (plugin konta Cowork, poza gitem) i szablon `templates/repo/docs/ARCHITECTURE.md` tylko tu odsylaja. Narzedzie: `bin/diagram-check.js`. Decyzja: `pg/adr/0015-widoki-architektury-c4-observe.md`.

A diagram answers ONE question for ONE reader. Pick the view from the catalog below by the question, not by habit.
Source of truth = Mermaid text in the repo (diffable, reviewed in PR, rendered by GitHub, Obsidian and Claude chat).
No external modelling tool needed: the "model" is the set of element names shared across views (rule M below).

## 1. Catalog — which diagram for which question

| # | View | Question it answers | Reader | Mermaid | Lives in | Update when |
|---|---|---|---|---|---|---|
| C1 | **System Context** | Who uses the system and which outside systems does it talk to? | client, business, non-tech, new dev (first 5 min) | `C4Context` | `docs/ARCHITECTURE.md` | new actor/role, new or removed integration (ONLY then) |
| C2 | **Container** | What runs where (SPA, API, edge fn, DB, queue, worker), how they talk (sync/async, protocol)? | tech lead, client IT, DevOps, QA | `C4Container` | `docs/ARCHITECTURE.md` | new deployable unit, data store, queue, protocol change, new integration endpoint |
| C3 | Component | What is inside ONE container and what may depend on what? | devs of that container | `C4Component` | `docs/diagrams/<container>.md` | only for a container too complex for the module table; PG already covers C3 via the module table + `module-boundaries` JSON in `ARCHITECTURE.md` |
| C4 | Code | Classes/functions | — | — | — | do NOT draw; code + TSDoc on public exports (`pg/paradigm.md`) |
| L | System Landscape | Which of our systems exist and how do they connect (fleet / client's whole IT)? | owner, client CTO | `C4Context` + `Enterprise_Boundary` | client doc / vault | new system in the landscape |
| D | Deployment | Where does each container run (Vercel, Supabase region, client VM), which environments, network boundaries? | client IT, ops, PRR | `C4Deployment` (or `architecture` for icons) | `docs/diagrams/deployment.md` or `docs/RUNBOOK.md` | new environment, host, region, network rule |
| Y | Dynamic / Sequence | What happens step by step in ONE scenario (payment, webhook, login, sync), incl. retries/timeouts? | devs, reviewers, client IT for integrations | `sequenceDiagram` (more readable than `C4Dynamic`) | `docs/diagrams/<flow>.md`, link from ADR | flow, order of calls, retry/timeout policy changes |
| E | Entity-Relationship | Which data exists and how is it related? | devs, DBA, data-reviewer | `erDiagram` — generated from migrations, never from memory | `docs/diagrams/data-model.md` | migration that adds/removes table or FK |
| S | State | Which states can an entity be in and which transitions are allowed? | devs, client (order/invoice status) | `stateDiagram-v2` | next to Invariants in `ARCHITECTURE.md` or `docs/diagrams/` | status/enum or transition rule changes |
| P | Business process | Who does what, in which order, with which decisions (swimlanes)? | client, ops staff, discovery | `flowchart` with `subgraph` per role | client doc, `docs/diagrams/` | process changes agreed with client |
| X | Context map (DDD) | Which bounded contexts exist and who depends on whom (upstream/downstream, ACL)? | architect, before splitting modules/services | `flowchart LR` with labelled edges | ADR / `docs/architecture/` | new context, split, integration pattern change |
| J | User journey | What does a user go through and where does it hurt? | product, UX, client | `journey` | product docs | journey redesign |

Workshop techniques (Event Storming, RISK Storming) are not diagrams: they produce INPUT that ends up in C1/C2/Y/S/P.

**Minimum per repo — EVERY new repo, drawn BEFORE the first line of code** (uzytkownik 2026-11-22: "mysl jak prawdziwy architekt
software to przeciez czlowiek by musial sobie narysowac zanim zacznie budowac"): C1 + C2 in `docs/ARCHITECTURE.md`,
`state: target`. Proportional to tier: T0/T1 (landing, small tool) = minimal C1 + C2 (a few nodes, e.g. visitor -> site ->
form/mail provider); full catalog only when a view's question is actually asked (YAGNI). One-off explanation in chat =
Mermaid in the answer, no file.

## 2. View contract (every saved diagram)

1. First line above the block: `<!-- view: c1-context | scope: <system> | state: current|target | confirmed: YYYY-MM-DD -->`.
   `state: target` = planned, never mixed with current in one view.
2. Title in the diagram (`title` line) = type + scope.
3. People are ROLES (Mechanic, Customer, Client IT), not names.
4. External systems by real name (payment-gateway, Twilio, Resend, KSeF) — never one blob "External API".
5. Every relation labelled: verb + what + protocol/tech on C2 (`Rel(spa, api, "reads orders", "HTTPS/JSON")`); async marked.
6. One level per view. C1 shows no technology and no tables; C2 shows technology only when decided (ADR in progress = leave empty).
7. Draw selectively: a store only where it differs from the shared default (C2), only the containers the reader needs.
8. Too big for one readable picture -> split by scenario/process, not by shrinking the font.

**Rule M (model without a tool):** an element keeps the SAME alias and label in every view (C1 `System(app, ...)` becomes the
`System_Boundary(app, ...)` in C2). Renaming = `grep -rn "<old label>" docs/` and fix every view in the same commit. This is
what IcePanel/Structurizr automate; at our size grep + review does it.

## 3. Templates (copy, then replace)

```mermaid
C4Context
  title System Context — <system>
  Person(customer, "Customer", "orders and pays")
  Person(staff, "Staff", "handles orders")
  System(app, "<system>", "what it does in 1 sentence")
  System_Ext(pay, "<payment provider>", "card payments")
  System_Ext(mail, "<mail provider>", "transactional mail")
  Rel(customer, app, "places orders")
  Rel(staff, app, "manages orders")
  Rel(app, pay, "charges card")
  Rel(app, mail, "sends confirmations")
```

```mermaid
C4Container
  title Container — <system>
  Person(customer, "Customer")
  System_Ext(pay, "<payment provider>")
  System_Boundary(app, "<system>") {
    Container(spa, "Web app", "React/Vite", "UI for customers and staff")
    Container(fn, "Edge functions", "Deno/Supabase", "webhooks, server-side calls")
    ContainerDb(db, "Database", "Postgres/Supabase + RLS", "orders, customers")
  }
  Rel(customer, spa, "uses", "HTTPS")
  Rel(spa, db, "reads/writes", "supabase-js, RLS")
  Rel(spa, fn, "invokes", "HTTPS")
  Rel(fn, pay, "creates payment", "HTTPS/REST")
  Rel(pay, fn, "payment webhook", "HTTPS, async")
```

**Fallback when a renderer does not draw C4** (GitHub/Obsidian bundle their own Mermaid version; check once with a
```` ```mermaid ```` block containing `info`, or the Preview tab of a GitHub comment — preview publishes nothing): the same
view as `flowchart` with the level in the title and roles/systems as labelled nodes, marker stays `view: c1-context`:

```mermaid
flowchart LR
  %% C1 System Context — <system> (fallback without C4 syntax)
  customer(["Customer (role)"]) -->|places orders| app["<system>"]
  app -->|charges card, HTTPS| pay[["<payment provider> (external)"]]
```

Sequence / ER / state: plain Mermaid (`sequenceDiagram`, `erDiagram`, `stateDiagram-v2`). Syntax reference: Mermaid docs
`docs/syntax/c4.md` (C4 is a stable diagram type in current Mermaid; older renderers may lag — check the render once on
GitHub/Obsidian before handing a doc to a client).

## 4. When to draw / update (built into the work, not on request)

| Moment | View |
|---|---|
| New repo / Day 0 (`pg/design.md`) | C1 + C2 (state: target), confirmed when first deploy matches |
| Design T2+ (new module, table set, provider, integration) | delta of C2 in the design; Y for a new integration flow; E for new tables |
| ADR with a new container/integration | ADR links the updated C1/C2 |
| Client / client IT asks "how does it work" | C1 for business, C2 + D for IT |
| PRR / handoff | C1 + C2 + D current, `confirmed:` dated |
| Structural change merged (deps, functions, integrations, deploy config) | update the view, bump `confirmed:` |

"Confirmed" without a change is allowed: you checked the view against the code and bump the date — that is the
evidence the view is current.

## 5. Freshness check (observe)

`node ~/.claude/bin/diagram-check.js --repo .` lists every Mermaid view in `docs/`, its type, and how many STRUCTURAL commits
(package.json, deploy config, `supabase/functions`, `src/integrations`, docker/compose) landed after the view was last
touched. `arch-check --brief` prints the short `[ARCH-DIAGRAM]` line at session start. No block (observe; PG blocks only after
an incident).

## 6. Showing it to people

- Repo docs: GitHub and Obsidian render Mermaid in place.
- Chat: Mermaid in the answer.
- Client document / meeting: the same Mermaid inside the HTML/PDF deliverable (doc or artifact) — never a re-drawn copy
  that will drift. A PNG/SVG export is a snapshot: note the `confirmed:` date on it.
- Optional PNG with provider icons: Python `diagrams` package + graphviz (not installed on the laptop by default; install
  only after the security check in CLAUDE.md, and keep the Mermaid source as the truth).

## Powiazania

- **architecture-advisor** decides the architecture; this skill draws it (SELECT/AUDIT/EVOLVE deliverables use C1/C2).
- **pg-council / ADR**: ADR links the view it changes.
- **client discovery / offer skills, client-requirements**: C1 for the client, C2 + D for client IT.
- **mcp-builder, lovable-build**: C2 of the tool/service connections.
