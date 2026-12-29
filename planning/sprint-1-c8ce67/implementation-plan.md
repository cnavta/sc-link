# sc-link v1: Implementation Plan

Sprint `sprint-1-c8ce67` · BL-002 · REQ-004 · Status: **draft for review** (2026-12-29)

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
| Tests | Jest, beside code or in `__tests__/`. gRPC and WebSocket are mocked with real in-process servers on loopback ports, not hand-rolled stubs. |
| Validation | Each sprint's `validate_deliverable.sh` extends the previous one; it never shrinks. |
| architecture.yaml | Any design change found during a sprint is surfaced to the human and written to architecture.yaml in that sprint. |

---

## 2. Sprint 2: Foundation

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | A real, buildable, testable TypeScript project with config loading, logging and the vendored SDK protos, so later sprints only add features. |
| **Entry conditions** | Sprint 1 complete; architecture accepted. Node 22 (`.nvmrc`). |
| **Read first** | `architecture.yaml` (`runtime`, `configuration`, `invariants`); technical-architecture §3 (licence row), §5 (components table), §5.4 (config); AGENTS.md §6 (structure), §7 (style), §2.6 (validation script). |
| **In scope** | `package.json` scripts (`build`, `test`, `lint`, `start`); `tsconfig.json` strict; Jest + ts-jest; ESLint; `src/config/` (Zod schema for every §5.4 variable, `.env` support, whitelist file loading with type check against the known `external.sc.*` list); `src/common/logger.ts` (pino, with a redaction list for the two secrets); `src/types/internal-event-v2.ts` (the InternalEventV2 subset, header comment naming BitBrat commit `ee2c386`); `proto/` vendored unmodified from SDK `sc-5.0.5` with `LICENSE` and `NOTICE`; `config/whitelist.yaml` with the six v1 types; `.env.example`; `src/index.ts` that loads config, logs a redacted summary, and exits cleanly on SIGINT/SIGTERM; `validate_deliverable.sh`. |
| **Out of scope** | Any network I/O (gRPC, WebSocket). |
| **Backlog seeds** | Project scaffold and scripts · Config schema and loader · Whitelist loader · Logger with secret redaction · Vendor protos with licence files · InternalEventV2 types · Entry point and shutdown · Validation script |
| **Acceptance** | `npm ci && npm run build && npm test && npm run lint` pass. Missing required env vars produce one clear error naming each missing variable and exit code 1. A whitelist entry outside the six known types is rejected at startup. A test proves neither secret appears in log output. `proto/` matches the SDK files byte for byte (checksum test). |
| **Validation** | `validate_deliverable.sh`: install, build, lint, test, start with a test `.env` and send SIGTERM, expect exit 0. |
| **Risks / questions** | Confirm the SDK licence files need to sit beside `proto/` (technical-architecture §3); the plan assumes yes. |

---

## 3. Sprint 3: Telemetry client

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | sc-link holds a stable `TelemetryStream` to the game and emits decoded frames, handling every documented failure without crashing or retry-storming. |
| **Entry conditions** | Sprint 2 complete (config, logger, protos). |
| **Read first** | technical-architecture §3 (source facts), §5.1 (state machine), §5.2 (frame handling), §7 (mock server testing); SDK `docs/telemetry-service.md` (Passphrase section) and `api.proto`. |
| **In scope** | `src/telemetry/proto-loader.ts` (runtime load, options `{enums: String, longs: String, defaults: false, oneofs: true}`); `src/telemetry/telemetry-client.ts` (connect with `authorization: Bearer` metadata, typed `frame` / `state` events, state machine `connecting`, `game_absent`, `no_passphrase`, `auth_failed`, `throttled`, `streaming`, `stalled`); backoff helper with jitter; `src/telemetry/frame-context.ts` (contract details by revision, sequence tracking, resend detection); `linkSessionId` per connect; test harness `test/mock-telemetry-server.ts` (grpc-js server on the same protos that streams fixture frames and can return `UNAUTHENTICATED`, `RESOURCE_EXHAUSTED`, `UNAVAILABLE`, or stop sending). |
| **Out of scope** | Filtering and mapping (frames are only logged at `debug` and counted). |
| **Backlog seeds** | Proto loader · Stream client with metadata auth · Connection state machine · Backoff and jitter · Stall detection · Frame context cache · Mock telemetry server · State-change logging (once per change) |
| **Acceptance** | Against the mock server: frames arrive in order; each error status moves to the right state with the right wait (asserted with fake timers); `auth_failed` never retries faster than every 30 s; a 5 s silence triggers reconnect; a new `linkSessionId` per connect; no per-frame logging at `info`; the passphrase never appears in logs or errors. |
| **Validation** | Adds a component test stage running the mock server. Optional manual check against the running game, logged in `request-log.md` if done. |
| **Risks / questions** | Exact gRPC status when the game isn't running varies by OS (connection refused vs `UNAVAILABLE`); treat both as `game_absent` unless the server replied. The SDK's Rust client notes reconnect waits growing up to about 36 s on Windows; our 30 s cap is close enough. |

