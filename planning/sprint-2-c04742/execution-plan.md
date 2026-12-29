# Execution Plan — sprint-2-c04742: Foundation

Status: **approved** by Chris 2026-12-29T20:19:00Z (REQ-003), including P-1 to P-4 · Requests: REQ-001, REQ-002 · Backlog: [backlog.yaml](./backlog.yaml)

**What**: turn the empty sc-link repo into a real TypeScript project that builds, lints, tests and runs (load config, log a redacted summary, stop cleanly), with the SDK protos vendored and CI running the validation script. **No network I/O** this sprint.

**Built from**: [implementation-plan.md §2](../sprint-1-c8ce67/implementation-plan.md) (Sprint 2 bootstrap), [technical-architecture.md](../sprint-1-c8ce67/technical-architecture.md) §3, §4.1, §5, §5.4, §5.5, §7, and `architecture.yaml` (`runtime`, `configuration`, `invariants`). Where they differ from this plan, they win.

---

## 1. Objective

A buildable, testable TypeScript project with config loading, logging, the vendored SDK protos and CI, so sprints 3 to 6 only add features.

## 2. Current state (REQ-002 discovery)

| Area | State on `main` (e8f6907) | Sprint 2 action |
|---|---|---|
| Node project | none (`package.json`, `tsconfig.json`, `src/` absent) | create |
| Protos | none (`proto/` absent) | vendor from SDK `sc-5.0.5` |
| Config, whitelist | none (`config/` absent) | create |
| CI | none (`.github/` absent) | create |
| `.gitignore` | already ignores `node_modules/`, `/dist/`, `coverage/`, `.env*` (keeps `.env.example`), `/sdk/` | keep |
| `.nvmrc`, `LICENSE` | Node 22; MIT | keep; `package.json` `"license": "MIT"` |
| `README.md` | says "Planning. No application code yet" | update status and dev commands |
| BitBrat reference | `origin/main` = `ee2c386`, same commit the architecture cites | no drift to record |

## 3. Scope

**In**: everything in the bootstrap's *In scope* row: scripts (`build`, `test`, `test:component`, `lint`, `start`); strict `tsconfig.json`; Jest + ts-jest with coverage thresholds; ESLint with a rule blocking production imports of `src/testing/`; `src/config/` (Zod schema for every §5.5 variable, `.env`, whitelist loader, loopback warning); `src/logging/` (pino, redaction, status-line helper); `src/types/internal-event-v2.ts`; `proto/` vendored unmodified with licence files; `config/whitelist.yaml`; `.env.example`; `src/index.ts` (load config, log redacted summary, exit 0 on SIGINT/SIGTERM); `validate_deliverable.sh`; GitHub Actions workflow.

**Out**: gRPC or WebSocket connections, telemetry client, filter/mapper logic, relay, mock servers (sprints 3 to 5), `dev:mock` (sprint 6), packaging.

## 4. Work breakdown (order = backlog priority order)

