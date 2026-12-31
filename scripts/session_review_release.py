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


def _obj(value):
    require(isinstance(value, dict), "malformed release API object")
    return value


def _list(value):
    require(isinstance(value, list) and all(isinstance(x, dict) for x in value),
            "malformed release API list")
    return value


def _ref(pr, side):
    value = _obj(_obj(pr).get(side))
    ref = value.get("ref")
    require(isinstance(ref, str) and bool(ref) and not re.search(r"[\s\x00-\x1f\x7f~^:?*\[\\]", ref)
            and ".." not in ref and "@{" not in ref and ref != "@" and not ref.endswith(".")
            and all(part and not part.startswith(".") and not part.endswith(".lock") for part in ref.split("/")),
            "invalid release branch reference")
    _sha(value.get("sha"))
    identity = _obj(value.get("repo"))
    require(type(identity.get("id")) is int and identity["id"] > 0
            and isinstance(identity.get("full_name"), str) and bool(identity["full_name"]),
            "invalid release repository reference")
    return value


def _sha(value):
    require(isinstance(value, str) and SHA.fullmatch(value), "invalid release Git identity")
    return value


def _rows(value, total, limit):
    require(type(total) is int and 0 <= total <= limit and isinstance(value, list)
            and len(value) == total and all(isinstance(x, dict) for x in value),
            "incomplete release inventory")
    return value


def _commit(repo, sha, api):
    obj = _obj(api(f"/repos/{repo}/git/commits/{_sha(sha)}"))
    require(obj.get("sha") == sha, "release commit identity differs")
    return obj, _sha(_obj(obj.get("tree")).get("sha"))


def _tree(repo, oid, api):
    obj = _obj(api(f"/repos/{repo}/git/trees/{oid}?recursive=1"))
    require(obj.get("sha") == oid and obj.get("truncated") is False
            and isinstance(obj.get("tree"), list), "release tree inventory unavailable")
    entries = {}
    for row in _list(obj.get("tree")):
        path = row.get("path")
        require(isinstance(path, str) and safe_path(path) and path not in entries,
                "invalid or duplicate release tree path")
        kind, mode = row.get("type"), row.get("mode")
        require(isinstance(kind, str) and isinstance(mode, str) and (kind, mode) in {("tree", "040000"), ("blob", "100644"),
                ("blob", "100755"), ("blob", "120000"), ("commit", "160000")},
                "unknown Git tree member")
        entries[path] = (kind, mode, _sha(row.get("sha")))
    return {p: v for p, v in entries.items() if v[0] != "tree"}


def _changed(before, after):
    return {p for p in before.keys() | after.keys() if before.get(p) != after.get(p)}


def _refs(pr, repository, number, base, head, api):
    h, b = _ref(pr, "head"), _ref(pr, "base")
    require(type(pr.get("number")) is int and pr.get("number") == number and pr.get("state") == "open"
            and h.get("ref") == "develop"
            and b.get("ref") == "main"
            and pr["head"].get("sha") == head and pr["base"].get("sha") == base,
            "release PR identity or tips changed")
    remote = _obj(api(f"/repos/{repository}"))
    require(remote.get("full_name") == repository and remote.get("default_branch") == "main"
            and type(remote.get("id")) is int, "release repository identity differs")
    for side, ref, sha in (("head", "develop", head), ("base", "main", base)):
        identity = _obj(pr[side].get("repo"))
        branch = _obj(api(f"/repos/{repository}/branches/{ref}"))
        require(type(identity.get("id")) is int and identity.get("id") == remote["id"] and identity.get("full_name") == repository
                and branch.get("name") == ref and branch.get("protected") is True
                and _obj(branch.get("commit")).get("sha") == sha,
                "release repository, protected ref or tip differs")
    return _sha(pr.get("merge_commit_sha"))


def _inventory(repo, commits, paged, api, issue_reference):
    """Associate every ahead commit with an actual integrated issue PR."""
    attribution, deliveries, memberships = {}, {}, {}
    for sha in sorted(commits):
        associations = _list(paged(repo, f"commits/{sha}/pulls"))
        eligible = []
        for p in associations:
            base = _obj(p.get("base"))
            ref = base.get("ref")
            require(isinstance(ref, str) and bool(ref), "invalid associated PR base")
            if p.get("merged_at") is not None:
                require(isinstance(p["merged_at"], str) and bool(p["merged_at"]),
                        "invalid associated PR merge time")
                if ref == "develop" and _sha(p.get("merge_commit_sha")) in commits:
                    eligible.append(p)
        require(len(eligible) == 1 and type(eligible[0].get("number")) is int
                and eligible[0]["number"] > 0, "release commit lacks one attributable integrated PR")
        number = eligible[0]["number"]
        if number not in deliveries:
            item = _obj(api(f"/repos/{repo}/pulls/{number}"))
            merge = _sha(item.get("merge_commit_sha"))
            require(type(item.get("number")) is int and item.get("number") == number
                    and item.get("merged") is True and item.get("state") == "closed"
                    and merge in commits and _obj(item.get("base")).get("ref") == "develop"
                    and all(_obj(_obj(item.get(side)).get("repo")).get("full_name") == repo
                            for side in ("head", "base")) and isinstance(item.get("body"), str),
                    "release delivery identity differs")
            issue = issue_reference(item)
            source = _obj(api(f"/repos/{repo}/issues/{issue}"))
            require(type(issue) is int and issue > 0 and type(source.get("number")) is int and source.get("number") == issue
                    and "pull_request" not in source and isinstance(source.get("body"), str),
                    "release delivery issue missing")
            rows = _rows(paged(repo, f"pulls/{number}/commits"), item.get("commits"), 200)
            members = {_sha(row.get("sha")) for row in rows}
            require(len(members) == len(rows), "release commit attribution not proven")
            memberships[number] = (members | {merge}) & commits
            deliveries[number] = (issue, merge, digest(item["body"].encode()), digest(source["body"].encode()))
        issue, merge, _, _ = deliveries[number]
        require(eligible[0].get("merge_commit_sha") == merge and sha in memberships[number],
                "release commit attribution not proven")
        attribution[sha] = (number, issue)
    require(set(attribution) == commits and deliveries, "release commit inventory is not fully attributed")
    require(all(attribution[sha] == (number, deliveries[number][0])
                for number, members in memberships.items() for sha in members),
            "release delivery membership overlaps or conflicts")
    return deliveries, attribution


