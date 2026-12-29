# sc-link v1: Technical Architecture

Sprint `sprint-1-c8ce67` · BL-001 · REQ-002 · Status: **draft for review** (2026-12-29)

**What**: sc-link is a Node.js process that runs on the same PC as Star Citizen. It reads the game's local telemetry gRPC stream, keeps only whitelisted discrete events, turns each one into a BitBrat **InternalEventV2** (the "EnvelopeV2") with type `external.sc.*`, and publishes it to a configured BitBrat api-gateway over WebSocket (`/ws/v1`).

**How**: four small modules in one process: telemetry client → event filter → envelope mapper → gateway relay. All state is in memory. There is no cloud component and nothing listens on the network.

**Scope of v1**: a proof of concept. Per the human's direction (REQ-002), the SDK Developer Terms wording on moving telemetry off the device (D1) is **not** a v1 concern when the BitBrat instance is on the player's local network.

Sources checked for this document:

| Source | Version | What was taken from it |
|---|---|---|
| Star Citizen SDK, `github.com/cig-oss/starcitizen-sdk` | `sc-5.0.5` (commit `00ce583`), schema `sc.game.telemetry.v1`, unchanged from sc-5.0.4 | `api.proto`, `types.proto`, `docs/telemetry-service.md`, `LICENSE` |
| BitBrat, `github.com/cnavta/BitBrat` | `ee2c386` (release 0.57.1) | `src/types/events.ts`, `src/services/api-gateway/ingress.ts`, `src/apps/api-gateway.ts`, `src/services/api-gateway/egress.ts`, `src/services/routing/router-engine.ts` |
| Prior brief | BitBrat `planning/sprint-383-04iv4m/technical-architecture.md` | Background only (closed as reference) |

---

## 1. Decisions needed from the human

| # | Decision | Options | Recommendation |
|---|---|---|---|
| **A1** | How sc-link hands the envelope to the gateway | **(a)** Send each event as an `event.inject.v2` frame carrying the full InternalEventV2 built by sc-link. Needs a gateway token with the `event:inject` permission, and a small BitBrat patch so the gateway keeps `externalEvent` (§4.3). **(b)** Send plain `{type, payload}` frames. Works today with any token, but the gateway builds the envelope itself, so identity, ingress source and `externalEvent` can't be set; everything goes into `payload` (§4.4). | **(a)** with (b) as fallback. Only (a) gives a real EnvelopeV2 mapping, which is the stated goal. sc-link builds the full envelope either way, so switching later is a config flag (`SC_LINK_GATEWAY_MODE`). |
| **A2** | Event type naming (closes architecture.yaml D3, naming part) | `external.sc.<subject>.<verb>.v1` / `external.sc.<native_name>` / no version suffix | **`external.sc.<subject>.<verb>.v1`**, e.g. `external.sc.actor.dead.v1`. Matches BitBrat's `chat.message.v1` style and leaves room for a v2 when the SDK schema breaks. |
| **A3** | v1 whitelist (closes architecture.yaml D2) | The 6 native SDK events / native events plus events derived from state changes | **The 6 native events, all on by default**, in a config file. Derived events (arrived at a location, quantum travel started, contract objective done) are the obvious v2 feature but need frame-to-frame state tracking (§9). |
| **A4** | How much of the frame goes in the raw section | Event only / event plus the frame it arrived in / event plus the latest value of every sub-frame | **The frame the event arrived in**, as JSON, with a configurable list of fields to drop. Events are rare (a few per session), so size is not a concern, and this keeps "the rest" as Chris asked. |

---

## 2. Context

```
 Player PC                                                   Player LAN (or same PC)
┌──────────────────────────────────────────────────┐        ┌──────────────────────────────────┐
│ Star Citizen client                              │        │ BitBrat Platform                 │
│   GameTelemetryService  gRPC 127.0.0.1:2942      │        │                                  │
│        │  TelemetryStream, 20 frames/s           │        │  api-gateway  /ws/v1             │
│        ▼  authorization: Bearer <passphrase>     │        │     │ internal.ingress.v1        │
│ ┌──────────────────────────────────────────────┐ │  WS(S) │     ▼                            │
│ │ sc-link (Node 22, one process)               │ │ Bearer │  event-router (JsonLogic rules)  │
│ │  telemetry client → filter → mapper → relay  ├─┼───────►│     │ rule per external.sc.* type│
│ └──────────────────────────────────────────────┘ │ token  │     ▼                            │
└──────────────────────────────────────────────────┘        │  llm-bot, reflex, ... (BitBrat)  │
                                                            └──────────────────────────────────┘
```

