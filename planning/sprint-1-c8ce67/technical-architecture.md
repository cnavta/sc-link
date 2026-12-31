# sc-link v1: Technical Architecture

Sprint `sprint-1-c8ce67` · BL-001 · REQ-002 · Status: **accepted** (decisions A1-A4 approved 2026-12-29, REQ-003; revised for consistency, completeness and testing, REQ-006, decisions unchanged)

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

## 1. Decisions

All four were accepted as recommended by the human on 2026-12-29 (REQ-003).

| # | Decision | Accepted choice | Rejected alternatives |
|---|---|---|---|
| **A1** | How sc-link hands the envelope to the gateway | **`event.inject.v2` frames carrying the full InternalEventV2 built by sc-link (mode a, default).** Needs a gateway token with `event:inject` and a one-field BitBrat patch so the gateway keeps `externalEvent` (§4.3). Plain `{type, payload}` frames (mode b, §4.4) stay available as a fallback via `SC_LINK_GATEWAY_MODE=frame`. | Plain frames only: works with any token, but identity, ingress source and `externalEvent` can't be set. |
| **A2** | Event type naming (closes architecture.yaml D3, naming part) | **`external.sc.<subject>.<verb>.v1`**, e.g. `external.sc.actor.dead.v1`. Matches BitBrat's `chat.message.v1` style and leaves room for a v2 when the SDK schema breaks. | `external.sc.<native_name>`; no version suffix. |
| **A3** | v1 whitelist (closes architecture.yaml D2) | **The 6 native SDK events, all on by default**, in a config file. | Native plus events derived from state changes (moved to v2 candidates, §9). |
| **A4** | How much of the frame goes in the raw section | **The full frame the event arrived in**, as JSON, with a configurable list of fields to drop (`SC_LINK_RAW_DROP`). | Event only; event plus last value of every sub-frame. |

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
| Licence | The SDK (protos included) is under the Star Citizen Developer Terms: free, non-commercial, include the licence and notices with every copy, identify changes. | Vendor `proto/` with `LICENSE` and `NOTICE`, unmodified. sc-link's own code is MIT (REQ-007); it stays free and is named as an unofficial tool. |

---

## 4. Mapping a telemetry event to InternalEventV2

### 4.1 Type names (A2, accepted)

| SDK `GameEventType` | BitBrat `type` | `kind` (SDK name without prefix, lower case) |
|---|---|---|
| `GAME_EVENT_TYPE_ACTOR_SPAWN` | `external.sc.actor.spawned.v1` | `actor_spawn` |
| `GAME_EVENT_TYPE_ACTOR_DEAD` | `external.sc.actor.dead.v1` | `actor_dead` |
| `GAME_EVENT_TYPE_ACTOR_DOWNED` | `external.sc.actor.downed.v1` | `actor_downed` |
| `GAME_EVENT_TYPE_ACTOR_RESPAWN` | `external.sc.actor.respawned.v1` | `actor_respawn` |
| `GAME_EVENT_TYPE_ACTOR_ENTER_SEAT` | `external.sc.seat.entered.v1` | `actor_enter_seat` |
| `GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT` | `external.sc.seat.left.v1` | `actor_leave_seat` |
| `GAME_EVENT_TYPE_UNSPECIFIED` or an unknown value | never relayed | logged at `debug` |

The table lives in code. `type` is the BitBrat-facing name (A2); `kind` keeps the SDK's own name for traceability and appears in both `payload.kind` and `externalEvent.kind`. The **whitelist** (config) chooses which of these rows are relayed. A type that is not both mapped and whitelisted is dropped (architecture.yaml invariant).

Whitelist file format (`SC_LINK_WHITELIST`, YAML):

```yaml
events:
  - external.sc.actor.dead.v1
  - external.sc.actor.downed.v1
```

An entry that is not one of the six mapped types is a startup error, so a typo can't silently disable an event.

### 4.2 Field mapping