| # | Backlog | Outcome | Main files |
|---|---|---|---|
| 1 | BL-001 | Scaffold: `package.json` (MIT, `engines.node >=22`, pinned deps), `package-lock.json`, strict `tsconfig.json` + `tsconfig.build.json`, folder layout per AGENTS.md §6 | `package.json`, `tsconfig*.json`, `src/**` |
| 2 | BL-002 | Jest + ts-jest: unit and component projects, coverage 85% lines overall / 90% `src/filter/`, `src/testing/` excluded | `jest.config.js` |
| 3 | BL-003 | ESLint flat config (typescript-eslint) with `no-restricted-imports` for `src/testing/` from production code, proven by a test | `eslint.config.mjs`, `src/__tests__/lint-boundary.test.ts` |
| 4 | BL-004 | Protos vendored unmodified: `proto/sc/game/telemetry/v1/{api,types}.proto`, `proto/LICENSE`, `proto/NOTICE`, `proto/LICENSES/*`, `proto/SOURCE.md` (repo, tag, commit, SHA-256 per file) | `proto/**`, `src/telemetry/proto-files.test.ts` |
| 5 | BL-005 | Config schema and loader: Zod schema for every §5.5 variable, defaults, `.env`, one aggregated error, exit code 1, non-loopback warning | `src/config/schema.ts`, `src/config/load-config.ts` |
| 6 | BL-006 | Whitelist loader and default file with the six v1 types | `src/types/sc-event-types.ts`, `src/config/whitelist.ts`, `config/whitelist.yaml` |
| 7 | BL-007 | Logger with secret redaction (path + value based), redacting config serializer, status-line helper | `src/logging/logger.ts`, `src/logging/redact.ts`, `src/logging/status-line.ts` |
| 8 | BL-008 | InternalEventV2 subset types with BitBrat `ee2c386` header; §4.6 example type-checks | `src/types/internal-event-v2.ts` |
| 9 | BL-009 | Entry point: load config → redacted summary → idle until SIGINT/SIGTERM → exit 0; config error → exit 1 | `src/index.ts`, `src/app.ts` |
| 10 | BL-010 | `.env.example` and README dev section | `.env.example`, `README.md` |
| 11 | BL-011 | Validation: `scripts/validate.sh` (durable) + sprint `validate_deliverable.sh` | `scripts/validate.sh`, `planning/sprint-2-c04742/validate_deliverable.sh` |
| 12 | BL-012 | CI: GitHub Actions on push and pull request, Node 22, runs `scripts/validate.sh` | `.github/workflows/validate.yml` |
| 13 | BL-013 | `architecture.yaml` brought up to date (status, pinned toolchain, P-2/P-3 if approved) | `architecture.yaml` |
| 14 | BL-014 | Verification, retro, learnings, publication, sprint index | sprint artifacts |

Each item is one coherent commit (AGENTS.md 2.5.1), in that order. BL-001 to BL-003 land together if splitting them would leave a commit that can't build.

## 5. Deliverables

| Kind | Deliverables |
|---|---|
| Code | `src/config/`, `src/logging/`, `src/types/`, `src/index.ts`, `src/app.ts` |
| Tests | unit tests for config, whitelist, logger, status line, protos, lint boundary, entry; a component test that spawns the built process |
| Vendored | `proto/` (unmodified SDK files and licences) |
| Config | `config/whitelist.yaml`, `.env.example` |
| CI / validation | `.github/workflows/validate.yml`, `scripts/validate.sh`, `validate_deliverable.sh` |
| Docs | README dev section, `proto/SOURCE.md`, `architecture.yaml` updates, sprint artifacts |

## 6. Acceptance criteria (sprint level)

1. `npm ci && npm run build && npm run lint && npm test` pass locally and in CI (bootstrap Acceptance).
2. Missing required env vars give **one** error naming each missing variable, and exit code 1.
3. Every test named in the bootstrap *Tests* row exists and passes (mapped per item in `backlog.yaml`).
4. `validate_deliverable.sh` passes end to end, including start with a test `.env`, SIGTERM, exit 0.
5. Neither secret appears in any log output, error message or committed file.
6. `proto/` files are byte-identical to SDK `sc-5.0.5` (SHA-256 test) and the SDK licence files sit beside them.

## 7. Testing strategy

Per technical-architecture §7. This sprint has only the **unit** level plus one **component** test (process start/stop); mocks for gRPC and WebSocket arrive in sprints 3 and 5.

| Area | Tests (bootstrap *Tests* row) |
|---|---|
| Config | each required var missing, all reported in one error; each invalid value: URL scheme not `ws`/`wss`, path not `/ws/v1`, non-integer or non-positive numbers, unknown `SC_LINK_GATEWAY_MODE`, unknown `LOG_LEVEL`; defaults applied; `.env` read, real env wins; non-loopback endpoint warns, loopback (`127.0.0.1`, `localhost`, `::1`) doesn't; `SC_LINK_RAW_DROP` parsed to a trimmed list |
| Whitelist | valid file; unknown type rejected naming the entry; empty list allowed with a warning; missing file error naming the path; malformed YAML error |
| Logger | config dump and an error whose message and stack contain both secrets: neither value appears in captured output (§7.3) |
| Status line | formats every counter and both states; pure function, no timers this sprint |
| Protos | SHA-256 of each vendored file equals `proto/SOURCE.md`; `api.proto` loads with proto-loader (§4.5 options) and `sc.game.telemetry.v1.GameTelemetryService.TelemetryStream` resolves; `types.proto` loads |
| Lint boundary | ESLint on a production-path snippet importing `src/testing/` reports `no-restricted-imports`; a test file importing it doesn't |
| Types | a typed constant of the §4.6 example compiles (checked by `npm run build` / ts-jest) |
| Entry | unit: injected signal → shutdown → exit 0 for SIGTERM and SIGINT; config error → exit 1 with the aggregated message. Component (`*.component.test.ts`): spawn `node dist/index.js` with a test env, wait for the startup log, send SIGTERM, expect exit 0 and no secret in stdout |

