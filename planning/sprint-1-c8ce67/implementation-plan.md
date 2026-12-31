# sc-link v1: Implementation Plan

Sprint `sprint-1-c8ce67` · BL-002 · REQ-004, REQ-006 · Status: **accepted** (revised for consistency and testing, REQ-006; accepted at sprint completion, REQ-008)

**What**: the order in which sc-link v1 gets built, as five implementation sprints (2 to 6) after this planning sprint, plus one small BitBrat-side change. Each sprint ends with something that runs and is tested.

**Built from**: [technical-architecture.md](./technical-architecture.md) (accepted, decisions A1-A4) and `architecture.yaml`. Where this plan and either of those differ, they win.

**How to use a bootstrap section**: when the human says "Start sprint" for sprint N, the LLM reads that sprint's bootstrap first. It gives the goal, entry conditions, what to read, the backlog seeds and the acceptance bar. It is the input to that sprint's `execution-plan.md` and `backlog.yaml` (AGENTS.md §2.4), not a replacement for them. The human still approves each sprint's plan.

---

## 1. Sprint overview

| Sprint | Theme | Outcome you can see | Depends on |
|---|---|---|---|
| 1 (this) | Scope and planning | Architecture, this plan | — |
| 2 | Foundation | `npm run build`, `npm test`, `validate_deliverable.sh` pass on an empty-but-real app; config validates; protos vendored | 1 |
| 3 | Telemetry client | sc-link connects to a mock `GameTelemetryService`, streams frames, survives every error status | 2 |
| 4 | Filter and envelope mapper | Fixture frames turn into correct `external.sc.*` InternalEventV2 objects | 2 (3 for live frames) |
| 5 | Gateway relay | Envelopes reach a mock api-gateway in both modes, with reconnect, buffer and pacing | 2, 4 |
| 6 | End to end and POC run | `npm start` relays real game events to a local BitBrat; runbook written | 3, 4, 5, BitBrat patch |
| 7 (after v1) | Derived events | State changes in the frame (location, quantum travel, contract objective, low fuel, missile warning) arrive in BitBrat as their own whitelisted `external.sc.*` types | 6 |
| BitBrat (separate) | Keep `externalEvent` in `event.inject.v2`; sc-link token and routing rules | Raw section arrives in BitBrat | none; must land before sprint 6 |

Sprints 3 and 4 are independent once sprint 2 is done and can run in either order. The BitBrat change can run any time, in the BitBrat repo under its own sprint protocol.

```
S1 ─► S2 ─┬─► S3 ─────────┐
          └─► S4 ─► S5 ───┴─► S6
BitBrat patch (any time) ─────► S6
```

### Cross-sprint conventions

| Topic | Rule |
|---|---|
| Branch | Each sprint uses the branch the session is allowed to push to; the deviation from `feature/<sprint-id>-…` is logged in the manifest (as in sprint 1). |
| Dependencies | Pick the current stable versions at sprint 2 and pin them in `package-lock.json`. Expected set: `@grpc/grpc-js`, `@grpc/proto-loader`, `ws`, `uuid`, `zod`, `pino`, `yaml`, `dotenv`; dev: `typescript`, `jest`, `ts-jest`, `@types/*`, `eslint`. Adding anything else is a plan item. |
| Secrets | No sprint logs or commits the passphrase or the token. Every logging test includes a "secret never appears" assertion where secrets are in scope. |
| Tests | Follow technical-architecture §7 (levels, test doubles, required invariant tests, conventions). Every bootstrap below has a **Tests** row naming the tests that sprint must add; a sprint is not done until they pass in `validate_deliverable.sh` and CI. |
| Test doubles | The mock telemetry server, mock gateway and fixtures live in `src/testing/` (technical-architecture §7.2). Each is built in the sprint that first needs it and reused afterwards. |
| Validation | Each sprint's `validate_deliverable.sh` extends the previous one; it never shrinks. |
| architecture.yaml | Any design change found during a sprint is surfaced to the human and written to architecture.yaml in that sprint. |

---

