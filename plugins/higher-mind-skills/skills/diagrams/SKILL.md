---
name: diagrams
description: >
  Picks the RIGHT diagram for the question and the reader (catalog: C4 Context / Container / Component / Deployment /
  Dynamic / Landscape, plus sequence, ER, state, process, context map, journey), draws it in Mermaid in the repo, and keeps
  it current. Use proactively whenever a system, flow, integration or data model is designed, discussed, built or changed:
  new project, new integration or container, new table set, a client or client IT asking "how does it work", an agent
  pipeline, an MCP server. Trigger on: "design a system", "architecture", "draw a diagram", "how does X connect to Y",
  "system diagram", "flow diagram", "data model", "map this out", "visualize this", "update the diagram", "C4",
  "narysuj", "diagram", "schemat", "jak to dziala", "pokaz klientowi". Also trigger mid-session when a structure grows
  complex enough that a picture would help. Not for: choosing the architecture itself (architecture-advisor).
---

# Diagrams

Catalog, view contract, templates and freshness rules live in **`~/.claude/pg/diagrams.md`** (versioned PG owner; this
skill is an account plugin outside git and may be replaced by the app). Read it before drawing.

Procedure:
1. Name the question and the reader -> pick the view from the catalog (C1 Context for business, C2 Container for tech/IT,
   Deployment for client IT, sequence for one flow, ER from migrations, state for statuses). Not sure -> C1 + C2.
2. In chat: Mermaid in the answer. In a repo: Mermaid in `docs/ARCHITECTURE.md` (C1 + C2) or `docs/diagrams/<view>.md`,
   with the `<!-- view: ... | confirmed: YYYY-MM-DD -->` marker and the view contract (roles, real external names,
   labelled relations, one level per view).
3. Structural change in this session (deps, deploy config, edge functions, integrations) -> update the view or bump
   `confirmed:`. Check: `node ~/.claude/bin/diagram-check.js --repo .` (observe, never blocks).
4. For people: the same Mermaid inside the doc/artifact, never a re-drawn copy.