| InternalEventV2 field | Value from sc-link | Source |
|---|---|---|
| `v` | `'2'` | constant |
| `type` | per §4.1 | `GameEvent.type` |
| `correlationId` | UUID v5 of `(linkSessionId, header.sequence, eventIndex)` | Deterministic, so a resent frame produces the same id and BitBrat's idempotent consumers drop it. `linkSessionId` is a random UUID made at each stream connect. |
| `traceId` | new random UUID | Same form the gateway generates. |
| `ingress.ingressAt` | time sc-link read the frame (ISO 8601) | local clock |
| `ingress.source` | `'sc-link'` | constant |
| `ingress.connector` | `'api'` | The gateway allows only `api`, `discord`, `twitch`, `twilio`, `slack`. |
| `ingress.channel` | `SC_LINK_CHANNEL` if set | config |
| `ingress.principal` | not set | The gateway always stamps it. |
| `identity.external.id` | `SC_LINK_PLAYER_ID` (required) | config. The in-game name is not used as the id, so BitBrat keys the player on an id the player chose (human decision, REQ-005). |
| `identity.external.platform` | `'star-citizen'` | constant |
| `identity.external.displayName` | `actor.state.playerName` | frame (absent while no actor exists) |
| `egress` | `{ destination: SC_LINK_EGRESS_DESTINATION ?? 'api-gateway', connector: 'api', type: 'event' }` | The gateway delivers `api` egress to the connection whose id equals `identity.external.id`. sc-link's connection id is the token owner's uid, so a reply reaches sc-link only if `SC_LINK_PLAYER_ID` equals that uid. v1 ignores replies anyway (§5.3); routing rules that answer should set their own egress (for example Discord). |
| `externalEvent.id` | same as `correlationId` | |
| `externalEvent.source` | `'star-citizen.telemetry'` | constant |
| `externalEvent.kind` | per §4.1 | |
| `externalEvent.version` | `'sc.game.telemetry.v1@sc-5.0.5'` | vendored SDK version |
| `externalEvent.createdAt` | `header.gameTimeUnixMs` as ISO 8601 | frame |
| `externalEvent.metadata` | normalized context, §4.5 | frame |
| `externalEvent.rawPayload` | `{ event: <GameEvent as JSON>, frame: <TelemetryStreamResponse as JSON minus dropped fields> }` (A4) | frame |
| `payload` | the same normalized context as `externalEvent.metadata`, plus `kind` | Routing rules and llm-bot read `payload` today, and the gateway keeps it in both modes. |
| `message` | not set in v1 | A routing rule can add a prompt annotation or message. See §9 for a generated text line. |
| `annotations`, `candidates` | `[]` / not set | Added by BitBrat services, never by sc-link. |
| `routing` | `{ stage: 'initial', slip: [], history: [] }` | The gateway resets it anyway. |
| `qos`, `metadata` | not set | The gateway drops them in both modes. |

### 4.3 Mode (a): `event.inject.v2` (default, A1)

Frame sent: `{ type: 'event.inject.v2', payload: { event: <InternalEventV2> }, metadata: { id: <correlationId>, timestamp } }`.

What the gateway keeps today (`ingress.ts`, `handleEventInject`): `type`, `correlationId`, `traceId`, `ingress` (except `principal`), `identity`, `egress`, `message`, `payload`, `annotations`, `candidates`. It **drops** `externalEvent`, `qos` and `metadata`, and stamps `ingress.principal` with `injected: true`.

Requirements:
1. The gateway token has `event:inject` in its `api_tokens.permissions`.
2. **BitBrat change (one field)**: copy `partialEvent.externalEvent` into the published event in `handleEventInject`, with a test. Until it ships, sc-link's `payload` still carries the normalized context, so only the raw frame is missing.

Note: the gateway describes `event.inject.v2` as a dev-tools feature. Using it for a trusted local producer is a reasonable POC choice. A dedicated, narrower permission (for example `event:external`) would be a later BitBrat refinement.

### 4.4 Mode (b): plain frame (fallback)

Frame sent: `{ type: <external.sc.* type>, payload: { ...normalized context, kind, playerId: SC_LINK_PLAYER_ID, externalEvent: {...} }, metadata: { id: <correlationId>, timestamp } }`.

