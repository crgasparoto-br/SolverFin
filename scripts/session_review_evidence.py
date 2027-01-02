#!/usr/bin/env python3
"""Exact-SHA test evidence from a read-only PR workflow, never an approval.

A trusted reviewer verifies semantics separately. This module only proves
that the listed test cases ran successfully at the GitHub-authenticated HEAD.
"""
from __future__ import annotations

import argparse
import io
import json
import re
import stat
import subprocess
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree

from session_review import canonical, digest, require, safe_path, strict_json
from prepare_session_review_packet import api, file_at, git_sha

WORKFLOW = ".github/workflows/session-review-evidence.yml"
RUN_NAME = "Session review evidence (exact SHA)"
ARTIFACT_PREFIX = "session-review-evidence-"
MAX_ZIP = 16 * 1024 * 1024
MAX_XML = 8 * 1024 * 1024
SHA = re.compile(r"[0-9a-f]{40}\Z")


class _RejectJUnitDoctype(ElementTree.TreeBuilder):
    def doctype(self, name: str, pubid: str | None, system: str | None) -> None:
        raise ValueError("JUnit DTD/entities are forbidden")


def passed_cases(raw: bytes) -> set[str]:
    require(len(raw) < MAX_XML, "oversized JUnit")
    root = ElementTree.fromstring(raw, parser=ElementTree.XMLParser(target=_RejectJUnitDoctype()))
    # Fail closed on namespaced XML: qualified failure/error/skipped tags
    # would otherwise evade the unqualified JUnit failure checks below.
    require(all(isinstance(node.tag, str) and "}" not in node.tag
                and ":" not in node.tag and all("}" not in key and ":" not in key
                for key in node.attrib) for node in root.iter()),
            "JUnit namespaces are unsupported")
    require(root.tag in {"testsuites", "testsuite"}, "JUnit root is invalid")
    # A producer may invoke this parser without the workflow's separate
    # JUnit preflight. Reject contradictory aggregate counts here as well.
    for suite in root.iter():
        if suite.tag not in {"testsuites", "testsuite"}:
            continue
        for failure in ("failures", "errors", "skipped"):
            declared = suite.get(failure)
            require(declared is None or declared == "0",
                    "JUnit declares failing, errored or skipped tests")
        require(suite.get("disabled") in (None, "0")
                and suite.get("status") in (None, "passed", "success", "run"),
                "JUnit suite disabled or not successful")
        declared_tests = suite.get("tests")
        require(declared_tests is None or (declared_tests.isdecimal()
                and int(declared_tests) == sum(1 for _ in suite.iter("testcase"))),
                "JUnit aggregate test count mismatch")
    # Validate placement before counting. A nested failure or testcase hidden in
    # metadata must never contribute to positive exact-SHA JUnit evidence.
    allowed_children = {
        "testsuites": {"testsuite"},
        "testsuite": {"testsuite", "testcase", "properties", "system-out", "system-err"},
        "testcase": {"properties", "system-out", "system-err", "failure", "error", "skipped"},
        "properties": {"property"},
        "property": {"value"},
        "value": set(),
        "system-out": set(),
        "system-err": set(),
    }
    pending = [(root, None)]
    while pending:
        node, parent = pending.pop()
        require(parent is None or node.tag in allowed_children.get(parent, set()),
                "JUnit element outside supported hierarchy")
        require(node.tag not in {"failure", "error", "skipped"},
                "JUnit includes failing, errored or skipped tests")
        pending.extend((child, node.tag) for child in node)
    rows = list(root.iter("testcase"))
    require(0 < len(rows) <= 5000, "JUnit test inventory must be complete")
    observed: set[str] = set()
    for row in rows:
        name, classname = row.get("name"), row.get("classname")
        require(isinstance(name, str) and bool(name) and isinstance(classname, str)
                and bool(classname), "JUnit test identity missing")
        require(row.get("disabled") in (None, "0")
                and row.get("status") in (None, "passed", "success", "run"),
                "JUnit testcase disabled or not successful")
        key = classname + "::" + name
        require(key not in observed and len(key) <= 1200, "JUnit test identity duplicate or oversized")
        observed.add(key)
    return observed


def write_evidence(junit: Path, certificate: Path, out: Path, repository: str,
                   number: int, base: str, head: str) -> None:
    _write_evidence(junit, certificate.read_bytes, out, repository, number, base, head)