- sc-link only **reads** telemetry in v1. `TriggerGameAction` and `ListTriggerableActions` are not used (§9).
- One sc-link process serves one player and one BitBrat instance.

---

## 3. The telemetry source

| Aspect | Fact (SDK sc-5.0.5) | Consequence for sc-link |
|---|---|---|
| Service | `sc.game.telemetry.v1.GameTelemetryService`, rpc `TelemetryStream(TelemetryStreamRequest) returns (stream TelemetryStreamResponse)` | One long-lived server stream. |
| Address | `127.0.0.1:2942` by default | Configurable (`SC_TELEMETRY_ENDPOINT`), loopback by default. |
| Auth | Metadata `authorization: Bearer <passphrase>` on every call. `UNAUTHENTICATED` = wrong or missing passphrase; a new passphrase also closes open streams with it. `RESOURCE_EXHAUSTED` = a burst of wrong passphrases, every call fails for up to 1 s. `UNAVAILABLE` = the game has no passphrase yet. | Distinct handling per status (§5.1). Never retry a rejected passphrase in a tight loop. |
| Rate | Full frame every `server.game.telemetry.stream.interval.ms` (default 50 ms, about 20/s). No field selection. | All filtering is local. 99.9% of frames carry no event and are dropped after a cheap check. |
| Frame | `header` (always: `sequence` +1 per frame, `game_time_unix_ms`), `game` (always: `state`, `menu_open`, `game_mode`, optional debug with `shard_id`/`shard_name`), and optional `actor`, `vehicle`, `weapons`, `turret`, `events`, `force_feedback`. A sub-frame is present only while it applies. | Context for an event is read from the same frame. |
| Events | `EventsFrame.events[]` of `GameEvent { GameEventType type }`. Six types: `ACTOR_SPAWN`, `ACTOR_DEAD`, `ACTOR_ENTER_SEAT`, `ACTOR_LEAVE_SEAT`, `ACTOR_RESPAWN`, `ACTOR_DOWNED`. **Type only, no other fields.** | Everything useful about an event (who, where, which ship) comes from the surrounding frame. |
| Rarely sent data | `ActorContract.details` is sent only when `ActorContract.revision` changes. | sc-link keeps the last value of sparse fields (§5.2). |
| Compatibility | Schemas can change with each game patch. Additive changes stay in `v1`. | Vendor the protos, record the SDK version in every event, load protos at runtime (no codegen) so a patch is a file drop. |
| Licence | The SDK (protos included) is under the Star Citizen Developer Terms: free, non-commercial, include the licence and notices with every copy, identify changes. | Vendor `proto/` with `LICENSE` and `NOTICE`, unmodified. sc-link stays free and is named as an unofficial tool. |

---

## 4. Mapping a telemetry event to InternalEventV2

### 4.1 Type names (A2)

| SDK `GameEventType` | BitBrat `type` | `externalEvent.kind` |
|---|---|---|
| `GAME_EVENT_TYPE_ACTOR_SPAWN` | `external.sc.actor.spawned.v1` | `actor.spawn` |
| `GAME_EVENT_TYPE_ACTOR_DEAD` | `external.sc.actor.dead.v1` | `actor.dead` |
| `GAME_EVENT_TYPE_ACTOR_DOWNED` | `external.sc.actor.downed.v1` | `actor.downed` |
| `GAME_EVENT_TYPE_ACTOR_RESPAWN` | `external.sc.actor.respawned.v1` | `actor.respawn` |
| `GAME_EVENT_TYPE_ACTOR_ENTER_SEAT` | `external.sc.seat.entered.v1` | `actor.enter_seat` |
| `GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT` | `external.sc.seat.left.v1` | `actor.leave_seat` |
| `GAME_EVENT_TYPE_UNSPECIFIED` or an unknown value | never relayed | logged at `debug` |