The gateway builds the envelope: `correlationId` = `metadata.id` (dedupe still works), `ingress.source` = `'api-gateway'`, `identity.external` = `{ id: <connection userId>, platform: 'api-gateway' }`, `egress.type` = `'chat'` back to the connection, `payload` = our payload. The player id (`payload.playerId`) and the raw section survive only inside `payload`. No BitBrat change and no special permission needed.

### 4.5 Normalized context

Built from the frame that carried the event. A field is omitted when its sub-frame is absent.

Source paths use the decoded lowerCamelCase spelling (proto-loader `keepCase: false`, sprint-3-88b7f0 P-5; updated in sprint-4-903354 BL-012). The .proto files spell the same fields in snake_case.

| Key | From |
|---|---|
| `kind` | §4.1 |
| `player.name` | `actor.state.playerName` |
| `game.state`, `game.mode` | `game.state` (enum name), `game.gameMode` |
| `location.path` | `actor.state.location.hierarchy[].displayName`, outermost first |
| `location.ids` | `actor.state.location.hierarchy[].id` (stable, non-localized; use these in routing rules) |
| `location.jurisdiction`, `location.armistice` | `actor.state.location.jurisdiction.displayName`, `armisticeZone` |
| `actor.locomotion`, `actor.seat`, `actor.operatorMode` | `actor.state.locomotion`, `seatName`, `operatorMode` |
| `vehicle.name`, `vehicle.className` | `vehicle.state.name`, `className` |
| `contract.title`, `contract.objective` | last known `ActorContract.details` (§5.2) |
| `frame.sequence`, `frame.gameTime` | `header.sequence`, `header.gameTimeUnixMs` |

Enums are sent as their names without the prefix (`ON_FOOT`, not `ACTOR_LOCOMOTION_STATE_ON_FOOT` or `1`). Proto decoding uses `@grpc/proto-loader` options `{ enums: String, longs: String, defaults: false, oneofs: true, includeDirs: ['proto'] }`; `int64` values become strings. With `defaults: false` an unset proto3 scalar is absent (for example `armisticeZone: false` is not sent), so the context builder applies proto3 defaults for booleans it reports (`location.armistice`), and omits everything else that is absent. `rawPayload.frame` stays exactly as decoded.

### 4.6 Example (mode a)

```json
{
  "v": "2",
  "type": "external.sc.actor.dead.v1",
  "correlationId": "5b0c7d1e-…",
  "traceId": "…",
  "ingress": { "ingressAt": "2026-12-29T20:14:03.112Z", "source": "sc-link", "connector": "api" },
  "identity": { "external": { "id": "player-1", "platform": "star-citizen", "displayName": "PlayerHandle" } },
  "egress": { "destination": "api-gateway", "connector": "api", "type": "event" },
  "payload": {
    "kind": "actor_dead",
    "player": { "name": "PlayerHandle" },
    "game": { "state": "IN_GAME", "mode": "SC_Default" },
    "location": { "path": ["Stanton", "Hurston", "Lorville"], "ids": ["…"], "armistice": false },
    "actor": { "locomotion": "ON_FOOT" },
    "frame": { "sequence": "918273", "gameTime": "2026-12-29T20:14:03.050Z" }
  },
  "externalEvent": {
    "id": "5b0c7d1e-…", "source": "star-citizen.telemetry", "kind": "actor_dead",
    "version": "sc.game.telemetry.v1@sc-5.0.5", "createdAt": "2026-12-29T20:14:03.050Z",
    "metadata": { "…": "same as payload" },
    "rawPayload": { "event": { "type": "GAME_EVENT_TYPE_ACTOR_DEAD" }, "frame": { "header": {}, "game": {}, "actor": {} } }
  },
  "annotations": [],
  "routing": { "stage": "initial", "slip": [], "history": [] }
}
```

### 4.7 Derived events (sprint-7-648e35)

Added in sprint 7 (implementation-plan §9). Human decisions P-1 to P-7 of that sprint's execution plan.

