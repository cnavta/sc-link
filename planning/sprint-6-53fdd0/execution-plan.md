# Execution Plan — sprint-6-53fdd0: End to end and POC run

Status: **approved** by Chris 2026-12-30T17:32:55Z (REQ-004), including P-1 to P-9 · Requests: REQ-001, REQ-002 · Backlog: [backlog.yaml](./backlog.yaml)

**What**: sc-link becomes one working pipeline. `npm start` wires telemetry → frame context → filter → mapper → FIFO → gateway relay, shuts down gracefully (close the stream, flush the FIFO for up to 2 s, close the socket, exit 0), and logs the 60 s status line. `npm run dev:mock` proves the whole process end to end against the mock telemetry server and mock gateway and runs in validation and CI. The README gets the runbook, example BitBrat routing rules and a manual POC checklist, and the checklist is run once with the game and a local BitBrat, with evidence.

**Built from**: [implementation-plan.md §6](../sprint-1-c8ce67/implementation-plan.md) (Sprint 6 bootstrap), [technical-architecture.md](../sprint-1-c8ce67/technical-architecture.md) §2, §4.6, §5 (entry row), §5.1, §5.3, §5.4, §6, §7.1, §7.3, §10, `architecture.yaml` (`components`, `configuration.env`, `invariants`, `validation`), BitBrat at `ee2c386` (`src/services/api-gateway/ingress.ts`, `documentation/tutorials/lurk-command.md`, `documentation/guides/dev-mcp-messaging.md`). Where they differ from this plan, they win; `architecture.yaml` wins over all.

---

## 1. Objective

One `npm start` that relays real Star Citizen events to a local BitBrat as `external.sc.*` events that BitBrat routes by rule, proven automatically by `dev:mock` on every push, and proven once by hand with the game, with a runbook that lets Chris repeat the setup.

## 2. Current state (REQ-002 discovery)

| Area | State on `main` (8efefc1) | Sprint 6 action |
|---|---|---|
| Entry | `src/index.ts` calls `startApp` (`src/app.ts`): config, whitelist, logger, telemetry client, `processFrame`, mapped events to `AppDeps.onEvent` at `debug` | attach the relay there (BL-004) |
| Relay | `GatewayRelay` + `attachRelayLogging` (`src/relay/`), fully tested, not attached; `stop()` keeps queued events; emits `fatal {exitCode: 1}` | add `flush(timeoutMs)` (BL-002); app turns `fatal` into exit 1 |
| Shutdown | SIGINT/SIGTERM → `telemetry.stop()` → exit 0 | full ordering with the 2 s flush (BL-003) |
| Status line | `formatStatusLine` + `StatusCounters`; counters already updated by telemetry, filter and relay logging; no timer | 60 s timer and a final line at shutdown (BL-005, P-2) |
| Mock telemetry | one frame script for every connection; behaviours: fail on connect / after N, stall, end, repeat; `stop`/`restart` on the same port | per-connection frame scripts (BL-001) |
| Mock gateway | 401, ready permissions, frame record, `failId`, `dropAll`, `answerPings`, `sendRaw`, `waitFor` | reuse as is |
| Validation | `scripts/validate.sh`: install, build, typecheck, lint, coverage gates, open-handle run, soak, runtime `waiting_for_game` check, config check, secret scan; CI runs it on Node 24 | add `dev:mock` as the runtime health check; keep every step (BL-008) |
| Docs | README covers both connection state tables and the relayed event shape; says the relay is not attached | runbook, routing rules, checklist (BL-009 to BL-011) |
| Tests | 40 suites, 534 tests, all pass (container Node 22.24.0; CI Node 24) | extend |
| Dependencies | all pinned since sprint 2 | **no new dependency** |
| BitBrat | `origin/main` = `ee2c386` (no drift); the `externalEvent` patch is on branch `feature/sprint-385-934upo-…` (`2446a53`) and deployed on staging, not on `main` (REQ-003) | P-1 |

## 3. Scope