## 2. Sprint 2: Foundation

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | A real, buildable, testable TypeScript project with config loading, logging, the vendored SDK protos and CI, so later sprints only add features. |
| **Entry conditions** | Sprint 1 complete; architecture accepted. Node 22 (`.nvmrc`). |
| **Read first** | `architecture.yaml` (`runtime`, `configuration`, `invariants`); technical-architecture §3 (licence row), §4.1 (whitelist format), §5 (components), §5.4 (observability), §5.5 (config), §7 (testing); AGENTS.md §6 (structure), §7 (style), §2.6 (validation script). |
| **In scope** | `package.json` scripts (`build`, `test`, `test:component`, `lint`, `start`); `tsconfig.json` strict; Jest + ts-jest with coverage thresholds (§7.4); ESLint, including a rule that production code can't import `src/testing/`; `src/config/` (Zod schema for every §5.5 variable, `.env` support, whitelist file loader per §4.1, loopback warning); `src/logging/` (pino with redaction paths for both secrets, status-line helper); `src/types/internal-event-v2.ts` (the InternalEventV2 subset, header comment naming BitBrat commit `ee2c386`); `proto/` vendored unmodified from SDK `sc-5.0.5` with `LICENSE` and `NOTICE`; `config/whitelist.yaml` with the six v1 types; `.env.example`; `src/index.ts` that loads config, logs a redacted summary, and exits cleanly on SIGINT/SIGTERM; `validate_deliverable.sh`; GitHub Actions workflow running it on push and pull request. |
| **Out of scope** | Any network I/O (gRPC, WebSocket). |
| **Backlog seeds** | Project scaffold and scripts · Lint and coverage config · Config schema and loader · Whitelist loader · Logger with secret redaction · Vendor protos with licence files · InternalEventV2 types · Entry point and shutdown · Validation script · CI workflow |
| **Tests** | Config: each required variable missing (one error lists all of them), each invalid value (bad URL scheme, path not `/ws/v1`, non-integer numbers, unknown mode), defaults applied, non-loopback warning. Whitelist: valid file, unknown type rejected, empty list allowed with a warning, missing file error. Logger: neither secret appears in output for a config dump or an error that contains them (§7.3). Protos: SHA-256 of each vendored file matches the SDK release; both files load with proto-loader. Entry: SIGTERM and SIGINT exit 0. |
| **Acceptance** | `npm ci && npm run build && npm run lint && npm test` pass locally and in CI. Missing required env vars produce one clear error naming each missing variable and exit code 1. All tests in the Tests row exist and pass. |
| **Validation** | `validate_deliverable.sh`: install, build, lint, test with coverage, start with a test `.env` and send SIGTERM, expect exit 0. There is no runtime health endpoint; the start-and-stop check is the health check until sprint 6 adds `dev:mock`. |
| **Risks / questions** | None open. sc-link is MIT (`LICENSE`, REQ-007): set `"license": "MIT"` in `package.json`, and keep the SDK licence files inside `proto/` so the two licences stay separate. |

---

## 3. Sprint 3: Telemetry client

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | sc-link holds a stable `TelemetryStream` to the game and emits decoded frames, handling every documented failure without crashing or retry-storming. |
| **Entry conditions** | Sprint 2 complete (config, logger, protos, CI). |
| **Read first** | technical-architecture §3 (source facts), §4.5 (proto-loader options), §5.1 (state machine), §5.2 (frame handling), §7.2 (mock telemetry server); SDK `docs/telemetry-service.md` (Passphrase section) and `api.proto`. |
| **In scope** | `src/telemetry/proto-loader.ts`; `src/telemetry/telemetry-client.ts` (connect with `authorization: Bearer` metadata, typed `frame` / `state` events, states `connecting`, `waiting_for_game`, `auth_failed`, `throttled`, `streaming`, `stalled`); `src/telemetry/backoff.ts` (1 s → 30 s, ×2, ±20% jitter); `src/telemetry/frame-context.ts` (contract details by revision, sequence tracking, resend detection and local drop); `linkSessionId` per connect; `src/testing/mock-telemetry-server.ts` with every capability in §7.2; first fixture frames in `src/testing/fixtures/frames/` with the encode/decode check. |
| **Out of scope** | Filtering and mapping (frames are counted and logged at `debug` only). |
| **Backlog seeds** | Proto loader · Stream client with metadata auth · Connection state machine · Backoff and jitter · Stall detection · Frame context cache · Resend detection · Mock telemetry server · Fixture frames and schema check · State-change logging |
| **Tests** | Unit (fake timers): backoff sequence and cap, jitter bounds; every state transition in §5.1 including mid-stream `UNAUTHENTICATED` and unknown status codes; `auth_failed` never retries faster than 30 s; `throttled` waits ≥ 2 s; stall after `SC_TELEMETRY_STALL_MS`; frame context keeps contract details across frames without them and replaces them on a new revision; resend frames dropped and counted. Component (mock server): frames arrive in order; wrong passphrase → `auth_failed`; server restart → reconnect with a new `linkSessionId`; silence → `stalled` → reconnect; repeated connect/drop cycles leave no leaked timers or listeners (Jest `--detectOpenHandles` clean). Secrets: passphrase absent from all logs and errors in these paths. |
| **Acceptance** | All tests in the Tests row pass; no per-frame logging at `info`; a run against the mock server at 20 frames/s for 60 s (fake or real time) shows stable memory (no growth beyond the frame context). |
| **Validation** | Adds `npm run test:component` with the mock server to `validate_deliverable.sh`. Optional manual check against the running game, logged in `request-log.md` if done. |
| **Risks / questions** | grpc-js reports "game not running" and "no passphrase in game" both as `UNAVAILABLE`, hence the single `waiting_for_game` state (technical-architecture §5.1). The SDK's Rust client notes reconnect waits up to about 36 s on Windows; our 30 s cap is close enough. |