| Rule | BitBrat `type` | `kind` | Fires when |
|---|---|---|---|
| Location | `external.sc.location.changed.v1` | `location_changed` | `actor.state.location.hierarchy[].id` differs from the last reported list and held 2 s of game time |
| Quantum start | `external.sc.quantum.started.v1` | `quantum_started` | `vehicle.state.quantumTravel.state` enters `TRAVELING` |
| Quantum end | `external.sc.quantum.ended.v1` | `quantum_ended` | it leaves `TRAVELING` while the vehicle sub-frame is present |
| Objective | `external.sc.objective.completed.v1` | `objective_completed` | `trackedContract.details.objectivesCompleted` rises on the same contract |
| Fuel | `external.sc.fuel.low.v1` | `fuel_low` | hydrogen or quantum fuel ratio < 0.15; re-armed at ≥ 0.25 |
| Missile | `external.sc.missile.incoming.v1` | `missile_incoming` | annunciator `misl` goes not active → `MINOR_*`/`MAJOR_*`, at most once per 10 s |

- **Whitelist**: one file and list for native and derived types; the default lists all twelve.
- **Memory**: per `linkSessionId`, reset on connect. A baseline frame never fires; a missing sub-frame is unknown, not a change. Debounce and cooldowns use `header.gameTimeUnixMs` only.
- **Ids**: UUID v5 of `"<linkSessionId>:<sequence>:derived:<kind>"` in the §4.2 namespace; at most one event per kind per frame.
- **Envelope**: §4.2 unchanged except `payload`/`externalEvent.metadata` add `change`, and `externalEvent.rawPayload` = `{ derived: { rule, change }, frame }` with no `event` key. In a frame, native events come first.
- **Code**: `src/derive/` (detectors, memory, thresholds), `src/filter/derived-mapper.ts`; architecture.yaml `components.event-deriver`.

---

## 5. Components

Layout follows AGENTS.md §6.

| Module | Path | Responsibility |
|---|---|---|
| Config | `src/config/` | Load env vars and the whitelist file, validate with Zod at startup, fail fast with a clear message naming every bad variable (exit code 1). Warn when `SC_TELEMETRY_ENDPOINT` is not loopback. Secrets are kept out of every log line and error. |
| Logging | `src/logging/` | pino logger with secret redaction and the status line (§5.4). |
| Test support | `src/testing/` | Mock telemetry server, mock gateway, fixture frames (§7.2). Never imported by production code. |
| Telemetry client | `src/telemetry/` | `@grpc/grpc-js` + `@grpc/proto-loader` loading `proto/sc/game/telemetry/v1/api.proto` at runtime. Opens `TelemetryStream` with the passphrase metadata, emits frames, owns reconnect (§5.1). |
| Frame context | `src/telemetry/frame-context.ts` | Keeps last-known sparse values (contract details by revision) and detects stalls and resends by `header.sequence`. |
| Filter | `src/filter/whitelist.ts` | Skips frames without `events`, then keeps only events whose type is mapped and whitelisted. |
| Mapper | `src/filter/envelope-mapper.ts` | Pure function `(event, eventIndex, frame, context, config) → InternalEventV2`, per §4. Applies the raw-field drop list. Most unit tests live here. |
| Relay | `src/relay/` | `ws` client to `BITBRAT_GATEWAY_URL` with `Authorization: Bearer <token>`. Waits for `connection.ready`, sends frames in mode (a) or (b), heartbeats, reconnects, buffers, paces (§5.3). Does **not** depend on BitBrat's `ApiGatewayClient`. |
| Types | `src/types/` | A local copy of the InternalEventV2 subset sc-link writes, with the BitBrat commit it was copied from. BitBrat publishes no types package. |
| Entry | `src/index.ts` | Wires modules, logging (pino, JSON lines), and graceful shutdown on SIGINT/SIGTERM (close the stream, flush the buffer for up to 2 s, close the socket). Implemented in `src/app.ts` (sprint-6-53fdd0): the flush runs only while the gateway is `ready` and never waits for a reconnect; undelivered events are logged once with their count; relay `fatal` exits 1 without a flush. |

### 5.1 Telemetry connection states

