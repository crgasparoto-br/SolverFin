#!/usr/bin/env python3
"""Select exact-target handoff data before read-only evidence collection."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

from prepare_session_review_packet import issue_reference
from session_review import require

AUDIT = Path(".audit/entregar-issue")
CERT = "handoff-ready.json"
SNAPSHOT = "specification-snapshot.json"
MAX_IDENTITY_BYTES = 2 * 1024 * 1024


def git(root, *args):
    result = subprocess.run(
        ["git", "-C", str(root), *args], capture_output=True, check=False, timeout=15
    )
    require(result.returncode == 0, "cannot read exact checkout identity")
    return result.stdout


def audit_path(root):
    directory = root.resolve() / AUDIT
    require(directory.resolve() == directory, "audit directory must not be a symlink")
    for name in (CERT, SNAPSHOT):
        path = directory / name
        require(not path.is_symlink(), "audit identity must not be a symlink")
        require(not path.exists() or (path.is_file() and path.stat().st_size < MAX_IDENTITY_BYTES),
                "audit identity must be a bounded file")
    return directory


def load_certificate(path):
    def unique_pairs(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "duplicate key in handoff certificate")
            result[key] = value
        return result

    document = json.loads(path.read_bytes(), object_pairs_hook=unique_pairs)
    require(isinstance(document, dict), "invalid handoff certificate")
    return document


def inspect(event, trusted, candidate, classify):
    pr = event["pull_request"]
    repo = event["repository"]["full_name"]
    number = pr["number"]
    base, head = pr["base"]["sha"], pr["head"]["sha"]
    require(pr["base"]["ref"] in {"develop", "main"} and pr["head"]["repo"]["full_name"] == repo,
            "unexpected evidence target")
    require(git(trusted, "rev-parse", "HEAD").decode().strip() == base
            and git(candidate, "rev-parse", "HEAD").decode().strip() == head,
            "preflight checkout differs from exact event SHA")
    for checkout in (trusted, candidate):
        require(not git(checkout, "status", "--porcelain", "--untracked-files=all", "--", AUDIT.as_posix()),
                "audit identity differs from exact checkout")
    audit, base_audit = audit_path(candidate), audit_path(trusted)
    cert = audit / CERT
    require(cert.is_file(), "own handoff is missing; produce it for this PR")
    issue = issue_reference(pr)
    result = classify(
        audit_dir=audit, repository=repo, issue_number=issue, work_item_kind="issue",
        work_item_number=issue, pull_request=number, base_ref=pr["base"]["ref"],
        head_ref=pr["head"]["ref"], base_audit_dir=base_audit, base_sha=base,
    )
    origin = result["base_origin"]
    require(origin["checked"], "exact base origin was not verified")
    require(CERT not in origin["inherited_paths"], "handoff inherited from the exact base")
    require(result["status"] == "current-target" and result["reuse_allowed"] is True,
            "handoff does not belong to the exact delivery target")
    document = load_certificate(cert)
    identity = document.get("identity")
    require(isinstance(identity, dict), "invalid handoff identity")
    material = identity.get("material_head_sha")
    header = git(candidate, "cat-file", "-p", head).split(b"\n\n", 1)[0]
    parents = [
        line.split(b" ", 1)[1].decode() for line in header.splitlines() if line.startswith(b"parent ")
    ]
    require(document.get("schema_version") == 2 and identity.get("base_sha") == base
            and isinstance(material, str) and identity.get("head_sha") == material
            and parents == [material],
            "handoff base or material parent differs from exact PR")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("event", "trusted", "candidate", "skill"):
        parser.add_argument(f"--{option}", type=Path, required=True)
    args = parser.parse_args()
    sys.path.insert(0, str(args.skill.resolve() / "entregar-issue/scripts"))
    from delivery_target_binding import classify_delivery_target
    try:
        inspect(json.loads(args.event.read_text(encoding="utf-8")), args.trusted, args.candidate,
                classify_delivery_target)
    except (KeyError, TypeError, ValueError, OSError, subprocess.TimeoutExpired) as exc:
        print("BLOCK: handoff preflight rejected:", str(exc) if type(exc) is ValueError else type(exc).__name__,
              file=sys.stderr)
        return 2
    print("Preflight target bound; no test result, certificate or approval produced")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
