# Request Log — sprint-1-c8ce67

## REQ-001 — 2026-12-29T17:21:49Z — Sprint start

- **Human intent:** "We are starting a new sprint. The goal of this sprint is to define the scope and basic
  planning documentation for the first version of the project. Please initialize the sprint and wait for the
  first task."
- **LLM interpretation:** Treated as the explicit sprint start (Rule S1). Initialize per AGENTS.md 2.2, then stop
  until the first task arrives. No execution plan or backlog yet.
- **Baseline checks:**
  - `main` exists on origin at 189860e ("Initialize sc-link repository").
  - No `sprint-manifest.yaml` existed under `planning/` (no active sprint; Rule S3 satisfied).
- **Operations:**
  - Main worktree switched to `main` tracking `origin/main`.
  - `git worktree add .worktrees/sprint-1-c8ce67 claude/project-thread-24k7a8` (branch at 189860e).
  - Created `planning/sprint-1-c8ce67/sprint-manifest.yaml` (status `planning`) and this log.
- **Verification:** `pwd` = `.worktrees/sprint-1-c8ce67`; `git branch --show-current` =
  `claude/project-thread-24k7a8`; `git status --short --branch` clean before artifacts were added.
- **Deviations recorded:** branch name differs from `feature/<sprint-id>-<desc>` (session push restriction);
  templates under `documentation/reference/` are missing; no sprint-index tooling.
- **State change:** sprint-1-c8ce67 created with status `planning`. Waiting for the first task.

## REQ-001a — 2026-12-29T17:30:00Z — Push cadence

- **Event:** the environment's stop hook required pushing unpushed commits; a79d466 was pushed to
  `origin/claude/project-thread-24k7a8`.
- **Deviation:** AGENTS.md 2.5.1 defaults to no intermediate pushes. In this environment commits are pushed as
  they are made. Reported to the human.

## REQ-002 — 2026-12-29T17:50:47Z — Task 1: Technical Architecture document

- **Human intent (Chris, as architect role):** write a Technical Architecture document for sc-link's core
  functions: local Node.js app beside Star Citizen; connects to a BitBrat instance at a configurable WebSocket
  URL; translates whitelisted SC telemetry events into BitBrat EnvelopeV2 events and publishes them via the
  api-gateway; event types `external.sc.*`; map SC data into EnvelopeV2 as well as possible and keep the rest in
  the raw event section; POC scope, so the RSI off-device wording is not a concern for a BitBrat instance on a
  local network. The message ended with an empty bullet, so it may be unfinished.
- **LLM interpretation:** "EnvelopeV2" is BitBrat's `InternalEventV2` (`src/types/events.ts`); "raw event
  section" is `externalEvent.rawPayload` (`ExternalEventV1`). Deliverable is a planning document, not code, so
  no execution-plan gate applies to writing it.
- **Research (read-only):** BitBrat at ee2c386 (events.ts, api-gateway ingress/egress, router-engine DLQ);
  Star Citizen SDK sc-5.0.5 (commit 00ce583) cloned read-only for api.proto, types.proto,
  docs/telemetry-service.md, LICENSE.
- **Key finding:** plain gateway frames let the client set only type/payload/id; `event.inject.v2` lets the
  client set most envelope fields but needs `event:inject` and drops `externalEvent`, `qos`, `metadata`.
- **Output:** `planning/sprint-1-c8ce67/technical-architecture.md` (draft). Decisions A1-A4 put to the human.
  architecture.yaml not changed; proposed updates listed in section 8 of the document.
- **Backlog:** BL-001 created and moved to in-progress; stays in-progress until the human reviews the draft.

## REQ-003 — 2026-12-29T17:56:48Z — Decisions A1-A4 accepted

- **Human intent (Chris):** "All recommendations accepted for the open questions. Please update the
  documentation accordingly."
- **Decisions recorded:** A1 event.inject.v2 by default with plain-frame fallback; A2 naming
  `external.sc.<subject>.<verb>.v1`; A3 whitelist = the six native SDK events; A4 raw section = full frame
  minus configured drop fields.
- **Changes:** technical-architecture.md status set to accepted, section 1 rewritten as the decision record,
  section 8 marked applied. architecture.yaml: D1 marked deferred for the LAN POC (REQ-002 direction), D2
  moved to resolved_decisions, D3 naming resolved (router rules still open), new event-mapper component, v1
  whitelist, gateway-relay modes replacing frame_shape, configuration.env expanded, SDK references added.
- **Validation:** architecture.yaml parses as YAML (python yaml.safe_load).
- **Backlog:** BL-001 done (all acceptance criteria met).

## REQ-004 — 2026-12-29T18:08:00Z — Task 2: Implementation Plan

- **Human intent (Chris, as Lead Implementor):** create an Implementation Plan from the technical architecture,
  broken into sprints, each with a bootstrap section giving the high-level information needed to start that
  sprint's planning.
- **LLM interpretation:** a planning document only; sprint numbering continues from this sprint (2 to 6), plus a
  separate BitBrat-side work package for the gateway patch, token and routing rules. Bootstrap sections feed each
  sprint's execution-plan.md and backlog.yaml but do not replace the per-sprint approval gate.
- **Output:** `planning/sprint-1-c8ce67/implementation-plan.md` (draft).
- **Backlog:** BL-002 created and moved to in-progress; stays in-progress until the human reviews.

## REQ-005 — 2026-12-29T18:34:27Z — Player id default

- **Human intent (Chris):** "Yes" to the implementation plan's question on whether the player id should default
  to the configured SC_LINK_PLAYER_ID instead of the in-game name.
