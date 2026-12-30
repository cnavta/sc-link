# Execution Plan — sprint-5-f6d469: Gateway relay

Status: **approved** by Chris 2026-12-30T01:50:05Z (REQ-003), including P-1 to P-8 · Requests: REQ-001, REQ-002 · Backlog: [backlog.yaml](./backlog.yaml)

**What**: sc-link gets a WebSocket relay in `src/relay/` that takes mapped `InternalEventV2` envelopes and delivers them to a BitBrat api-gateway on `/ws/v1`: bearer auth, `connection.ready` handshake with a permission check, frames in `inject` mode (default) or `frame` mode, heartbeat and dead-socket detection, reconnect with backoff and the 401 policy, one bounded drop-oldest FIFO, token-bucket pacing, and `chat.error` handling. It is proven against a mock gateway that mirrors BitBrat `api-gateway.ts` at `ee2c386`. **The relay is not wired to the telemetry client** this sprint (bootstrap *Out of scope*; that is sprint 6).

**Built from**: [implementation-plan.md §5](../sprint-1-c8ce67/implementation-plan.md) (Sprint 5 bootstrap), [technical-architecture.md](../sprint-1-c8ce67/technical-architecture.md) §4.3, §4.4, §5.3, §5.4, §6, §7.2 to §7.4, `architecture.yaml` (`components.gateway-relay`, `configuration.env`, `invariants`), BitBrat `src/apps/api-gateway.ts`, `src/services/api-gateway/{ingress,principal,error-frame}.ts` at `ee2c386`. Where they differ from this plan, they win; `architecture.yaml` wins over all.

---

## 1. Objective

A tested `GatewayRelay` that, given envelopes from the sprint 4 mapper, sends each one at most once, in order, at no more than `SC_LINK_MAX_EVENTS_PER_SEC`, to a gateway it stays connected to through drops, 401s and dead sockets without ever crashing, and that stops with exit code 1 when `inject` mode lacks `event:inject`.

## 2. Current state (REQ-002 discovery)

| Area | State on `main` (9ee5bf0) | Sprint 5 action |
|---|---|---|
| Config | `BITBRAT_GATEWAY_URL` (ws/wss, path `/ws/v1`, no credentials), `BITBRAT_API_TOKEN`, `SC_LINK_GATEWAY_MODE`, `SC_LINK_MAX_EVENTS_PER_SEC` (10), `SC_LINK_BUFFER_SIZE` (500) validated into `config.gateway` / `config.link` | reuse; add the `ws://` non-loopback warning (§5.3) |
| Backoff | `src/telemetry/backoff.ts`: 1 s → 30 s, ×2, ±20% jitter; no telemetry imports, already documented as shared with the relay | reuse in place (P-1) |
| Counters | `relayed`, `droppedByBuffer`, `gatewayErrors` exist in `StatusCounters` but nothing updates them | the relay updates them |
| Logging | pino with path redaction for `token`, `authorization`, `headers.authorization` and value scrubbing of both secrets | reuse; relay error paths get secret tests |
| Types | `InternalEventV2` subset and Zod schema (`src/types/internal-event-v2*.ts`) | input to the frame builders |
| App | mapped events go to `AppDeps.onEvent` (`src/app.ts`); nothing is sent | unchanged (wiring is sprint 6, P-2) |
| Test doubles | mock telemetry server, fake telemetry transport, fixtures | add `src/testing/mock-gateway.ts` |
| `src/relay/` | absent | create |
| Dependencies | `ws` 8.23.4, `@types/ws` 8.18.2 pinned | **no new dependency** |
| Tests | 30 suites, 391 tests, all pass (container Node 22.24.0; CI Node 24) | extend |
| BitBrat reference | `origin/main` = `ee2c386` | no drift to record (technical-architecture §7.4) |

Facts from BitBrat `ee2c386` the relay and mock rely on: the upgrade is accepted only on `/ws/v1`; a token that doesn't resolve gets `HTTP/1.1 401 Unauthorized` and a destroyed socket; the first frame is `{type:'connection.ready', payload:{user_id, permissions}, metadata:{timestamp}}`; `{type:'heartbeat'}` is ignored; any ingress failure is answered with `{type:'chat.error', payload:{message}, metadata:{timestamp, id?}}` echoing the frame's `metadata.id`; `event.inject.v2` without `event:inject` fails that way too. The gateway sends no pings, but `ws` servers answer pings automatically.

