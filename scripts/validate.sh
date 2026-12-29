#!/usr/bin/env bash
# sc-link validation (AGENTS.md 2.6). Run by CI on every push and pull request, and by each sprint's
# validate_deliverable.sh. Later sprints extend this script; it never shrinks.
#
#   1. install   2. build   3. typecheck + lint   4. unit + component tests with coverage thresholds
#   5. runtime check: start with a test .env, wait for startup, SIGTERM, expect exit 0
#   6. config check: start with required variables unset, expect exit 1 naming each one
#   7. secret scan of tracked files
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

echo "🧪 Running unit and component tests with coverage..."
npx jest --coverage --ci

echo "🏃 Runtime check: start with a test .env, then SIGTERM..."
TEST_PASS="validate-pass-$RANDOM$RANDOM"
TEST_TOKEN="validate-token-$RANDOM$RANDOM"
mkdir -p "$WORK/run"
cat > "$WORK/run/.env" <<ENV
SC_TELEMETRY_PASSPHRASE=$TEST_PASS
BITBRAT_GATEWAY_URL=ws://localhost:3000/ws/v1
BITBRAT_API_TOKEN=$TEST_TOKEN
SC_LINK_PLAYER_ID=validate-player
SC_LINK_WHITELIST=$ROOT/config/whitelist.yaml
ENV
(cd "$WORK/run" && exec env -i PATH="$PATH" node "$ROOT/dist/index.js" >"$WORK/run.out" 2>"$WORK/run.err") &
PID=$!
for _ in $(seq 1 100); do
  grep -q '"msg":"sc-link started"' "$WORK/run.out" 2>/dev/null && break
  kill -0 "$PID" 2>/dev/null || break
  sleep 0.1
done
if ! grep -q '"msg":"sc-link started"' "$WORK/run.out"; then
  echo "❌ sc-link did not log its startup line"; cat "$WORK/run.out" "$WORK/run.err"; kill "$PID" 2>/dev/null || true; exit 1
fi
kill -TERM "$PID"
set +e; wait "$PID"; CODE=$?; set -e
if [[ $CODE -ne 0 ]]; then echo "❌ expected exit 0 after SIGTERM, got $CODE"; cat "$WORK/run.err"; exit 1; fi
if grep -qF -e "$TEST_PASS" -e "$TEST_TOKEN" "$WORK/run.out" "$WORK/run.err"; then
  echo "❌ a secret appeared in sc-link output"; exit 1
fi
echo "   started, stopped on SIGTERM with exit 0, no secret in output"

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
