#!/usr/bin/env bash
# sprint-6-53fdd0 validation. Checks the sprint artifacts, then runs the durable project validation
# (scripts/validate.sh, sprint-2-c04742 P-2): install, build, typecheck, lint, tests with coverage, start/SIGTERM, config error,
# secret scan, the sprint-3 open-handle run, telemetry soak and waiting_for_game runtime check, the sprint-4
# src/filter/ coverage gate, the sprint-5 check that the relay component suites ran, and the sprint-6 end-to-end
# dev:mock run (the runtime health check, execution-plan 10) with its deliberately broken counterpart.
set -euo pipefail
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
SPRINT_DIR="$ROOT/planning/sprint-6-53fdd0"
cd "$ROOT"

echo "📄 Checking sprint artifacts..."
for f in sprint-manifest.yaml execution-plan.md backlog.yaml request-log.md validate_deliverable.sh \
         verification-report.md publication.yaml retro.md key-learnings.md; do
  [[ -f "$SPRINT_DIR/$f" ]] || { echo "missing: planning/sprint-6-53fdd0/$f"; exit 1; }
done

echo "🧾 Parsing YAML..."
node -e '
const fs = require("fs"); const { parse } = require("yaml");
for (const p of process.argv.slice(1)) { parse(fs.readFileSync(p, "utf8")); console.log("  ok", p); }
' architecture.yaml config/whitelist.yaml config/bitbrat/routing-rules/*.json "$SPRINT_DIR"/*.yaml planning/sprint-index.yaml

echo "📋 Checking backlog state..."
node -e '
const { parse } = require("yaml"); const b = parse(require("fs").readFileSync(process.argv[1], "utf8"));
const open = b.items.filter((i) => !["done", "deferred", "cancelled"].includes(i.status));
const noEvidence = b.items.filter((i) => i.status === "done" && (!i.evidence || i.evidence.length === 0));
for (const i of open) console.log("  open:", i.id, i.status, i.title);
for (const i of noEvidence) console.log("  done without evidence:", i.id);
if (noEvidence.length) process.exit(1);
' "$SPRINT_DIR/backlog.yaml"

bash "$ROOT/scripts/validate.sh"