## 3. Scope

**In** (bootstrap *In scope*): `src/relay/gateway-client.ts` (`ws` with `Authorization: Bearer`, no `?userId=`, wait for `connection.ready`, fatal exit code 1 when `inject` mode lacks `event:inject`); `src/relay/frame-builder.ts` (both modes, `payload.playerId` in `frame` mode); heartbeat every 30 s and ping/pong dead-socket detection; reconnect with backoff and the 401 policy (60 s); one bounded FIFO with drop-oldest and a counter; token-bucket pacing; `chat.error` matched by `metadata.id`; inbound frames logged at `debug` and ignored; the `ws://` non-loopback warning; `src/testing/mock-gateway.ts` with every capability in §7.2; relay state logging and counters; docs.

**Out**: wiring the relay to the telemetry client, graceful shutdown with the 2 s flush, the 60 s status-line timer and `dev:mock` (all sprint 6); any BitBrat code, including the `externalEvent` patch and routing rules (§7 of the implementation plan); acknowledgement-based delivery (needs a BitBrat change, §5.3); sprint 3's deferred live game check.

## 4. Design summary

| Module | Responsibility | Test seam |
|---|---|---|
| `src/relay/frame-builder.ts` | `buildFrame(event, mode, now) → GatewayFrame`. `inject`: `{ type: 'event.inject.v2', payload: { event }, metadata: { id: event.correlationId, timestamp } }` (§4.3). `frame`: `{ type: event.type, payload: { ...event.payload, playerId: event.identity.external.id, externalEvent: event.externalEvent }, metadata: { id, timestamp } }` (§4.4). Pure, never mutates the event | pure, snapshot |
| `src/relay/fifo.ts` | `BoundedFifo<T>(capacity)`: `push` (returns the dropped oldest item when full), `peek`, `shift`, `size`; O(1) ring buffer | pure |
| `src/relay/token-bucket.ts` | `TokenBucket({ ratePerSec, capacity, now })`: `tryTake()` and `msUntilNext()`; capacity per P-4 | injected clock |
| `src/relay/gateway-state.ts` | Pure transition table like `telemetry-state.ts`: states `connecting`, `ready`, `waiting_for_gateway`, `auth_failed`, `fatal`, `stopped`; inputs `open_failed`, `unauthorized` (401), `ready_ok`, `ready_missing_permission`, `ready_timeout`, `closed`, `dead_socket`, `stop`; each decision names the wait (backoff, fixed 60 s, none) | pure |
| `src/relay/gateway-client.ts` | `GatewayRelay` (EventEmitter: `state`, `sent`, `gatewayError`, `dropped`, `fatal`): owns one socket at a time via an injectable `socketFactory` (default `new WebSocket(url, { headers: { Authorization } })`), executes the state table, runs the send loop (FIFO → bucket → `socket.send` only while `ready`), heartbeat and ping timers, inbound frame handling. `enqueue(event)` never throws. `start()`/`stop()` like `TelemetryClient` | injected socket factory, timers, clock, random |
| `src/relay/relay-log.ts` | `attachRelayLogging(relay, logger, counters)`: one line per real state change (401 and missing permission at `error`), each relayed event at `info` (type, `correlationId`, §5.4), `chat.error` at `error` with the id, buffer drops at `warn` once per outage then `debug`, inbound frames at `debug`; updates `relayed`, `droppedByBuffer`, `gatewayErrors` | logger capture |
| `src/testing/mock-gateway.ts` | Real `ws` server on `127.0.0.1:0` behind an `http` server: 401 for a missing/wrong bearer, `connection.ready` with configurable `permissions`, records every frame and the upgrade request (headers, URL), `chat.error` for a given id (or for every `event.inject.v2` without permission, like `ingress.ts`), `dropAll()`, `stopAnsweringPings()` (pauses the socket so pongs stop), `sendRaw()` for arbitrary inbound frames, `close()` | component tests |
| `src/config/load-config.ts` | adds a startup warning when `BITBRAT_GATEWAY_URL` is `ws://` to a non-loopback host (reuses `isLoopbackHost`) | existing config tests |

Relay rules (from §5.3, recorded so backlog items can point at them):

