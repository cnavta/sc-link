# sc-link

Relays whitelisted Star Citizen telemetry events to a [BitBrat](https://github.com/cnavta/BitBrat) Platform through its api-gateway.

sc-link runs on the player's machine, reads the local Star Citizen telemetry gRPC API
([docs](https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry)), drops every event type that is not
on its whitelist, and sends the rest to BitBrat over a WebSocket (`/ws/v1`).

## Status

Planning. No application code yet; work proceeds in sprints.

## Key files

| File | Purpose |
|------|---------|
| `architecture.yaml` | Canonical source of truth: components, invariants, config, open decisions |
| `AGENTS.md` | Human–LLM sprint protocol |
| `CLAUDE.md` | Orientation for Claude Code |
| `planning/` | Sprint artifacts |

## License

sc-link is released under the [MIT License](LICENSE). The Star Citizen SDK files vendored under `proto/` are not
covered by it: they stay under the Star Citizen Developer Terms, whose licence and notices ship beside them.
sc-link is an independent, unofficial tool, not endorsed or supported by RSI or Cloud Imperium Games.