**In** (bootstrap *In scope*): pipeline wiring in `src/app.ts` (telemetry → frame context → filter → mapper → FIFO → relay); graceful shutdown (close stream, flush FIFO for up to 2 s, close socket, exit 0) and relay `fatal` → exit 1; the 60 s status line; `npm run dev:mock` (mock telemetry + sc-link as a child process + mock gateway, scripted scenario, non-zero exit on any failed assertion) in validation and CI; README runbook; example routing rules for the six types (one to `llm-bot` with a prompt annotation); manual POC checklist; one manual POC run with the game and evidence.

**Out**: packaging, installers, derived events, game actions (technical-architecture §9); any BitBrat code change (the `externalEvent` patch is done in BitBrat sprint-385-934upo, P-1); a real release or tag (P-8); acknowledgement-based delivery (§5.3).

## 4. Design summary

| Module | Change | Test seam |
|---|---|---|
| `src/testing/mock-telemetry-server.ts` | `ConnectionBehaviour.frames?: TelemetryFrame[]` overrides the frame list for that connection, so a scenario can send different frames before and after a reconnect | its component test |
| `src/relay/gateway-client.ts` | `flush(timeoutMs): Promise<{ sent: number; left: number }>` resolves when the FIFO is empty or the time is up, whichever is first; it never opens a socket or waits for one that isn't `ready`; `enqueue` after flush starts still works until `stop` | fake socket + fake timers |
| `src/app.ts` | builds `GatewayRelay` from `config.gateway` / `config.link` (`AppDeps.socketFactory` injectable), `attachRelayLogging`, `onEvent` → `relay.enqueue`; starts telemetry and relay; status timer; one `shutdown(reason)` path for signals and relay `fatal` | existing `AppDeps` seams (fake transport, fake socket, log destination, fake timers) |
| `src/app.ts` shutdown | order: (1) stop status timer and `telemetry.stop()` (no new events), (2) `relay.flush(2000)`, (3) `relay.stop()`, (4) final status line, (5) exit. Signal → 0; relay `fatal` → skip the flush, exit 1. Events still queued after 2 s are logged once at `warn` with the count. A second signal while stopping is ignored (the 2 s cap bounds the wait) | unit tests with fake timers |
| Status line | every 60 s at `info` (`formatStatusLine` with telemetry and gateway state, counters, uptime); interval injectable through `AppDeps.statusIntervalMs` for tests only, no new env var; plus one final status line when stopping (P-2) | fake timers, log capture |
| `src/testing/dev-mock.ts` → `npm run dev:mock` | parent process: starts the mock gateway, writes a temp `.env` (fresh random passphrase and token, short `SC_TELEMETRY_STALL_MS`), spawns `node dist/index.js` from an empty temp dir, reserves a free port for the game but **doesn't** start the mock telemetry server yet, then walks the scenario (§8.1), captures stdout/stderr, checks every assertion, prints a pass/fail summary and exits non-zero on any failure or on a 60 s overall timeout | runs in validation and CI |
| `config/bitbrat/routing-rules/*.json` | six example rules in BitBrat's `routing_rules` shape (`id`, `enabled`, `priority`, `description`, `logic` JsonLogic string on `type`, `enrichments`, `routing`); `actor.dead` goes to `llm-bot` with a prompt annotation; a unit test checks each file parses, its JsonLogic matches only its own type and the six cover the default whitelist (P-6) | unit test with `json-logic` evaluated by a tiny local matcher (no new dependency) |

## 5. Work breakdown (order = backlog priority order)

