# Request Log — sprint-3-88b7f0

## REQ-001 — 2026-12-29T20:43:30Z — Sprint start

- **Human intent (Chris):** "Start a new sprint. In this sprint we are going to execute 'Sprint 3' as defined in
  the implementation-plan.md. After initializing the new sprint, please create an Execution Plan and Trackable
  Prioritized YAML Backlog based off of the plan, the technical-architecture.md and current state of code that
  breaks it down into accomplishable, verifiable tasks."
- **LLM interpretation:** Explicit sprint start (Rule S1) for the Telemetry client sprint
  (planning/sprint-1-c8ce67/implementation-plan.md section 3). Initialize per AGENTS.md 2.2, then write
  `execution-plan.md` and `backlog.yaml` (AGENTS.md 2.4) and stop at the approval gate. No code before approval.
- **Baseline checks:**
  - `origin/main` exists at b2516fe (merge of PR #4, sprint-2-c04742 completion records). Main worktree switched
    to `main`.
  - `planning/sprint-1-c8ce67` and `planning/sprint-2-c04742` manifests are both `complete`; the sprint index on
    main lists both as complete (Rule S3 satisfied).
- **Operations:**
  - `git worktree add .worktrees/sprint-3-88b7f0 claude/project-thread-cx6kaf` (branch at b2516fe). A first
    attempt produced a malformed id (`sprint-3-`, no hash tool); it was renamed with `git worktree move` before
    any file was written.
  - Created `planning/sprint-3-88b7f0/sprint-manifest.yaml` (status `planning`) and this log.
- **Verification:** `pwd` = `.worktrees/sprint-3-88b7f0`; `git branch --show-current` =
  `claude/project-thread-cx6kaf`; `git status --short --branch` clean before artifacts were added.
- **Deviations recorded:** branch name (session push restriction); missing `documentation/reference/` templates.

## REQ-002 — 2026-12-29T20:50:00Z — Execution plan and backlog

- **Discovery, current state of code (main b2516fe):**
  - Present from sprint 2: `src/config/` (Zod schema incl. `SC_TELEMETRY_ENDPOINT`, `SC_TELEMETRY_STALL_MS`,
    `parseEndpoint`, `isLoopbackHost`), `src/logging/` (pino with three-layer secret redaction, `formatStatusLine`
    with `droppedAsResend` and `frames` counters, no timer), `src/types/`, `src/app.ts` (loads config, logs, idles
    on a keep-alive interval until SIGINT/SIGTERM), `src/testing/capture-stream.ts`, vendored `proto/` (sc-5.0.5)
    with `src/telemetry/proto-files.test.ts` (hashes, loads `api.proto` with the §4.5 options).
  - Absent (all greenfield this sprint): `src/telemetry/{proto-loader,telemetry-client,backoff,frame-context}.ts`,
    `src/testing/mock-telemetry-server.ts`, `src/testing/fixtures/frames/`.
  - `npm ci && npm test` on the worktree: 11 suites, 91 tests, all pass (baseline).
  - Deps already pinned cover this sprint: `@grpc/grpc-js` 1.14.7, `@grpc/proto-loader` 0.8.1, `uuid` 11.1.1.
    No new dependency is needed.
- **Discovery, external facts checked 2026-12-29:**
  - BitBrat drift check (technical-architecture 7.4): BitBrat `origin/main` is still `ee2c386`; nothing to record.
  - SDK `docs/telemetry-service.md` (sc-5.0.5): the service "doesn't encrypt the connection" (plaintext gRPC, so
    insecure channel credentials); `authorization: Bearer <passphrase>` with case-sensitive `Bearer `; Regenerate
    closes open streams with `UNAUTHENTICATED`; `RESOURCE_EXHAUSTED` lasts up to 1 s after a burst;
    `ActorContract.details` is sent once per revision *to each client*, so a new connection receives it again.
  - `types.proto`: `FrameHeader.sequence` is uint64 and "never resets while the game runs"; contract lives at
    `actor.state.tracked_contract` (`revision`, optional `details`).
  - proto-loader's default `keepCase: false` decodes fields as lowerCamelCase (`gameTimeUnixMs`, `playerName`);
    the §4.5 option list does not set `keepCase` (proposal P-5).
- **Output:** `execution-plan.md` and `backlog.yaml` (16 items, all `approval: pending`).
- **Decisions proposed for human approval (execution-plan section 11):** P-1 pure state-transition module;
  P-2 wire the client into `npm start`; P-3 first-frame timeout; P-4 contract cache per session; P-5 camelCase
  field names; P-6 accelerated soak check; P-7 PR at handoff.
- **State change:** sprint stays `planning`, waiting for approval.

## REQ-003 — 2026-12-29T22:10:58Z — Plan approved, implementation begins

- **Human intent (Chris):** "Approved, please begin implementation, being sure to keep backlog items up to date as
  they are worked on"
- **LLM interpretation:** Approval of `execution-plan.md` and `backlog.yaml` as presented, including P-1 to P-7.
  The backlog is updated at every item transition, not only at the end.
- **State change:** all 16 items `approval: approved`; manifest and backlog sprint status `in-progress`. Work
  proceeds in backlog order with WIP limit 1.

## REQ-004 — 2026-12-29T22:20:00Z — BL-001 proto loader

- **Work:** `src/telemetry/proto-loader.ts` (loads `api.proto` once with the §4.5 options; exports the service
  definition, client constructor, stream path, frame encode/decode), `src/telemetry/frame-types.ts` (typed view of
  the decoded frame, camelCase per P-5). `proto-files.test.ts` now uses the shared options and adds two tests.
- **Validation:** typecheck, eslint, build pass; `proto-files.test.ts` 11/11.
- **Commit:** `sprint(sprint-3-88b7f0): add shared telemetry proto loader` (with the REQ-003 approval records).

## REQ-005 — 2026-12-29T22:30:00Z — BL-002 fixtures, DEV-001

- **Work:** 13 hand-written fixtures in `src/testing/fixtures/frames/` (menu, on foot with contract, same revision
  without details, new revision, seated in a vehicle, one per GameEventType, two events in one frame, sequence
  above 2^53); `src/testing/fixtures.ts` (load, `withSequence`, `frameSequence`); round-trip test.
- **DEV-001 (deviation, within §4.5):** with `oneofs: true`, protobufjs adds a marker such as
  `_trackedContract: 'trackedContract'` for every set proto3 `optional` field (sc-5.0.5 has no real oneofs).
  These would pollute frames and `rawPayload`, so `decodeFrame` strips them (`stripSyntheticOneofs`); the §4.5
  options are unchanged. To be recorded in `architecture.yaml` with BL-014.
- **Validation:** typecheck, eslint pass; fixtures.test.ts 18/18; proto-files.test.ts 13/13.

## REQ-006 — 2026-12-29T22:36:00Z — BL-003 backoff

- **Work:** `src/telemetry/backoff.ts` (`backoffDelay`, `Backoff` with `next`/`reset`, injectable `random`,
  cap applied after jitter) and its tests.
- **Validation:** typecheck, eslint pass; backoff.test.ts 9/9.

## REQ-007 — 2026-12-29T22:44:00Z — BL-004 state table

- **Work:** `src/telemetry/telemetry-state.ts`: states, inputs (`frame`, `status`, `silence`, `retry`, `stop`)
  and a pure `transition()` returning a decision (open/close, wait kind, backoff reset, new session, re-arm).
  Stall from `streaming` reconnects at once; the first-frame timeout from `connecting` (P-3) uses backoff, so
  repeated silent connects back off. Inputs from a closed call are ignored.
- **Validation:** typecheck, eslint pass; telemetry-state.test.ts 35/35.

## REQ-008 — 2026-12-29T22:50:00Z — BL-005 frame context

- **Work:** `src/telemetry/frame-context.ts`: per-session last sequence (BigInt), resend verdict with the number
  of dropped events, contract cache by revision (kept, replaced, held without details, cleared), `reset()` per
  `linkSessionId` (P-4), constant `size`.
- **Validation:** typecheck, eslint pass; frame-context.test.ts 11/11.

## REQ-009 — 2026-12-29T23:05:00Z — BL-006 mock telemetry server

- **Work:** `src/testing/mock-telemetry-server.ts`: grpc-js server on `127.0.0.1:0` with the vendored service;
  auth check; scripted per-connection behaviours (fail on connect, fail after N, silent after N, end after N,
  repeat a sequence); `restart()` on the same port with the sequence reset; `regeneratePassphrase()` ends open
  calls with `UNAUTHENTICATED`; `dropAll()`; records connections and authorization values. The self-test uses a
  generic `grpc.Client.makeServerStreamRequest` with the shared decoder (the typed constructor from
  `loadPackageDefinition` doesn't type its methods, and its default deserializer keeps the DEV-001 markers).
- **Validation:** typecheck, eslint pass; self-test 14/14 with `--detectOpenHandles`, 3 repeated runs stable.

## REQ-010 — 2026-12-29T23:20:00Z — BL-007 telemetry client

- **Work:** `src/telemetry/telemetry-client.ts`. `TelemetryClient` (typed `state` / `frame` / `resend` events,
  `start()` / `stop()`, call-id guard so callbacks from a closed call are ignored, one silence timer used as
  stall and first-frame timeout, one retry timer) and `grpcStreamFactory` (one insecure `grpc.Client` per
  attempt with `authorization: Bearer` metadata, closed together with its call, so grpc-js never retries on
  its own). `fixedWaitScale` lets component tests shorten the 30 s / 2 s waits without patching time.
- **Validation:** typecheck, eslint pass; telemetry-client.test.ts 26/26; all `src/telemetry` unit tests pass.

## REQ-011 — 2026-12-29T23:30:00Z — BL-008 logging and counters

- **Work:** `src/telemetry/telemetry-log.ts`: one `info` line per real state change with the §5.1 hint
  (`auth_failed` at `error`, naming `SC_TELEMETRY_PASSPHRASE`); retry attempts (`→ connecting`) and returns to
  the last reported state go to `debug`, so an outage or a wrong passphrase logs once per episode. Counters
  `frames`, `eventsSeen`, `droppedAsResend`. Frames and resends at `debug` only. The fake transport moved to
  `src/testing/fake-telemetry-transport.ts`.
- **Validation:** typecheck, eslint pass; telemetry unit tests 100/100.

## REQ-012 — 2026-12-29T23:42:00Z — BL-009 component tests

- **Work:** `src/telemetry/telemetry-client.component.test.ts`: 11 scenarios against the mock server over real
  loopback gRPC with shortened waits (stall 150 ms, backoff 10-40 ms, fixed waits ×0.002) and event-based waits.
- **Validation:** component project 27/27 with `--detectOpenHandles`, five consecutive runs, no open handles.

## REQ-013 — 2026-12-29T23:50:00Z — BL-010 secret invariant

- **Work:** unit and component secret tests over every telemetry path; the mock server can now attach status
  details (`failDetails`), used to send details containing the passphrase. The client never propagates status
  details, and the logger's value scrubber is the second line of defence.
- **Validation:** eslint pass; 4/4 (3 unit + 1 component), component test stable over 3 runs.

## REQ-014 — 2026-12-29T23:58:00Z — BL-011 wire into npm start (P-2)

- **Work:** `src/app.ts` creates the telemetry client (gRPC transport by default, injectable for tests), attaches
  logging and counters, starts it after the startup summary, and on SIGINT/SIGTERM logs, stops it and exits 0.
  The sprint-2 keep-alive interval is gone: the client's timers and channel keep the process alive.
- **Validation:** typecheck, eslint pass; full Jest run with coverage passes thresholds.

## REQ-015 — 2026-12-30T00:08:00Z — BL-012 soak check (P-6)

- **Work:** `src/testing/soak-telemetry.ts` (compiled; `npm run soak:telemetry`): 1 200 frames of the
  on-foot-contract fixture from the mock server through a real `TelemetryClient` under `node --expose-gc`;
  fails unless every frame arrives once and in order, heap after GC grows < 5 MB between frames 200 and 1 200,
  and the frame context size is unchanged. `--realtime` runs at 50 ms (a true 60 s).
- **Validation:** accelerated: 1 200 frames, 0 out of order, 0.26 MB heap growth, context 3 → 3; realtime run
  result recorded in backlog BL-012 evidence.

## REQ-016 — 2026-12-30T00:15:00Z — BL-013 validation extended

- **Work:** `scripts/validate.sh` keeps every sprint-2 step and adds a component Jest run with
  `--detectOpenHandles` that fails on any reported open handle, the telemetry soak, and a runtime check that
  points `SC_TELEMETRY_ENDPOINT` at a closed loopback port and waits for `telemetry state waiting_for_game`
  before SIGTERM. `planning/sprint-3-88b7f0/validate_deliverable.sh` (committed with REQ-015) checks the sprint
  artifacts, YAML and backlog evidence, then calls `scripts/validate.sh`.
- **Validation:** `bash scripts/validate.sh`: exit 0 (233 tests, 98.04% lines, 28 component tests with no open
  handles, soak ok, runtime and config checks ok). `validate_deliverable.sh` stops at "missing
  verification-report.md" until BL-016 writes the completion artifacts, as designed; it is re-run then.

## REQ-017 — 2026-12-30T00:22:00Z — BL-014 docs and architecture.yaml

- **Work:** `architecture.yaml` `components.telemetry-client` records the implementation, plaintext transport,
  state table and timings (P-1, P-3), per-session frame context (P-4), camelCase decoding and the DEV-001 marker
  stripping (P-5), and the soak in `runtime` (P-6). README: status, a "Connecting to Star Citizen" section with
  each state and what to do, soak command, layout. `.env.example`: passphrase source, camelCase
  `SC_LINK_RAW_DROP` example. `technical-architecture.md` (sprint-1 artifact) is left as accepted; where it
  differs (P-3 row, camelCase raw paths), `architecture.yaml` now wins and records the change.
- **Validation:** architecture.yaml parses; src/config tests 58/58 (incl. the .env.example check).
- **BL-015 (optional manual game check):** not run; needs Chris at the game. Left `todo` for Chris to run or
  defer (AGENTS.md 2.3.1: deferral needs human direction).

## REQ-018 — 2026-12-30T00:40:00Z — BL-016 verification and completion handoff

- **Work:** `verification-report.md`, `retro.md`, `key-learnings.md`, `publication.yaml`; manifest and backlog
  sprint status `ready-for-handoff`; sprint index regenerated.
- **Validation:** `bash planning/sprint-3-88b7f0/validate_deliverable.sh`: exit 0. Artifacts present, YAML
  parses, no done item without evidence; `scripts/validate.sh`: 233/233 tests, 98.04% lines, component run with
  no open handles (28), soak 1 200 frames +0.26 MB, runtime `waiting_for_game` then exit 0 on SIGTERM, config
  check exit 1 naming all four variables, secret scan clean.
- **Open:** BL-015 (optional manual game check), for Chris to run or defer.
- **Handoff:** push the branch and open the PR to `main` (P-7), assign Chris and request review.

## REQ-019 — 2026-12-30T00:45:00Z — PR opened (P-7)

- **Operations:** pushed `claude/project-thread-cx6kaf` (handoff commit aa74fb7); opened
  [PR #5](https://github.com/cnavta/sc-link/pull/5) to `main`; assigned cnavta. A review request returned 422
  (GitHub refuses a review request from the PR's own author, since the PR is opened with Chris's account); not
  material.
- **State change:** `publication.yaml` pr.status `created`; manifest links.pr set; sprint index regenerated.

## REQ-020 — 2026-12-29T22:59:02Z — Follow-up: move to Node 24

- **Human intent (Chris, via the project chat):** "Fold it into sprint 3", in reply to the proposal to move from
  Node 22 to Node 24 (current LTS; Node 22 leaves maintenance in April 2027).
- **LLM interpretation:** AGENTS.md 2.5.2 follow-up: append BL-017 (approved by the request), reopen the sprint
  from `ready-for-handoff` to `in-progress`, do it on the same branch and PR #5.
- **Discovery (does anything depend on 22?):** references only in `.nvmrc`, `package.json` engines,
  `architecture.yaml` `runtime.node`, README, and `@types/node` 22.20.8. CI reads `.nvmrc`. No code uses a
  Node-22-only API. Engines of every pinned dependency allow 24: jest `>=24.0.0`, eslint `>=24`, ts-jest
  `>=20`, typescript-eslint `>=21.1.0`, grpc-js `>=12.10`, proto-loader, ws, dotenv, yaml, typescript; pino,
  uuid, zod declare none. Sprint 1 and 2 records that say "Node 22" are history and stay as written.
- **npm 11 (bundled with Node 24) finding:** `npm ci` now skips dependency install scripts that `allowScripts`
  doesn't cover and warns. Two exist: protobufjs `postinstall` (only prints a version-scheme warning) and
  `@parcel/watcher` (optional native watcher for `jest --watch`, not used by validation). Neither is needed;
  left at npm's default (skipped). Possible follow-up: record an explicit deny to silence the warning.
- **Work:** `.nvmrc` 24; `engines.node` `>=24`; `architecture.yaml` `runtime.node` `>=24`; README; `@types/node`
  pinned to 24.19.5 (lockfile: `@types/node` and `undici-types` only).
- **Validation:** under Node v24.24.0 / npm 11.21.3, `bash scripts/validate.sh`: exit 0 (233/233 tests,
  98.04% lines, 28 component tests no open handles, soak 1 200 frames +0.32 MB, runtime and config checks ok).

## REQ-021 — 2026-12-29T23:55:05Z — Sprint complete

- **Human intent (Chris):** "Sprint complete. Please finalize all sprint documentation, complete the sprint, then
  commit and push all changes."
- **LLM interpretation:** human completion declaration (AGENTS.md 2.9), `completionMode: normal`. The open optional
  item BL-015 is closed as `deferred` by this declaration. Finalize the records, commit, push; no release, no merge.
- **BL-015 context (from the project chat, not a pass):** Chris started the live check; sc-link inside WSL2 got
  `UNAVAILABLE` on `127.0.0.1:2942` while the game and SDK viewer worked on Windows (WSL2 loopback is not
  Windows loopback). No passing Windows run was reported, so none is recorded. README gained a troubleshooting
  note (Windows Node / `npm.cmd`, or WSL mirrored networking). Retro OBS-006, LEARN-005.
- **State change:** BL-015 `deferred`; backlog and manifest `complete` (completedAt 2026-12-29T23:55:47Z); verification report,
  retro, key-learnings, publication updated; sprint index regenerated.
- **PR:** #5 open, mergeable (clean), CI green on 10d50d9 at completion; merging is Chris's decision.