The table lives in code. The **whitelist** (config) chooses which of these rows are relayed. A type that is not both mapped and whitelisted is dropped (architecture.yaml invariant).

### 4.2 Field mapping

| InternalEventV2 field | Value from sc-link | Source |
|---|---|---|
| `v` | `'2'` | constant |
| `type` | per §4.1 | `GameEvent.type` |
| `correlationId` | UUID v5 of `(linkSessionId, header.sequence, eventIndex)` | Deterministic, so a resent frame produces the same id and BitBrat's idempotent consumers drop it. `linkSessionId` is a random UUID made at each stream connect. |
| `traceId` | new random W3C trace id | |
| `ingress.ingressAt` | time sc-link read the frame (ISO 8601) | local clock |
| `ingress.source` | `'sc-link'` | constant |
| `ingress.connector` | `'api'` | The gateway allows only `api`, `discord`, `twitch`, `twilio`, `slack`. |
| `ingress.channel` | `SC_LINK_CHANNEL` if set | config |
| `ingress.principal` | not set | The gateway always stamps it. |
| `identity.external.id` | `SC_LINK_PLAYER_ID` if set, else `actor.state.player_name` | config, frame |
| `identity.external.platform` | `'star-citizen'` | constant |
| `identity.external.displayName` | `actor.state.player_name` | frame (absent while no actor exists) |
| `egress` | `{ destination: 'api-gateway', connector: 'api', type: 'event' }`, overridable with `SC_LINK_EGRESS_*` | Default sends any reply back to sc-link's own connection. A routing rule can replace egress (for example to Discord). |
| `externalEvent.id` | same as `correlationId` | |
| `externalEvent.source` | `'star-citizen.telemetry'` | constant |
| `externalEvent.kind` | per §4.1 | |
| `externalEvent.version` | `'sc.game.telemetry.v1@sc-5.0.5'` | vendored SDK version |
| `externalEvent.createdAt` | `header.game_time_unix_ms` as ISO 8601 | frame |
| `externalEvent.metadata` | normalized context, §4.5 | frame |
| `externalEvent.rawPayload` | `{ event: <GameEvent as JSON>, frame: <TelemetryStreamResponse as JSON minus dropped fields> }` (A4) | frame |
| `payload` | the same normalized context as `externalEvent.metadata`, plus `kind` | Routing rules and llm-bot read `payload` today, and the gateway keeps it in both modes. |
| `message` | not set in v1 | A routing rule can add a prompt annotation or message. See §9 for a generated text line. |
| `annotations`, `candidates` | `[]` / not set | Added by BitBrat services, never by sc-link. |
| `routing` | `{ stage: 'initial', slip: [], history: [] }` | The gateway resets it anyway. |
| `qos`, `metadata` | not set | The gateway drops them in both modes. |

### 4.3 Mode (a): `event.inject.v2` (recommended)

Frame sent: `{ type: 'event.inject.v2', payload: { event: <InternalEventV2> }, metadata: { id: <correlationId>, timestamp } }`.

What the gateway keeps today (`ingress.ts`, `handleEventInject`): `type`, `correlationId`, `traceId`, `ingress` (except `principal`), `identity`, `egress`, `message`, `payload`, `annotations`, `candidates`. It **drops** `externalEvent`, `qos` and `metadata`, and stamps `ingress.principal` with `injected: true`.

Requirements:
1. The gateway token has `event:inject` in its `api_tokens.permissions`.
2. **BitBrat change (one field)**: copy `partialEvent.externalEvent` into the published event in `handleEventInject`, with a test. Until it ships, sc-link's `payload` still carries the normalized context, so only the raw frame is missing.

Note: the gateway describes `event.inject.v2` as a dev-tools feature. Using it for a trusted local producer is a reasonable POC choice. A dedicated, narrower permission (for example `event:external`) would be a later BitBrat refinement.

### 4.4 Mode (b): plain frame (fallback)

Frame sent: `{ type: <external.sc.* type>, payload: { ...normalized context, kind, externalEvent: {...} }, metadata: { id: <correlationId>, timestamp } }`.

The gateway builds the envelope: `correlationId` = `metadata.id` (dedupe still works), `ingress.source` = `'api-gateway'`, `identity.external` = `{ id: <connection userId>, platform: 'api-gateway' }`, `egress.type` = `'chat'` back to the connection, `payload` = our payload. The player identity and the raw section survive only inside `payload`. No BitBrat change and no special permission needed.

