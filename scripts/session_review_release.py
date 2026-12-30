"""Classify a protected release without granting issue/release approval."""
from __future__ import annotations

import json
import re
from pathlib import Path
from session_review import SHA, digest, require, safe_path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "scripts/session_review_release.py"
TRUSTED_ROUTING = (
    SOURCE,
    ".github/session-review-policy.json",
    ".github/workflows/session-review-certificate.yml",
    ".github/workflows/session-review-evidence.yml",
    ".github/workflows/session-review.yml",
    ".github/workflows/prepare-neutral-audit-packet.yml",
    "scripts/session_review.py",
    "scripts/prepare_session_review_packet.py",
    "scripts/session_review_certificate.py",
    "scripts/session_review_evidence_transport.py",
    "scripts/session_review_evidence.py",
    "scripts/session_review_handoff_layout.py",
    "scripts/session_review_packet_handoff.py",
    "scripts/session_review_github.py",
    "scripts/session_review_checks.py",
    "scripts/verify_session_review.py",
)


def _sha(value):
    require(isinstance(value, str) and SHA.fullmatch(value), "invalid release Git identity")
    return value


def _rows(value, total, limit):
    require(type(total) is int and 0 <= total <= limit and isinstance(value, list)
            and len(value) == total and all(isinstance(x, dict) for x in value),
            "incomplete release inventory")
    return value


def _commit(repo, sha, api):
    obj = api(f"/repos/{repo}/git/commits/{_sha(sha)}")
    require(obj.get("sha") == sha, "release commit identity differs")
    return obj, _sha(obj["tree"]["sha"])


def _tree(repo, oid, api):
    obj = api(f"/repos/{repo}/git/trees/{oid}?recursive=1")
    require(obj.get("sha") == oid and obj.get("truncated") is False
            and isinstance(obj.get("tree"), list), "release tree inventory unavailable")
    entries = {}
    for row in obj["tree"]:
        path = row.get("path")
        require(isinstance(path, str) and safe_path(path) and path not in entries,
                "invalid or duplicate release tree path")
        kind, mode = row.get("type"), row.get("mode")
        require((kind, mode) in {("tree", "040000"), ("blob", "100644"),
                ("blob", "100755"), ("blob", "120000"), ("commit", "160000")},
                "unknown Git tree member")
        entries[path] = (kind, mode, _sha(row["sha"]))
    return {p: v for p, v in entries.items() if v[0] != "tree"}


def _changed(before, after):
    return {p for p in before.keys() | after.keys() if before.get(p) != after.get(p)}


def _refs(pr, repository, number, base, head, api):
    require(pr.get("number") == number and pr.get("state") == "open"
            and pr.get("head", {}).get("ref") == "develop"
            and pr.get("base", {}).get("ref") == "main"
            and pr["head"].get("sha") == head and pr["base"].get("sha") == base,
            "release PR identity or tips changed")
    remote = api(f"/repos/{repository}")
    require(remote.get("full_name") == repository and remote.get("default_branch") == "main"
            and type(remote.get("id")) is int, "release repository identity differs")
    for side, ref, sha in (("head", "develop", head), ("base", "main", base)):
        identity = pr[side].get("repo") or {}
        branch = api(f"/repos/{repository}/branches/{ref}")
        require(identity.get("id") == remote["id"] and identity.get("full_name") == repository
                and branch.get("name") == ref and branch.get("protected") is True
                and branch.get("commit", {}).get("sha") == sha,
                "release repository, protected ref or tip differs")
    return _sha(pr.get("merge_commit_sha"))