---

## 4. Sprint 4: Filter and envelope mapper

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | A pure, fully tested function that turns one telemetry event plus its frame into the exact InternalEventV2 the architecture specifies, and a whitelist that drops everything else. |
| **Entry conditions** | Sprint 2 complete. Sprint 3 not required (fixtures are JSON). |
| **Read first** | technical-architecture §4 (the whole section is the spec), §1 (A2 naming, A4 raw section); `architecture.yaml` `event-filter`, `event-mapper`; BitBrat `src/types/events.ts` at `ee2c386` for field types. |
| **In scope** | `src/filter/event-types.ts` (SDK type → `external.sc.*` type and `kind`, per §4.1); `src/filter/whitelist.ts`; `src/filter/context.ts` (normalized context, §4.5, tolerant of absent sub-frames); `src/filter/envelope-mapper.ts` (§4.2 field by field, deterministic UUID v5 `correlationId`, `rawPayload` = full frame minus `SC_LINK_RAW_DROP` paths); JSON fixtures in `test/fixtures/frames/` covering each of the six events in different situations (on foot, seated in a vehicle, in menu, no actor, contract present). |
| **Out of scope** | Sending anything. Derived events. Generated `message.text`. |
| **Backlog seeds** | Type map · Whitelist filter · Context builder · Envelope mapper · Raw drop list · Deterministic ids · Fixtures · Snapshot test of the §4.6 example |
| **Acceptance** | Each of the six types maps to the §4.1 name and kind; `UNSPECIFIED` and unknown values are dropped; a type not in the whitelist is dropped; the same `(linkSessionId, sequence, index)` always gives the same id and different inputs give different ids; absent sub-frames give absent keys, never `undefined` values or crashes; enum names lose their prefix; int64 values are strings; drop-list paths are gone from `rawPayload`; output validates against the local InternalEventV2 type and a Zod schema of it. |
| **Validation** | Unit tests only; adds a coverage threshold for `src/filter/` (suggest 90% lines). |
| **Risks / questions** | `player_name` is the default identity id; confirm with the human whether it should be `SC_LINK_PLAYER_ID` by default for privacy once out of POC. |

---

