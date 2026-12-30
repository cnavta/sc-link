# Request Log — sprint-6-53fdd0

## REQ-001 — 2026-12-30T17:10:31Z — Sprint start

- **Human intent (Chris):** "Start a new sprint. In this sprint we are going to execute 'Sprint 6' as defined in
  the implementation-plan.md After initializing the new sprint, please create an Execution Plan and Trackable
  Prioritized YAML Backlog based off of the plan, the technical-architecture.md and current state of code that
  breaks it down into accomplishable, verifiable tasks."
- **LLM interpretation:** Explicit sprint start (Rule S1) for the End to end and POC run sprint
  (planning/sprint-1-c8ce67/implementation-plan.md section 6). Initialize per AGENTS.md 2.2, then write
  `execution-plan.md` and `backlog.yaml` (AGENTS.md 2.4) and stop at the approval gate. No code before approval.
- **Baseline checks:**
  - `origin/main` exists at 8efefc1 (merge of PR #7, sprint-5-f6d469 including its completion commits). Main
    worktree switched to `main`.
  - Manifests of sprint-1-c8ce67 to sprint-5-f6d469 are all `complete` (Rule S3 satisfied).
- **Operations:**
  - `git worktree add .worktrees/sprint-6-53fdd0 claude/project-thread-pn7rzb` (branch at 8efefc1).
  - Created `planning/sprint-6-53fdd0/sprint-manifest.yaml` (status `planning`) and this log.
- **Verification:** `pwd` = `.worktrees/sprint-6-53fdd0`; `git branch --show-current` =
  `claude/project-thread-pn7rzb`; `git status --short --branch` clean before artifacts were added.
- **Deviations recorded:** branch name (session push restriction); missing `documentation/reference/` templates.

## REQ-002 — 2026-12-30T17:15:00Z — Execution plan and backlog

- **Discovery, current state of code (main 8efefc1):**
  - Present: telemetry client with state logging (`src/telemetry/`), filter and mapper via
    `processFrame` (`src/filter/`), mapped events handed to `AppDeps.onEvent` in `src/app.ts` and logged at
    `debug`; `GatewayRelay` (`src/relay/gateway-client.ts`: `start`, `stop`, `enqueue`, `queued`, events `state`,
    `ready`, `sent`, `sendFailed`, `dropped`, `gatewayError`, `inbound`, `fatal`) and `attachRelayLogging`, not
    attached to `npm start`; `formatStatusLine` and `StatusCounters`, no timer; shutdown on SIGINT/SIGTERM stops
    only the telemetry client and exits 0; `MockTelemetryServer` (one frame script for every connection,
    behaviours for fail/stall/end/repeat, `stop`/`restart`), `MockGateway` (401, ready permissions, frame record,
    `failId`, `dropAll`, `answerPings`, `sendRaw`); `scripts/validate.sh` with a runtime check that expects
    `waiting_for_game` and exit 0; CI runs `scripts/validate.sh`.
  - Absent: relay wiring, FIFO flush on shutdown, status-line timer, `npm run dev:mock`, README runbook, example
    routing rules, manual POC checklist.
  - Gap found: `MockTelemetryServer` replays the same frame list on every connection, so a scenario with a
    telemetry reconnect would emit the same events again under a new `linkSessionId` (new correlation ids).
    `dev:mock` needs per-connection frame scripts (BL-001).
  - `npm ci && npm run build && npx jest --ci` on the worktree: 40 suites, 534 tests, all pass (container
    Node 22.24.0; CI Node 24).
  - No new dependency is needed.
- **Discovery, external facts checked 2026-12-30:**
  - BitBrat drift check (technical-architecture 7.4): BitBrat `origin/main` is still `ee2c386`; nothing to record.
  - BitBrat externalEvent patch (implementation-plan section 7): not landed. `handleEventInject` in
    `src/services/api-gateway/ingress.ts` at `ee2c386` builds the published event without `externalEvent`, and
    no BitBrat pull request carries the patch (latest is #387, Release 0.57.1). This is an open sprint 6 entry
    condition, raised as P-1.
  - `handleEventInject` accepts `ingress.connector` only from `api, discord, twitch, twilio, slack`; sc-link's
    mapper sets `api`, so injected events pass that check.
  - BitBrat routing rules are rows of `routing_rules` (PostgreSQL) with `id`, `enabled`, `priority`,
    `description`, `logic` (JsonLogic as a JSON string), `enrichments`, `routing` (`stage`, `slip`)
    (`documentation/tutorials/lurk-command.md`); tracing is `npm run brat -- fleet trace <correlationId>` or
    dev MCP `fleet.trace` (`documentation/guides/dev-mcp-messaging.md`).
- **Output:** `execution-plan.md` (decisions P-1 to P-9 for the human) and `backlog.yaml` (BL-001..BL-016, all
  `todo`, `approval: pending`).
- **State:** sprint `planning`; waiting for Chris's approval of the plan and P-1 to P-9.

## REQ-003 — 2026-12-30T17:28:28Z — BitBrat externalEvent patch available

- **Human intent (Chris):** "The raw properties fix is in the BitBrat branch
  feature/sprint-385-934upo-preserve-raw-event-properties- and is currently deployed on staging."
- **LLM interpretation:** answers the open entry condition behind P-1. Not yet approval of the plan.
- **Checked:** BitBrat branch head `2446a53` (not on `main`, which is still `ee2c386`). `handleEventInject` in
  `src/services/api-gateway/ingress.ts` now spreads the client's `partialEvent` first, so `externalEvent.rawPayload`
  is kept, then applies the gateway-owned fields (`v`, `correlationId` default, `ingress.principal`); a new test
  `ingress-inject-raw-properties.test.ts` covers it.
- **Changes:** execution-plan P-1, §2 and §12 updated (the POC runs against a patched BitBrat: staging or a local
  stack on the patch branch); BL-014 acceptance revised with a history entry. No sc-link code change needed.
- **State:** sprint `planning`; waiting for Chris's approval of the plan and P-1 to P-9.

## REQ-004 — 2026-12-30T17:32:55Z — Plan approved

- **Human intent (Chris):** "Plan approved, being implementation, being sure to keep the backlog up to date as
  items change"
- **LLM interpretation:** approval of `execution-plan.md` and `backlog.yaml` as presented (with the REQ-003
  revision), including P-1 to P-9 (P-9 assigns the handoff PR to the LLM). Backlog state is updated at every start
  and completion, in the commit that delivers the item.
- **Changes:** every item `approval: approved`; manifest and backlog sprint status `in-progress`; BL-001
  `in-progress` (WIP limit 1).

## REQ-005 — 2026-12-30T17:35Z onward — Implementation

Per-item commits below; each lists staged scope and validation.
- **BL-001** (per-connection frames): staged `src/testing/mock-telemetry-server*.ts`, backlog. Validation:
  typecheck, lint, mock-telemetry-server component suite 16/16 pass.
- **BL-002** (relay flush): staged `src/relay/gateway-client{,.test}.ts`, backlog. Validation: typecheck, lint,
  relay unit 132/132 and component 54/54 pass.
- **BL-003** (pipeline wiring): staged `src/app.ts`, `src/app.test.ts`, `src/app.component.test.ts`, README
  Status, backlog. Validation: typecheck, lint, build, full suite 549/549 pass.
- **BL-004** (graceful shutdown): staged `src/app.ts`, `src/app{,.component}.test.ts`, backlog. Validation:
  typecheck, lint, build, app unit/component 27/27 and index component pass.
- **BL-005** (status line): staged `src/app.ts`, `src/app.test.ts`, `src/logging/status-line.ts` (comment),
  backlog. Validation: typecheck, lint, build, app/logging 41/41, component run with `--detectOpenHandles` clean.
- **BL-006** (secrets across the wired pipeline): staged `src/app-secrets.component.test.ts`, backlog. Validation:
  typecheck, lint, the suite passes with `--detectOpenHandles`. First draft hung after a failed wait because the
  app kept running; the test now always ends the app in `finally`.
- **BL-007 + BL-008** (dev:mock harness and scenario, one file so one commit): staged
  `src/testing/dev-mock.ts`, `package.json` (`dev:mock`), backlog (BL-008 revised: five-type scenario whitelist,
  respawned is the non-whitelisted mapped type, so relayed = 7). Validation: typecheck, lint, lint-boundary test;
  `npm run dev:mock` passed 4 runs in a row (27 checks); deliberately broken run
  `node dist/testing/dev-mock.js --break=whitelist` failed 6 checks and exited 1 (acceptance 4).
- **BL-009** (dev:mock in validation): staged `scripts/validate.sh` (step 12: dev:mock plus the deliberately
  broken run that must exit 1), `planning/sprint-6-53fdd0/validate_deliverable.sh`, a fix to a timing-dependent
  status-line assertion in `src/app.test.ts` (it now compares with the states at the tick), backlog.
  Validation: `bash scripts/validate.sh` exit 0 locally (559 tests, open-handle run, soak, runtime check, dev:mock
  pass, broken run exit 1, config check, secret scan). The branch is pushed now, earlier than handoff, to collect
  the CI evidence BL-009 requires (AGENTS.md 2.5.1 allows a push the sprint needs; recorded here as a deviation).
- **BL-009 closed** with CI evidence: validate run 52805838291 on `ae51f01` (Node 24) succeeded; its log shows
  `dev:mock passed` and the broken run failing as expected.
- **BL-010** (example routing rules): checked BitBrat `ee2c386` first: rules live in PostgreSQL
  `routing_rules (id VARCHAR PRIMARY KEY, data JSONB)` (`infrastructure/postgres/init/02-create-tables.sql`);
  `RuleLoader.validateRule` needs `enabled: true`, numeric `priority`, `logic` (JSON string), `routing.stage`
  and `routing.slip` steps with `id` and `nextTopic`; llm-bot prompts are annotations of `kind: 'prompt'`
  (`documentation/guides/llm-bot-prompt-assembly.md`, `documentation/reference/setup/progress_to_llm_bot_rule.json`).
  Staged `config/bitbrat/routing-rules/*.json`, `scripts/routing-rules-sql.js`,
  `src/__tests__/routing-rules.test.ts`, backlog. Validation: lint, typecheck, 11/11 tests.
- **BL-011** (README runbook): staged README.md, backlog. Validation: secret-pattern scan of README clean; token SQL checked against BitBrat `documentation/guides/external-mcp-import.md` at ee2c386.
- **BL-012** (manual POC checklist): staged README.md, backlog.
- **BL-013** (architecture docs): staged architecture.yaml, technical-architecture.md (sections 5, 5.4), backlog. Validation: architecture.yaml parses.
- **State after BL-013** (2026-12-30): BL-001 to BL-013 done, branch pushed (head after this entry). BL-014 is
  `in-progress` and needs Chris: asked which BitBrat the game run targets (staging, recommended, or a local
  stack on the sprint-385 branch). BL-015 needs Chris at the game. BL-016 follows.

## REQ-006 — 2026-12-30T22:25:36Z — Game run passed; sprint complete

- **Human intent (Chris):** "We've run through the tests in game and are satisfied with the results. Sprint
  Complete. Please finalized all documentation, complete the sprint, then commit and push all changes."
- **LLM interpretation:** BL-014 and BL-015 are done on Chris's attestation (target: staging with the BitBrat
  sprint-385 fix, per the coordinator's call on the LLM's recommendation at 17:50Z). Row-level evidence was not
  shared; recorded as EXC-001, accepted by the completion declaration. Human declaration "Sprint Complete"
  (Rule S2) → `status: complete`, `completionMode: normal`. Push and open the handoff PR (P-9). No release (P-8).
- **Changes:** backlog BL-014, BL-015 `done`, BL-016 `done` after the PR; manifest `complete`;
  `verification-report.md`, `retro.md`, `key-learnings.md`, `publication.yaml` written; sprint index regenerated.
- **Final validation:** `bash planning/sprint-6-53fdd0/validate_deliverable.sh` exit 0 (artifacts, YAML incl. the
  six rule files, backlog evidence, then `scripts/validate.sh`: 42+ suites, 570 tests, lines 98.54%, open-handle
  run, soak, runtime check, dev:mock passed, broken run exit 1, config check, secret scan). Container Node 22.24.0.
- **Handoff:** PR #8 opened (https://github.com/cnavta/sc-link/pull/8), assigned to Chris; the review request is refused by GitHub because Chris is the author (expected). BL-016 `done`.