| Concern | Rule |
|---|---|
| Connect | `Authorization: Bearer <token>`; the URL is used exactly as configured, never with `?userId=` |
| Ready | `ready` only on `connection.ready`; no frame is sent before it. No `connection.ready` within 10 s of open → close, backoff (P-5) |
| Permission | `inject` mode and `permissions` lacks `event:inject` → one `error` line naming the permission, state `fatal`, `fatal` event with exit code 1, no retry. `frame` mode needs no permission |
| 401 | upgrade answered 401 → `auth_failed`, one `error` "check BITBRAT_API_TOKEN", retry every 60 s fixed |
| Other failures | refused, DNS, other HTTP status, close, error, ready timeout, dead socket → `waiting_for_gateway`, shared backoff 1 s → 30 s; backoff resets on `ready` |
| Liveness | `{type:'heartbeat'}` every 30 s while ready; WS ping every 15 s; no pong before the next ping → `terminate()` and reconnect (P-6) |
| Buffer | one FIFO (`SC_LINK_BUFFER_SIZE`); full → drop oldest, `dropped` event, `droppedByBuffer` + 1. Events are removed from the FIFO only when `socket.send` is called while ready; unsent events survive reconnects in order |
| Pacing | token bucket at `SC_LINK_MAX_EVENTS_PER_SEC` (P-4) between FIFO and socket |
| Ack | no success ack exists; `relayed` counts frames handed to `ws.send` without a callback error. `chat.error` with a `metadata.id` sc-link sent → `error` log with that id and the gateway message, `gatewayErrors` + 1, never resent (P-7) |
| Inbound | any other frame (or unparsable data) → `debug`, ignored |
| Delivery | at most once across a socket drop (§5.3); documented, not fixed |

## 5. Work breakdown (order = backlog priority order)

| # | Backlog | Outcome | Main files |
|---|---|---|---|
| 1 | BL-001 | `ws://` non-loopback token warning at startup | `src/config/load-config.ts` |
| 2 | BL-002 | Frame builders for both modes, pinned by snapshots | `src/relay/frame-builder.ts` |
| 3 | BL-003 | Bounded FIFO with drop-oldest | `src/relay/fifo.ts` |
| 4 | BL-004 | Token-bucket pacer | `src/relay/token-bucket.ts` |
| 5 | BL-005 | Relay state table (backoff, 401 every 60 s, fatal) | `src/relay/gateway-state.ts` |
| 6 | BL-006 | Mock gateway with every §7.2 capability | `src/testing/mock-gateway.ts` |
| 7 | BL-007 | Connect with bearer, `connection.ready` handshake, ready timeout, permission check | `src/relay/gateway-client.ts` |
| 8 | BL-008 | Send loop: FIFO → pacing → socket, order kept across reconnects | `src/relay/gateway-client.ts` |
| 9 | BL-009 | Heartbeat and ping/pong dead-socket detection | `src/relay/gateway-client.ts` |
| 10 | BL-010 | Inbound frames: `chat.error` by `metadata.id`, others ignored | `src/relay/gateway-client.ts` |
| 11 | BL-011 | Reconnect, 401 policy and crash-free repeated drops against the mock gateway | component tests |
| 12 | BL-012 | Relay logging and status counters | `src/relay/relay-log.ts` |
| 13 | BL-013 | Secrets: token absent from every relay log line and error | tests |
| 14 | BL-014 | `architecture.yaml`, technical-architecture §5.3 details, README | docs |
| 15 | BL-015 | Validation: relay component tests in `test:component`, sprint script | `scripts/validate.sh`, `planning/sprint-5-f6d469/validate_deliverable.sh` |
| 16 | BL-016 | Verification, retro, learnings, publication, sprint index | sprint artifacts |

Each item is one coherent commit (AGENTS.md 2.5.1), in that order. Items 1 to 6 are independent of each other; the client items (7 to 10) need 2 to 6; 11 to 13 need the client.

## 6. Deliverables