| # | Backlog | Outcome | Main files |
|---|---|---|---|
| 1 | BL-001 | Mock telemetry server: per-connection frame scripts | `src/testing/mock-telemetry-server.ts` |
| 2 | BL-002 | `GatewayRelay.flush(timeoutMs)` | `src/relay/gateway-client.ts` |
| 3 | BL-003 | Pipeline wiring: mapped events reach the relay; relay `fatal` → exit 1 | `src/app.ts` |
| 4 | BL-004 | Graceful shutdown order and the 2 s flush limit | `src/app.ts` |
| 5 | BL-005 | 60 s status line and the final status line | `src/app.ts` |
| 6 | BL-006 | End-to-end secrets: neither secret in any app log line or error across the wired pipeline | `src/app.test.ts`, component test |
| 7 | BL-007 | `dev:mock` harness: child process, temp `.env`, log capture, scenario driver | `src/testing/dev-mock.ts`, `package.json` |
| 8 | BL-008 | `dev:mock` scenario and assertions (§8.1) | `src/testing/dev-mock.ts` |
| 9 | BL-009 | Validation: `dev:mock` as the runtime health check in `scripts/validate.sh` (CI), sprint script | `scripts/validate.sh`, `planning/sprint-6-53fdd0/validate_deliverable.sh` |
| 10 | BL-010 | Example routing rules for the six types | `config/bitbrat/routing-rules/` |
| 11 | BL-011 | README runbook | `README.md` |
| 12 | BL-012 | Manual POC checklist in the README | `README.md` |
| 13 | BL-013 | `architecture.yaml` and technical-architecture updates | docs |
| 14 | BL-014 | BitBrat readiness for the POC run (token, rules loaded, `externalEvent` per P-1) | external, recorded here |
| 15 | BL-015 | Manual POC run with the game and evidence | `verification-report.md` |
| 16 | BL-016 | Verification, retro, learnings, publication, sprint index, PR | sprint artifacts |

Each item is one coherent commit (AGENTS.md 2.5.1), in that order. BL-001 and BL-002 are independent; BL-003 to BL-006 build on BL-002; BL-007 and BL-008 need BL-001 and BL-003 to BL-005; BL-010 to BL-013 are docs and can run any time after BL-005; BL-014 and BL-015 need Chris and a running BitBrat.

## 6. Deliverables

| Kind | Deliverables |
|---|---|
| Code | wired pipeline, shutdown and status timer in `src/app.ts`; `GatewayRelay.flush` |
| Test support | per-connection frames in `src/testing/mock-telemetry-server.ts`; `src/testing/dev-mock.ts` |
| Tests | unit: shutdown ordering, 2 s flush limit, `fatal` → exit 1, status timer, final line, `flush` cases, routing-rule files; component: wired app against the mock gateway (events relayed; secrets absent); end to end: `npm run dev:mock` |
| CI / validation | `dev:mock` step in `scripts/validate.sh` (CI picks it up); sprint `validate_deliverable.sh` |
| Config | `config/bitbrat/routing-rules/*.json` (six example rules) |
| Docs | README runbook, routing-rule instructions, manual POC checklist, Status section; `architecture.yaml` (`components` entry/pipeline, shutdown, status line, `validation`); technical-architecture §5 entry row and §5.4 note on the final status line |

## 7. Acceptance criteria (sprint level)

1. `npm start` relays each whitelisted event from the telemetry stream to the configured gateway (component test with the mock gateway, and `dev:mock`).
2. SIGINT/SIGTERM: stream closed first, FIFO flushed for at most 2 s, socket closed, final status line, exit 0; relay `fatal` exits 1 (unit tests).
3. The status line appears every 60 s at `info` with both states and every counter (fake timers).
4. `npm run dev:mock` passes every §8.1 assertion and exits non-zero when any fails (shown once by a deliberately broken run during development, recorded in the request log).
5. `dev:mock` runs in `scripts/validate.sh`, so in CI, and passes there; every earlier validation step still runs.
6. Neither secret appears in any captured log line or error of the wired app or `dev:mock`.
7. Six example routing rules exist, each matches only its own type, and the README says how to load them.
8. The README runbook covers: enable telemetry in game, passphrase, BitBrat token, routing rules, configuration, running, reading the status line, troubleshooting each telemetry (§5.1) and gateway (§5.3) state.
9. The manual checklist is run once with the game and a local BitBrat, with logs and trace output in `verification-report.md` (bootstrap *Acceptance*), or any unrun row is an exception Chris accepts (P-7).
10. Coverage gates still hold (85% overall, 90% `src/filter/`); `validate_deliverable.sh` passes end to end; no open handle leaks.

## 8. Testing strategy

Per technical-architecture §7. Unit tests use Jest fake timers and the existing fake telemetry transport and fake gateway socket; component tests use the real mock servers on loopback ephemeral ports; `dev:mock` runs the real built process.

### 8.1 `dev:mock` scenario (bootstrap *Tests* row)

