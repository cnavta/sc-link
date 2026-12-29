# Request Log — sprint-2-c04742

## REQ-001 — 2026-12-29T18:57:05Z — Sprint start

- **Human intent (Chris):** "Start a new sprint. In this sprint we are going to execute 'Sprint 2' as defined in
  the implementation-plan.md. After initializing the new sprint, please create an Execution Plan and Trackable
  Prioritized YAML Backlog based off of the plan, the technical-architecture.md and current state of code that
  breaks it down into accomplishable, verifiable tasks."
- **LLM interpretation:** Explicit sprint start (Rule S1) for the Foundation sprint
  (planning/sprint-1-c8ce67/implementation-plan.md section 2). Initialize per AGENTS.md 2.2, then write
  `execution-plan.md` and `backlog.yaml` (AGENTS.md 2.4) and stop at the approval gate. No code before approval.
- **Baseline checks:**
  - `origin/main` exists at e8f6907 (PR #2 merge). Main worktree switched to `main` tracking it.
  - Only `planning/sprint-1-c8ce67/sprint-manifest.yaml` exists, status `complete` (Rule S3 satisfied).
- **Operations:**
  - `git worktree add .worktrees/sprint-2-c04742 claude/project-thread-iwm4yv` (branch at e8f6907).
  - Created `planning/sprint-2-c04742/sprint-manifest.yaml` (status `planning`) and this log.
- **Verification:** `pwd` = `.worktrees/sprint-2-c04742`; `git branch --show-current` =
  `claude/project-thread-iwm4yv`; `git status --short --branch` clean before artifacts were added.
- **Deviations recorded:** branch name (session push restriction); missing `documentation/reference/` templates.

## REQ-002 — 2026-12-29T19:05:00Z — Execution plan and backlog

- **Discovery (read-only), current state of code:** the repo holds no application code: no `package.json`,
  `tsconfig.json`, `src/`, `proto/`, `config/` or `.github/`. Present: `architecture.yaml`, `AGENTS.md`,
  `CLAUDE.md`, `README.md` (says "Planning"), `LICENSE` (MIT), `.nvmrc` (22), `.gitignore` (already ignores
  `node_modules/`, `/dist/`, `coverage/`, `.env*` except `.env.example`, `/sdk/`, `.worktrees/`),
  `scripts/regenerate-sprint-index.py`, sprint-1 planning artifacts. Every Sprint 2 deliverable is greenfield.
- **Discovery, external facts checked 2026-12-29:**
  - SDK `cig-oss/starcitizen-sdk` tag `sc-5.0.5` (tag object de74b9e, commit 00ce583) is reachable with
    `git clone`. Protos: `crates/sc-telemetry-proto/proto/sc/game/telemetry/v1/{api,types}.proto`. Licence
    files: `LICENSE`, `NOTICE`, `LICENSES/LicenseRef-StarCitizen-Developer-Terms.txt`,
    `LICENSES/LicenseRef-CIG-Assets.txt`. (The GitHub REST API refuses this repo for this session; plain git works.)
  - BitBrat drift check (technical-architecture 7.4): BitBrat `origin/main` is still `ee2c386`; nothing to record.
  - npm latest stable: typescript 7.1.2, but ts-jest 29.4.16 needs `typescript <7` and typescript-eslint
    8.79.0 needs `<6.1.0`. Plan pins **typescript 6.0.3**. Other latest: @grpc/grpc-js 1.14.7,
    @grpc/proto-loader 0.8.1, ws 8.23.4, uuid 14.0.3, zod 4.6.7, pino 10.4.0, yaml 2.9.1, dotenv 18.0.10,
    jest 30.5.2, eslint 10.17.0. Local Node is v22.24.0.
- **Output:** `execution-plan.md` and `backlog.yaml` (14 items, all `approval: pending`).
- **Decisions proposed for human approval (execution-plan section 11):** P-1 TypeScript 6.0.3 pin; P-2 the
  durable validation script lives at `scripts/validate.sh` and the sprint's `validate_deliverable.sh` calls it;
  P-3 the six v1 type names live in `src/types/sc-event-types.ts` so the whitelist loader can validate before
  sprint 4's mapper exists; P-4 PR policy.
- **State change:** sprint stays `planning`, waiting for approval.

## REQ-003 — 2026-12-29T20:19:00Z — Plan approved, implementation begins

- **Human intent (Chris):** "Sprint planning approved, begin implementation, being sure to keep the backlog up to
  date as items change."
- **LLM interpretation:** Approval of `execution-plan.md` and `backlog.yaml` as presented, including proposals
  P-1 (TypeScript 6.0.3 + typescript-eslint), P-2 (`scripts/validate.sh`), P-3 (`src/types/sc-event-types.ts`)
  and P-4 (LLM opens the PR at handoff). Backlog is updated at every item transition, not only at the end.
- **State change:** all 14 items `approval: approved`; manifest and backlog sprint status `in-progress`.
  Work proceeds in backlog order with WIP limit 1.

## REQ-004 — 2026-12-29T20:21:00Z — BL-001 to BL-003: scaffold, Jest, ESLint

- **Work:** `package.json` (MIT, Node >=22, exact pins), `package-lock.json`, strict `tsconfig.json` +
  `tsconfig.build.json` (CommonJS output via `module: nodenext`), `jest.config.js` (unit and component
  projects, coverage thresholds), `eslint.config.mjs` (typescript-eslint, `src/testing/` import boundary),
  `src/__tests__/esm-interop.test.ts`, `src/__tests__/lint-boundary.test.ts`.
- **DEV-001 (deviation, reversible):** uuid is pinned to **11.1.1**, not 14.0.3. uuid 12+ is ESM-only; Jest's
  CommonJS runtime fails to `require` it (`createRequireEsmError`). 11.1.1 is the CommonJS line, patched
  2026-04-29. The alternative is a 15-line UUID v5 on `node:crypto` and dropping the dependency; that can be
  chosen in sprint 4 if wanted.
- **DEV-002 (note):** ESLint 10 loads its config with a dynamic import that Jest's VM refuses, so the
  boundary test spawns the ESLint CLI. `@eslint/js` is not installed (not in the dependency set); only
  typescript-eslint rules are used.
- **Audit:** `npm audit` reports moderate advisories in `glob`/`minimatch` pulled in by Jest 30.5 (dev only,
  not shipped). The suggested fix downgrades Jest; left as is and noted for the retro.
- **Validation:** `npm run build` exit 0; `npx jest` 4 tests pass; `npm run lint` exit 0; coverage threshold
  failure demonstrated with a temporary file, then removed.

## REQ-005 — 2026-12-29T20:22:44Z — BL-004: vendor SDK protos

- **Operations:** `git clone --depth 1 --branch sc-5.0.5 https://github.com/cig-oss/starcitizen-sdk` into a
  scratch directory outside the repo (commit 00ce583). Copied the two protos, `LICENSE`, `NOTICE` and
  `LICENSES/*` into `proto/` unchanged; `sha256sum` of source and copy match.
- **Files:** `proto/**`, `proto/SOURCE.md`, `src/telemetry/proto-files.test.ts`.
- **Validation:** 9 tests pass (hashes, SOURCE.md completeness, `TelemetryStream` resolves as a server stream with
  the technical-architecture 4.5 loader options, `types.proto` loads). `npm run lint` exit 0.

## REQ-006 — 2026-12-29T20:24:23Z — BL-005: config schema and loader

- **Files:** `src/config/schema.ts` (Zod schema for all 14 variables, endpoint/loopback/raw-drop helpers),
  `src/config/load-config.ts` (`loadConfig`, `ConfigError`), `src/config/load-config.test.ts`.
- **Design notes:** `loadConfig` never mutates `process.env`; `.env` is parsed with `dotenv.parse` and the
  real environment wins. Empty values count as unset. Warnings are returned, not logged, because the log level
  comes from the config. Messages name the variable and rule only, never the value. Added one rule beyond the
  plan: credentials inside `BITBRAT_GATEWAY_URL` are rejected so the token can't hide in the URL and get logged.
- **Validation:** 38 tests pass; lint ok.

## REQ-007 — 2026-12-29T20:25:05Z — BL-006: whitelist loader

- **Files:** `src/types/sc-event-types.ts` (P-3), `src/config/whitelist.ts`, `config/whitelist.yaml`,
  `src/config/whitelist.test.ts`.
- **Notes:** a test pins `SC_EVENT_TYPES` to `architecture.yaml` `event-filter.v1_whitelist`, so the code list and
  the canonical list can't drift. `events:` with no items counts as an empty list (warning), not an error.
- **Validation:** 16 tests pass; lint ok.

## REQ-008 — 2026-12-29T20:26:10Z — BL-007: logger and status line

- **Files:** `src/logging/{logger,redact,status-line}.ts` with tests; `src/testing/capture-stream.ts` (first
  test double: in-memory pino destination).
- **Design:** three layers: a `config` serializer (always `redactConfig`), pino `redact` paths, and a
  `hooks.streamWrite` scrubber that removes both secret values (raw and JSON-escaped) from every serialized
  line, which is what covers error messages and stacks.
- **Validation:** 10 tests pass; lint ok.

## REQ-009 — 2026-12-29T20:27:34Z — BL-008: InternalEventV2 types

- **Files:** `src/types/internal-event-v2.ts` (subset copied from BitBrat `src/types/events.ts` at `ee2c386`,
  `any` narrowed to `unknown`, `type` narrowed to the six v1 names), `src/types/internal-event-v2.test.ts`.
- **Finding (fixed):** with `isolatedModules: true` in `tsconfig.json`, ts-jest 29.4 transpiles without
  type-checking, so type tests passed vacuously. Proven with a deliberate `TS2322` file that still "passed".
  Removed `isolatedModules`; the same file now fails the suite. This exposed one real type error in
  `load-config.test.ts` (fixed). Added `npm run typecheck` (`tsc --noEmit` over sources and tests) for validation.
- **Validation:** 79 tests pass; typecheck ok; lint ok.

## REQ-010 — 2026-12-29T20:29:03Z — BL-009: entry point and shutdown

- **Files:** `src/app.ts` (`startApp` with injected env, signals, exit and outputs), `src/index.ts` (wires the
  real process), `src/app.test.ts`, `src/index.component.test.ts` (first component test).
- **Behaviour:** config and whitelist load before the logger exists; their errors go to stderr as one message,
  exit 1. Otherwise warnings are logged, then one `sc-link started` line with the redacted config, whitelist
  and SDK version; the process idles until SIGINT/SIGTERM, logs `sc-link stopping`, exits 0.
- **Note:** the component test runs the child from an empty temp directory, so a developer's `.env` can't
  change its result.
- **Validation:** 87 tests pass (unit + component); coverage 97.22% lines; typecheck and lint ok.

## REQ-011 — 2026-12-29T20:29:48Z — BL-010: .env.example and README

- **Files:** `.env.example`, `README.md` (status, development, configuration, layout),
  `src/config/env-example.test.ts`.
- **Note:** the test also pins the Zod schema's variable list to `architecture.yaml` `configuration.env`, so a new
  variable must land in all three places.
- **Validation:** 91 tests pass; lint ok.

## REQ-012 — 2026-12-29T20:31:02Z — BL-011: validation script

- **Files:** `scripts/validate.sh` (durable, P-2), `planning/sprint-2-c04742/validate_deliverable.sh`.
- **Steps:** `npm ci` → build → typecheck → lint → `jest --coverage --ci` → start `dist/index.js` from a temp dir
  with a generated `.env` (random test secrets) and `env -i`, wait for `sc-link started`, SIGTERM, expect exit 0
  and no test secret in output → run in an empty dir, expect exit 1 naming the four required variables →
  `git grep` secret scan.
- **Also:** silenced ts-jest advisory TS151002 (it wants `isolatedModules`, which disables type-checking; see
  REQ-009) and re-proved that a deliberate type error still fails.
- **Validation:** `bash scripts/validate.sh` passed locally (2026-12-29T20:31:02Z).

## REQ-013 — 2026-12-29T20:31:47Z — BL-012: CI workflow

- **Files:** `.github/workflows/validate.yml` (push + pull_request, Node from `.nvmrc`, npm cache, runs
  `scripts/validate.sh`, read-only permissions, per-ref concurrency).
- **Push:** accepted (c0ff73f); the workflow-scope risk in execution-plan section 12 did not occur.

## REQ-014 — 2026-12-29T20:31:47Z — BL-013: architecture.yaml

- `project.status` `planning` → `in-development`. Added `runtime.toolchain` (TypeScript 6.0.x pin and reason,
  CommonJS output and the uuid 11.1.x consequence, Jest/ESLint/coverage), `runtime.validation` (P-2) and
  `components.event-filter.type_names` (P-3).
- **WIP note:** BL-013 ran while BL-012 waited on its first CI run; BL-012 had no remaining work, only the
  run result to observe.

## REQ-015 — 2026-12-29T20:34:33Z — BL-014: verification and completion handoff

- **CI:** BL-012 closed on two successful runs (c0ff73f, 7bb5021).
- **Artifacts:** `verification-report.md` (all acceptance met, backlog reconciled, deviations DEV-001/DEV-003),
  `retro.md` (OBS-001..004, PART-001, FOLLOW-001..002), `key-learnings.md` (LEARN-001..003),
  `publication.yaml`; sprint index regenerated. Manifest and backlog sprint status `ready-for-handoff`.
- **Validation:** `bash planning/sprint-2-c04742/validate_deliverable.sh` exit 0.
- **Next:** push, open the PR to `main` (P-4), then the human reviews and declares completion. The sprint is not
  `complete` until the human says so.

- **PR:** https://github.com/cnavta/sc-link/pull/3 opened to `main` (P-4), assigned to cnavta, review requested.

## REQ-016 — 2026-12-29T20:40:45Z — Sprint complete

- **Human intent (Chris):** "Sprint complete. Please finalize all sprint artifacts, complete the sprint, then commit
  and push all remaining changes."
- **Context:** PR #3 was merged by Chris at 2026-12-29T20:39:30Z (merge commit 8c520f9); CI succeeded on its head
  d0c0d81 (runs 52608405812, 52608414013).
- **Actions:** branch `claude/project-thread-iwm4yv` restarted from `origin/main` 8c520f9 (it held only merged
  history). Manifest `status: complete`, `completionMode: normal`, `completedAt` set; backlog sprint status
  `complete`; `publication.yaml` records the merge; verification report section 7 added; sprint index regenerated.
- **Worktree cleanup (AGENTS.md 2.9):** after this commit is pushed, `.worktrees/sprint-2-c04742` is removed with
  `git worktree remove` from the main worktree. `planning/sprint-2-c04742/` stays as the permanent record.
- **Release:** none (version stays 0.0.0; release is a human task).