| State | Entered when | Behavior |
|---|---|---|
| `connecting` | start, or after a wait | Open the stream. |
| `waiting_for_game` | `UNAVAILABLE` (game not running, telemetry off, or no passphrase set in game; grpc-js reports these the same way) | Back off 1 s → 30 s (×2, ±20% jitter). Log once per state change with a hint covering all three causes, not per attempt. |
| `auth_failed` | `UNAUTHENTICATED` | Retry every 30 s with the same configured passphrase, and log a clear "check SC_TELEMETRY_PASSPHRASE" error once. Never a tight loop (that triggers `RESOURCE_EXHAUSTED`). |
| `throttled` | `RESOURCE_EXHAUSTED` | Wait at least 2 s, then `connecting`. |
| `streaming` | first frame received | Reset backoff. |
| `stalled` | no frame for `SC_TELEMETRY_STALL_MS` (default 5000) while `streaming` | Cancel and reconnect. |

Any other gRPC status is treated like `waiting_for_game` and logged with its code. A new `linkSessionId` is made on each successful connect. `UNAUTHENTICATED` in the middle of a stream (the player regenerated the passphrase) enters `auth_failed` the same way.

### 5.2 Frame handling

- At 20 frames/s the hot path is: decode, check `events`, update the sparse-value cache, return. No logging per frame.
- A frame whose `sequence` is not greater than the last one seen in this session is a resend: sc-link drops its events locally and counts them. The deterministic `correlationId` is a second line of defence for anything that slips through (for example sc-link's own buffer replay).
- Mapping runs inside a per-event try/catch: a malformed frame or a mapper bug logs one `error` with the sequence number and drops that event, never the process.

### 5.3 Gateway relay

| Concern | Design |
|---|---|
| Connect | `new WebSocket(url, { headers: { Authorization: 'Bearer …' } })`. No `?userId=` parameter: the gateway honours it only for `brat-chat:` and `brat-dev-mcp:` prefixes, so the connection id is the token owner's uid. Ready on the `connection.ready` frame; in mode (a) its `permissions` must include `event:inject`, otherwise sc-link logs one clear error and exits with code 1 (a misconfiguration that retrying can't fix). |
| Liveness | Send `{type:'heartbeat'}` every 30 s (the gateway ignores it) and use WS ping/pong to detect a dead socket. |
| Reconnect | Backoff 1 s → 30 s with jitter. A 401 on upgrade logs a token error and retries every 60 s. |
| Buffer | One bounded in-memory FIFO (default 500 events) feeds the socket. It fills while disconnected or while pacing holds events back. When full, drop the oldest and count drops. Nothing is written to disk. |
| Pacing | Token bucket, default 10 events/s, because the gateway has no rate limit. Native events are rare, so this only matters in a burst. |
| Acknowledgement | The gateway sends no success ack. A `chat.error` frame with our `metadata.id` marks that event failed: log it with the id, do not retry (a malformed or forbidden event will fail again). |
| Delivery guarantee | **At most once across a socket drop.** `ws.send` confirms only the local write; an event written just before the socket dies can be lost, and the gateway gives no ack to resend on. Acceptable for the POC; an ack-based protocol would need a BitBrat change. Events never sent (still in the FIFO) survive reconnects. |
| Inbound frames | Any other frame (for example a reply routed back to the connection) is logged at `debug` and ignored in v1. |
| Transport security | `wss://` recommended. `ws://` is allowed for a LAN POC; sc-link logs a warning when the token is sent over `ws://` to a host that is not loopback. |

Values fixed in sprint-5-f6d469 (P-3 to P-7), where this table left them open: no `connection.ready` within 10 s of the socket opening closes it and backs off; a WS ping goes out every 15 s and a socket with no pong by the next ping is terminated (dead within 30 s), separately from the 30 s `heartbeat` frame; the token bucket has capacity 1, so no second carries more than the rate; `relayed` counts frames handed to `ws.send` without a callback error; a missing `event:inject` makes the relay emit `fatal` with exit code 1, and the entry point performs the exit. Implementation: `src/relay/`, documented in `architecture.yaml` `components.gateway-relay`.

### 5.4 Observability