| Step | Action | Assert |
|---|---|---|
| 1 | Mock gateway up; sc-link started; game port reserved but closed | `sc-link started`; `telemetry state waiting_for_game`; gateway `ready` |
| 2 | "Game starts": mock telemetry server starts on the reserved port; connection 1 frames: in-menu, then one event of each of the six types, one unknown event type, one resent frame (`repeatAt`) | telemetry `streaming` |
| 3 | Wait for six frames at the gateway | exactly six `event.inject.v2` frames, one per type, in stream order, each `payload.event` valid against the InternalEventV2 schema and the §4.6 shape (type, `identity.external.id` = player id, `externalEvent.rawPayload`) |
| 4 | Gateway drop: `dropAll()` and refuse for about 2 s while connection 2's frames carry two more events | gateway `waiting_for_gateway`; after reconnect both arrive, in order, after the first six |
| 5 | Telemetry stall: connection 2 goes silent | telemetry `stalled`, then a new session `streaming` (connection 3, in-menu frames only, so nothing is re-emitted) |
| 6 | SIGTERM | exit code 0 within 3 s; the final status line's counters match: `relayed` = 8, `droppedAsResend` ≥ 1, `droppedByWhitelist` ≥ 1, `droppedByBuffer` = 0, `gatewayErrors` = 0 |
| 7 | Whole run | the unknown type and the resent event never reach the gateway; no duplicate `metadata.id`; neither the passphrase nor the token appears in stdout, stderr or any error |

### 8.2 Per item

| Area | Tests | Item |
|---|---|---|
| Mock telemetry | per-connection `frames` override; connections without one fall back to `frames` | BL-001 |
| Flush | empty FIFO resolves at once; ready socket drains in order under pacing; not ready → resolves at the deadline with `left` > 0; never exceeds `timeoutMs` (fake timers) | BL-002 |
| Wiring | a mapped event from the fake transport reaches the mock gateway as `event.inject.v2` (component); `frame` mode sends a plain frame; relay `fatal` → one error line, exit 1 | BL-003 |
| Shutdown | order stream → flush → socket → final line → exit 0; flush capped at 2 s with queued events and a dead gateway (fake timers), `warn` with the count; second signal ignored | BL-004 |
| Status line | first line at 60 s, then every 60 s; final line on stop; timer cleared (no open handle) | BL-005 |
| Secrets | capture every app log line and error across startup, telemetry auth failure, gateway 401, ready timeout, permission fatal, shutdown; neither secret present | BL-006 |
| End to end | §8.1, and a broken run (e.g. a non-whitelisted type forced through) fails with a non-zero exit | BL-007, BL-008 |
| Routing rules | each file parses; JsonLogic `==` on `type` matches its own type only; the six types equal the default whitelist; one rule targets `llm-bot` with a prompt annotation | BL-010 |

## 9. Deployment approach

`architecture.yaml` `runtime.deployment`: a local process on the player's machine (Windows Node on the gaming PC, per sprint 3's WSL2 finding), no cloud deployment and no dry-run deploy step. BitBrat runs as Chris's local stack (`npm run local` in the BitBrat repo). The routing rules are loaded into that stack's `routing_rules` table by hand, as the README describes.

## 10. Validation (`validate_deliverable.sh`)

Bootstrap: full `validate_deliverable.sh` with `dev:mock` as the runtime health check. `scripts/validate.sh` keeps every earlier step (including the `waiting_for_game` runtime check, which now also runs with the relay attached) and adds `npm run dev:mock`. CI runs `scripts/validate.sh` on Node 24, so `dev:mock` runs on every push and pull request. `planning/sprint-6-53fdd0/validate_deliverable.sh` checks the sprint artifacts and backlog evidence, then calls `scripts/validate.sh`. It never shrinks.

## 11. Decisions for the human

