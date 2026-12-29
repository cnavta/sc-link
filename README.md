# sc-link

Relays whitelisted Star Citizen telemetry events to a [BitBrat](https://github.com/cnavta/BitBrat) Platform through its api-gateway.

sc-link runs on the player's machine, reads the local Star Citizen telemetry gRPC API
([docs](https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry)), drops every event type that is not
on its whitelist, and sends the rest to BitBrat over a WebSocket (`/ws/v1`).

## Status

In development (v1 POC). Sprint 2 built the foundation: configuration, logging, the vendored SDK protos,
tests and CI. sc-link starts, validates its configuration and stops cleanly, but it does not connect to the
game or to BitBrat yet; the telemetry client, filter and relay arrive in sprints 3 to 5
([implementation plan](planning/sprint-1-c8ce67/implementation-plan.md)).

## Development

Requires Node 22 (`.nvmrc`).

```bash
npm ci                    # install pinned dependencies
npm run build             # compile TypeScript to dist/
npm run lint              # ESLint
npm run typecheck         # tsc over sources and tests
npm test                  # build, then unit + component tests (add -- --coverage for thresholds)
npm run test:component    # build, then component tests only (*.component.test.ts)
npm start                 # run dist/index.js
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
| `src/types/` | InternalEventV2 subset (from BitBrat `ee2c386`), v1 event type names |
| `src/testing/` | Test support only; production code can't import it (lint rule) |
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