def _write_evidence(junit: Path, read_certificate, out: Path, repository: str,
                    number: int, base: str, head: str) -> None:
    require(bool(SHA.fullmatch(head)) and bool(SHA.fullmatch(base))
            and type(number) is int and number > 0, "invalid exact SHA evidence target")
    raw = junit.read_bytes()
    cases = passed_cases(raw)
    cert = read_certificate()
    require(len(cert) < 2 * 1024 * 1024, "handoff certificate too large")
    document = json.loads(cert)
    require(document.get("schema_version") == 2 and document.get("status") == "ready"
            and (document.get("subject") or {}).get("repository") == repository
            and (document.get("subject") or {}).get("pull_request_number") == number
            and (document.get("identity") or {}).get("base_sha") == base,
            "exact SHA certificate is not bound to this PR")
    payload = {"schema_version": 1, "repository": repository, "pull_request": number,
               "base_sha": base, "head_sha": head, "material_head_sha": document["identity"]["material_head_sha"],
               "junit_sha256": digest(raw), "certificate_sha256": digest(cert),
               "passed_cases": len(cases), "exit_code": 0}
    out.mkdir(parents=True, exist_ok=True)
    (out / "junit.xml").write_bytes(raw)
    (out / "handoff-ready.json").write_bytes(cert)
    (out / "session-review-evidence.json").write_bytes(canonical(payload) + b"\n")


def _scoped_certificate_blob(repository: str, tree_oid: object, path: str) -> str:
    from session_review_handoff_layout import git_blob
    return git_blob(repository, tree_oid, path, api=api)


def write_scoped_evidence_from_git(
    junit: Path, out: Path, repository: str, number: int, base: str, head: str,
    *, issue: int, material: str,
) -> None:
    """Prepare evidence only; trusted caller supplies canonical issue, PR and SHAs.

    This capability is not called by the existing workflow or CLI. A future
    protected caller must bind the profile and target independently of the PR.
    Never check a candidate checkout or fall back to the historical singleton.
    """
    require(isinstance(repository, str)
            and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository) is not None
            and type(number) is int and 0 < number < 10**12
            and type(issue) is int and 0 < issue < 10**12
            and all(isinstance(sha, str) and SHA.fullmatch(sha)
                    for sha in (base, head, material)) and head != material,
            "invalid authenticated scoped evidence target")
    root = f".audit/entregar-issue/handoffs/issue-{issue}/pr-{number}/"
    path = root + "handoff-ready.json"
    commit = api(f"/repos/{repository}/git/commits/{head}")
    parents = commit.get("parents") if isinstance(commit, dict) else None
    require(isinstance(parents, list) and len(parents) == 1
            and isinstance(parents[0], dict) and parents[0].get("sha") == material
            and commit.get("sha") == head, "scoped evidence HEAD is not the direct material child")
    tree = commit.get("tree")
    blob_oid = _scoped_certificate_blob(repository, tree.get("sha") if isinstance(tree, dict) else None, path)
    text, verified_digest = file_at(repository, path, head)
    raw = text.encode("utf-8")
    require(0 < len(raw) < 2 * 1024 * 1024 and digest(raw) == verified_digest,
            "scoped certificate differs from authenticated Git bytes")
    require(git_sha(raw) == blob_oid, "scoped certificate bytes differ from the authenticated tree blob")
    document = strict_json(text)
    require(isinstance(document, dict) and document.get("schema_version") == 2
            and document.get("phase") == "final" and document.get("status") == "ready"
            and document.get("evidence_profile") == "critical",
            "scoped certificate is not final critical evidence")
    subject, identity = document.get("subject"), document.get("identity")
    target = {"issue_number": issue, "work_item_number": issue,
              "pull_request_number": number, "pull_request": number}
    require(isinstance(subject, dict) and subject.get("repository") == repository
            and subject.get("work_item_kind") == "issue"
            and all(type(subject.get(k)) is int and subject[k] == v for k, v in target.items())
            and isinstance(identity, dict) and identity.get("base_sha") == base
            and identity.get("material_head_sha") == identity.get("head_sha") == material,
            "scoped certificate is not bound to the exact issue/PR/base/material target")
    policy = document.get("certificate_commit_policy")
    allowed = policy.get("allowed_paths") if isinstance(policy, dict) else None
    require(isinstance(policy, dict) and policy.get("mode") == "result-only-child"
            and isinstance(allowed, list) and 0 < len(allowed) <= 200 and all(
                isinstance(p, str) and safe_path(p) and p.startswith(root) and not p.endswith("/")
                for p in allowed)
            and len(set(allowed)) == len(allowed) and path in allowed
            and root + "requirement-closure.json" in allowed,
            "scoped certificate result-only inventory is not canonical")
    comparison = api(f"/repos/{repository}/compare/{material}...{head}")
    files = comparison.get("files") if isinstance(comparison, dict) else None
    require(isinstance(files, list) and len(files) == len(allowed)
            and comparison.get("total_commits") == 1 and all(
                isinstance(row, dict) and isinstance(row.get("filename"), str)
                and row.get("status") in {"added", "modified"} for row in files)
            and {row["filename"] for row in files} == set(allowed),
            "scoped certificate result-only inventory differs from the exact Git child")
    _write_evidence(junit, lambda: raw, out, repository, number, base, head)


