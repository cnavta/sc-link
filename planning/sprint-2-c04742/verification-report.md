# Verification Report — sprint-2-c04742 (Foundation)

**Result**: every approved backlog item (BL-001 to BL-013) is `done` with evidence; BL-014 is this handoff. All six sprint acceptance criteria (execution-plan section 6) are met. No partial or deferred items. Two deviations, both recorded and reversible (DEV-001 uuid pin, typescript-eslint addition approved as P-1).

## 1. Sprint acceptance

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | `npm ci && npm run build && npm run lint && npm test` pass locally and in CI | met | `scripts/validate.sh` local pass; CI success on [c0ff73f](https://github.com/cnavta/sc-link/actions/runs/52607731450) and [7bb5021](https://github.com/cnavta/sc-link/actions/runs/52607823973) |
| 2 | Missing required env vars: one error naming each, exit 1 | met | `src/config/load-config.test.ts`, `src/app.test.ts`, `src/index.component.test.ts`, validate.sh config check |
| 3 | Every test in the bootstrap *Tests* row exists and passes | met | section 3 below |
| 4 | `validate_deliverable.sh` passes, incl. start, SIGTERM, exit 0 | met | section 4 below |
| 5 | Neither secret in logs, errors or committed files | met | logger, config, app and component tests; validate.sh runtime grep and `git grep` scan |
| 6 | `proto/` byte-identical to SDK `sc-5.0.5`, licences beside it | met | `src/telemetry/proto-files.test.ts` (6 SHA-256 checks), `proto/SOURCE.md` |

## 2. Backlog reconciliation

| Item | Status | Acceptance verified by |
|---|---|---|
| BL-001 Scaffold | done | `package.json` (MIT, Node >=22, exact pins), lockfile, strict tsconfig; build ok |
| BL-002 Jest + coverage | done | two projects; threshold failure demonstrated, then removed |
| BL-003 ESLint boundary | done | `lint-boundary.test.ts` 3 tests |
| BL-004 Protos | done | `proto-files.test.ts` 9 tests |
| BL-005 Config | done | `load-config.test.ts` 38 tests |
| BL-006 Whitelist | done | `whitelist.test.ts` 16 tests |
| BL-007 Logger | done | `logger.test.ts` 8, `status-line.test.ts` 2 |
| BL-008 Types | done | `internal-event-v2.test.ts` 2; type-checking under Jest proven |
| BL-009 Entry | done | `app.test.ts` 6, `index.component.test.ts` 2 |
| BL-010 .env.example, README | done | `env-example.test.ts` 4 |
| BL-011 Validation | done | `scripts/validate.sh` pass; sprint wrapper pass (section 4) |
| BL-012 CI | done | two successful runs |
| BL-013 architecture.yaml | done | YAML parses; tests reading it pass |
| BL-014 Handoff | done | this report, retro, key-learnings, publication.yaml, sprint index; PR #3 merged (8c520f9) with CI green on its head |

No item is `blocked`, `deferred` or `cancelled`.

## 3. Bootstrap *Tests* row → tests

| Required test | Where |
|---|---|
| Config: each required var missing, one error lists all | `load-config.test.ts` "reports every missing…", "reports %s alone…" |
| Config: bad URL scheme, path not `/ws/v1`, non-integer numbers, unknown mode | `load-config.test.ts` "invalid values" table (13 cases, plus credentials-in-URL) |
| Config: defaults applied | "applies every default" |
| Config: non-loopback warning | "loopback warning" (5 loopback, 4 non-loopback) |
| Whitelist: valid, unknown rejected, empty with warning, missing file | `whitelist.test.ts` |
| Logger: neither secret in a config dump or an error containing them | `logger.test.ts` |
| Protos: SHA-256 matches SDK release; both files load with proto-loader | `proto-files.test.ts` |
| Entry: SIGTERM and SIGINT exit 0 | `app.test.ts` (both signals), `index.component.test.ts` (real process, SIGTERM) |

## 4. Validation run

`bash planning/sprint-2-c04742/validate_deliverable.sh` (artifacts, YAML, backlog evidence, then `scripts/validate.sh`) — result recorded in request-log REQ-015:

```
exit 0 at 2026-12-29T20:34:33Z
📄 artifacts present · 🧾 6 YAML files parse · 📋 no done item without evidence
build ok · typecheck ok · lint ok
Test Suites: 11 passed · Tests: 91 passed · Lines 97.22% (175/180) · Branches 87.96%
runtime: started, stopped on SIGTERM with exit 0, no secret in output
config: exit 1 naming SC_TELEMETRY_PASSPHRASE, BITBRAT_GATEWAY_URL, BITBRAT_API_TOKEN, SC_LINK_PLAYER_ID
secret scan clean · ✅ Validation complete.
```

## 5. Deviations from the execution plan

| ID | Deviation | Why | Reversible |
|---|---|---|---|
| DEV-001 | uuid pinned to 11.1.1, not latest 14.0.3 | uuid 12+ is ESM-only; Jest's CommonJS runtime can't load it (`esm-interop.test.ts`) | yes; or replace with a `node:crypto` UUID v5 in sprint 4 |
| DEV-003 | `isolatedModules` removed from tsconfig; ts-jest advisory TS151002 silenced | with it on, ts-jest skipped type-checking and type tests passed vacuously | yes |
| — | `npm run typecheck` added; credentials in `BITBRAT_GATEWAY_URL` rejected | small hardening beyond the plan | yes |

(DEV-002 is a note, not a deviation: the lint-boundary test spawns the ESLint CLI.)

## 6. Known issues

- `npm audit`: moderate advisories in `glob`/`minimatch` via Jest 30.5 (dev only, not shipped). The suggested fix downgrades Jest.
- CI uses `actions/checkout@v4` and `actions/setup-node@v4`; newer majors may exist. Runs succeed.

## 7. Completion

PR [#3](https://github.com/cnavta/sc-link/pull/3) merged 2026-12-29T20:39:30Z (8c520f9); CI succeeded on its head d0c0d81. Chris declared "Sprint complete" 2026-12-29T20:40:45Z (REQ-016): `status: complete`, `completionMode: normal`.
