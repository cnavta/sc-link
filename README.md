# sc-link

Relays whitelisted Star Citizen telemetry events to a [BitBrat](https://github.com/cnavta/BitBrat) Platform through its api-gateway.

sc-link runs on the player's machine, reads the local Star Citizen telemetry gRPC API
([docs](https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry)), drops every event type that is not
on its whitelist, and sends the rest to BitBrat over a WebSocket (`/ws/v1`).

## Status

In development (v1 POC). Sprint 2 built the foundation (configuration, logging, vendored SDK protos, tests, CI).
Sprint 3 added the telemetry client: `npm start` connects to the game's telemetry stream and reconnects through
every documented failure. Sprint 4 added the whitelist filter and envelope mapper: each whitelisted event becomes
a BitBrat InternalEventV2 (see [Relayed events](#relayed-events)), logged at `debug`. Sprint 5 added the gateway
relay (`src/relay/`, see [Connecting to BitBrat](#connecting-to-bitbrat)). Sprint 6 wires the pipeline: `npm start`
reads telemetry, filters and maps each whitelisted event and relays it to BitBrat
([implementation plan](planning/sprint-1-c8ce67/implementation-plan.md)). Sprint 7 adds
[derived events](#derived-events): location changes, quantum travel, completed contract objectives, low fuel and
incoming missiles, detected from the frame state and relayed like the native events.

## Runbook: game to BitBrat

These steps take a fresh checkout to Star Citizen events arriving in BitBrat. Run sc-link on the PC that runs
the game, with Windows Node 24 (see [Connecting to Star Citizen](#connecting-to-star-citizen) for why WSL2 doesn't
work). In PowerShell, use `npm.cmd` if script execution blocks `npm`.

1. **Turn on Game Telemetry in the game.** In the game options, under **Comms, FOIP, VR & ...**, turn on
   **Game Telemetry** and copy the **Game Telemetry Passphrase**.
2. **Pick a BitBrat.** You need a BitBrat whose api-gateway keeps `externalEvent` on `event.inject.v2` (BitBrat
   sprint-385-934upo, branch `feature/sprint-385-934upo-preserve-raw-event-properties-`, or a later `main`), for
   example the staging gateway or a local stack (`npm run local` in the BitBrat repo) on that branch. Without it
   events still arrive but `externalEvent.rawPayload` is dropped.
3. **Create a BitBrat token with `event:inject`.** The token is a random secret; BitBrat stores only its SHA-256.
   Generate both, then insert the row with `psql` against that BitBrat's database:

   ```bash
   node -e "const c=require('crypto');const t=c.randomBytes(32).toString('base64url');console.log('token  ',t);console.log('sha256 ',c.createHash('sha256').update(t).digest('hex'))"
   ```

   ```sql
   INSERT INTO api_tokens (id, data, permissions, created_at, updated_at)
   VALUES ('<sha256>', '{"uid": "sc-link", "description": "sc-link relay"}'::jsonb, '["event:inject"]'::jsonb, NOW(), NOW());
   ```

   Keep the token itself only in sc-link's `.env`. The gateway caches tokens for up to 5 minutes, so reconnect
   after changing a permission.
4. **Load the routing rules.** Without a rule, BitBrat's event-router sends an event to `internal.router.dlq.v1`.
   `config/bitbrat/routing-rules/` has one example rule per type (twelve): `actor.dead` goes to `llm-bot` with a
   prompt annotation, the others answer with a short text. Upsert them (event-router polls the table, no restart):

   ```bash
   node scripts/routing-rules-sql.js | psql "$DATABASE_URL"
   ```
5. **Configure sc-link.** Copy `.env.example` to `.env` and set `SC_TELEMETRY_PASSPHRASE` (step 1),
   `BITBRAT_GATEWAY_URL` (for example `wss://<gateway-host>/ws/v1`, or `ws://localhost:<port>/ws/v1` for a local
   stack), `BITBRAT_API_TOKEN` (step 3) and `SC_LINK_PLAYER_ID` (the id BitBrat should see for you, for example
   `player-1`). Leave the rest at their defaults.
6. **Run it.** `npm ci`, then `npm run build` and `npm start`. Within a few seconds you should see
   `telemetry state streaming` (game running and in the universe or menu) and `gateway state ready`.
7. **Play.** Each whitelisted event logs `event relayed` with its type and `correlationId`. Trace one in
   BitBrat with `npm run brat -- fleet trace <correlationId>` (or dev MCP `fleet.trace`).
8. **Stop** with Ctrl+C. sc-link closes the stream, sends anything still queued for up to 2 s, closes the socket,
   logs a `final status` line and exits 0.

### Reading the status line

Every 60 s, and once when it stops, sc-link logs one `info` line:

```
status telemetry=streaming gateway=ready uptime=120s frames=2400 events=3 derived=2 relayed=5 dropped.whitelist=0 dropped.maperror=0 dropped.resend=0 dropped.buffer=0 gateway.errors=0
```

| Field | Meaning |
|---|---|
| `telemetry`, `gateway` | Current connection states (tables below) |
| `frames` | Telemetry frames received (20 per second while the game streams) |
| `events` | Discrete game events seen in those frames |
| `derived` | [Derived events](#derived-events) the detectors found (before the whitelist) |
| `relayed` | Events handed to the gateway socket, native and derived |
| `dropped.whitelist` | Events whose type is not in `config/whitelist.yaml` |
| `dropped.maperror` | Events sc-link could not map (malformed frame), and derived rules that failed |
| `dropped.resend` | Events in frames the game sent again (same sequence) |
| `dropped.buffer` | Events dropped because the in-memory queue was full during an outage |
| `gateway.errors` | `chat.error` replies from the gateway |

### Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `telemetry state waiting_for_game` with the game running | sc-link runs in WSL2, or Game Telemetry is off | Run with Windows Node; turn telemetry on (see the telemetry state table) |
| `telemetry state auth_failed` | Wrong or regenerated passphrase | Copy the passphrase again into `.env` and restart |
| `telemetry state stalled` now and then | Loading screens or a game hang | Nothing; sc-link reconnects |
| `gateway state auth_failed` | Token unknown to that BitBrat, or wrong SHA-256 in `api_tokens` | Recreate the row (step 3) |
| `gateway state fatal`, exit code 1 | The token lacks `event:inject` | Add the permission, or set `SC_LINK_GATEWAY_MODE=frame` |
| `gateway state waiting_for_gateway` | BitBrat down or wrong URL | Start BitBrat or fix `BITBRAT_GATEWAY_URL`; events wait in memory |
| `relayed` grows but BitBrat does nothing | No routing rule, so the event went to `internal.router.dlq.v1` | Load the rules (step 4) |
| Event in BitBrat has no `externalEvent.rawPayload` | The gateway lacks the sprint-385 fix | Use a patched BitBrat (step 2), or `SC_LINK_GATEWAY_MODE=frame` |
| `dropped.whitelist` grows | That type is not whitelisted | Add it to `config/whitelist.yaml` and restart |
| `gateway.errors` grows | The gateway rejected an event; the `error` line names it | Check the gateway's message in that line |

### Manual POC checklist

Run once per release candidate with the game and a patched BitBrat (runbook steps 1 to 6), with
`LOG_LEVEL=info`. For each row, keep the evidence named in the last column: the sc-link log line, and for
events the `npm run brat -- fleet trace <correlationId>` output. Remove secrets before sharing anything.

| # | Do | Expect | Evidence |
|---|---|---|---|
| M-1 | Start sc-link with the game closed | `telemetry state waiting_for_game`, `gateway state ready` | both log lines |
| M-2 | Start the game and reach the menu | `telemetry state streaming`; status line `frames` growing | log line, status line |
| M-3 | Spawn into the universe | `event relayed` for `external.sc.actor.spawned.v1`; BitBrat shows the event with `identity.external.id` = `SC_LINK_PLAYER_ID`, `payload` context (location, game state) and `externalEvent.rawPayload` | log line, `fleet trace` |
| M-4 | Sit in a ship seat | same for `external.sc.seat.entered.v1`, with `payload.vehicle` | log line, `fleet trace` |
| M-5 | Leave the seat | same for `external.sc.seat.left.v1` | log line, `fleet trace` |
| M-6 | Get downed | same for `external.sc.actor.downed.v1` | log line, `fleet trace` |
| M-7 | Die | same for `external.sc.actor.dead.v1`; the trace shows the `llm-bot` step from the example rule | log line, `fleet trace` |
| M-8 | Respawn | same for `external.sc.actor.respawned.v1` | log line, `fleet trace` |
| M-9 | Every event above | each matched its routing rule, none reached `internal.router.dlq.v1` | `fleet trace` per event |
| M-10 | Remove one type (e.g. `external.sc.seat.left.v1`) from `config/whitelist.yaml`, restart, repeat that action | no `event relayed` for it; `dropped.whitelist` grows | status line |
| M-11 | Set a wrong `SC_TELEMETRY_PASSPHRASE`, restart | `telemetry state auth_failed`, no passphrase in the output | log line |
| M-12 | Close the game while sc-link runs | `telemetry state stalled` or `waiting_for_game`, then `streaming` after the game is back | log lines |
| M-13 | Stop BitBrat (or its gateway) while sc-link runs, cause one event, start BitBrat again | `gateway state waiting_for_gateway`, then `ready`; the queued event is relayed after the reconnect | log lines, `fleet trace` |
| M-14 | Ctrl+C | `final status` line, exit code 0 | log line |
| M-15 | Walk or fly to another named location and stay 2 s | `external.sc.location.changed.v1` with `payload.change.from`/`to` and `externalEvent.rawPayload.derived` | log line, `fleet trace` |
| M-16 | Quantum travel to a destination | `external.sc.quantum.started.v1` when travel starts, `external.sc.quantum.ended.v1` (with `durationMs`) when it ends | log lines, `fleet trace` |
| M-17 | Complete one objective of a tracked contract | `external.sc.objective.completed.v1` with `completed`/`total` | log line, `fleet trace` |
| M-18 | Burn hydrogen below 15% (or watch a missile lock) | `external.sc.fuel.low.v1` once (`external.sc.missile.incoming.v1` once per 10 s) | log line, `fleet trace` |

Restore the whitelist and passphrase afterwards.

## Connecting to Star Citizen

1. In the game options, under **Comms, FOIP, VR & ...**, turn on **Game Telemetry** and copy the
   **Game Telemetry Passphrase** into `SC_TELEMETRY_PASSPHRASE`. If you click **Regenerate**, update it here too.
2. Keep `SC_TELEMETRY_ENDPOINT` at its default `127.0.0.1:2942` unless you changed the game's port. The game's
   service is not encrypted, so sc-link warns if you point it at another machine.
3. Run `npm start` and watch the `telemetry state` log lines:

| State | Meaning | What to do |
|---|---|---|
| `connecting` | Opening the stream | Nothing |
| `streaming` | Frames are arriving | Nothing |
| `waiting_for_game` | The game is not running, Game Telemetry is off, or the game has no passphrase yet | Start the game or turn telemetry on; sc-link retries with backoff (1 s up to 30 s) |
| `auth_failed` | The passphrase was rejected | Fix `SC_TELEMETRY_PASSPHRASE` and restart; sc-link retries every 30 s |
| `throttled` | Too many wrong passphrases in a row | Wait; sc-link retries after 2 s |
| `stalled` | No frame for `SC_TELEMETRY_STALL_MS` (5 s) | Nothing; sc-link reconnects (often a loading screen or a game hang) |

If sc-link stays in `waiting_for_game` while the game is running, check that it runs on the same machine
**and network namespace** as the game. Under WSL2, `127.0.0.1` is the Linux VM, not Windows, so the game's
telemetry port is unreachable: run sc-link with Windows Node instead (in PowerShell, use `npm.cmd start` if
script execution blocks `npm`), or turn on WSL mirrored networking (`networkingMode=mirrored` in
`.wslconfig`). Pointing `SC_TELEMETRY_ENDPOINT` at the Windows host IP also works but sends the unencrypted
passphrase off loopback and logs a warning.

Each state is logged once when it starts, not on every retry. Set `LOG_LEVEL=debug` to see each frame and
retry.

## Connecting to BitBrat

sc-link opens one WebSocket to `BITBRAT_GATEWAY_URL` (`ws(s)://host:port/ws/v1`) with
`Authorization: Bearer <BITBRAT_API_TOKEN>`. The token is an `api_tokens` row in BitBrat. In the default
`SC_LINK_GATEWAY_MODE=inject` it must carry the `event:inject` permission, because sc-link sends each event as
`event.inject.v2`; `SC_LINK_GATEWAY_MODE=frame` needs no special permission. Prefer `wss://`: sc-link warns at
startup when the token would travel over plain `ws://` to a host that is not this machine.

| Gateway state | Meaning | What to do |
|---|---|---|
| `connecting` | Opening the socket, waiting for `connection.ready` | Nothing |
| `ready` | Connected; events are sent, at most `SC_LINK_MAX_EVENTS_PER_SEC` (10) per second | Nothing |
| `waiting_for_gateway` | Unreachable, the connection dropped, no `connection.ready` within 10 s, or no pong for 15 s | Start BitBrat or check the URL; sc-link retries with backoff (1 s up to 30 s) |
| `auth_failed` | The gateway answered 401 | Fix `BITBRAT_API_TOKEN`; sc-link retries every 60 s |
| `fatal` | `inject` mode and the token lacks `event:inject` | Add the permission or switch to `frame` mode; sc-link stops (exit code 1) |

While the gateway is unavailable, events wait in memory (`SC_LINK_BUFFER_SIZE`, 500); when full, the oldest are
dropped and counted. An event written just before a connection drops can be lost, because the gateway sends no
acknowledgement (at most once). A `chat.error` from the gateway for an event is logged with its `correlationId`
and not retried.

## Relayed events

Star Citizen sends six discrete events, each with no data but its type. sc-link turns each whitelisted one into
an InternalEventV2 and takes everything else from the frame it arrived in:

| Game event | BitBrat `type` | `kind` |
|---|---|---|
| `GAME_EVENT_TYPE_ACTOR_SPAWN` | `external.sc.actor.spawned.v1` | `actor_spawn` |
| `GAME_EVENT_TYPE_ACTOR_DEAD` | `external.sc.actor.dead.v1` | `actor_dead` |
| `GAME_EVENT_TYPE_ACTOR_DOWNED` | `external.sc.actor.downed.v1` | `actor_downed` |
| `GAME_EVENT_TYPE_ACTOR_RESPAWN` | `external.sc.actor.respawned.v1` | `actor_respawn` |
| `GAME_EVENT_TYPE_ACTOR_ENTER_SEAT` | `external.sc.seat.entered.v1` | `actor_enter_seat` |
| `GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT` | `external.sc.seat.left.v1` | `actor_leave_seat` |

- `identity.external.id` is always `SC_LINK_PLAYER_ID`; the in-game name only becomes `displayName`.
- `payload` (and `externalEvent.metadata`) holds a small context: `kind`, `player.name`, `game.state`/`mode`,
  `location.path`/`ids`/`jurisdiction`/`armistice`, `actor.locomotion`/`seat`/`operatorMode`,
  `vehicle.name`/`className`, `contract.title`/`objective`, `frame.sequence`/`gameTime`. A key is left out
  when the game didn't send it. Enums lose their prefix (`ON_FOOT`, not `ACTOR_LOCOMOTION_STATE_ON_FOOT`).
- `externalEvent.rawPayload` holds the event and the whole frame. To leave fields out, list their paths in
  `SC_LINK_RAW_DROP`, comma separated, in the decoded camelCase spelling: `actor.state.uecBalance,game.debug`.
- `correlationId` is a UUID v5 of the connection, the frame's sequence and the event's position, so a resent
  frame gets the same id and BitBrat drops the copy.

A full example is pinned as a snapshot in `src/filter/__snapshots__/envelope-snapshot.test.ts.snap`. A frame
sc-link can't map (no sequence or game time) logs one error and is counted as `dropped.maperror` in the status
line; the stream keeps going.

### Derived events

sc-link also watches the state in every frame and relays real changes as their own types (sprint 7,
technical-architecture 4.7). They follow the same whitelist, ids and envelope as the native events.

| BitBrat `type` | `kind` | Fires when | `payload.change` |
|---|---|---|---|
| `external.sc.location.changed.v1` | `location_changed` | The named location (by id) changed and the new one held for 2 s of game time | `from`, `to` (`path`, `ids`) |
| `external.sc.quantum.started.v1` | `quantum_started` | The quantum drive enters travel | `state`, `destination`, `etaSeconds`, `remainingDistanceM` |
| `external.sc.quantum.ended.v1` | `quantum_ended` | The quantum drive leaves travel | `state`, `destination`, `durationMs` (game time) |
| `external.sc.objective.completed.v1` | `objective_completed` | The tracked contract's completed-objective count rises | `completed`, `total`, `contract`, `objective` (the one current before) |
| `external.sc.fuel.low.v1` | `fuel_low` | Hydrogen or quantum fuel drops below 15%; again only after it was back at 25% | `kind` (`hydrogen`/`quantum`), `ratio`, `threshold` |
| `external.sc.missile.incoming.v1` | `missile_incoming` | The missile warning lights up, at most once per 10 s | `state` (`MAJOR_FLASHING`, ...) |

- Nothing fires on the first frame after connecting, or when a sub-frame comes back (leaving the pilot seat
  mid-jump fires no `quantum.ended`); a change that happens while sc-link is reconnecting is missed.
- `payload` is the same context as for native events plus `change`; `externalEvent.rawPayload` is
  `{ derived: { rule, change }, frame }` (there is no `event`).
- `correlationId` is a UUID v5 of the connection, the frame's sequence and the kind, so it never collides with a
  native event's id. Thresholds are constants in `src/derive/thresholds.ts`. Snapshots of each type are in
  `src/filter/__snapshots__/derived-mapper.test.ts.snap`.

## Development

Requires Node 24, the current LTS (`.nvmrc`).

```bash
npm ci                    # install pinned dependencies
npm run build             # compile TypeScript to dist/
npm run lint              # ESLint
npm run typecheck         # tsc over sources and tests
npm test                  # build, then unit + component tests (add -- --coverage for thresholds)
npm run test:component    # build, then component tests only (*.component.test.ts)
npm start                 # run dist/index.js
npm run soak:telemetry    # 1 200 mock frames through the client, checks memory (add -- --realtime for 60 s)
npm run dev:mock          # end to end: mock game -> sc-link process -> mock gateway, scripted scenario
bash scripts/validate.sh  # everything CI runs
```

### Configuration

Copy `.env.example` to `.env` (git-ignored) and fill in the four required values: `SC_TELEMETRY_PASSPHRASE`,
`BITBRAT_GATEWAY_URL`, `BITBRAT_API_TOKEN`, `SC_LINK_PLAYER_ID`. The real environment wins over `.env`. Every
variable, with its default, is listed in `.env.example` and in `architecture.yaml` (`configuration.env`).

If anything is missing or invalid, sc-link prints one message listing every problem and exits with code 1.
The passphrase and token are never logged.

`config/whitelist.yaml` lists the event types sc-link relays (all twelve by default: six native, six derived).
Remove a line to stop relaying that event; an unknown name stops sc-link at startup.

### Layout

| Path | Contents |
|------|----------|
| `src/config/` | Environment schema and loader, whitelist loader |
| `src/logging/` | pino logger with secret redaction, status-line formatter |
| `src/app.ts` | Pipeline wiring, status-line timer, graceful shutdown (`src/index.ts` is the process entry) |
| `src/telemetry/` | Proto loader, telemetry client, connection state table, backoff, frame context, state logging |
| `src/filter/` | Event type map, whitelist filter, context builder, raw drop list, correlation ids, envelope and derived mappers, frame processor |
| `src/derive/` | Derived-event detectors (location, quantum, objective, fuel, missile), their per-connection memory and thresholds |
| `src/relay/` | Gateway frame builders, bounded FIFO, token bucket, gateway state table, WebSocket relay, relay logging |
| `src/types/` | InternalEventV2 subset (from BitBrat `ee2c386`) and its Zod schema, native and derived event type names |
| `src/testing/` | Test support only (mock telemetry server, mock api-gateway, fake sockets, fixture frames and frame series, soak script, `dev:mock` scenario); production code can't import it (lint rule) |
| `proto/` | Star Citizen SDK `sc-5.0.5` protos, unmodified, with their licence ([SOURCE.md](proto/SOURCE.md)) |
| `config/whitelist.yaml` | Default event whitelist |
| `config/bitbrat/routing-rules/` | Example BitBrat routing rules, one per type; `scripts/routing-rules-sql.js` prints the SQL to load them |

## Key files

| File | Purpose |
|------|---------|
| `architecture.yaml` | Canonical source of truth: components, invariants, config, open decisions |
| `AGENTS.md` | Human–LLM sprint protocol |
| `CLAUDE.md` | Orientation for Claude Code |
| `planning/` | Sprint artifacts |
| `scripts/validate.sh` | Full validation (install, build, lint, test, start/stop checks), run by CI |

## License

sc-link is released under the [MIT License](LICENSE). The Star Citizen SDK files vendored under `proto/` are not
covered by it: they stay under the Star Citizen Developer Terms, whose licence and notices ship beside them.
sc-link is an independent, unofficial tool, not endorsed or supported by RSI or Cloud Imperium Games.