def write_selected_evidence(junit: Path, out: Path, repository: str, number: int,
                            base: str, head: str, *, pr: dict, layout) -> None:
    """Trusted collector already authenticated event, policy and exact Git target."""
    from prepare_session_review_packet import api_json, MAX_FILES
    from session_review_packet_handoff import inspect_handoff
    require(layout.scoped and layout.pr == number and pr.get("number") == number
            and pr.get("state") == "open" and pr["head"]["sha"] == head
            and pr["base"]["sha"] == base and pr["head"]["repo"]["full_name"] == repository
            and pr["base"]["repo"]["full_name"] == repository,
            "selected evidence requires scoped protected policy and exact live PR")
    proof = inspect_handoff(repository, number, base, head,
        expected_issue=layout.issue, expected_head_ref=pr["head"]["ref"],
        expected_base_ref=pr["base"]["ref"], layout=layout,
        file_at=file_at, api=api, api_json=api_json, max_files=MAX_FILES)
    _write_evidence(junit, lambda: proof["certificate_text"].encode("utf-8"),
                    out, repository, number, base, head)


def artifact_zip(repo: str, artifact_id: int) -> bytes:
    endpoint = f"/repos/{repo}/actions/artifacts/{artifact_id}/zip"
    process = subprocess.run(["gh", "api", "--method", "GET", endpoint],
                             capture_output=True, check=False, timeout=90)
    require(process.returncode == 0, "authenticated evidence download failed")
    require(len(process.stdout) <= MAX_ZIP, "evidence archive exceeds budget")
    return process.stdout


def consume_zip(data: bytes) -> tuple[dict, set[str], bytes]:
    require(len(data) <= MAX_ZIP, "oversized artifact")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        files = archive.infolist()
        expected = {"session-review-evidence.json", "handoff-ready.json", "junit.xml"}
        require({f.filename for f in files} == expected and len(files) == len(expected),
                "artifact files are missing, foreign or duplicated")
        total = 0
        for info in files:
            total += info.file_size
            require(safe_path(info.filename) and not stat.S_ISLNK(info.external_attr >> 16)
                    and total <= MAX_ZIP, "unsafe evidence archive")
        facts_raw = archive.read("session-review-evidence.json")
        require(len(facts_raw) < 4096, "evidence metadata too large")
        def unique(pairs):
            obj = {}
            for key, value in pairs:
                require(key not in obj, "duplicate evidence metadata key")
                obj[key] = value
            return obj
        facts = json.loads(facts_raw, object_pairs_hook=unique)
        xml = archive.read("junit.xml")
        cert = archive.read("handoff-ready.json")
    require(facts.get("junit_sha256") == digest(xml)
            and facts.get("certificate_sha256") == digest(cert), "evidence bytes mismatch")
    cases = passed_cases(xml)
    require(facts.get("passed_cases") == len(cases) and facts.get("exit_code") == 0,
            "evidence test execution not proven")
    return facts, cases, cert


CI_WORKFLOWS = {
    "Repository CI": ".github/workflows/delivery-v2-ci.yml",
    "Statement visual validation": ".github/workflows/statement-visual-validation.yml",
    "Delivery audit workspace": ".github/workflows/delivery-audit-workspace.yml",
}


def authenticate_ci_workflows(repo: str, base: str, material: str, head: str,
                              required: tuple[str, ...]) -> None:
    """Only protected-base CI producers can provide evidence for this review.

    Run name/path alone is insufficient: a candidate could edit a workflow to
    emit green without its original controls. Reads authenticate Git blobs.
    """
    for name in required:
        require(name in CI_WORKFLOWS, "unknown technical CI workflow")
        path = CI_WORKFLOWS[name]
        trusted, expected_digest = file_at(repo, path, base)
        for candidate_sha in (material, head):
            current, actual_digest = file_at(repo, path, candidate_sha)
            require(current == trusted and actual_digest == expected_digest,
                    f"technical CI workflow differs from protected base: {path}")