### 4.5 Normalized context

Built from the frame that carried the event. A field is omitted when its sub-frame is absent.

| Key | From |
|---|---|
| `kind` | §4.1 |
| `player.name` | `actor.state.player_name` |
| `game.state`, `game.mode` | `game.state` (enum name), `game.game_mode` |
| `location.path` | `actor.state.location.hierarchy[].display_name`, outermost first |
| `location.ids` | `actor.state.location.hierarchy[].id` (stable, non-localized; use these in routing rules) |
| `location.jurisdiction`, `location.armistice` | `actor.state.location.jurisdiction.display_name`, `armistice_zone` |
| `actor.locomotion`, `actor.seat`, `actor.operatorMode` | `actor.state.locomotion`, `seat_name`, `operator_mode` |
| `vehicle.name`, `vehicle.className` | `vehicle.state.name`, `class_name` |
| `contract.title`, `contract.objective` | last known `ActorContract.details` (§5.2) |
| `frame.sequence`, `frame.gameTime` | `header.sequence`, `header.game_time_unix_ms` |

Enums are sent as their names without the prefix (`ON_FOOT`, not `ACTOR_LOCOMOTION_STATE_ON_FOOT` or `1`). Proto JSON uses `@grpc/proto-loader` options `{ enums: String, longs: String, defaults: false, oneofs: true }`; `int64` values become strings.

### 4.6 Example (mode a)

```json
{
  "v": "2",
  "type": "external.sc.actor.dead.v1",
  "correlationId": "5b0c7d1e-…",
  "traceId": "…",
  "ingress": { "ingressAt": "2026-12-29T20:14:03.112Z", "source": "sc-link", "connector": "api" },
  "identity": { "external": { "id": "PlayerHandle", "platform": "star-citizen", "displayName": "PlayerHandle" } },
  "egress": { "destination": "api-gateway", "connector": "api", "type": "event" },
  "payload": {
    "kind": "actor.dead",
    "player": { "name": "PlayerHandle" },
    "game": { "state": "IN_GAME", "mode": "SC_Default" },
    "location": { "path": ["Stanton", "Hurston", "Lorville"], "ids": ["…"], "armistice": false },
    "actor": { "locomotion": "ON_FOOT" },
    "frame": { "sequence": "918273", "gameTime": "2026-12-29T20:14:03.050Z" }
  },
  "externalEvent": {
    "id": "5b0c7d1e-…", "source": "star-citizen.telemetry", "kind": "actor.dead",
    "version": "sc.game.telemetry.v1@sc-5.0.5", "createdAt": "2026-12-29T20:14:03.050Z",
    "metadata": { "…": "same as payload" },
    "rawPayload": { "event": { "type": "GAME_EVENT_TYPE_ACTOR_DEAD" }, "frame": { "header": {}, "game": {}, "actor": {} } }
  },
  "annotations": [],
  "routing": { "stage": "initial", "slip": [], "history": [] }
}
```

---

## 5. Components

Layout follows AGENTS.md §6.

| Module | Path | Responsibility |
|---|---|---|
| Config | `src/config/` | Load env vars and the whitelist file, validate with Zod at startup, fail fast with a clear message. Secrets are kept out of every log line and error. |
| Telemetry client | `src/telemetry/` | `@grpc/grpc-js` + `@grpc/proto-loader` loading `proto/sc/game/telemetry/v1/api.proto` at runtime. Opens `TelemetryStream` with the passphrase metadata, emits frames, owns reconnect (§5.1). |
| Frame context | `src/telemetry/frame-context.ts` | Keeps last-known sparse values (contract details by revision) and detects stalls and resends by `header.sequence`. |
| Filter | `src/filter/whitelist.ts` | Skips frames without `events`, then keeps only events whose type is mapped and whitelisted. |
| Mapper | `src/filter/envelope-mapper.ts` | Pure function `(event, eventIndex, frame, context, config) → InternalEventV2`, per §4. Applies the raw-field drop list. Most unit tests live here. |
| Relay | `src/relay/` | `ws` client to `BITBRAT_GATEWAY_URL` with `Authorization: Bearer <token>`. Waits for `connection.ready`, sends frames in mode (a) or (b), heartbeats, reconnects, buffers, paces (§5.3). Does **not** depend on BitBrat's `ApiGatewayClient`. |
| Types | `src/types/` | A local copy of the InternalEventV2 subset sc-link writes, with the BitBrat commit it was copied from. BitBrat publishes no types package. |
| Entry | `src/index.ts` | Wires modules, logging (pino, JSON lines), and graceful shutdown on SIGINT/SIGTERM (close the stream, flush the buffer for up to 2 s, close the socket). |

