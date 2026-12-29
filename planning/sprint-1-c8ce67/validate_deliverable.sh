#!/usr/bin/env bash
# sprint-1-c8ce67 validation (documentation-only sprint, AGENTS.md section 5).
# There is no code yet, so this checks structure instead of build/test:
#   1. required sprint artifacts exist
#   2. every YAML file in the sprint and architecture.yaml parses
#   3. relative markdown links in sprint docs resolve
#   4. no obvious secrets in tracked files
set -euo pipefail
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
SPRINT_DIR="$ROOT/planning/sprint-1-c8ce67"
cd "$ROOT"

echo "📄 Checking required artifacts..."
for f in sprint-manifest.yaml backlog.yaml request-log.md technical-architecture.md implementation-plan.md \
         verification-report.md publication.yaml retro.md key-learnings.md validate_deliverable.sh; do
  [[ -f "$SPRINT_DIR/$f" ]] || { echo "missing: $f"; exit 1; }
done
for f in architecture.yaml AGENTS.md CLAUDE.md README.md LICENSE; do
  [[ -f "$ROOT/$f" ]] || { echo "missing: $f"; exit 1; }
done

echo "🧾 Parsing YAML..."
python3 - "$ROOT" "$SPRINT_DIR" <<'PY'
import sys, glob, yaml
root, sprint = sys.argv[1], sys.argv[2]
for p in [f"{root}/architecture.yaml", *glob.glob(f"{sprint}/*.yaml")]:
    yaml.safe_load(open(p))
    print("  ok", p.replace(root + "/", ""))
PY

echo "🔗 Checking relative links in sprint docs..."
python3 - "$SPRINT_DIR" <<'PY'
import sys, re, os, glob
bad = 0
for md in glob.glob(f"{sys.argv[1]}/*.md"):
    for target in re.findall(r"\]\(([^)#]+)(?:#[^)]*)?\)", open(md).read()):
        if re.match(r"^[a-z]+:", target):
            continue
        if not os.path.exists(os.path.join(os.path.dirname(md), target)):
            print(f"  broken link in {os.path.basename(md)}: {target}"); bad += 1
sys.exit(1 if bad else 0)
PY

echo "🔐 Scanning tracked files for secret-looking values..."
if git grep -nE '(BITBRAT_API_TOKEN|SC_TELEMETRY_PASSPHRASE)=[^ <"`]+' -- . ':!planning/sprint-1-c8ce67/validate_deliverable.sh'; then
  echo "possible secret committed"; exit 1
fi

echo "✅ Validation complete."
