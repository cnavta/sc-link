# sc-link

Relays whitelisted Star Citizen telemetry events to a [BitBrat](https://github.com/cnavta/BitBrat) Platform through its api-gateway.

sc-link runs on the player's machine, reads the local Star Citizen telemetry gRPC API
([docs](https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry)), drops every event type that is not
on its whitelist, and sends the rest to BitBrat over a WebSocket (`/ws/v1`).

## Status

In development (v1 POC). Sprint 2 built the foundation (configuration, logging, vendored SDK protos, tests, CI).
Sprint 3 added the telemetry client: `npm start` connects to the game's telemetry stream, reconnects through
every documented failure and counts frames, but nothing is relayed to BitBrat yet. The filter, mapper and
relay arrive in sprints 4 and 5 ([implementation plan](planning/sprint-1-c8ce67/implementation-plan.md)).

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
bash scripts/validate.sh  # everything CI runs
```

### Configuration

Copy `.env.example` to `.env` (git-ignored) and fill in the four required values: `SC_TELEMETRY_PASSPHRASE`,
`BITBRAT_GATEWAY_URL`, `BITBRAT_API_TOKEN`, `SC_LINK_PLAYER_ID`. The real environment wins over `.env`. Every
variable, with its default, is listed in `.env.example` and in `architecture.yaml` (`configuration.env`).

If anything is missing or invalid, sc-link prints one message listing every problem and exits with code 1.
The passphrase and token are never logged.

`config/whitelist.yaml` lists the event types sc-link relays (all six v1 types by default). Remove a line to
stop relaying that event; an unknown name stops sc-link at startup.

### Layout

| Path | Contents |
|------|----------|
| `src/config/` | Environment schema and loader, whitelist loader |
| `src/logging/` | pino logger with secret redaction, status-line formatter |
| `src/telemetry/` | Proto loader, telemetry client, connection state table, backoff, frame context, state logging |
| `src/types/` | InternalEventV2 subset (from BitBrat `ee2c386`), v1 event type names |
| `src/testing/` | Test support only (mock telemetry server, fixture frames, soak script); production code can't import it (lint rule) |
| `proto/` | Star Citizen SDK `sc-5.0.5` protos, unmodified, with their licence ([SOURCE.md](proto/SOURCE.md)) |
| `config/whitelist.yaml` | Default event whitelist |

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