| Kind | Deliverables |
|---|---|
| Code | `src/relay/{frame-builder,fifo,token-bucket,gateway-state,gateway-client,relay-log}.ts`; `ws://` warning in `src/config/load-config.ts` |
| Test support | `src/testing/mock-gateway.ts` (plus its own component test) |
| Tests | unit tests beside each pure module (fake timers for bucket, heartbeat, ping, backoff, 401); component tests `src/relay/*.component.test.ts` against the mock gateway; frame snapshots |
| CI / validation | `scripts/validate.sh` asserts the relay component suites ran (by name) and keeps the open-handle run covering them; sprint `validate_deliverable.sh` |
| Docs | `architecture.yaml` `components.gateway-relay` (implementation, states, decisions P-3..P-7), technical-architecture §5.3 timings, README (gateway connection states and what the token needs) |

## 7. Acceptance criteria (sprint level)

1. Every test in the bootstrap *Tests* row exists and passes (mapped per item in `backlog.yaml`), locally and in CI.
2. Both frame builders produce exactly the §4.3 and §4.4 shapes (snapshots); `frame` mode carries `payload.playerId` = `SC_LINK_PLAYER_ID` and `payload.externalEvent`.
3. Against the mock gateway: the upgrade carries `Authorization: Bearer <token>` and no `userId` query; nothing is sent before `connection.ready`; `inject` mode without `event:inject` logs exactly one error and reports exit code 1; `frame` mode works with an empty permission list.
4. Events queued while disconnected arrive after reconnect, in enqueue order, each once; a full FIFO drops the oldest and counts it.
5. Under a burst, the bucket never sends more than the configured rate (fake timers).
6. A 401 is retried every 60 s; other failures back off 1 s → 30 s; a server that stops answering pings is detected and the relay reconnects; 50 forced drops leave the process up with no unhandled error.
7. `chat.error` for an id sc-link sent is logged with that id, counted in `gatewayErrors`, and not resent; unknown inbound frames are ignored.
8. The token never appears in any captured log line or thrown error message across every gateway error path.
9. Coverage gates still hold (85% overall, 90% `src/filter/`); `validate_deliverable.sh` passes end to end; component tests leak no open handle.

## 8. Testing strategy

Per technical-architecture §7. Pure modules get unit tests with Jest fake timers; the client is tested two ways: unit tests with a fake socket and fake timers for exact timings (heartbeat, ping, 60 s, backoff), and component tests with the real `ws` client against the mock gateway on a loopback ephemeral port, with intervals shortened through options so no test sleeps over 100 ms (§7.4).

| Area | Tests (bootstrap *Tests* row) | Item |
|---|---|---|
| Config | `ws://` to a LAN host warns once; `ws://localhost`, `ws://127.0.0.1`, `wss://` anything do not | BL-001 |
| Frame builders | snapshots of both modes from the §4.6 example envelope; `metadata.id` = `correlationId`; input event not mutated; `frame` payload has `playerId` and `externalEvent` | BL-002 |
| FIFO | order kept; drop-oldest at capacity returns the dropped item; capacity 1; wrap-around | BL-003 |
| Pacing | burst of 50 at 10/s: never more than the rate per second window (fake clock); idle bucket sends the first event at once | BL-004 |
| State table | every state × input; 401 → fixed 60 s; others → backoff; backoff resets on ready; missing permission → fatal, no retry; `stop` from any state | BL-005 |
| Mock gateway | own component test: 401 without/with wrong token; ready with given permissions; records frames and upgrade headers; `chat.error` for an id; drop; ping stall | BL-006 |
| Handshake | bearer header sent, no `?userId=`; nothing sent before ready; ready timeout → reconnect; inject without permission → one error, `fatal` exit code 1, no reconnect; frame mode with no permissions works | BL-007 |
| Send loop | queued while disconnected → arrive in order after reconnect; each once; drop-oldest counter when full; nothing sent while not ready | BL-008 |
| Liveness | heartbeat on schedule (fake timers); a server that stops answering pings → terminate and reconnect (component) | BL-009 |
| Inbound | `chat.error` for an id → logged with that id, `gatewayErrors` + 1, not resent; unknown frame type and invalid JSON → `debug`, ignored | BL-010 |
| Robustness | 401 retried every 60 s; backoff on other failures (fake timers); 50 forced drops never crash and end `ready` | BL-011 |
| Logging | one line per state change; relayed event at `info` with type and id; counters | BL-012 |
| Secrets | capture every log line and error across 401, refused, ready timeout, permission failure, `chat.error`, dead socket; token absent | BL-013 |

## 9. Deployment approach