| ID | Proposal | Why |
|---|---|---|
| P-1 | **BitBrat `externalEvent` patch (entry condition, resolved by REQ-003).** Chris reports the patch is on BitBrat branch `feature/sprint-385-934upo-preserve-raw-event-properties-` (head `2446a53`, not yet on `main`) and deployed on staging. `handleEventInject` there starts from the client's event, so `externalEvent.rawPayload` is kept, and the gateway still owns `v`, `correlationId` default, `ingress.principal`. Proposal: run the manual POC against a BitBrat that has this patch, either the staging gateway (`wss://`, already deployed) or a local stack on that branch; sc-link needs no change either way. `frame` mode stays the fallback only | The bootstrap's entry condition is met by a deployed BitBrat with the patch; which BitBrat to use for the run is Chris's call at BL-014 |
| P-2 | Status line every 60 s, plus one final status line when sc-link stops. No new env var; tests shorten the interval through `AppDeps` | §5.4 fixes 60 s. The final line gives `dev:mock` and the manual run exact counters without waiting a minute, and is useful on every stop |
| P-3 | Shutdown order: stop telemetry, flush up to 2 s (only while `ready`; it never waits to reconnect), stop the relay, final status line, exit 0. Leftover events are logged once at `warn` with the count. A second signal while stopping is ignored | §5 entry row fixes the steps and the 2 s; the rest keeps stop time bounded and the loss visible |
| P-4 | Relay `fatal` (missing `event:inject` in `inject` mode) stops telemetry and the relay without a flush and exits 1 | Sprint 5 P-3 left the exit to the entry; a flush is pointless when the gateway refuses every event |
| P-5 | `dev:mock` is a compiled script in `src/testing/dev-mock.ts` (run as `node dist/testing/dev-mock.js`) with both mocks in the parent and sc-link as a real child process from `dist/index.js`; a 60 s overall timeout | Matches the bootstrap's "sc-link as a child process" and the existing soak pattern; tests the real entry, env loading and signals |
| P-6 | Example routing rules as six JSON files under `config/bitbrat/routing-rules/` in BitBrat's `routing_rules` shape, loaded by hand into Chris's local BitBrat (README gives the SQL). Five go to the default path with a short candidate text; `actor.dead` goes to `llm-bot` with a prompt annotation. Exact enrichment fields are checked against BitBrat `ee2c386` while writing them | The rules belong to BitBrat's database, not sc-link's code; files keep them reviewable and repeatable without changing BitBrat |
| P-7 | Manual POC run as a short joint session: Chris runs the game and BitBrat on the gaming PC (Windows Node, `npm.cmd start`), the LLM prepares the `.env` checklist and collects logs and `fleet trace` output into `verification-report.md`. The run is the sprint's acceptance gate; any row that can't be run is listed as an exception for Chris to accept | The bootstrap makes the manual run part of acceptance (unlike sprint 3's optional check) and notes it needs Chris at the game |
| P-8 | No version bump and no `v1.0.0` tag in this sprint. Chris decides after the POC run; the LLM can then prepare release notes | The bootstrap asks to decide this at sprint start; release is always a human task (AGENTS.md law 6) |
| P-9 | As in sprints 2 to 5: the LLM opens one PR to `main` at completion handoff and assigns Chris; Chris merges | Approving this plan counts as assigning PR creation (AGENTS.md 2.8) |

## 12. Dependencies and risks

| Item | Note |
|---|---|
| Sprints 3, 4, 5 | Complete (normal) on `main` 8efefc1 (entry condition met) |
| BitBrat patch | On BitBrat branch `feature/sprint-385-934upo-…` and on staging, not yet on `main` (P-1). A BitBrat without it drops `externalEvent` |
| BitBrat target and token | Chris needs a BitBrat with the patch (staging, or a local stack on the patch branch), an `api_tokens` row with `event:inject`, and the six rules loaded (BL-014) |
| Live game | First live run of sc-link with the game: sprint 3's check was never passed (WSL2 loopback). Windows Node on the gaming PC is the documented path |
| `dev:mock` timing | Real processes and sockets in CI; waits use log-line polling with generous timeouts and short configured intervals, never fixed sleeps as assertions |
| At-most-once | An event written just before a gateway drop can be lost (§5.3); `dev:mock` drops the socket while no event is in flight, and the manual run notes any loss through the counters |

## 13. Definition of Done

Project-wide DoD (AGENTS.md §3) plus: every backlog item `done` with evidence (or deferred by Chris), sprint acceptance 1 to 10 met, `verification-report.md`, `retro.md`, `key-learnings.md`, `publication.yaml` written, sprint index regenerated, branch pushed. The human declares completion.
