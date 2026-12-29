#!/usr/bin/env python3
"""Regenerate planning/sprint-index.yaml from every planning/*/sprint-manifest.yaml (AGENTS.md section 2.3.2).

The manifests are the source of truth; the index is a derived cache. Requires PyYAML.
Usage: python3 scripts/regenerate-sprint-index.py
"""
import glob
import os
import re
import sys
from collections import Counter
from datetime import datetime, timezone

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HEADER = """# DO NOT EDIT. Derived cache of sprint metadata, regenerated from the sprint manifests
# (planning/*/sprint-manifest.yaml), which are authoritative. Regenerate with:
#   python3 scripts/regenerate-sprint-index.py
"""


def parse_ts(value):
    if not value:
        return None
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))


def iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if dt else None


def duration(seconds):
    hours, rem = divmod(int(seconds), 3600)
    minutes, secs = divmod(rem, 60)
    return "PT" + (f"{hours}H" if hours else "") + (f"{minutes}M" if minutes else "") + (f"{secs}S" if secs or not (hours or minutes) else "")


def main():
    sprints, problems = [], []
    for path in sorted(glob.glob(os.path.join(ROOT, "planning", "**", "sprint-manifest.yaml"), recursive=True)):
        rel = os.path.relpath(path, ROOT)
        try:
            m = yaml.safe_load(open(path)) or {}
        except yaml.YAMLError as err:
            problems.append(f"{rel}: {err}")
            continue
        for key in ("id", "title", "status", "createdAt"):
            if not m.get(key):
                problems.append(f"{rel}: missing {key}")
        links = m.get("links") or {}
        sprints.append({
            "id": m.get("id"),
            "title": m.get("title"),
            "status": m.get("status"),
            "owner": m.get("owner"),
            "createdAt": iso(parse_ts(m.get("createdAt"))),
            "startedAt": iso(parse_ts(m.get("startedAt") or m.get("createdAt"))),
            "completedAt": iso(parse_ts(m.get("completedAt"))),
            "completionMode": m.get("completionMode"),
            "manifestPath": rel,
            "branch": links.get("branch"),
            "pr": links.get("pr"),
            "worktreePath": f".worktrees/{m.get('id')}",
        })

    def sprint_number(s):
        match = re.match(r"sprint-(\d+)-", s["id"] or "")
        return int(match.group(1)) if match else sys.maxsize

    sprints.sort(key=sprint_number)
    durations = [
        (parse_ts(s["completedAt"]) - parse_ts(s["startedAt"])).total_seconds()
        for s in sprints if s["completedAt"] and s["startedAt"]
    ]
    index = {
        "version": "1.0",
        "generatedAt": iso(datetime.now(timezone.utc)),
        "totalSprints": len(sprints),
        "activeSprints": sum(1 for s in sprints if s["status"] not in ("complete", "cancelled")),
        "completedSprints": sum(1 for s in sprints if s["status"] == "complete"),
        "sprints": sprints,
        "statistics": {
            "byStatus": dict(Counter(s["status"] for s in sprints)),
            "byCompletionMode": dict(Counter(s["completionMode"] for s in sprints if s["completionMode"])),
            "averageSprintDuration": duration(sum(durations) / len(durations)) if durations else None,
        },
        "validation": {"ok": not problems, "problems": problems},
    }
    out = os.path.join(ROOT, "planning", "sprint-index.yaml")
    with open(out, "w") as fh:
        fh.write(HEADER)
        yaml.safe_dump(index, fh, sort_keys=False, default_flow_style=False)
    print(f"wrote {os.path.relpath(out, ROOT)}: {len(sprints)} sprint(s), {len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
