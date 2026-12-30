# Request Log — sprint-5-f6d469

## REQ-001 — 2026-12-30T01:39:14Z — Sprint start

- **Human intent (Chris):** "Start a new sprint. In this sprint we are going to execute 'Sprint 5' as defined in
  the implementation-plan.md After initializing the new sprint, please create an Execution Plan and Trackable
  Prioritized YAML Backlog based off of the plan, the technical-architecture.md and current state of code that
  breaks it down into accomplishable, verifiable tasks."
- **LLM interpretation:** Explicit sprint start (Rule S1) for the Gateway relay sprint
  (planning/sprint-1-c8ce67/implementation-plan.md section 5). Initialize per AGENTS.md 2.2, then write
  `execution-plan.md` and `backlog.yaml` (AGENTS.md 2.4) and stop at the approval gate. No code before approval.
- **Baseline checks:**
  - `origin/main` exists at 9ee5bf0 (merge of PR #6, sprint-4-903354 including its completion commit). Main
    worktree switched to `main`.
  - Manifests of sprint-1-c8ce67 to sprint-4-903354 are all `complete` (Rule S3 satisfied).
- **Operations:**
  - `git worktree add .worktrees/sprint-5-f6d469 claude/project-thread-pz0hia` (branch at 9ee5bf0).
  - Created `planning/sprint-5-f6d469/sprint-manifest.yaml` (status `planning`) and this log.
- **Verification:** `pwd` = `.worktrees/sprint-5-f6d469`; `git branch --show-current` =
  `claude/project-thread-pz0hia`; `git status --short --branch` clean before artifacts were added.
- **Deviations recorded:** branch name (session push restriction); missing `documentation/reference/` templates.

## REQ-002 — 2026-12-30T01:45:00Z — Execution plan and backlog

- **Discovery, current state of code (main 9ee5bf0):**
  - Present: config for `BITBRAT_GATEWAY_URL` (ws/wss, path `/ws/v1`, no credentials), `BITBRAT_API_TOKEN`,
    `SC_LINK_GATEWAY_MODE` (`inject`|`frame`), `SC_LINK_MAX_EVENTS_PER_SEC` (10), `SC_LINK_BUFFER_SIZE` (500);
    `src/telemetry/backoff.ts` (1 s to 30 s, x2, +/-20% jitter, no telemetry imports, documented as shared with
    the relay); status counters `relayed`, `droppedByBuffer`, `gatewayErrors` (unused so far); logger redaction
    of `token`/`authorization` paths and secret values; `ws` 8.23.4 and `@types/ws` already pinned; mapped
    events reach `AppDeps.onEvent` in `src/app.ts`.
  - Absent (greenfield this sprint): `src/relay/`, `src/testing/mock-gateway.ts`, a `ws://` non-loopback
    warning (config only warns for a non-loopback telemetry endpoint).
  - `npm ci && npm test` on the worktree: 30 suites, 391 tests, all pass (container Node 22.24.0; CI Node 24).
  - No new dependency is needed.
- **Discovery, external facts checked 2026-12-30:**
  - BitBrat drift check (technical-architecture 7.4): BitBrat `origin/main` is still `ee2c386`; nothing to record.
  - BitBrat `src/apps/api-gateway.ts` at `ee2c386`: upgrade on `/ws/v1` only; `Authorization: Bearer` token;
    a failed resolution writes `HTTP/1.1 401 Unauthorized` and destroys the socket; on connect it sends
    `{type:'connection.ready', payload:{user_id, permissions}, metadata:{timestamp}}`; `heartbeat` frames are
    ignored; any ingress failure is answered with `chat.error` echoing `metadata.id` when the frame had one
    (`error-frame.ts`). The gateway sets no WS ping of its own; `ws` servers answer pings automatically.
  - `ingress.ts` at `ee2c386`: `event.inject.v2` without `event:inject` throws "Permission denied", which reaches
    the client as `chat.error` with the frame id.
- **Output:** `execution-plan.md` (decisions P-1 to P-8 for the human) and `backlog.yaml` (BL-001..BL-016, all
  `todo`, `approval: pending`).
- **State:** sprint `planning`; waiting for Chris's approval of the plan and P-1 to P-8.

## REQ-003 — 2026-12-30T01:50:05Z — Plan approved

- **Human intent (Chris):** "Approved, begin implementation and be sure to keep backlog items up to date as they
  change"
- **LLM interpretation:** approval of `execution-plan.md` and `backlog.yaml` as presented, including P-1 to P-8
  (P-8 assigns the handoff PR to the LLM). Backlog state is updated at every start and completion, in the commit
  that delivers the item.
- **Changes:** every item `approval: approved`; manifest and backlog sprint status `in-progress`; BL-001
  `in-progress` (WIP limit 1).

## REQ-004 — 2026-12-30T01:50Z onward — Implementation

- **Scope:** approved items only, in backlog order, WIP limit 1. Each item's start and completion is written to
  `backlog.yaml` in the commit that delivers it (REQ-003 instruction).
- **Commits so far:** a803c0e BL-001; 6eea2ca BL-002; 9bdd39b BL-003; 1856889 BL-004; 23ee393 BL-005;
  e4c193a BL-006; 8b93867 BL-007 (GatewayRelay class with handshake tests).
- **Commit grouping (deviation, recorded):** BL-008 to BL-011 are tests and small fixes of behaviour that lives in
  one class (`GatewayRelay`) and one pair of test files; splitting the shared test files into four commits would
  have meant partial-hunk staging with no reviewable gain, so they land in one commit whose message lists all four.
- **Fixes found by tests:** the throwing-factory path used `queueMicrotask`, which Jest fake timers intercept; it
  now uses a resolved promise. `MockGateway.start()` takes a port so a test can bring a gateway back on the URL
  the relay already uses.
- **Validation:** `npx jest` for each item's tests, `tsc --noEmit`, `eslint src`; the relay component suite run 5
  times in a row green; component project with `--detectOpenHandles`: 51 tests, no open handle.
- **Later commits:** 6a3b957 BL-012; d1f80f2 BL-013; 2bfa032 BL-014; 2d76051 BL-015.
- **Validation:** `bash scripts/validate.sh` exit 0 locally (40 suites, 534 tests, lines 98.33%, no open handles,
  soak heap +0.26 MB). First attempt failed at the new suite guard (grep of the default reporter found no PASS
  lines); the guard now reads Jest's JSON result, and a negative check with a partial result exits 1.
- **Push:** `git push -u origin claude/project-thread-pz0hia` succeeded at 2d76051; CI validate (push) passed:
  https://github.com/cnavta/sc-link/actions/runs/52659959493

## REQ-005 — 2026-12-30T02:07:56Z — Verification and completion handoff

- **Artifacts:** verification-report.md, retro.md, key-learnings.md, publication.yaml; sprint index regenerated.
- **State:** every backlog item `done` with evidence; manifest and backlog sprint status `ready-for-handoff`.
- **PR (P-8):** the LLM opens one PR to `main` and assigns Chris; merge and the "Sprint complete" declaration are
  Chris's.
- **PR:** https://github.com/cnavta/sc-link/pull/7 opened, assigned to cnavta (review request refused with 422 as expected: Chris authored the PR's account).

## REQ-006 — 2026-12-30T17:08:29Z — Sprint complete

- **Human intent (Chris):** "Sprint complete. Finalize all sprint documentation, compete the sprint, then commit
  and push all changes"
- **LLM interpretation:** the human completion declaration (Rule S2, normal mode). Record it, set the manifest and
  backlog to `complete` with `completionMode: normal`, finalize the verification report and publication record,
  regenerate the sprint index, commit and push to the PR #7 branch. No release action.
- **State at completion:** all 16 backlog items `done` with evidence; CI validate green on 2d76051 and on the PR
  head 21f7908; PR #7 open, mergeable, assigned to Chris. Worktree `.worktrees/sprint-5-f6d469` stays until the
  merge (AGENTS.md 2.9).