def _inventory(repo, commits, paged, api, issue_reference):
    """Associate every ahead commit with an actual integrated issue PR."""
    covered, deliveries = set(), {}
    for sha in sorted(commits):
        if sha in covered:
            continue
        associations = paged(repo, f"commits/{sha}/pulls")
        eligible = [p for p in associations if p.get("merged_at")
                    and p.get("base", {}).get("ref") == "develop"
                    and p.get("merge_commit_sha") in commits]
        require(len(eligible) == 1 and type(eligible[0].get("number")) is int,
                "release commit lacks one attributable integrated PR")
        number = eligible[0]["number"]
        item = api(f"/repos/{repo}/pulls/{number}")
        merge = item.get("merge_commit_sha")
        require(item.get("number") == number and item.get("merged") is True
                and item.get("state") == "closed" and merge in commits
                and item["base"].get("ref") == "develop"
                and all(item[side].get("repo", {}).get("full_name") == repo
                        for side in ("head", "base")), "release delivery identity differs")
        issue = issue_reference(item)
        source = api(f"/repos/{repo}/issues/{issue}")
        require(source.get("number") == issue and "pull_request" not in source
                and isinstance(source.get("body"), str) and isinstance(item.get("body"), str),
                "release delivery issue missing")
        rows = _rows(paged(repo, f"pulls/{number}/commits"), item.get("commits"), 200)
        members = {_sha(row.get("sha")) for row in rows}
        require(len(members) == len(rows) and sha in members | {merge},
                "release commit attribution not proven")
        covered.update((members | {merge}) & commits)
        deliveries[number] = (issue, merge, digest(item["body"].encode()), digest(source["body"].encode()))
    require(covered == commits and deliveries, "release commit inventory is not fully attributed")
    return deliveries


def classify(pr, repo, number, base, head, *, api, paged, file_at, issue_reference):
    """Return None for ordinary issues; never fall back after a release-shaped target."""
    # Reserve this topology even when it is incomplete or foreign: ambiguity
    # fails closed instead of allowing an issue/release fallback selected by prose.
    if pr.get("head", {}).get("ref") != "develop" or pr.get("base", {}).get("ref") != "main":
        return None
    _sha(base)
    _sha(head)
    require(base != head, "same commit is not a release")
    preview = _refs(pr, repo, number, base, head, api)
    # No candidate can introduce the rule and use it for its own release.
    for name in TRUSTED_ROUTING:
        trusted, sha = file_at(repo, name, base)
        require(trusted.encode() == (ROOT / name).read_bytes()
                and digest(trusted.encode()) == sha and file_at(repo, name, head) == (trusted, sha),
                "release routing is not installed identically in protected sources: " + name)
    p, pt = _commit(repo, preview, api)
    _, bt = _commit(repo, base, api)
    _, ht = _commit(repo, head, api)
    require([x.get("sha") for x in p.get("parents", [])] == [base, head] and pt == ht,
            "release preview is not the exact promoted tree")
    comparison = api(f"/repos/{repo}/compare/{base}...{head}")
    require(comparison.get("base_commit", {}).get("sha") == base
            and comparison.get("status") in {"ahead", "diverged"}
            and type(comparison.get("ahead_by")) is int
            and comparison["ahead_by"] == comparison.get("total_commits"),
            "release graph inventory unavailable")
    commits = _rows(comparison.get("commits"), comparison["ahead_by"], 200)
    ids = {_sha(row.get("sha")) for row in commits}
    require(len(ids) == len(commits) and head in ids and base not in ids,
            "release graph inventory is ambiguous")
    mb = _sha(comparison.get("merge_base_commit", {}).get("sha"))
    _, mt = _commit(repo, mb, api)
    before, after = _tree(repo, bt, api), _tree(repo, ht, api)
    material = _changed(before, after)
    require(bool(material), "no material release to promote")
    three_dot = _changed(_tree(repo, mt, api), after)
    files = _rows(paged(repo, f"pulls/{number}/files"), pr.get("changed_files"), 200)
    observed = set()
    for row in files:
        path = row.get("filename")
        require(isinstance(path, str) and safe_path(path) and path not in observed,
                "invalid release changed file")
        observed.add(path)
        if row.get("status") == "renamed":
            old = row.get("previous_filename")
            require(isinstance(old, str) and safe_path(old) and old not in observed,
                    "invalid release rename")
            observed.add(old)
        else:
            require(row.get("status") in {"added", "removed", "modified", "changed"},
                    "unsupported release file status")
    require(observed == three_dot, "release changed files do not cover the authenticated tree delta")
    deliveries = _inventory(repo, ids, paged, api, issue_reference)
    require(_refs(api(f"/repos/{repo}/pulls/{number}"), repo, number, base, head, api) == preview,
            "release identity changed during inventory")
    return {"repository": repo, "pull_request": number, "base": base, "head": head,
            "preview": preview, "tree": ht, "commits": sorted(ids),
            "deliveries": deliveries, "material_paths": sorted(material),
            "pr_paths": sorted(three_dot)}


