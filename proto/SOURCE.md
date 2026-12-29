# Vendored Star Citizen SDK files

These files are copied **unmodified** from the Star Citizen SDK. They are not covered by sc-link's MIT licence:
they stay under the Star Citizen Developer Terms (`LICENSE`, `LICENSES/`), with the SDK's `NOTICE`. sc-link
loads the protos at runtime with `@grpc/proto-loader` (no code generation), so a game patch that changes the
schema is a file drop: replace the files from the new SDK tag and update this table.

| Item | Value |
|---|---|
| Repository | https://github.com/cig-oss/starcitizen-sdk |
| Tag | `sc-5.0.5` (tag object `de74b9ea72e30a34424afff19994c9f7d5bb4ea7`) |
| Commit | `00ce583d9a1788de2fa23da08b6840db21c7c2a0` |
| Schema | `sc.game.telemetry.v1` (unchanged from sc-5.0.4 per the SDK's `SDK_VERSION.md`) |
| Vendored | 2026-12-29, sprint-2-c04742 (BL-004) |
| Changes | None. `src/telemetry/proto-files.test.ts` fails if any file differs from the hashes below. |

## Files

| Vendored path (under `proto/`) | SDK source path | SHA-256 |
|---|---|---|
| `sc/game/telemetry/v1/api.proto` | `crates/sc-telemetry-proto/proto/sc/game/telemetry/v1/api.proto` | `85c348cc15324809d43e403554faf7ef18e73f792a7d3105b565582a6a8b1544` |
| `sc/game/telemetry/v1/types.proto` | `crates/sc-telemetry-proto/proto/sc/game/telemetry/v1/types.proto` | `52d0aa4ed484207633dca653a7a72a3fbc09ceac88e0cec52b2a4676f3c22eca` |
| `LICENSE` | `LICENSE` | `0c8c5653507da2702ba365acb91acfc7faa9aba90262e61e332877b484e52cfa` |
| `NOTICE` | `NOTICE` | `2768e0b52437138d59fc10339c6837956302ba7eb9d89cd0b0b38fa206da678f` |
| `LICENSES/LicenseRef-StarCitizen-Developer-Terms.txt` | `LICENSES/LicenseRef-StarCitizen-Developer-Terms.txt` | `0c8c5653507da2702ba365acb91acfc7faa9aba90262e61e332877b484e52cfa` |
| `LICENSES/LicenseRef-CIG-Assets.txt` | `LICENSES/LicenseRef-CIG-Assets.txt` | `23143a8df469eaea5ea93486691cb8868c04827f3b557fd43a38baedd1b4ca57` |

The SDK's `NOTICE` mentions `assets/` and the Telemetry Viewer's third-party files; neither is vendored here.
`/sdk/` (a full SDK download) is git-ignored.