`architecture.yaml` `runtime.deployment`: a local process on the player's machine, no cloud deployment. `npm start` behaves as after sprint 4 (the relay exists but is not attached, P-2). No dry-run deploy step exists or is added.

## 10. Validation (`validate_deliverable.sh`)

Bootstrap: the mock-gateway component tests join `npm run test:component`. They do automatically because they are named `*.component.test.ts`; `scripts/validate.sh` keeps every earlier step and adds a check that the relay component suites ran (so a rename can't drop them silently). The existing `--detectOpenHandles` run then covers the relay's sockets and timers. `planning/sprint-5-f6d469/validate_deliverable.sh` checks the sprint artifacts and backlog evidence, then calls `scripts/validate.sh`. It never shrinks.

## 11. Decisions for the human

| ID | Proposal | Why |
|---|---|---|
| P-1 | Reuse `src/telemetry/backoff.ts` from the relay in place, without moving it | It has no telemetry imports and its header already says it is shared; moving it is churn with no behaviour change. The alternative is a new `src/common/` folder AGENTS.md §6 doesn't list |
| P-2 | Do **not** attach the relay to `npm start` this sprint, as the bootstrap says; sprint 6 attaches it to `AppDeps.onEvent` | Attaching it now would make `npm start` dial the gateway and change the runtime check in `validate.sh`, which is sprint 6's pipeline work. Unlike sprint 4 P-1 there is no live-game proof to gain without a BitBrat stack |
| P-3 | The relay doesn't call `process.exit`; it enters `fatal` and emits `fatal` with exit code 1, which sprint 6's entry turns into the process exit. This sprint's tests assert the event and the single error line | Keeps the relay testable in-process and leaves process control in `src/app.ts`, where config errors already exit 1 |
| P-4 | Token bucket with capacity 1: events leave at most every `1000 / SC_LINK_MAX_EVENTS_PER_SEC` ms, so no second ever carries more than the rate | §5.3 fixes the rate but not the burst size. A rare single event still goes at once (the bucket is full when idle); a larger capacity would let a reconnect flush exceed the rate |
| P-5 | `connection.ready` timeout of 10 s after the socket opens; on timeout close and back off | §5.3 says ready happens on `connection.ready` but not what to do if it never comes; without a timeout a half-working gateway hangs the relay (same reasoning as sprint 3 P-3) |
| P-6 | WS ping every 15 s; a socket with no pong by the next ping is terminated and reconnected (dead within 30 s). The 30 s `{type:'heartbeat'}` frame is sent separately | §5.3 asks for both but gives only the heartbeat period. Pong is the real liveness signal (the gateway ignores heartbeats); 15 s keeps detection inside one heartbeat period |
| P-7 | `relayed` counts frames handed to `ws.send` with no send-callback error. A `chat.error` without a `metadata.id`, or with an id sc-link never sent, is logged at `warn` and counted in `gatewayErrors` too | The gateway sends no success ack (§5.3), so "handed to the socket" is the only observable success; unmatched errors still signal a problem |
| P-8 | As in sprints 2 to 4: the LLM opens one PR to `main` at completion handoff and assigns Chris; Chris merges | Approving this plan counts as assigning PR creation (AGENTS.md 2.8) |

## 12. Dependencies and risks

| Item | Note |
|---|---|
| Sprints 2 and 4 | Complete (normal) on `main` 9ee5bf0 (entry condition met) |
| Dependencies | None added; `ws` 8.23.4 and `@types/ws` pinned since sprint 2 |
| BitBrat patch | If the `externalEvent` patch hasn't landed, `inject` mode still works but the gateway drops `externalEvent`; this sprint doesn't depend on it (bootstrap risk) |
| Mock fidelity | The mock mirrors `api-gateway.ts` at `ee2c386`; the drift check at each sprint start (§7.4) keeps it honest |
| Socket timing in tests | Real sockets plus timers can flake; exact timings are tested with a fake socket and fake timers, and component tests only assert order and outcomes with short intervals |
| At-most-once | An event written just before a drop can be lost (§5.3); accepted for the POC and visible in counters |

## 13. Definition of Done

Project-wide DoD (AGENTS.md §3) plus: every backlog item `done` with evidence, sprint acceptance 1 to 9 met, `verification-report.md`, `retro.md`, `key-learnings.md`, `publication.yaml` written, sprint index regenerated, branch pushed. The human declares completion.