def classify(pr, repo, number, base, head, *, api, paged, file_at, issue_reference):
    """Return None for ordinary issues; never fall back after a release-shaped target."""
    # Reserve this topology even when it is incomplete or foreign: ambiguity
    # fails closed instead of allowing an issue/release fallback selected by prose.
    h, b = _ref(pr, "head"), _ref(pr, "base")
    require(type(number) is int and number > 0 and type(pr.get("number")) is int
            and pr["number"] == number and pr.get("state") in ("open", "closed")
            and h["sha"] == _sha(head) and b["sha"] == _sha(base),
            "invalid release PR identity")
    if h["ref"] != "develop" or b["ref"] != "main":
        return None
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
    require([x.get("sha") for x in _list(p.get("parents"))] == [base, head] and pt == ht,
            "release preview is not the exact promoted tree")
    comparison = _obj(api(f"/repos/{repo}/compare/{base}...{head}"))
    require(_obj(comparison.get("base_commit")).get("sha") == base
            and isinstance(comparison.get("status"), str) and comparison.get("status") in {"ahead", "diverged"}
            and type(comparison.get("ahead_by")) is int
            and comparison["ahead_by"] == comparison.get("total_commits"),
            "release graph inventory unavailable")
    commits = _rows(comparison.get("commits"), comparison["ahead_by"], 200)
    ids = {_sha(row.get("sha")) for row in commits}
    require(len(ids) == len(commits) and head in ids and base not in ids,
            "release graph inventory is ambiguous")
    mb = _sha(_obj(comparison.get("merge_base_commit")).get("sha"))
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
            require(isinstance(row.get("status"), str) and row.get("status") in {"added", "removed", "modified", "changed"},
                    "unsupported release file status")
    require(observed == three_dot, "release changed files do not cover the authenticated tree delta")
    deliveries, attribution = _inventory(repo, ids, paged, api, issue_reference)
    require(_refs(api(f"/repos/{repo}/pulls/{number}"), repo, number, base, head, api) == preview,
            "release identity changed during inventory")
    return {"repository": repo, "pull_request": number, "base": base, "head": head,
            "preview": preview, "tree": ht, "commits": sorted(ids),
            "deliveries": deliveries, "attribution": attribution, "material_paths": sorted(material),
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
    jobs = _obj(collector.api(f"/repos/{repo}/actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs?per_page=100"))
    rows = _rows(jobs.get("jobs"), jobs.get("total_count"), 100)
    for name in ("Merge preview compatibility", "Delivery V2 gate", "Repository CI gate"):
        matches = [job for job in rows if job.get("name") == name]
        require(len(matches) == 1 and matches[0].get("run_id") == run["id"]
                and matches[0].get("head_sha") == head and matches[0].get("status") == "completed"
                and matches[0].get("conclusion") == "success", "release required gate missing or failed")
        if name == "Delivery V2 gate":
            match = re.fullmatch(rf"https://api.github.com/repos/{re.escape(repo)}/check-runs/([1-9][0-9]*)",
                                 matches[0].get("check_run_url") if isinstance(matches[0].get("check_run_url"), str) else "")
            require(match is not None, "release gate Check Run provenance missing")
            check_id = int(match[1])
            check = _obj(collector.api(f"/repos/{repo}/check-runs/{check_id}"))
            require(check.get("id") == check_id and check.get("name") == name
                    and check.get("head_sha") == head and check.get("status") == "completed"
                    and check.get("conclusion") == "success" and _obj(check.get("app")).get("id") == 15368,
                    "release required gate does not bind trusted Actions app")
    require(_refs(collector.api(f"/repos/{repo}/pulls/{number}"), repo, number, base, head,
                  collector.api) == facts["preview"], "release identity changed after CI read")
    for pr_number, (issue, merge, pr_digest, issue_digest) in facts["deliveries"].items():
        live = _obj(collector.api(f"/repos/{repo}/pulls/{pr_number}"))
        source = _obj(collector.api(f"/repos/{repo}/issues/{issue}"))
        require(live.get("number") == pr_number and live.get("merged") is True
                and live.get("merge_commit_sha") == merge
                and isinstance(live.get("body"), str) and digest(live["body"].encode()) == pr_digest and source.get("number") == issue
                and "pull_request" not in source and isinstance(source.get("body"), str) and digest(source["body"].encode()) == issue_digest,
                "release delivery source changed after CI read")
    evidence = {"schema_version": 1, "main": base, "items": {
        "issues-delivered": {"value": json.dumps({"deliveries": facts["deliveries"], "commits": facts["commits"], "attribution": facts["attribution"]}, sort_keys=True),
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
