#!/usr/bin/env bash
# sc-link validation (AGENTS.md 2.6). Run by CI on every push and pull request, and by each sprint's
# validate_deliverable.sh. Later sprints extend this script; it never shrinks.
#
#   1. install   2. build   3. typecheck + lint   4. unit + component tests with coverage thresholds
#   5. component tests again with --detectOpenHandles: any leaked handle fails (sprint 3)
#   6. telemetry soak: 1 200 frames from the mock server, stable memory (sprint 3)
#   7. runtime check: start with a test .env and no game (closed loopback port), expect the telemetry state
#      waiting_for_game, SIGTERM, expect exit 0
#   8. config check: start with required variables unset, expect exit 1 naming each one
#   9. secret scan of tracked files
#  10. (with 4) the src/filter/ 90% line-coverage gate is enforced (sprint 4)
#  11. (with 5) the gateway relay and mock-gateway component suites ran and passed (sprint 5)
#  12. end to end: npm run dev:mock, the built process between the mock telemetry server and the mock gateway
#      (technical-architecture 7.1, sprint 6), plus a deliberately broken run that must fail; since sprint 7 the
#      scenario includes the derived-event segment and the soak runs the detectors
#  13. (with 4) the src/derive/ 90% line-coverage gate is enforced, and the derived suites ran (sprint 7)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "🔧 Installing dependencies..."
npm ci --no-audit --no-fund

echo "🧱 Building..."
npm run build

echo "🔎 Type-checking and linting..."
npm run typecheck
npm run lint

echo "🎯 Checking the src/filter/ and src/derive/ coverage gates are enforced (90% lines)..."
node -e '
const c = require("./jest.config.js").coverageThreshold || {};
const filter = c["./src/filter/"];
if (!filter || filter.lines !== 90) { console.error("❌ src/filter/ 90% line threshold missing from jest.config.js"); process.exit(1); }
const derive = c["./src/derive/"];
if (!derive || derive.lines !== 90) { console.error("❌ src/derive/ 90% line threshold missing from jest.config.js"); process.exit(1); }
if (!c.global || c.global.lines !== 85) { console.error("❌ global 85% line threshold missing from jest.config.js"); process.exit(1); }
console.log("   global 85%, src/filter/ 90%, src/derive/ 90% (lines)");
'

echo "🧪 Running unit and component tests with coverage..."
npx jest --coverage --ci --json --outputFile="$WORK/unit.json"
node -e '
const r = require(process.argv[1]);
const passed = new Set(r.testResults.filter((t) => t.status === "passed").map((t) => require("path").relative(process.cwd(), t.name)));
const want = ["src/derive/derive.test.ts", "src/derive/detectors.test.ts", "src/derive/derived-state.test.ts", "src/filter/derived-mapper.test.ts", "src/__tests__/never-relay-invariant.test.ts"];
const missing = want.filter((f) => !passed.has(f));
if (missing.length) { console.error("❌ derived-event suites did not run and pass: " + missing.join(", ")); process.exit(1); }
console.log("   derived-event suites ran and passed");
' "$WORK/unit.json"

echo "🔌 Component tests with open-handle detection..."
npx jest --selectProjects component --ci --detectOpenHandles --json --outputFile="$WORK/handles.json" >"$WORK/handles.out" 2>&1 || { cat "$WORK/handles.out"; exit 1; }
if grep -q "open handle" "$WORK/handles.out"; then
  echo "❌ component tests leaked open handles"; cat "$WORK/handles.out"; exit 1
fi
grep -E '^Tests:' "$WORK/handles.out" | sed 's/^/   /'
node -e '
const r = require(process.argv[1]);
const passed = new Set(r.testResults.filter((t) => t.status === "passed").map((t) => require("path").relative(process.cwd(), t.name)));
const want = ["src/relay/gateway-client.component.test.ts", "src/relay/relay-secrets.component.test.ts", "src/testing/mock-gateway.component.test.ts"];
const missing = want.filter((f) => !passed.has(f));
if (missing.length) { console.error("❌ relay component suites did not run and pass: " + missing.join(", ")); process.exit(1); }
console.log("   relay and mock-gateway component suites ran and passed");
' "$WORK/handles.json"

echo "📈 Telemetry soak: 1 200 frames, stable memory..."
node --expose-gc dist/testing/soak-telemetry.js