### 5.1 Telemetry connection states

| State | Entered when | Behavior |
|---|---|---|
| `connecting` | start, or after a wait | Open the stream. |
| `game_absent` | connection refused / `UNAVAILABLE` without a server reply | Back off 1 s → 30 s (×2, jitter). Log once per state change, not per attempt. |
| `no_passphrase` | `UNAVAILABLE` from the server | Retry every 10 s. |
| `auth_failed` | `UNAUTHENTICATED` | Retry every 30 s with the same configured passphrase, and log a clear "check SC_TELEMETRY_PASSPHRASE" error once. Never a tight loop (that triggers `RESOURCE_EXHAUSTED`). |
| `throttled` | `RESOURCE_EXHAUSTED` | Wait at least 2 s, then `connecting`. |
| `streaming` | first frame received | Reset backoff. |
| `stalled` | no frame for 5 s while `streaming` | Cancel and reconnect. |

A new `linkSessionId` is made on each successful connect.

### 5.2 Frame handling

- At 20 frames/s the hot path is: decode, check `events`, update the sparse-value cache, return. No logging per frame.
- A frame whose `sequence` is not greater than the last one seen in this session is a resend: its events are mapped with the same ids (dedupe happens in BitBrat).

### 5.3 Gateway relay

| Concern | Design |
|---|---|
| Connect | `new WebSocket(url, { headers: { Authorization: 'Bearer …' } })`. Optional `?userId=sc-link:<name>` for a readable connection id. Ready on the `connection.ready` frame; its `permissions` are checked for `event:inject` in mode (a), with a clear error if missing. |
| Liveness | Send `{type:'heartbeat'}` every 30 s (the gateway ignores it) and use WS ping/pong to detect a dead socket. |
| Reconnect | Backoff 1 s → 30 s with jitter. A 401 on upgrade logs a token error and retries every 60 s. |
| Buffer | Bounded in-memory queue (default 500 events) while disconnected. When full, drop the oldest and count drops. Nothing is written to disk. |
| Pacing | Token bucket, default 10 events/s, because the gateway has no rate limit. Native events are rare, so this only matters in a burst. |
| Acknowledgement | The gateway sends no success ack. A `chat.error` frame with our `metadata.id` marks that event failed: log it with the id, do not retry (a malformed or forbidden event will fail again). |
| Inbound frames | Any other frame (for example a reply routed back to the connection) is logged at `debug` and ignored in v1. |
| Transport security | `wss://` recommended. `ws://` is allowed for a LAN POC; sc-link logs a warning when the token is sent over `ws://` to a host that is not loopback. |

### 5.4 Configuration

| Variable | Default | Notes |
|---|---|---|
| `SC_TELEMETRY_ENDPOINT` | `127.0.0.1:2942` | |
| `SC_TELEMETRY_PASSPHRASE` | required | secret |
| `BITBRAT_GATEWAY_URL` | required | `ws(s)://host:port/ws/v1` |
| `BITBRAT_API_TOKEN` | required | secret; needs `event:inject` in mode (a) |
| `SC_LINK_GATEWAY_MODE` | `inject` | `inject` (a) or `frame` (b) |
| `SC_LINK_WHITELIST` | `./config/whitelist.yaml` | list of `external.sc.*` types |
| `SC_LINK_PLAYER_ID` | unset | overrides `identity.external.id` |
| `SC_LINK_CHANNEL`, `SC_LINK_EGRESS_*` | unset | optional routing hints |
| `SC_LINK_RAW_DROP` | unset | comma list of frame paths to drop from `rawPayload`, e.g. `actor.state.uec_balance` |
| `SC_LINK_MAX_EVENTS_PER_SEC`, `SC_LINK_BUFFER_SIZE` | `10`, `500` | |
| `LOG_LEVEL` | `info` | |