| Signal | Design |
|---|---|
| Logs | pino JSON lines to stdout. `info`: state changes (telemetry and gateway), each relayed event (type, `correlationId`), startup summary with secrets redacted. `debug`: dropped events with the reason, inbound gateway frames. `error`: failures with context. Never per frame at `info`. |
| Status line | Every 60 s at `info`: telemetry state, gateway state, counters since start (frames, events seen, relayed, dropped by whitelist, dropped as resend, dropped by buffer, gateway errors). Also logged once when sc-link stops (`final status …`, sprint-6-53fdd0 P-2), so a short run still reports its counters. |
| Redaction | The logger is configured with redaction paths for the passphrase and the token, and config objects are logged only through a redacting serializer. |

### 5.5 Configuration

| Variable | Default | Notes |
|---|---|---|
| `SC_TELEMETRY_ENDPOINT` | `127.0.0.1:2942` | |
| `SC_TELEMETRY_PASSPHRASE` | required | secret |
| `SC_TELEMETRY_STALL_MS` | `5000` | reconnect after this long without a frame |
| `BITBRAT_GATEWAY_URL` | required | `ws(s)://host:port/ws/v1` |
| `BITBRAT_API_TOKEN` | required | secret; needs `event:inject` in mode (a) |
| `SC_LINK_GATEWAY_MODE` | `inject` | `inject` (a) or `frame` (b) |
| `SC_LINK_WHITELIST` | `./config/whitelist.yaml` | list of `external.sc.*` types |
| `SC_LINK_PLAYER_ID` | required | `identity.external.id`, e.g. `player-1` |
| `SC_LINK_CHANNEL` | unset | optional `ingress.channel` |
| `SC_LINK_EGRESS_DESTINATION` | `api-gateway` | `egress.destination` |
| `SC_LINK_RAW_DROP` | unset | comma list of frame paths to drop from `rawPayload`, e.g. `actor.state.uec_balance` |
| `SC_LINK_MAX_EVENTS_PER_SEC`, `SC_LINK_BUFFER_SIZE` | `10`, `500` | |
| `LOG_LEVEL` | `info` | |

A `.env` file is read if present (it is git-ignored). Numbers and enums are validated (positive integers, `inject`/`frame`, `ws://` or `wss://` URL ending in `/ws/v1`). architecture.yaml `configuration.env` holds this list.

---

## 6. BitBrat-side setup (outside this repo)

| Item | Needed for | Owner |
|---|---|---|
| An `api_tokens` row for sc-link, with `event:inject` in mode (a) | connecting and publishing | human / BitBrat admin |
| A routing rule per whitelisted type, e.g. JsonLogic `{"==":[{"var":"type"},"external.sc.actor.dead.v1"]}` → `llm-bot` with a prompt annotation | Without a rule, the router sends the event to `internal.router.dlq.v1` (`router-engine.ts`) | human / BitBrat |
| Gateway patch to keep `externalEvent` in `event.inject.v2` (§4.3) | the raw section in mode (a) | BitBrat sprint |

---

## 7. Testing strategy

### 7.1 Levels

| Level | Scope | Tooling | Runs in |
|---|---|---|---|
| Unit | Pure logic: config schema, whitelist, type map, context builder, mapper, frame builders, backoff, token bucket, FIFO, state machine transitions | Jest, Jest fake timers | every `npm test` |
| Component | Telemetry client against a **mock `GameTelemetryService`**; relay against a **mock api-gateway** | Real grpc-js and `ws` servers on ephemeral loopback ports (`port: 0`), in-process | every `npm test` |
| End to end (mocked) | Whole process: mock telemetry → sc-link (`src/index.ts`) → mock gateway, asserting received envelopes | `npm run dev:mock`, also run by `validate_deliverable.sh` | validation, CI |
| Manual POC | Game + local BitBrat stack | Checklist in the README (sprint 6) | once per release candidate |

### 7.2 Test doubles