- **LLM interpretation:** `identity.external.id` always comes from `SC_LINK_PLAYER_ID`, which becomes a required
  setting; the in-game name is never used as the id. It stays in `identity.external.displayName`,
  `payload.player.name` and the raw frame (A4 keeps the full frame; `SC_LINK_RAW_DROP` can remove it).
- **Changes:** technical-architecture.md §4.2, §4.6 example, §5.4; implementation-plan.md sprint 4 risks;
  architecture.yaml `configuration.env`.

## REQ-006 — 2026-12-29T18:38:48Z — Consistency and completeness review

- **Human intent (Chris):** re-evaluate the technical architecture and implementation plan for consistency and
  completeness, including adequate testing guidance.
- **Method:** cross-read both documents against each other, architecture.yaml and AGENTS.md, and re-checked the
  BitBrat gateway code at ee2c386 (egress.ts, principal.ts).
- **Errors fixed (technical-architecture.md):**
  - `?userId=sc-link:<name>` was wrong: the gateway honours `?userId=` only for `brat-chat:` and
    `brat-dev-mcp:`; the connection id is the token owner's uid. Removed, and egress now explains that replies
    reach sc-link only if SC_LINK_PLAYER_ID equals that uid (v1 ignores replies).
  - `kind` values didn't follow a rule; now the SDK name without prefix, lower case (`actor_dead`).
  - Resend handling relied on BitBrat dedupe; sc-link now drops resent frames locally.
  - `game_absent` vs `no_passphrase` couldn't be told apart in grpc-js (both UNAVAILABLE); merged into
    `waiting_for_game`. Unknown status codes and mid-stream UNAUTHENTICATED now specified.
  - `SC_LINK_EGRESS_*` made concrete (`SC_LINK_EGRESS_DESTINATION`); `traceId` form matches the gateway.
- **Gaps filled:** whitelist file format and typo rejection; per-event error handling; proto3 default handling
  with `defaults: false`; missing `event:inject` → exit 1; single FIFO for buffer and pacing; explicit
  at-most-once delivery across socket drops; observability section (logs, 60 s status line, redaction);
  `SC_TELEMETRY_STALL_MS`; `payload.playerId` in frame mode; new risks (event loss, BitBrat contract drift,
  sc-link licence not chosen).
- **Testing guidance:** technical-architecture §7 rewritten: levels, test doubles in `src/testing/` with
  required capabilities, fixture schema check, required invariant tests, conventions (fake timers, coverage
  thresholds 85%/90%, component test naming, CI workflow, schema snapshot, BitBrat drift check). Every sprint
  bootstrap in implementation-plan.md now has a Tests row; the BitBrat package has one too.
- **Plan fixes:** test support paths moved from `test/` to `src/testing/` (AGENTS.md §6 updated with
  `src/logging/` and `src/testing/`); CI added to sprint 2; sc-link licence question added to sprint 2;
  `dev:mock` scenario specified; manual POC checklist specified.
- **architecture.yaml:** added `SC_TELEMETRY_STALL_MS`.
- **Backlog:** BL-003 created and done.

## REQ-007 — 2026-12-29T18:43:44Z — Project licence

- **Human intent (Chris):** "Use the MIT license" (answers the licence question from REQ-006).
- **Changes:** added `LICENSE` (MIT, copyright 2026 cnavta, the repo owner in architecture.yaml); README licence
  section noting that vendored SDK files under `proto/` stay under the Star Citizen Developer Terms;
  architecture.yaml `project.license`; technical-architecture.md §3 licence row and §10 risk; implementation-plan
  sprint 2 risks row.

## REQ-008 — 2026-12-29T18:45:29Z — Sprint complete

- **Human intent (Chris):** "Sprint complete. Please finalize any open sprint artifacts, complete the sprint,
  then commit and push any remaining changes."
- **Actions:** added `validate_deliverable.sh` (structure checks for a documentation-only sprint) and ran it:
  passed. Wrote `verification-report.md`, `retro.md`, `key-learnings.md`, `publication.yaml`. BL-002 marked
  done; implementation-plan.md marked accepted. Manifest status `complete`, `completionMode: normal`.
- **Publication:** branch `claude/project-thread-24k7a8`, pushed. No pull request requested (pr.status
  `not-planned`). No release.
- **Worktree:** `.worktrees/sprint-1-c8ce67` kept; per AGENTS.md §2.9 it is removed after a merge, and no merge
  has happened.

## REQ-009 — 2026-12-29T18:50:09Z — Post-merge update and sprint reindex

- **Human intent (Chris):** sprint 1 was merged to main; pull, update local, and reindex the sprints.
- **Facts:** PR https://github.com/cnavta/sc-link/pull/1 merged by the human at 2026-12-29T18:49:18Z, merge
  commit bce1ab1.
- **Actions:** local `main` fast-forwarded to bce1ab1. Worktree `.worktrees/sprint-1-c8ce67` removed with
  `git worktree remove` (it was clean; AGENTS.md §2.9 cleanup after merge). Branch
  `claude/project-thread-24k7a8` restarted from `origin/main`. Manifest gained `startedAt`, `completedAt` and
  the PR link; `publication.yaml` records the human-owned PR. Added `scripts/regenerate-sprint-index.py`
  (no sprint-index tooling existed) and generated `planning/sprint-index.yaml`.
- **Note:** the sprint directory stays at `planning/sprint-1-c8ce67/`; the merge did not move it to
  `planning/active/` as AGENTS.md §2.2.1 describes, and nothing in the repo does that move.