A `.env` file is read if present (it is git-ignored). This list replaces `configuration.env` in architecture.yaml once approved.

---

## 6. BitBrat-side setup (outside this repo)

| Item | Needed for | Owner |
|---|---|---|
| An `api_tokens` row for sc-link, with `event:inject` in mode (a) | connecting and publishing | human / BitBrat admin |
| A routing rule per whitelisted type, e.g. JsonLogic `{"==":[{"var":"type"},"external.sc.actor.dead.v1"]}` → `llm-bot` with a prompt annotation | Without a rule, the router sends the event to `internal.router.dlq.v1` (`router-engine.ts`) | human / BitBrat |
| Gateway patch to keep `externalEvent` in `event.inject.v2` (§4.3) | the raw section in mode (a) | BitBrat sprint |

---

## 7. Testing strategy

| Level | What | How |
|---|---|---|
| Unit | Mapper (every type, absent sub-frames, enum names, int64 strings, drop list, deterministic ids), whitelist, config validation, backoff schedule, state machine | Jest, pure functions, fixture frames as JSON |
| Component | Telemetry client against a **mock `GameTelemetryService`** (grpc-js server in the test, loading the same protos) that streams fixture frames and returns `UNAUTHENTICATED` / `RESOURCE_EXHAUSTED` / `UNAVAILABLE` on demand | Jest, real gRPC on an ephemeral loopback port |
| Component | Relay against a mock `ws` server that sends `connection.ready`, `chat.error`, closes sockets, rejects with 401 | Jest |
| End to end (local) | `npm run dev:mock`: mock telemetry server + sc-link + mock gateway, asserting the published envelopes | script used by `validate_deliverable.sh` |
| Manual | Against the game and a local BitBrat stack | checklist in the README |

Fixture frames are hand-written JSON that follows the vendored schema. No real game captures are committed.

---

## 8. Proposed architecture.yaml updates (after approval)

| Section | Change |
|---|---|
| `open_decisions.D1` | Mark deferred for the v1 POC on a local network (human direction, REQ-002). Must be revisited before any public release or a non-LAN target. |
| `open_decisions.D2` | Resolved by A3. |
| `open_decisions.D3` | Naming resolved by A2. Routing rules remain a BitBrat-side task (§6). |
| `components.gateway-relay.frame_shape` | Replace with the InternalEventV2 mapping and the two modes (A1). |
| `components.event-mapper` | New component for §4. |
| `configuration.env` | Replace with §5.4. |
| `references` | Add SDK version `sc-5.0.5` and the SDK repository. |

---

## 9. Out of scope for v1

| Item | Why later |
|---|---|
| Derived events (location change, quantum travel start and end, contract objective done, low fuel, missile warning) | Most interesting signals, but need state-diff rules, debouncing and their own whitelist. Strong v2 candidate. |
| Situation snapshots or periodic state | Not events; would need a BitBrat consumer for state. |
| Game actions (`TriggerGameAction`) | Developer Terms §4 limits actions to deliberate player input; needs its own design. |
| A generated `message.text` ("PlayerHandle died near Lorville") | Easy to add in the mapper if llm-bot rules want it; not needed for routing. |
| Packaging (installer, single binary, tray app), OS keychain for secrets | v1 runs with `npm start` and a `.env`. |
| Multiple players or multiple BitBrat targets | One link = one player = one target. |
| Persistence or replay to disk | In-memory buffer only. |
| D1 compliance work for non-LAN targets | Deferred by the human for this POC. |

---

## 10. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| A game patch changes the protos | Decode errors or missing fields | Runtime proto loading, SDK version in every event, mapper tolerant of absent fields |
| Gateway keeps dropping `externalEvent` | Raw section missing in mode (a) | `payload` carries the normalized context; one-field BitBrat patch |
| `event.inject.v2` is meant for dev tools | Permission may be tightened later | Mode (b) fallback behind a flag |
| Six native events are thin | Limited value in a demo | Rich context per event (§4.5); derived events as the v2 plan |
| Token sent over `ws://` on a LAN | Token exposure on the local network | Warning, `wss://` recommended |