def prove_ci(repo: str, head: str, required: tuple[str, ...],
             number: int, base: str) -> dict[str, dict]:
    """Accept only complete, exact-base CI history for this authenticated PR.

    A green run from another PR sharing an immutable commit cannot certify this
    delivery. Bind the immutable run HEAD and its source repo/branch to the
    target PR and base. GitHub may refresh pull_requests[].head.sha when the
    PR advances, so that mutable association cannot identify a historical run.
    """
    require(type(number) is int and number > 0 and SHA.fullmatch(base),
            "invalid technical CI PR/base identity")
    rows = api(f"/repos/{repo}/actions/runs?head_sha={head}&event=pull_request&per_page=100")
    require(isinstance(rows, dict) and type(rows.get("total_count")) is int
            and 0 <= rows["total_count"] <= 100
            and isinstance(rows.get("workflow_runs"), list)
            and len(rows["workflow_runs"]) == rows["total_count"],
            "unbounded or incomplete CI history")

    def belongs_to_target(run: dict) -> bool:
        # The run's head_sha and head_branch describe the *execution*. The
        # nested PR head.sha describes the PR *now*, and can move after a new
        # result-only commit. Do not infer historical execution identity from
        # that field. Keep PR number, protected-base SHA and source binding.
        source = run.get("head_repository")
        branch = run.get("head_branch")
        if (not isinstance(source, dict) or source.get("full_name") != repo
                or type(source.get("id")) is not int
                or not isinstance(branch, str) or not branch):
            return False
        prs = run.get("pull_requests")
        if not isinstance(prs, list):
            return False
        matched = False
        for pr in prs:
            if (not isinstance(pr, dict) or pr.get("number") != number
                    or pr.get("url") != f"https://api.github.com/repos/{repo}/pulls/{number}"):
                continue
            # Do not let a malformed exact-target association hide a newer
            # run behind an older successful one.
            require(all(isinstance(pr.get(side), dict)
                        and isinstance(pr[side].get("ref"), str)
                        and isinstance(pr[side].get("repo"), dict)
                        and type(pr[side]["repo"].get("id")) is int
                        for side in ("head", "base")),
                    "malformed technical workflow exact PR/base/HEAD association")
            matched |= (pr["base"].get("sha") == base
                        and pr["base"]["ref"] in ("develop", "main")
                        and pr["head"]["ref"] == branch
                        and all(pr[side]["repo"]["id"] == source["id"] for side in ("head", "base")))
        return matched

    good: dict[str, dict] = {}
    for name in required:
        matches = [r for r in rows["workflow_runs"] if isinstance(r, dict)
                   and r.get("name") == name
                   and r.get("path") == CI_WORKFLOWS[name]
                   and r.get("head_sha") == head and r.get("event") == "pull_request"
                   and belongs_to_target(r)]
        require(bool(matches), f"required technical workflow {name} missing for exact PR/base/HEAD")
        newest = max(matches, key=lambda r: r["id"])
        require(newest.get("status") == "completed" and newest.get("conclusion") == "success",
                f"latest technical workflow {name} not terminal green")
        good[name] = newest
    return good