## 5. Sprint 5: Gateway relay

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | Envelopes from the mapper reliably reach a BitBrat api-gateway over `/ws/v1`, in `inject` mode by default and `frame` mode as fallback. |
| **Entry conditions** | Sprints 2 and 4 complete. |
| **Read first** | technical-architecture §4.3, §4.4 (frame shapes), §5.3 (relay design), §6 (BitBrat setup); BitBrat `src/apps/api-gateway.ts` (upgrade auth, `connection.ready`, heartbeat), `src/services/api-gateway/ingress.ts`, `error-frame.ts` at `ee2c386`. |
| **In scope** | `src/relay/gateway-client.ts` (`ws` with bearer header, optional `?userId=sc-link:<name>`, wait for `connection.ready`, check `event:inject` in `inject` mode); `src/relay/frame-builder.ts` (both modes); heartbeat and ping/pong; reconnect with backoff, 401 handling; bounded buffer (drop oldest, counted); token-bucket pacing; `chat.error` matched by `metadata.id`; inbound frames logged and ignored; `ws://` to non-loopback warning; test harness `test/mock-gateway.ts` (a `ws` server that mimics the gateway's upgrade auth, `connection.ready`, `chat.error`, disconnects). |
| **Out of scope** | Wiring to the telemetry client (sprint 6). Any BitBrat code. |
| **Backlog seeds** | WS client and auth · Ready handshake and permission check · Inject frame builder · Plain frame builder · Heartbeat and dead-socket detection · Reconnect and 401 policy · Buffer · Pacing · Error frame handling · Mock gateway |
| **Acceptance** | Against the mock gateway: both modes send the exact §4.3 / §4.4 shapes; missing `event:inject` in `inject` mode gives one clear error; events queued while disconnected are delivered in order after reconnect; a full buffer drops the oldest and counts it; pacing holds the configured rate under a burst; a `chat.error` is logged with the event id and not retried; the token never appears in logs; process stays up through repeated disconnects. |
| **Validation** | Adds a component test stage running the mock gateway. |
| **Risks / questions** | If the BitBrat patch hasn't landed, `inject` mode still works but `externalEvent` is dropped server-side; sprint 5 doesn't depend on it. |

---

## 6. Sprint 6: End to end and POC run

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | `npm start` runs the whole pipeline: real game events arrive in a local BitBrat as `external.sc.*` events, are routed by rules, and the setup is documented so it can be repeated. |
| **Entry conditions** | Sprints 3, 4, 5 complete. BitBrat patch merged (or the human accepts running without `externalEvent`). A local BitBrat stack the human can run. |
| **Read first** | technical-architecture §2, §6, §7 (end-to-end row), §10 (risks); BitBrat `documentation/guides/dev-mcp-messaging.md` for tracing (`fleet.trace`). |
| **In scope** | `src/index.ts` wiring (telemetry → filter → mapper → relay); graceful shutdown (close stream, flush buffer up to 2 s, close socket); status line logs (telemetry state, gateway state, events relayed and dropped); `npm run dev:mock` (mock telemetry + sc-link + mock gateway, asserting envelopes); README runbook (enable telemetry in game, set passphrase, create token, add routing rules, run, troubleshoot); example routing rules for the six types (JSON for BitBrat's rule store, one example to llm-bot with a prompt annotation); manual POC checklist run with the game. |
| **Out of scope** | Packaging, installers, derived events, game actions (technical-architecture §9). |
| **Backlog seeds** | Pipeline wiring · Shutdown and flush · Status logging · `dev:mock` end-to-end script · Runbook · Example routing rules · Manual POC run and evidence |
| **Acceptance** | `dev:mock` passes in `validate_deliverable.sh`; SIGINT during a burst exits 0 with no lost buffered events within the 2 s window; manual run: dying in game produces `external.sc.actor.dead.v1` in BitBrat with identity, payload context and `externalEvent.rawPayload`, traced with its `correlationId`; no event type outside the whitelist reaches BitBrat. |
| **Validation** | Full `validate_deliverable.sh` with `dev:mock`; manual POC evidence (logs, trace output) in `verification-report.md`. |
| **Risks / questions** | Manual run needs the human at the game; plan a short joint session. Decide at sprint start whether a v1.0.0 tag is wanted (release stays a human task). |

---

## 7. BitBrat-side work (separate repo)

### Bootstrap

| Item | Content |
|---|---|
| **Goal** | BitBrat accepts sc-link's envelopes with nothing lost: `externalEvent` survives `event.inject.v2`, sc-link has a token, and each type has a routing rule. |
| **Entry conditions** | None; can run in parallel with sprints 2 to 5. Runs under BitBrat's own AGENTS.md. |
| **Read first** | BitBrat `src/services/api-gateway/ingress.ts` (`handleEventInject`), its tests in `src/services/api-gateway/__tests__/`; technical-architecture §4.3, §6. |
| **In scope** | Copy `partialEvent.externalEvent` into the published event in `handleEventInject`, with a test; document it in BitBrat's api-gateway docs. Create the sc-link `api_tokens` row with `event:inject` (human or admin action). Add routing rules for the six types. |
| **Out of scope** | A narrower dedicated permission (for example `event:external`); noted as a later refinement in technical-architecture §4.3. |
| **Acceptance** | An injected event with `externalEvent` is published with it intact (unit test); the token connects and `connection.ready` lists `event:inject`; each `external.sc.*` type matches a rule instead of the DLQ. |
| **Risks / questions** | Whether to keep `metadata` and `qos` in the same patch; recommend only `externalEvent` to keep the change minimal. |

---

## 8. After v1 (not planned)

Candidates from technical-architecture §9, in suggested order: derived events from state changes (location, quantum travel, contract objectives, low fuel, missile warning), generated `message.text`, packaging and OS keychain secrets, D1 compliance work for non-LAN targets, game actions.