Conventions: Jest fake timers for anything time based; no network; component tests named `*.component.test.ts`; `npm test` runs unit + component, `npm run test:component` runs component only. The component test needs `dist/`, so `pretest:component` and the component Jest project run `npm run build` first (no silent skip).

## 8. Deployment approach

`architecture.yaml` `runtime.deployment`: a local process on the player's machine, no cloud deployment. "Deployment" this sprint is `npm start` (= `node dist/index.js`) and the start/stop check in validation. No dry-run deploy step exists or is added.

## 9. Validation (`validate_deliverable.sh`)

`scripts/validate.sh` (durable, run by CI) does: `npm ci` → `npm run build` → `npm run lint` → `npm test -- --coverage` (thresholds enforced) → start `node dist/index.js` with a generated test `.env` in a temp dir, wait for the startup line, SIGTERM, expect exit 0 → run once with required vars unset, expect exit 1 and every missing name in stderr → `git grep` secret scan. `planning/sprint-2-c04742/validate_deliverable.sh` checks the sprint artifacts exist and YAML parses, then calls `scripts/validate.sh`. Later sprints extend `scripts/validate.sh`; it never shrinks.

## 10. Completion handoff and PR policy

| Item | Plan |
|---|---|
| Branch | `claude/project-thread-iwm4yv` (session restriction; logged deviation) |
| Push cadence | Commits are pushed as they are made, because this environment requires it (same as sprint 1, REQ-001a). |
| PR | Proposed (P-4): the LLM opens one PR to `main` at completion handoff and assigns Chris; Chris merges. If not approved, no PR is created. |
| Release | None this sprint (`version` stays `0.0.0`). |

## 11. Decisions for the human

| ID | Proposal | Why |
|---|---|---|
| P-1 | Pin **TypeScript 6.0.3**, not the latest 7.1.2, and add `typescript-eslint` to the dev set | ts-jest 29.4.16 requires `typescript <7` and typescript-eslint 8.79.0 requires `<6.1.0` (npm, 2026-12-29). Other deps take current stable versions (request-log REQ-002). `typescript-eslint` is the one addition to the plan's expected set: ESLint cannot parse TypeScript without it. |
| P-2 | Durable validation logic in `scripts/validate.sh`; each sprint's `validate_deliverable.sh` calls it | CI needs one stable path; a per-sprint path would change the workflow every sprint. |
| P-3 | The six v1 type names live in `src/types/sc-event-types.ts`; sprint 4's `src/filter/event-types.ts` imports them for its SDK map | The whitelist loader must reject unknown names this sprint (§4.1), before the mapper exists. |
| P-4 | LLM opens the PR at handoff (section 10) | Approving this plan counts as assigning PR creation (AGENTS.md 2.8). |

## 12. Dependencies and risks

| Item | Note |
|---|---|
| SDK access | `git clone --branch sc-5.0.5 https://github.com/cig-oss/starcitizen-sdk` works from this environment; the GitHub REST API for that repo does not. Vendoring uses git. |
| CI workflow push | Pushing `.github/workflows/*` may need a token with workflow scope. If the push is refused, BL-012 blocks and the file is handed to Chris to add. |
| CI evidence | Read via `gh api repos/cnavta/sc-link/actions/runs`. |
| Toolchain | P-1. Dependency set is the plan's expected set; nothing else is added without a plan amendment. |

## 13. Definition of Done

Project-wide DoD (AGENTS.md §3) plus: every backlog item `done` with evidence, sprint acceptance 1 to 6 met, `verification-report.md`, `retro.md`, `key-learnings.md`, `publication.yaml` written, sprint index regenerated, branch pushed. The human declares completion.