def collect_verified(repo: str, number: int, base: str, head: str, material: str,
                     certificate_digest: str, *, visual_required: bool = False) -> tuple[dict, set[str]]:
    require(all(SHA.fullmatch(s) for s in (base, head, material)), "invalid evidence identities")
    required = ("Repository CI", "Delivery audit workspace")
    if visual_required:
        required += ("Statement visual validation",)
    authenticate_ci_workflows(repo, base, material, head, required)
    published_runs = prove_ci(repo, head, required, number, base)
    material_runs = prove_ci(repo, material, required, number, base)
    rows = api(f"/repos/{repo}/actions/runs?head_sha={head}&event=pull_request&per_page=100")
    require(isinstance(rows, dict) and type(rows.get("total_count")) is int
            and rows["total_count"] <= 100
            and len(rows.get("workflow_runs", [])) == rows["total_count"],
            "incomplete exact-SHA evidence workflow history")
    runs = [r for r in rows["workflow_runs"] if r.get("name") == RUN_NAME
            and r.get("path") == WORKFLOW and r.get("head_sha") == head
            and r.get("event") == "pull_request"]
    require(bool(runs), "trusted exact-SHA evidence workflow is missing")
    chosen = max(runs, key=lambda r: r["id"])
    require(chosen.get("status") == "completed" and chosen.get("conclusion") == "success",
            "newest exact-SHA evidence workflow failed or is not complete")
    require(any(row.get("number") == number for row in chosen.get("pull_requests", [])),
            "exact-SHA evidence workflow belongs to another PR")
    listing = api(f"/repos/{repo}/actions/runs/{chosen['id']}/artifacts?per_page=100")
    require(listing.get("total_count") == len(listing.get("artifacts", [])),
            "artifact list incomplete")
    matches = [r for r in listing["artifacts"] if r.get("name") == ARTIFACT_PREFIX + head
               and not r.get("expired")]
    require(len(matches) == 1, "exact-SHA evidence artifact missing or ambiguous")
    artifact = matches[0]
    raw = artifact_zip(repo, artifact["id"])
    require(artifact.get("digest") == "sha256:" + digest(raw),
            "GitHub artifact digest is not authenticated")
    facts, cases, cert = consume_zip(raw)
    require(facts.get("repository") == repo and facts.get("pull_request") == number
            and facts.get("base_sha") == base and facts.get("head_sha") == head
            and facts.get("material_head_sha") == material
            and facts.get("certificate_sha256") == certificate_digest,
            "artifact does not belong to exact PR, material or handoff")
    check_run_result = api(f"/repos/{repo}/commits/{head}/check-runs?per_page=100")
    require(isinstance(check_run_result.get("check_runs"), list), "check run inventory missing")
    delivery = [c for c in check_run_result["check_runs"] if c.get("name") == "Delivery V2 gate"
                and c.get("head_sha") == head and (c.get("app") or {}).get("id") == 15368]
    require(bool(delivery) and max(delivery, key=lambda c: c["id"]).get("conclusion") == "success",
            "trusted Delivery V2 gate did not pass on published HEAD")
    return ({"artifact_id": artifact["id"], "artifact_digest": artifact["digest"],
             "certified_at": chosen["updated_at"],
             "technical_check_ids": [max(delivery, key=lambda c: c["id"])["id"]],
             "junit_sha256": facts["junit_sha256"], "passed_test_count": len(cases)}, cases)


def main() -> int:
    parser = argparse.ArgumentParser()
    inputs = parser.add_mutually_exclusive_group(required=True)
    inputs.add_argument("--junit", type=Path)
    inputs.add_argument("--junit-archive-dir", type=Path)
    route = parser.add_mutually_exclusive_group(required=True)
    route.add_argument("--certificate", type=Path)
    route.add_argument("--trusted-routing", action="store_true",
                       help="Protected isolated binder, using same-run archive")
    route.add_argument("--trusted-selection", action="store_true",
                       help="Only protected isolated collector; derives scope from base/default policy")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--pr", type=int, required=True)
    parser.add_argument("--base", required=True)
    parser.add_argument("--head", required=True)
    args = parser.parse_args()
    try:
        if args.trusted_routing:
            from session_review_evidence_transport import bind_uploaded_junit
            require(args.junit_archive_dir is not None, "isolated binder requires same-run archive")
            bind_uploaded_junit(args.junit_archive_dir, args.out, args.repo, args.pr, args.base, args.head)
        elif args.trusted_selection:
            from session_review_evidence_transport import write_routed_evidence
            require(args.junit is not None, "scoped route requires local verified JUnit")
            write_routed_evidence(args.junit, args.out, args.repo, args.pr, args.base, args.head, scoped_only=True)
        else:
            # Existing read-only job cannot activate scoped routing or fall back
            # after a protected policy explicitly selects this PR.
            require(args.junit is not None, "legacy route requires local JUnit")
            from session_review import POLICY_PATH, TECHNICAL_REVIEW_TARGET
            require((args.repo, args.pr) != (TECHNICAL_REVIEW_TARGET["repository"],
                                            TECHNICAL_REVIEW_TARGET["pull_request"]),
                    "exact technical-review target requires isolated trusted evidence routing")
            policy = strict_json((Path(__file__).resolve().parents[1] / POLICY_PATH).read_text())
            from session_review_handoff_layout import select_layout
            select_layout(policy, 1, args.pr)  # Reject malformed protected routing.
            targets = policy.get("handoff_layout", {}).get("targets", [])
            require(not any(row.get("pull_request") == args.pr for row in targets),
                    "scoped policy requires isolated trusted evidence collection")
            write_evidence(args.junit, args.certificate, args.out, args.repo, args.pr,
                           args.base, args.head)
    except (ValueError, KeyError, TypeError, OSError, json.JSONDecodeError, ElementTree.ParseError, zipfile.BadZipFile) as exc:
        print(f"BLOCK: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2
    print("Evidence built without approval; review must be conducted in a separate context")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