| Double | Lives in | Must support |
|---|---|---|
| Mock telemetry server | `src/testing/mock-telemetry-server.ts` | Loads the vendored protos; streams a scripted list of frames at a set interval; checks the `authorization` metadata; can fail with `UNAUTHENTICATED`, `RESOURCE_EXHAUSTED`, `UNAVAILABLE` on connect or mid-stream; can go silent (stall) or repeat a `sequence` (resend). |
| Mock gateway | `src/testing/mock-gateway.ts` | Rejects upgrades without the expected bearer token with 401; sends `connection.ready` with configurable `permissions`; records every frame received; can reply with `chat.error` for a given `metadata.id`; can drop the socket on command. Mirrors BitBrat `api-gateway.ts` at `ee2c386`. |
| Fixture frames | `src/testing/fixtures/frames/*.json` | Hand-written proto-JSON. A unit test **encodes and decodes every fixture through the vendored protos** so fixtures can't drift from the schema. No real game captures are committed. |

`src/testing/` is test support code. It is compiled (so `dev:mock` can run it) but never imported from production modules; a lint rule enforces this.

### 7.3 Required test cases (invariants)

| Invariant (architecture.yaml) | Test |
|---|---|
| Never relay a non-whitelisted type | Table test over all six types × whitelisted/not, plus `UNSPECIFIED` and an unknown enum number: only whitelisted mapped types produce output. End to end: the mock gateway receives no other type. |
| Never log secrets | Capture logger output during startup, every telemetry error path and every gateway error path; assert neither the passphrase nor the token appears. Same for thrown error messages. |
| Telemetry stays local | Config test: default endpoint is loopback; a non-loopback endpoint logs a warning. |
| A dropped connection never crashes the process | Component tests drop each connection repeatedly; the process stays up and reconnects with the specified waits (fake timers). |
| Unique `metadata.id` per event | Same inputs → same id; any change in session, sequence or index → different id; ids are valid UUIDs. |

### 7.4 Conventions

- Tests sit beside code (`*.test.ts`) or in `__tests__/`; component tests are named `*.component.test.ts` so they can be run alone.
- No real network beyond loopback; no test depends on the game or BitBrat.
- Time-based behaviour (backoff, stall, heartbeat, pacing, status line) uses Jest fake timers, never real sleeps over 100 ms.
- Coverage thresholds in `jest.config`: 85% lines overall, 90% for `src/filter/`. `src/testing/` is excluded.
- CI: a GitHub Actions workflow runs `validate_deliverable.sh` on every push and pull request (Node 22).
- A schema snapshot test pins the InternalEventV2 shape sc-link emits (§4.6); a change to it must be deliberate.
- When BitBrat moves past `ee2c386`, check `src/types/events.ts` and the gateway ingress code for changes at the start of the next sprint and record the result in that sprint's request log.

---

## 8. architecture.yaml updates (applied with REQ-003)

| Section | Change |
|---|---|
| `open_decisions.D1` | Mark deferred for the v1 POC on a local network (human direction, REQ-002). Must be revisited before any public release or a non-LAN target. |
| `open_decisions.D2` | Resolved by A3. |
| `open_decisions.D3` | Naming resolved by A2. Routing rules remain a BitBrat-side task (§6). |
| `components.gateway-relay.frame_shape` | Replace with the InternalEventV2 mapping and the two modes (A1). |
| `components.event-mapper` | New component for §4. |
| `configuration.env` | Replace with §5.5. |
| `references` | Add SDK version `sc-5.0.5` and the SDK repository. |
| `configuration.env` (REQ-006) | Add `SC_TELEMETRY_STALL_MS`; `SC_LINK_PLAYER_ID` required (REQ-005). |

---

## 9. Out of scope for v1

| Item | Why later |
|---|---|
| Derived events (location change, quantum travel start and end, contract objective done, low fuel, missile warning) | Done after v1 in sprint-7-648e35, see §4.7. |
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
| Events lost on a socket drop | A death during a reconnect may not reach BitBrat | Documented at-most-once (§5.3); status counters make drops visible |
| BitBrat contract drift | sc-link's local InternalEventV2 copy goes stale | Pinned commit, snapshot test, check at each sprint start (§7.4) |
| Licence mix | MIT code next to SDK files under the Developer Terms | sc-link is MIT (human decision, REQ-007); `proto/` keeps the SDK licence and notices beside it; the README says which applies where and that the tool must stay free (Developer Terms §2) |
