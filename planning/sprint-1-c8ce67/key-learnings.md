# Key Learnings — sprint-1-c8ce67

### LEARN-001
- **Statement:** BitBrat api-gateway controls the envelope for plain frames; a client that must set identity or
  `externalEvent` has to use `event.inject.v2` (permission `event:inject`), which currently drops
  `externalEvent`, `qos` and `metadata`.
- **Kind:** technical-constraint
- **Derived from:** OBS-001, REQ-002
- **Applies when:** any external producer sends events to BitBrat through `/ws/v1`.
- **Does not apply when:** the producer is a BitBrat Bit publishing on the message bus directly.
- **Recommended action:** check `src/services/api-gateway/ingress.ts` at the current BitBrat commit before
  designing a new producer.
- **Confidence:** high
- **Tags:** bitbrat, api-gateway, envelope
- **Supersedes:** none

### LEARN-002
- **Statement:** The gateway's `?userId=` override works only for `brat-chat:` and `brat-dev-mcp:` prefixes, and
  `api` egress is delivered to the connection whose id equals `identity.external.id`.
- **Kind:** technical-constraint
- **Derived from:** OBS-002, REQ-006
- **Applies when:** a client expects replies on its own WebSocket connection.
- **Does not apply when:** replies are routed to another connector (Discord, Twitch).
- **Recommended action:** set `identity.external.id` to the token owner's uid if replies must return to the
  connection.
- **Confidence:** high
- **Tags:** bitbrat, api-gateway, egress
- **Supersedes:** none

### LEARN-003
- **Statement:** The Star Citizen SDK is public at github.com/cig-oss/starcitizen-sdk; its protos and docs are
  the primary source for telemetry facts. Native events carry only a type.
- **Kind:** source
- **Derived from:** OBS-003
- **Applies when:** designing or changing anything that reads telemetry.
- **Does not apply when:** never; always prefer it to second-hand summaries.
- **Recommended action:** pin the SDK version used and re-check SDK_VERSION.md at each sprint start.
- **Confidence:** high
- **Tags:** star-citizen, sdk, telemetry
- **Supersedes:** none

### LEARN-004
- **Statement:** A self-review for cross-document consistency before handing over a draft catches design errors
  about external systems.
- **Kind:** process
- **Derived from:** OBS-002, PART-001
- **Applies when:** a sprint produces architecture or plan documents that cite another codebase.
- **Does not apply when:** a document only restates decisions already made.
- **Recommended action:** re-read each claim about another system against its code before delivering.
- **Confidence:** medium
- **Tags:** review, documentation
- **Supersedes:** none