---

## 4. Sprint 4: Filter and envelope mapper

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | A pure, fully tested function that turns one telemetry event plus its frame into the exact InternalEventV2 the architecture specifies, and a whitelist that drops everything else. |
| **Entry conditions** | Sprint 2 complete. Sprint 3 not required: if it hasn't run, this sprint creates the fixture folder and the encode/decode check. |
| **Read first** | technical-architecture §4 (the whole section is the spec), §1 (A2 naming, A4 raw section), §5.2 (per-event error handling), §7.3; `architecture.yaml` `event-filter`, `event-mapper`; BitBrat `src/types/events.ts` at `ee2c386` for field types. |
| **In scope** | `src/filter/event-types.ts` (SDK type → `external.sc.*` type and `kind`, §4.1); `src/filter/whitelist.ts`; `src/filter/context.ts` (normalized context, §4.5); `src/filter/envelope-mapper.ts` (§4.2 field by field, `identity.external.id` from `SC_LINK_PLAYER_ID`, deterministic UUID v5 `correlationId`, `rawPayload` = full frame minus `SC_LINK_RAW_DROP` paths); fixtures covering each of the six events in different situations (on foot, seated in a vehicle, in menu, no actor sub-frame, contract present, location unknown). |
| **Out of scope** | Sending anything. Derived events. Generated `message.text`. |
| **Backlog seeds** | Type map · Whitelist filter · Context builder · Envelope mapper · Raw drop list · Deterministic ids · Fixtures · Zod schema of the emitted envelope · Snapshot test of the §4.6 example |
| **Tests** | Whitelist invariant table test (§7.3). For each of the six types: `type` and `kind` per §4.1. Identity: `id` always `SC_LINK_PLAYER_ID`, never the in-game name, even when `player_name` is present; `displayName` absent when there is no actor. Ids: determinism and uniqueness (§7.3), valid UUID. Context: every §4.5 key from a full fixture; absent sub-frames give absent keys, never `undefined` values or throws; `armistice` defaults to `false`; enum prefixes stripped; int64 as strings. Raw: full frame kept; each drop path removed; a drop path that doesn't exist is ignored. Output validates against the Zod envelope schema. Snapshot of the §4.6 example. Error handling: a malformed frame logs one error and yields no event. |
| **Acceptance** | All tests in the Tests row pass; `src/filter/` meets the 90% line-coverage threshold. |
| **Validation** | Unit tests only; `validate_deliverable.sh` unchanged apart from the coverage gate. |
| **Risks / questions** | None open (REQ-005 settled the player id). |

---

