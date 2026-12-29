# CLAUDE.md

sc-link is a local Node/TypeScript relay: Star Citizen telemetry gRPC API → whitelist → BitBrat api-gateway (`/ws/v1`).

- **architecture.yaml** is the canonical source of truth. Read it first.
- **AGENTS.md** is the sprint protocol; it applies when the user says "Start sprint".
- Never relay a non-whitelisted event type, and never log secrets (telemetry passphrase, gateway token).
- Tests: Jest, beside code or in `__tests__/`; mock gRPC and WebSocket dependencies.