def require_issue(pr, repo, number, base, head):
    """Explicitly preserve absence of release review; never emit an issue attestation."""
    import prepare_session_review_packet as collector
    facts = classify(pr, repo, number, base, head, api=collector.api, paged=collector.paged,
                     file_at=collector.file_at, issue_reference=collector.issue_reference)
    if facts is None:
        return
    # The official release handoff is a declaration, not an authenticator.
    # Reuse its five items with the authenticated identities; independent
    # review must supply the missing authority separately, never via this job.
    from session_review_evidence import authenticate_ci_workflows, prove_ci
    required = ("Repository CI", "Delivery audit workspace")
    visual = any(p.startswith(("apps/web/", "packages/shared/", "scripts/statement-visual/"))
                 or p in {"package.json", ".github/workflows/statement-visual-validation.yml",
                          "docs/VISUAL_VALIDATION.md", "docs/STATUS_MATRIX.md", "docs/RUNBOOK.md",
                          "docs/quality/accessibility-performance.md", "docs/product/INTERFACE_INVENTORY.md",
                          "scripts/run-statement-visual-validation.mjs",
                          "scripts/validate-statement-visual-coverage.mjs"}
                 for p in set(facts["material_paths"]) | set(facts["pr_paths"]))
    if visual:
        required += ("Statement visual validation",)
    authenticate_ci_workflows(repo, base, head, head, required)
    runs = prove_ci(repo, head, required, number, base)
    run = runs["Repository CI"]
    jobs = collector.api(f"/repos/{repo}/actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs?per_page=100")
    rows = _rows(jobs.get("jobs"), jobs.get("total_count"), 100)
    for name in ("Merge preview compatibility", "Delivery V2 gate", "Repository CI gate"):
        matches = [job for job in rows if job.get("name") == name]
        require(len(matches) == 1 and matches[0].get("run_id") == run["id"]
                and matches[0].get("head_sha") == head and matches[0].get("status") == "completed"
                and matches[0].get("conclusion") == "success", "release required gate missing or failed")
        if name == "Delivery V2 gate":
            match = re.fullmatch(rf"https://api.github.com/repos/{re.escape(repo)}/check-runs/([1-9][0-9]*)",
                                 matches[0].get("check_run_url") or "")
            require(match is not None, "release gate Check Run provenance missing")
            check_id = int(match[1])
            check = collector.api(f"/repos/{repo}/check-runs/{check_id}")
            require(check.get("id") == check_id and check.get("name") == name
                    and check.get("head_sha") == head and check.get("status") == "completed"
                    and check.get("conclusion") == "success" and (check.get("app") or {}).get("id") == 15368,
                    "release required gate does not bind trusted Actions app")
    require(_refs(collector.api(f"/repos/{repo}/pulls/{number}"), repo, number, base, head,
                  collector.api) == facts["preview"], "release identity changed after CI read")
    for pr_number, (issue, merge, pr_digest, issue_digest) in facts["deliveries"].items():
        live = collector.api(f"/repos/{repo}/pulls/{pr_number}")
        source = collector.api(f"/repos/{repo}/issues/{issue}")
        require(live.get("number") == pr_number and live.get("merged") is True
                and live.get("merge_commit_sha") == merge
                and digest(live["body"].encode()) == pr_digest and source.get("number") == issue
                and "pull_request" not in source and digest(source["body"].encode()) == issue_digest,
                "release delivery source changed after CI read")
    evidence = {"schema_version": 1, "main": base, "items": {
        "issues-delivered": {"value": json.dumps({"deliveries": facts["deliveries"], "commits": facts["commits"]}, sort_keys=True),
                             "source": f"GitHub API PR {number} complete commit attribution base {base} head {head}"},
        "develop-sha": {"value": head, "source": "Protected GitHub develop tip"},
        "gates": {"value": "; ".join(f"{name} run {r['id']} attempt {r['run_attempt']} success" for name, r in runs.items()),
                  "source": f"Authenticated GitHub exact PR {number} base {base} head {head}; preview execution logs require review"},
        "independent-audit": {"value": "pending", "source": "Separate release review required"},
        "divergence": {"value": f"{len(facts['material_paths'])} changed paths",
                       "source": f"Git trees and preview {facts['preview']} with ordered parents"},
    }}
    print("RELEASE HANDOFF INPUT (PENDING, NOT READY): " + json.dumps(evidence, sort_keys=True))
    raise ValueError("release target: issue-only attestation not applicable; independent release handoff pending")