## 5. Sprint 5: Gateway relay

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | Envelopes from the mapper reliably reach a BitBrat api-gateway over `/ws/v1`, in `inject` mode by default and `frame` mode as fallback. |
| **Entry conditions** | Sprints 2 and 4 complete. |
| **Read first** | technical-architecture §4.3, §4.4 (frame shapes), §5.3 (relay design, including delivery guarantee), §6 (BitBrat setup), §7.2 (mock gateway); BitBrat `src/apps/api-gateway.ts` (upgrade auth, `connection.ready`, heartbeat), `src/services/api-gateway/ingress.ts`, `principal.ts`, `error-frame.ts` at `ee2c386`. |
| **In scope** | `src/relay/gateway-client.ts` (`ws` with bearer header, no `?userId=`, wait for `connection.ready`, exit 1 if `event:inject` is missing in `inject` mode); `src/relay/frame-builder.ts` (both modes, `payload.playerId` in `frame` mode); heartbeat every 30 s and ping/pong dead-socket detection; reconnect with backoff (reuse `src/telemetry/backoff.ts` or move it to a shared place) and the 401 policy; one bounded FIFO with drop-oldest; token-bucket pacing; `chat.error` matched by `metadata.id`; inbound frames logged and ignored; `ws://` to non-loopback warning; `src/testing/mock-gateway.ts` with every capability in §7.2. |
| **Out of scope** | Wiring to the telemetry client (sprint 6). Any BitBrat code. |
| **Backlog seeds** | WS client and auth · Ready handshake and permission check · Inject frame builder · Plain frame builder · Heartbeat and dead-socket detection · Reconnect and 401 policy · FIFO buffer · Pacing · Error frame handling · Mock gateway |
| **Tests** | Unit: both frame builders produce exactly the §4.3 / §4.4 shapes (snapshot); FIFO order and drop-oldest with counter; token bucket holds the rate under a burst (fake timers); 401 retry every 60 s; backoff on other failures. Component (mock gateway): bearer header sent; `connection.ready` without `event:inject` in `inject` mode → one error and exit code 1; `frame` mode works with no special permission; events queued while disconnected arrive in order after reconnect; `chat.error` for an id is logged with that id and not resent; unknown inbound frames ignored; heartbeat sent on schedule; a server that stops answering pings is detected and reconnected; repeated drops never crash the process. Secrets: token absent from logs and errors. |
| **Acceptance** | All tests in the Tests row pass. |
| **Validation** | Adds the mock-gateway component tests to `npm run test:component`. |
| **Risks / questions** | If the BitBrat patch hasn't landed, `inject` mode still works but `externalEvent` is dropped server-side; this sprint doesn't depend on it. |

---

## 6. Sprint 6: End to end and POC run

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | `npm start` runs the whole pipeline: real game events arrive in a local BitBrat as `external.sc.*` events, are routed by rules, and the setup is documented so it can be repeated. |
| **Entry conditions** | Sprints 3, 4, 5 complete. BitBrat package (§7) done, or the human accepts running without `externalEvent`. A local BitBrat stack the human can run. |
| **Read first** | technical-architecture §2, §5.4 (status line), §6, §7.1 (end-to-end and manual rows), §10 (risks); BitBrat `documentation/guides/dev-mcp-messaging.md` for tracing (`fleet.trace`). |
| **In scope** | `src/index.ts` wiring (telemetry → frame context → filter → mapper → FIFO → relay); graceful shutdown (close stream, flush FIFO for up to 2 s, close socket, exit 0); the 60 s status line; `npm run dev:mock` (mock telemetry + sc-link as a child process + mock gateway, scripted scenario, non-zero exit on any assertion failure); README runbook (enable telemetry in game, set passphrase, create token, add routing rules, configure, run, read the status line, troubleshoot each state in §5.1); example routing rules for the six types (one to llm-bot with a prompt annotation); manual POC checklist and run with the game. |
| **Out of scope** | Packaging, installers, derived events, game actions (technical-architecture §9). |
| **Backlog seeds** | Pipeline wiring · Shutdown and flush · Status line · `dev:mock` scenario · Runbook · Example routing rules · Manual POC checklist · Manual POC run and evidence |
| **Tests** | End to end (`dev:mock`) scenario: game absent → game starts → stream → one event of each whitelisted type plus one non-whitelisted type and one resend → gateway drop and reconnect → telemetry stall and reconnect → SIGTERM. Assert: exactly the whitelisted events arrive once each, in order, with the §4.6 shape; the non-whitelisted and resent events never arrive; events queued during the gateway drop arrive after reconnect; status-line counters match; shutdown exits 0 with the FIFO flushed; neither secret appears anywhere in the captured logs. Unit: shutdown ordering and the 2 s flush limit. **Manual checklist** (in the README): spawn, enter seat, leave seat, downed, death, respawn each appear in BitBrat with player id, payload context and `externalEvent.rawPayload`, traced by `correlationId`; disabling one type in the whitelist stops it; wrong passphrase and closed game show the right state; killing BitBrat and restarting it recovers. |
| **Acceptance** | `dev:mock` passes in `validate_deliverable.sh` and CI; the manual checklist is run once with evidence (logs, trace output) in `verification-report.md`. |
| **Validation** | Full `validate_deliverable.sh` with `dev:mock` as the runtime health check. |
| **Risks / questions** | Manual run needs the human at the game; plan a short joint session. Decide at sprint start whether a v1.0.0 tag is wanted (release stays a human task). |