echo "🏃 Runtime check: start with a test .env and no game, then SIGTERM..."
TEST_PASS="validate-pass-$RANDOM$RANDOM"
TEST_TOKEN="validate-token-$RANDOM$RANDOM"
mkdir -p "$WORK/run"
# A loopback port with nothing listening stands in for "game not running", so the check is the same on a
# machine where the game is running.
NO_GAME_PORT="$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>console.log(p))})')"
cat > "$WORK/run/.env" <<ENV
SC_TELEMETRY_ENDPOINT=127.0.0.1:$NO_GAME_PORT
SC_TELEMETRY_PASSPHRASE=$TEST_PASS
BITBRAT_GATEWAY_URL=ws://localhost:3000/ws/v1
BITBRAT_API_TOKEN=$TEST_TOKEN
SC_LINK_PLAYER_ID=validate-player
SC_LINK_WHITELIST=$ROOT/config/whitelist.yaml
ENV
(cd "$WORK/run" && exec env -i PATH="$PATH" node "$ROOT/dist/index.js" >"$WORK/run.out" 2>"$WORK/run.err") &
PID=$!
for _ in $(seq 1 100); do
  grep -q 'telemetry state waiting_for_game' "$WORK/run.out" 2>/dev/null && break
  kill -0 "$PID" 2>/dev/null || break
  sleep 0.1
done
if ! grep -q '"msg":"sc-link started"' "$WORK/run.out"; then
  echo "❌ sc-link did not log its startup line"; cat "$WORK/run.out" "$WORK/run.err"; kill "$PID" 2>/dev/null || true; exit 1
fi
if ! grep -q 'telemetry state waiting_for_game' "$WORK/run.out"; then
  echo "❌ sc-link did not report telemetry state waiting_for_game"; cat "$WORK/run.out" "$WORK/run.err"; kill "$PID" 2>/dev/null || true; exit 1
fi
kill -TERM "$PID"
set +e; wait "$PID"; CODE=$?; set -e
if [[ $CODE -ne 0 ]]; then echo "❌ expected exit 0 after SIGTERM, got $CODE"; cat "$WORK/run.err"; exit 1; fi
if grep -qF -e "$TEST_PASS" -e "$TEST_TOKEN" "$WORK/run.out" "$WORK/run.err"; then
  echo "❌ a secret appeared in sc-link output"; exit 1
fi
echo "   started, reported waiting_for_game, stopped on SIGTERM with exit 0, no secret in output"

echo "🔁 End to end: dev:mock (mock telemetry -> sc-link process -> mock gateway)..."
node dist/testing/dev-mock.js
echo "   dev:mock must also catch a non-whitelisted native and derived type (deliberately broken run)..."
set +e; node dist/testing/dev-mock.js --break=whitelist >"$WORK/broken.out" 2>&1; CODE=$?; set -e
if [[ $CODE -ne 1 ]] || ! grep -qF '✗ no non-whitelisted (native or derived) or unknown type reached the gateway' "$WORK/broken.out" \
   || ! grep -qF '✗ external.sc.fuel.low.v1 (not whitelisted) never arrived' "$WORK/broken.out"; then
  echo "❌ the deliberately broken dev:mock run did not fail as expected (exit $CODE)"; cat "$WORK/broken.out"; exit 1
fi
echo "   broken run failed as expected (exit 1)"

echo "🚫 Config check: required variables unset..."
mkdir -p "$WORK/empty"
set +e; (cd "$WORK/empty" && env -i PATH="$PATH" node "$ROOT/dist/index.js" >"$WORK/bad.out" 2>"$WORK/bad.err"); CODE=$?; set -e
if [[ $CODE -ne 1 ]]; then echo "❌ expected exit 1 with no config, got $CODE"; exit 1; fi
for name in SC_TELEMETRY_PASSPHRASE BITBRAT_GATEWAY_URL BITBRAT_API_TOKEN SC_LINK_PLAYER_ID; do
  grep -q "$name" "$WORK/bad.err" || { echo "❌ error does not name $name"; cat "$WORK/bad.err"; exit 1; }
done
echo "   exit 1: $(head -c 300 "$WORK/bad.err" | tr '\n' ' ')"

echo "🔐 Scanning tracked files for secret-looking values..."
if git grep -nE '(BITBRAT_API_TOKEN|SC_TELEMETRY_PASSPHRASE)=[^ <"`$]+' -- . ':!planning/' ':!scripts/validate.sh'; then
  echo "❌ possible secret committed"; exit 1
fi

echo "✅ Validation complete."
