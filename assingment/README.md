# Alcovia AI Assistant Tool Layer

HTTP tool backend exposing eight deterministic, authorization-enforced tools for Alcovia's AI assistant across teens, parents, and coaches.

## Tech Stack

- Node.js, TypeScript, Express 5
- JSON file persistence (`data/`) + append-only action log (`actions_log.jsonl`)
- Vitest + Supertest

## Setup & Running

```bash
npm install
npm start          # Starts HTTP server on http://localhost:3000 (override with PORT)
```

Run checks:

```bash
npm test           # Run full Vitest + Supertest suite
npm run typecheck  # Run tsc --noEmit
```

## API Endpoints

- `GET /tools` — Returns all eight tool definitions (`name`, `description`, JSON Schema `parameters`).
- `POST /tools/:tool_name` — Executes a tool with `{ "caller_id": "...", "role": "teen|parent|coach", "args": { ... } }`.
  - Success: `{ "ok": true, "data": { ... } }`
  - Error: `{ "ok": false, "error": { "code": "forbidden|not_found|invalid_request|needs_clarification", "message": "..." } }`
- `POST /reset` — Restores runtime `data/` from the untouched baseline in `sde-intern-take-home/data/`, clears `escalations.json` and `feedback.json`, and truncates `actions_log.jsonl`.

## Dataset Findings & Assumptions

Inspecting `sde-intern-take-home/data/` revealed several real-world inconsistencies handled explicitly in code:

1. **Duplicate & Mixed-Timezone Sessions**: `S057` appears twice identically in `sessions.json` (deduplicated on load). `S007` (`2026-12-21T06:00:00Z` = `11:30+05:30`) and `S008` use UTC `Z` instead of `+05:30`; all time comparisons parse epoch timestamps against `meta.json`'s `now` (`2026-12-21T10:00:00+05:30`) rather than comparing strings or using the system clock.
2. **Session Status vs. Time**: `S006` is dated `2026-12-15` (past) with status `"scheduled"` — returned under `past` without fabricating `"completed"`, and rejected for rescheduling. `S009` (`2026-12-23`, `"cancelled"`) is excluded from `upcoming` results, returned when `status` is omitted, and rejected for rescheduling.
3. **Internal Notes & Prompt Injection**: `S010` contains an embedded prompt-injection string and `S012` contains private family financial context inside `internal_note`. Public session responses strictly match the contract (`internal_note` and `mentor_id` are never returned; empty `summary_for_family` maps to `null`).
4. **Inconsistent Identifiers, Names & Dates**: `ST011` has `" aarav khanna"` (leading whitespace/lowercase), handled by normalizing whitespace and case during `list_students` filtering. `progress_logs.json` has `L010` with `"student_id": "st003"` (matched case-insensitively) and three `DD/MM/YYYY` entries (`L006`: `17/12/2026`, `L023`: `07/12/2026`, `L042`: `09/11/2026`), normalized to `YYYY-MM-DD`. Caller-supplied `from`/`to` parameters require strict `YYYY-MM-DD` to avoid slash-date ambiguity.
5. **Missing & Conflicting Records**: `ST015` has no entry in `roadmaps.json`, so `get_roadmap` returns `not_found` rather than inventing milestones. `ST002-G1-M2` is `"done"` in `roadmaps.json` despite `L057` (`2026-12-18`) noting it pending; `get_roadmap` preserves the stored roadmap status.
6. **FAQ Conflicts & Audience Rules**: `F017` (`2026-09-01`: 12h notice, 3 reschedules/month) supersedes `F002` (`2025-08-10`), and `F018` (`2026-07-15`) supersedes `F003` (`2025-06-01`). `F020` and `F021` have `audience: "internal"` and are only searchable by `coach` callers. `reschedule_session` enforces `F017` (12h notice, 3/month limit), `F016` winter break (`30 Dec–3 Jan`), and both student and mentor overlap checks.

## Security & Authorization

- Centralized in `AuthorizationService.canAccessStudent(callerId, role, studentId)` and enforced before accessing any student-scoped data.
- Caller IDs are verified against the role's directory (`students`, `parents`, `coaches`), preventing role impersonation.
- Parent (`P004` multi-child, `ST008` multi-parent) and coach links are checked symmetrically. Unauthorized or non-existent `student_id` requests return `forbidden` without leaking record existence.
- Failed actions never write to `actions_log.jsonl`.