---

## 7. BitBrat-side work (separate repo)

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | BitBrat accepts sc-link's envelopes with nothing lost: `externalEvent` survives `event.inject.v2`, sc-link has a token, and each type has a routing rule. |
| **Entry conditions** | None; can run in parallel with sprints 2 to 5. Runs under BitBrat's own AGENTS.md. |
| **Read first** | BitBrat `src/services/api-gateway/ingress.ts` (`handleEventInject`), its tests in `src/services/api-gateway/__tests__/`; technical-architecture §4.3, §6. |
| **In scope** | Copy `partialEvent.externalEvent` into the published event in `handleEventInject`; document it in BitBrat's api-gateway docs. Create the sc-link `api_tokens` row with `event:inject` (human or admin action). Add routing rules for the six types. |
| **Tests** | In BitBrat: a unit test that an injected event keeps `externalEvent` intact and still gets the gateway's `principal` and an empty routing slip; existing ingress tests still pass. In BitBrat's agent-dev or local stack: one `event.inject.v2` frame of each type matches its rule instead of the DLQ. |
| **Out of scope** | A narrower dedicated permission (for example `event:external`); noted as a later refinement in technical-architecture §4.3. |
| **Acceptance** | An injected event with `externalEvent` is published with it intact (unit test); the token connects and `connection.ready` lists `event:inject`; each `external.sc.*` type matches a rule instead of the DLQ. |
| **Risks / questions** | Whether to keep `metadata` and `qos` in the same patch; recommend only `externalEvent` to keep the change minimal. |

---

## 8. After v1 (not planned)

Candidates from technical-architecture §9, in suggested order: derived events from state changes (location, quantum travel, contract objectives, low fuel, missile warning; now planned as Sprint 7, §9 below), generated `message.text`, packaging and OS keychain secrets, D1 compliance work for non-LAN targets, game actions.

---

## 9. Sprint 7: Derived events

Added 2026-12-30 (sprint-7-648e35 REQ-001): the v1 plan had no Sprint 7, and Chris chose the first "After v1" candidate (§8) for it.

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | sc-link watches the state in each frame and relays the changes that matter as their own whitelisted `external.sc.*` events: location changed, quantum travel started and ended, contract objective completed, fuel low, incoming missile. |
| **Entry conditions** | Sprint 6 complete (v1 pipeline wired, `dev:mock` in CI). No BitBrat code change needed; new routing rules are a BitBrat-side setup step. |
| **Read first** | technical-architecture §3 (frame and sparse fields), §4 (mapping, ids, context), §5.2 (frame context), §7, §9 (derived events row); `proto/sc/game/telemetry/v1/types.proto` (`ActorLocation`, `VehicleQuantumTravel`, `ContractDetails`, `VehicleFlightInstruments`, `VehicleAnnunciator`). |
| **In scope** | Pure per-connection derived state and one detector per rule, with debouncing on game time; derived type names and their place in the whitelist; a deterministic id scheme for events that have no event index; envelope mapping for derived events; wiring after the native events of the same frame; fixtures; `dev:mock` scenario steps; example routing rules; architecture.yaml, technical-architecture and README updates. |
| **Out of scope** | Situation snapshots or periodic state, generated `message.text`, game actions, packaging (technical-architecture §9). Any BitBrat code change. |
| **Backlog seeds** | Type names and whitelist · Derived ids · Derived state and baseline · One detector per rule · Envelope mapping · Wiring and counters · Fixtures · `dev:mock` steps · Routing rules · Docs · Validation · Optional manual game check |
| **Tests** | Unit: each detector over frame series (fires once per real change, never on the baseline frame, never while a sub-frame is absent, respects its debounce or hysteresis); ids stable for the same input and distinct from native ids; native envelope snapshot unchanged. Invariants: never relay a non-whitelisted type, now over all native and derived types; secrets never logged. End to end: `dev:mock` sees exactly the whitelisted derived events, once each, after the native events of the same frame. |
| **Acceptance** | Every derived type reaches the mock gateway in `dev:mock` with the documented shape; removing a type from the whitelist stops it; `validate_deliverable.sh` and CI pass. |
| **Validation** | `validate_deliverable.sh` extends sprint 6's, with a coverage gate for the new derive module. |
| **Risks / questions** | Noise (location flapping, fuel hovering at a threshold) needs debouncing; thresholds and names are human decisions at plan approval. A change that happens during a reconnect is missed by design (baseline on connect). |

