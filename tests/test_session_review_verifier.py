"""M2 checks: forged workflow, stale CI, unsafe ZIP, revocation and Check Runs."""
from __future__ import annotations

import io
import json
import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import session_review_evidence as evidence
import verify_session_review as verifier
import session_review_checks as checks

REPO = "owner/repo"
HEAD = "a" * 40
BASE = "b" * 40
MATERIAL = "c" * 40


def junit(name="Case A", classname="real-tests") -> bytes:
    return (f'<testsuites><testsuite tests="1" failures="0" errors="0">'
            f'<testcase name="{name}" classname="{classname}"/></testsuite></testsuites>').encode()


def certificate():
    return {"schema_version": 2, "status": "ready", "subject": {"repository": REPO, "pull_request_number": 10},
            "identity": {"base_sha": BASE, "material_head_sha": MATERIAL}}


def archive(mapping):
    f = io.BytesIO()
    with zipfile.ZipFile(f, "w") as z:
        for k, v in mapping.items():
            z.writestr(k, v)
    return f.getvalue()


def test_junit_passed_ids_are_exact_and_unique():
    assert evidence.passed_cases(junit()) == {"real-tests::Case A"}
    for bad in (
        b'<!DOCTYPE x><testsuites><testcase name="a" classname="b"/></testsuites>',
        b'<testsuites><testcase name="a" classname="b"><failure/></testcase></testsuites>',
        b'<testsuites><testcase name="a" classname="b"><skipped/></testcase></testsuites>',
        b'<testsuites><testcase name="a" classname="b"/><testcase name="a" classname="b"/></testsuites>',
        b'<testsuites/>',
    ):
        with pytest.raises((ValueError, Exception)):
            evidence.passed_cases(bad)


def test_generated_evidence_is_exact_sha_and_not_a_lookalike(tmp_path):
    j = tmp_path / "junit.xml"
    j.write_bytes(junit())
    cert = tmp_path / "handoff-ready.json"
    cert.write_text(json.dumps(certificate()))
    out = tmp_path / "out"
    evidence.write_evidence(j, cert, out, REPO, 10, BASE, HEAD)
    doc = json.loads((out / "session-review-evidence.json").read_text())
    assert doc["head_sha"] == HEAD and doc["material_head_sha"] == MATERIAL
    assert doc["passed_cases"] == 1
    facts, cases, _ = evidence.consume_zip(archive({x.name: x.read_bytes() for x in out.iterdir()}))
    assert facts == doc and cases == {"real-tests::Case A"}
    with pytest.raises(ValueError, match="bound"):
        evidence.write_evidence(j, cert, out, REPO, 99, BASE, HEAD)


def test_sharded_or_malicious_zip_is_never_accepted():
    payload = {"junit.xml": junit(), "handoff-ready.json": json.dumps(certificate()),
               "session-review-evidence.json": json.dumps({"junit_sha256": "0" * 64})}
    with pytest.raises(ValueError, match="mismatch"):
        evidence.consume_zip(archive(payload))
    with pytest.raises(ValueError, match="missing, foreign"):
        evidence.consume_zip(archive({**payload, "../escape": "bad"}))
    with pytest.raises(ValueError, match="missing, foreign"):
        evidence.consume_zip(archive({"junit.xml": junit()}))


def workflow_run(id=10, number=10, *, run_head=HEAD, current_pr_head=HEAD,
                 base=BASE, branch="feature/762-review", source_repo=REPO,
                 source_id=123, conclusion="success"):
    """GitHub run HEAD is immutable; nested PR HEAD can move after the run."""
    return {
        "id": id, "name": "Repository CI", "path": evidence.CI_WORKFLOWS["Repository CI"],
        "head_sha": run_head, "head_branch": branch,
        "head_repository": {"id": source_id, "full_name": source_repo},
        "event": "pull_request", "status": "completed", "conclusion": conclusion,
        "pull_requests": [{
            "number": number,
            "url": f"https://api.github.com/repos/{REPO}/pulls/{number}",
            "head": {"sha": current_pr_head, "ref": branch, "repo": {"id": source_id}},
            "base": {"sha": base, "ref": "develop", "repo": {"id": source_id}},
        }],
    }


def test_successful_ci_must_be_newest_and_use_canonical_workflow_path():
    ok = workflow_run()
    with patch.object(evidence, "api", return_value={"total_count": 1, "workflow_runs": [ok]}):
        assert evidence.prove_ci(REPO, HEAD, ("Repository CI",), 10, BASE)["Repository CI"]["id"] == 10
    newer_failure = {**ok, "id": 11, "conclusion": "failure"}
    with patch.object(evidence, "api", return_value={"total_count": 2, "workflow_runs": [ok, newer_failure]}):
        with pytest.raises(ValueError, match="latest technical workflow"):
            evidence.prove_ci(REPO, HEAD, ("Repository CI",), 10, BASE)
    with patch.object(evidence, "api", return_value={"total_count": 1, "workflow_runs": [{**ok, "path": "forged.yml"}]}):
        with pytest.raises(ValueError, match="missing"):
            evidence.prove_ci(REPO, HEAD, ("Repository CI",), 10, BASE)


def test_material_ci_remains_valid_after_result_only_child_updates_pr_head():
    """A-760003: real PR #760 run may report the newer PR HEAD in its association."""
    historical_material = "c4979487f60fea7419c2936972e03aa1d1df5552"
    published_child = "4b40ef67b2bf2dba87d85a7216b5ce695a735c28"
    base = "ab3083b3f268292c654e653b811a54612e123cc6"
    run = workflow_run(42873437297, 760, run_head=historical_material,
                       current_pr_head=published_child, base=base,
                       branch="docs/714-extrato-technical-closeout-20261104",
                       source_repo="crgasparoto-br/SolverFin", source_id=1270188301)
    run["pull_requests"][0]["url"] = "https://api.github.com/repos/crgasparoto-br/SolverFin/pulls/760"
    with patch.object(evidence, "api", return_value={"total_count": 1, "workflow_runs": [run]}):
        result = evidence.prove_ci("crgasparoto-br/SolverFin", historical_material,
                                   ("Repository CI",), 760, base)
        assert result["Repository CI"]["id"] == 42873437297


@pytest.mark.parametrize("mutator", [
    lambda row: row.update({"head_sha": MATERIAL}),
    lambda row: row.update({"event": "push"}),
    lambda row: row.update({"head_repository": {"id": 123, "full_name": "attacker/repo"}}),
    lambda row: row.update({"head_repository": {"id": 999, "full_name": REPO}}),
    lambda row: row.update({"head_branch": "foreign/branch"}),
    lambda row: row["pull_requests"][0].update({"number": 99}),
    lambda row: row["pull_requests"][0].update({"url": "https://api.github.com/repos/owner/repo/pulls/99"}),
    lambda row: row["pull_requests"][0]["base"].update({"sha": MATERIAL}),
    lambda row: row["pull_requests"][0]["base"].update({"ref": "unprotected"}),
    lambda row: row["pull_requests"][0]["head"].update({"ref": "foreign/branch"}),
    lambda row: row["pull_requests"][0]["head"]["repo"].update({"id": 999}),
    lambda row: row["pull_requests"][0]["base"]["repo"].update({"id": 999}),
    lambda row: row["pull_requests"][0]["head"].update({"repo": None}),
    lambda row: row["pull_requests"][0]["head"].update({"repo": ["malformed"]}),
    lambda row: row["pull_requests"][0]["head"].update({"repo": "malformed"}),
    lambda row: row["pull_requests"][0]["head"].update({"repo": {"id": True}}),
    lambda row: row["pull_requests"][0]["base"].update({"repo": None}),
    lambda row: row["pull_requests"][0]["base"].update({"repo": ["malformed"]}),
    lambda row: row["pull_requests"][0]["base"].update({"repo": "malformed"}),
    lambda row: row["pull_requests"][0]["base"].update({"repo": {"id": True}}),
    lambda row: row["pull_requests"][0]["base"].update({"ref": ["develop"]}),
    lambda row: row.update({"head_repository": None}),
    lambda row: row.update({"pull_requests": []}),
])
def test_foreign_ci_identity_cannot_pass_with_mutable_pr_head(mutator):
    run = workflow_run(current_pr_head=MATERIAL)
    mutator(run)
    with patch.object(evidence, "api", return_value={"total_count": 1, "workflow_runs": [run]}):
        with pytest.raises(ValueError, match="exact PR/base/HEAD"):
            evidence.prove_ci(REPO, HEAD, ("Repository CI",), 10, BASE)


def test_malformed_newer_exact_target_ci_cannot_hide_behind_older_green():
    old = workflow_run(id=10)
    new = workflow_run(id=11, conclusion="failure")
    new["pull_requests"][0]["head"]["repo"] = ["malformed"]
    with patch.object(evidence, "api", return_value={"total_count": 2, "workflow_runs": [old, new]}):
        with pytest.raises(ValueError, match="malformed technical workflow exact PR/base/HEAD association"):
            evidence.prove_ci(REPO, HEAD, ("Repository CI",), 10, BASE)


@pytest.mark.parametrize("history", [
    {"total_count": 2, "workflow_runs": []},
    {"total_count": -1, "workflow_runs": []},
    {"total_count": "1", "workflow_runs": []},
    {"workflow_runs": []},
])
def test_partial_or_malformed_technical_ci_inventory_fails_closed(history):
    with patch.object(evidence, "api", return_value=history):
        with pytest.raises(ValueError, match="incomplete CI history"):
            evidence.prove_ci(REPO, HEAD, ("Repository CI",), 10, BASE)


def test_ci_from_same_pr_with_foreign_newer_run_does_not_shadow_actual_last_run():
    runs = [workflow_run(id=10, number=10), workflow_run(id=11, number=99, conclusion="failure")]
    with patch.object(evidence, "api", return_value={"total_count": 2, "workflow_runs": runs}):
        assert evidence.prove_ci(REPO, HEAD, ("Repository CI",), 10, BASE)["Repository CI"]["id"] == 10


def test_newer_failed_run_with_mutated_pr_head_revokes_older_green():
    runs = [workflow_run(id=10), workflow_run(id=11, current_pr_head=MATERIAL,
                                              conclusion="failure")]
    with patch.object(evidence, "api", return_value={"total_count": 2, "workflow_runs": runs}):
        with pytest.raises(ValueError, match="latest technical workflow"):
            evidence.prove_ci(REPO, HEAD, ("Repository CI",), 10, BASE)


def test_check_mutation_transport_does_not_allow_issue_or_branch_writes():
    for path in (f"/repos/{REPO}/issues/1", f"/repos/{REPO}/git/refs/heads/main", f"/repos/{REPO}/check-runs/0"):
        with pytest.raises(ValueError, match="unauthorized"):
            checks.write_api(path, "POST", {})
    with pytest.raises(ValueError, match="unauthorized"):
        checks.write_api(f"/repos/{REPO}/check-runs", "PATCH", {})


def test_begin_check_is_non_approved_and_publisher_checks_git_hub_app():
    captured = []

    def write(path, method, payload):
        captured.append((method, payload))
        return {"id": 12, "name": "Verify session review (exact SHA)",
                "head_sha": HEAD, "status": payload.get("status", "completed"),
                "conclusion": payload.get("conclusion")}

    with patch.object(checks, "write_api", side_effect=write):
        assert checks.begin_check(REPO, HEAD, 10, "1234") == 12
    assert captured[0][0] == "POST" and captured[0][1]["status"] == "in_progress"
    assert "conclusion" not in captured[0][1]
    with patch.object(checks.collector, "api", return_value={"id": 12, "head_sha": HEAD,
          "name": "Verify session review (exact SHA)", "app": {"id": 999}}), \
         patch.object(checks, "write_api") as writer:
        with pytest.raises(ValueError, match="not published by GitHub Actions"):
            checks.finish_check(REPO, HEAD, 12, "1234", {}, True, "ok")
        writer.assert_not_called()


def test_shared_head_can_never_create_pr_specific_success():
    prs = [{"state": "open", "number": 10, "head": {"sha": HEAD}},
           {"state": "open", "number": 11, "head": {"sha": HEAD}}]
    with patch.object(verifier, "paged", return_value=prs):
        with pytest.raises(ValueError, match="more than one open PR"):
            verifier.same_head_not_shared(REPO, 10, HEAD)


def test_changed_or_deleted_review_revokes_even_after_previous_check(tmp_path):
    event = {"action": "deleted", "comment": {"id": 52,
             "body": verifier.PREFIX + "{}", "user": {"id": 42, "login": "owner", "type": "User"}}}
    path = tmp_path / "event.json"
    path.write_text(json.dumps(event))
    policy = {"operators": [{"id": 42, "login": "owner"}]}
    with patch.dict(verifier.os.environ, {"GITHUB_EVENT_PATH": str(path)}):
        assert verifier.event_watermark(policy) == 53
    event["action"] = "edited"
    event["comment"]["body"] = "removed marker"
    event["changes"] = {"body": {"from": verifier.PREFIX + "{}"}}
    path.write_text(json.dumps(event))
    with patch.dict(verifier.os.environ, {"GITHUB_EVENT_PATH": str(path)}):
        assert verifier.event_watermark(policy) == 53


def test_ambiguous_issue_keeps_target_for_failure_check():
    pr = {"number": 10, "state": "open", "base": {"ref": "develop"},
          "body": "Refs #9\nRefs #8"}
    with patch.object(verifier.collector, "api", return_value=pr):
        assert verifier.targets(REPO, {"repository": {"full_name": REPO},
                                  "pull_request": {"number": 10}}) == [(10, 0)]


def test_workflow_never_checkout_candidate_under_writable_token():
    root = Path(__file__).resolve().parents[1]
    trusted = (root / ".github/workflows/session-review.yml").read_text()
    evidence_workflow = (root / ".github/workflows/session-review-evidence.yml").read_text()
    assert "checks: write" in trusted and "contents: write" not in trusted
    assert "github.workflow_sha" in trusted and "pull_request_target:" in trusted
    assert "cancel-in-progress: false" in trusted and "queue: max" in trusted
    assert "github.event.pull_request.head.sha" not in trusted
    assert "pull_request:" in evidence_workflow and "checks: write" not in evidence_workflow
    assert "persist-credentials: false" in evidence_workflow
    collection, binder = evidence_workflow.split("\n  evidence:", 1)
    assert "GH_TOKEN:" not in collection and "GITHUB_TOKEN:" not in collection
    assert "github.event.pull_request.head.sha" in collection
    assert "needs: collect" in binder and "path: candidate" not in binder
    assert "working-directory: candidate" not in binder and "npm " not in binder
    assert "trusted/scripts/session_review_evidence.py" in binder
    assert "skip-decompress: true" in binder and "digest-mismatch: error" in binder
    assert "--trusted-routing" in binder and "--junit-archive-dir" in binder
    assert "GH_TOKEN:" in binder
    assert "candidate/.audit/" not in binder
    assert "session-review-junit-${{ github.run_id }}-${{ github.run_attempt }}-${{ github.event.pull_request.head.sha }}" in collection
    assert "session-review-junit-${{ github.run_id }}-${{ github.run_attempt }}-${{ github.event.pull_request.head.sha }}" in binder


def test_disabled_or_missing_policy_can_only_publish_failure():
    pr = {"number": 10, "state": "open",
          "head": {"sha": HEAD, "ref": "feature/762-review", "repo": {"id": 123, "full_name": REPO}},
          "base": {"sha": BASE, "ref": "develop", "repo": {"id": 123, "full_name": REPO}}}
    issued = []

    def finish(*args):
        issued.append(args)

    with patch.object(verifier.collector, "api", return_value=pr), \
         patch.object(verifier, "review_watermark", return_value=0), \
         patch.object(verifier, "begin_check", return_value=42), \
         patch.object(verifier, "live_identity", return_value={"head_sha": HEAD, "base_sha": BASE}), \
         patch.object(verifier.collector, "file_at", return_value=('{}', '0' * 64)), \
         patch.object(verifier, "same_head_not_shared"), \
         patch.object(verifier, "prepare", side_effect=ValueError("session-review policy is disabled")), \
         patch.object(verifier, "finish_check", side_effect=finish):
        assert verifier.evaluate(REPO, 10, 9, "12345") == 2
    assert len(issued) == 1 and issued[0][5] is False
    assert "policy is disabled" in issued[0][6]


def test_trusted_code_drift_fails_even_when_base_policy_claims_enabled(tmp_path):
    candidate = {"default_branch": "main"}
    default = {"commit": {"sha": "d" * 40}}
    real = verifier.TRUSTED_PATHS[0]
    root = tmp_path
    for path in verifier.TRUSTED_PATHS:
        f = root / path
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text("unchanged")
    with patch.object(verifier, "ROOT", root), \
         patch.object(verifier.collector, "api", side_effect=[candidate, default]), \
         patch.object(verifier.collector, "file_at", side_effect=[
             ("changed", "0" * 64), ("unchanged", "1" * 64)]):
        with pytest.raises(ValueError, match="trusted runner, default"):
            verifier.trusted_policy_and_code(REPO, BASE)


def test_authentic_head_workflow_cannot_be_altered_by_candidate():
    identity = {"base_sha": BASE, "head_sha": HEAD, "policy_sha256": "x" * 64, "issue": 9}
    with patch.object(verifier, "trusted_policy_and_code", return_value=({}, b"policy")), \
         patch.object(verifier, "digest", return_value="x" * 64), \
         patch.object(verifier.collector, "file_at", return_value=("altered", "0" * 64)):
        with pytest.raises(ValueError, match="candidate modified trusted evidence workflow"):
            verifier.prepare(REPO, 10, 9, identity)


def test_official_contract_not_satisfied_by_ci_or_fake_marker():
    from session_review import verify_review
    packet = {"identity": {"repository": REPO}, "requirements": [], "certified_at": "2026-11-05T00:00:00+00:00"}
    bad_comment = {"id": 12, "body": "APPROVED", "user": {"id": 42, "login": "owner"},
                   "created_at": "2026-11-05T00:01:00+00:00", "updated_at": "2026-11-05T00:01:00+00:00"}
    policy = {"mode": "disabled"}
    with pytest.raises(ValueError, match="unexpected policy fields|session-review policy is disabled"):
        verify_review(bad_comment, packet, policy, {}, set())


@pytest.mark.parametrize("modified_ref", [MATERIAL, HEAD])
def test_technical_ci_workflow_must_match_protected_base(modified_ref):
    original = "name: Repository CI\non: pull_request\n"
    malicious = "name: Repository CI\non: pull_request\njobs: fake-green\n"

    def authenticated_file(_repo, path, sha):
        assert path == evidence.CI_WORKFLOWS["Repository CI"]
        value = malicious if sha == modified_ref else original
        return value, evidence.digest(value.encode())

    with patch.object(evidence, "file_at", side_effect=authenticated_file):
        with pytest.raises(ValueError, match="technical CI workflow differs from protected base"):
            evidence.authenticate_ci_workflows(REPO, BASE, MATERIAL, HEAD, ("Repository CI",))

    with patch.object(evidence, "file_at", side_effect=lambda _repo, path, sha:
                      (original, evidence.digest(original.encode()))):
        evidence.authenticate_ci_workflows(REPO, BASE, MATERIAL, HEAD, ("Repository CI",))


def test_technical_ci_tampering_blocks_before_green_status_is_considered():
    trusted = "name: Repository CI\n"
    altered = "name: Repository CI\njobs: pretend-success\n"
    with patch.object(evidence, "file_at", side_effect=[
            (trusted, evidence.digest(trusted.encode())),
            (altered, evidence.digest(altered.encode()))]), \
         patch.object(evidence, "prove_ci") as status:
        with pytest.raises(ValueError, match="differs from protected base"):
            evidence.collect_verified(REPO, 10, BASE, HEAD, MATERIAL, "0" * 64)
        status.assert_not_called()


def test_history_failure_blocks_old_green_check_before_mutable_read():
    calls = []

    def start(*args):
        calls.append("begin")
        return 42

    def fail(*args):
        calls.append("history")
        raise ValueError("history truncated")

    def finish(*args):
        calls.append(("finish", args[5], args[6]))

    with patch.object(verifier.collector, "api", return_value={"head": {"sha": HEAD}}), \
         patch.object(verifier, "begin_check", side_effect=start), \
         patch.object(verifier, "review_watermark", side_effect=fail), \
         patch.object(verifier, "finish_check", side_effect=finish):
        assert verifier.evaluate(REPO, 10, 9, "1234") == 2
    assert calls[:2] == ["begin", "history"]
    assert calls[2][0] == "finish" and calls[2][1] is False
    assert "history truncated" in calls[2][2]


def test_delivery_workspace_supports_both_protected_bases():
    workflow = (Path(__file__).resolve().parents[1]
                / ".github/workflows/delivery-audit-workspace.yml").read_text()
    assert "branches: [develop, main]" in workflow
    assert 'case "$AUDIT_BASE_REF" in' in workflow
    assert "develop|main) ;;" in workflow
    assert 'test "$AUDIT_BASE_REF" = "develop"' not in workflow
    assert "persist-credentials: false" in workflow


def test_junit_aggregate_counts_fail_closed_without_workflow_preflight():
    good = b'<testsuites tests="1"><testsuite tests="1" failures="0" errors="0" skipped="0"><testcase classname="real-tests" name="case"/></testsuite></testsuites>'
    assert evidence.passed_cases(good) == {"real-tests::case"}
    for bad in (b'failures="1"', b'errors="1"', b'skipped="1"', b'tests="0"', b'tests="2"', b'tests="not-an-int"'):
        key = bad.split(b"=", 1)[0]
        initial = b'tests="1"' if key == b"tests" else key + b'="0"'
        with pytest.raises(ValueError, match="JUnit"):
            evidence.passed_cases(good.replace(initial, bad, 1))
    with pytest.raises(ValueError, match="JUnit"):
        evidence.passed_cases(good.replace(b'<testsuites tests="1">', b'<testsuites tests="0">'))

@pytest.mark.parametrize("mode, expected", [
    ("legacy-with-merge", "success"),
    ("github-linear", "success"),
    ("github-with-merge", "success"),
    ("github-with-foreign-merge", "failure"),
    ("malformed-legacy", "failure"),
])
def test_complete_review_route_selects_provenance_without_bypassing_trust(mode, expected):
    """A-76312: run prepare -> select review -> verify -> final Check Run.

    Optional GitHub provenance allows protected-base merges but rejects any
    foreign merge parent. Legacy real session URLs remain independent of it.
    """
    from test_session_review import fixtures, policy, recovered_fixture

    if mode.startswith("github"):
        packet, report, comment, files, passed, selected_policy = recovered_fixture()
        report["sessions"]["implementation"]["github"]["commits"] = ["f" * 40, HEAD]
    else:
        packet, report, comment, files, passed = fixtures()
        selected_policy = policy()
        selected_policy["implementation_provenance"] = {
            "mode": "enabled", "type": verifier.facts.PROVENANCE_TYPE}
        if mode == "malformed-legacy":
            report["sessions"]["implementation"] = None

    raw_policy = b"trusted-policy-bytes"
    identity = {**packet["identity"], "policy_sha256": verifier.digest(raw_policy)}
    report["identity"] = identity
    comment.update({
        "body": verifier.PREFIX + json.dumps(report),
        "url": f"https://api.github.com/repos/{REPO}/issues/comments/20",
        "issue_url": f"https://api.github.com/repos/{REPO}/issues/10",
    })
    native = {
        "identity": identity, "requirements": packet["requirements"], "files": files,
        "handoff": {"material_head_sha": MATERIAL, "certificate_sha256": "0" * 64},
        "merge_preview": {"sha": identity["merge_preview_sha"]},
    }
    metadata = {
        "artifact_id": packet.get("artifact_id", 42), "artifact_digest": packet["artifact_digest"],
        "technical_check_ids": packet["technical_check_ids"],
        "certified_at": packet["certified_at"],
    }
    workflow = (verifier.ROOT / evidence.WORKFLOW).read_text(encoding="utf-8")
    published = []
    git_reads = []

    def file_at(_repo, path, _sha):
        if path == verifier.POLICY_PATH:
            return raw_policy.decode(), "0" * 64
        if path == evidence.WORKFLOW:
            return workflow, "1" * 64
        if path == ".audit/entregar-issue/handoff-ready.json":
            return "{}", "0" * 64
        raise AssertionError("unexpected source: " + path)

    def page(_repo, path, **_kwargs):
        if path == "issues/10/comments":
            return [comment]
        if path == "pulls/10/commits":
            git_reads.append(path)
            return [{"sha": "f" * 40}, {"sha": HEAD}]
        raise AssertionError("unexpected inventory: " + path)

    def api(path):
        if path == f"/repos/{REPO}/issues/comments/20":
            return comment
        if "/git/commits/" in path:
            git_reads.append(path)
            sha = path.rsplit("/", 1)[-1]
            parents = [BASE] if sha == "f" * 40 else ["f" * 40]
            if mode in {"github-with-merge", "github-with-foreign-merge"} and sha == HEAD:
                parents.append("e" * 40)
            return {"sha": sha, "parents": [{"sha": p} for p in parents]}
        if path == f"/repos/{REPO}/compare/{'e' * 40}...{BASE}":
            ancestor = "e" * 40 if mode == "github-with-merge" else "d" * 40
            return {"status": "ahead", "ahead_by": 4, "behind_by": 0,
                    "base_commit": {"sha": "e" * 40},
                    "merge_base_commit": {"sha": ancestor}}
        return {"number": 10, "state": "open",
          "head": {"sha": HEAD, "ref": "feature/762-review", "repo": {"id": 123, "full_name": REPO}},
          "base": {"sha": BASE, "ref": "develop", "repo": {"id": 123, "full_name": REPO}}}

    with patch.object(verifier, "begin_check", return_value=88), \
         patch.object(verifier, "finish_check", side_effect=lambda *args: published.append(args)), \
         patch.object(verifier, "review_watermark", return_value=0), \
         patch.object(verifier, "event_watermark", return_value=0), \
         patch.object(verifier, "same_head_not_shared"), \
         patch.object(verifier, "live_identity", return_value=identity), \
         patch.object(verifier, "trusted_policy_and_code", return_value=(selected_policy, raw_policy)), \
         patch.object(verifier, "authenticate_operator"), \
         patch.object(verifier, "reconcile"), \
         patch.object(verifier, "native_material", return_value=MATERIAL), \
         patch.object(verifier, "paged", side_effect=page), \
         patch.object(verifier.collector, "file_at", side_effect=file_at), \
         patch.object(verifier.collector, "collect", return_value=native), \
         patch.object(verifier.collector, "api", side_effect=api), \
         patch.object(verifier.evidence, "collect_verified", return_value=(metadata, passed)):
        exit_code = verifier.evaluate(REPO, 10, 9, "12345")

    assert exit_code == (0 if expected == "success" else 2)
    assert len(published) == 1 and published[0][5] is (expected == "success")
    assert (len(git_reads) == 0) if mode.startswith("legacy") or mode == "malformed-legacy" else len(git_reads) > 0
    if mode in {"github-linear", "github-with-merge"}:
        assert git_reads.count("pulls/10/commits") == 2  # initial + final recheck


PR760_MERGE_GRAPH = [
    ("33b5d39ad6cbe499d68f2ace96e30aca56414739", ["534c492fc2d852ea1b3153eac346c8c0d4a8f29b"]),
    ("393834e82e00db27f025a5a0bdbde7bea9543e7e", ["33b5d39ad6cbe499d68f2ace96e30aca56414739"]),
    ("bfbdb05e00737cb5231a063ee933af5d26850a24", ["393834e82e00db27f025a5a0bdbde7bea9543e7e"]),
    ("0ac3b8bdd509115d3a9a29f118c72a035468cb0e", ["bfbdb05e00737cb5231a063ee933af5d26850a24"]),
    ("634306850db7c6c3012a6a13bcface73963c71be", ["0ac3b8bdd509115d3a9a29f118c72a035468cb0e"]),
    ("a947ada15acfb781408782ad48654f5b423d3549", ["634306850db7c6c3012a6a13bcface73963c71be"]),
    ("f223cf38ee334a5f48e857b2b740f9567e345ae4", ["a947ada15acfb781408782ad48654f5b423d3549"]),
    ("671df33441d9a8b842684cce1d9e9ed949239857", ["f223cf38ee334a5f48e857b2b740f9567e345ae4"]),
    ("7e40a6009b8e6019e99439f3e7593e35b62622c1", ["671df33441d9a8b842684cce1d9e9ed949239857"]),
    ("1e62d332edcfbfb217be6133500df6f85eb4cf31", ["7e40a6009b8e6019e99439f3e7593e35b62622c1"]),
    ("5612b7721cc90436e32775e2779fe1fb64dc728f", ["1e62d332edcfbfb217be6133500df6f85eb4cf31", "ba6af8e1a1231788740a512c24623fed25062829"]),
    ("a0a4cfb953dc28407fbaf1ba3e832aa6d2294768", ["5612b7721cc90436e32775e2779fe1fb64dc728f"]),
    ("c4979487f60fea7419c2936972e03aa1d1df5552", ["a0a4cfb953dc28407fbaf1ba3e832aa6d2294768", "ab3083b3f268292c654e653b811a54612e123cc6"]),
    ("4b40ef67b2bf2dba87d85a7216b5ce695a735c28", ["c4979487f60fea7419c2936972e03aa1d1df5552"]),
]


def _prove_pr760_dag(*, corrupt=None, bad_compare=None):
    """Recorded GitHub PR #760 commits; checked ancestor comparisons are authenticated."""
    from session_review_github import authenticated_implementation_provenance

    repo = "crgasparoto-br/SolverFin"
    base = "ab3083b3f268292c654e653b811a54612e123cc6"
    graph = [(sha, list(parents)) for sha, parents in PR760_MERGE_GRAPH]
    if corrupt:
        corrupt(graph)
    parents_by_sha = dict(graph)
    reads = []

    def api(path):
        reads.append(path)
        prefix = f"/repos/{repo}/git/commits/"
        if path.startswith(prefix):
            sha = path[len(prefix):]
            return {"sha": sha, "parents": [{"sha": p} for p in parents_by_sha[sha]]}
        prefix = f"/repos/{repo}/compare/"
        if path.startswith(prefix):
            anc, target = path[len(prefix):].split("...", 1)
            assert target == base
            assert anc in {graph[0][1][0], "ba6af8e1a1231788740a512c24623fed25062829", "d" * 40}
            merge_base = anc if anc != "d" * 40 else "f" * 40
            data = {"status": "ahead", "ahead_by": 216, "behind_by": 0,
                    "base_commit": {"sha": anc},
                    "merge_base_commit": {"sha": merge_base}}
            if bad_compare:
                bad_compare(data)
            return data
        raise AssertionError("unexpected GitHub endpoint: " + path)

    identity = {"repository": repo, "pull_request": 760, "issue": 714,
                "base_sha": base, "head_sha": graph[-1][0]}
    metadata = {"artifact_id": 100, "artifact_digest": "sha256:" + "1" * 64}
    result = authenticated_implementation_provenance(
        identity, metadata, lambda _repo, _endpoint: [{"sha": sha} for sha, _ in graph], api)
    return result, reads


def test_pr760_real_multi_merge_graph_uses_authenticated_protected_base_ancestors():
    result, reads = _prove_pr760_dag()
    assert result["issue"] == 714 and result["pull_request"] == 760
    assert result["commits"] == [row[0] for row in PR760_MERGE_GRAPH]
    assert len([path for path in reads if "/compare/" in path]) == 2


@pytest.mark.parametrize("field, wrong", [
    ("status", "diverged"),
    ("ahead_by", 0),
    ("behind_by", 3),
    ("base_commit", {"sha": "f" * 40}),
    ("merge_base_commit", {"sha": "f" * 40}),
])
def test_pr760_provenance_refuses_untrusted_ancestor_comparison(field, wrong):
    def corrupt_comparison(obj):
        obj[field] = wrong
    with pytest.raises(ValueError, match="protected-base ancestor"):
        _prove_pr760_dag(bad_compare=corrupt_comparison)


@pytest.mark.parametrize("mutation", [
    lambda g: g[4][1].__setitem__(0, "f" * 40),
    lambda g: g[10][1].__setitem__(1, "d" * 40),
    lambda g: g[12][1].append("d" * 40),
    lambda g: g[12][1].reverse(),
    lambda g: g[12][1].__setitem__(1, g[12][1][0]),
    lambda g: g.pop(6),
    lambda g: g.insert(5, g[5]),
])
def test_pr760_provenance_rejects_forged_parent_edges_and_noncontiguous_history(mutation):
    with pytest.raises((ValueError, AssertionError)):
        _prove_pr760_dag(corrupt=mutation)


def test_review_watermark_url_encodes_exact_check_name_and_preserves_rejection():
    """Real GitHub read must not send whitespace in the check_name query."""
    from urllib.parse import parse_qs, urlsplit

    prior = {"name": checks.CHECK_NAME, "head_sha": HEAD, "app": {"id": 15368},
             "output": {"text": json.dumps({"review_comment_id": 17, "minimum_comment_id": 19})}}
    with patch.object(checks, "paged", return_value=[prior]) as page:
        assert checks.review_watermark(REPO, HEAD) == 19
    path = page.call_args.args[1]
    assert " " not in path and "(" not in path and ")" not in path
    assert parse_qs(urlsplit("https://api.github.com/repos/" + REPO + "/" + path).query) == {
        "check_name": [checks.CHECK_NAME], "filter": ["all"]}
    assert page.call_args.kwargs == {"field": "check_runs"}

    with patch.object(checks, "paged", return_value=[{**prior, "head_sha": BASE}]):
        with pytest.raises(ValueError, match="foreign SHA"):
            checks.review_watermark(REPO, HEAD)
    with patch.object(checks, "paged", return_value=[{**prior, "output": {"text": "not-json"}}]):
        with pytest.raises(ValueError):
            checks.review_watermark(REPO, HEAD)


SCOPED_CERT_PATH = ".audit/entregar-issue/handoffs/issue-42/pr-99/handoff-ready.json"
SCOPED_CLOSURE_PATH = ".audit/entregar-issue/handoffs/issue-42/pr-99/requirement-closure.json"


class TestScopedEvidenceWriter(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.path = Path(work.name)
        self.junit = self.path / "junit.xml"
        self.junit.write_bytes(junit(name="scoped fixture", classname="local"))
        self.out = self.path / "evidence"
        self.certificate = {
            "schema_version": 2, "phase": "final", "status": "ready", "evidence_profile": "critical",
            "identity": {"base_sha": BASE, "head_sha": MATERIAL, "material_head_sha": MATERIAL},
            "subject": {"repository": REPO, "work_item_kind": "issue", "work_item_number": 42,
                        "issue_number": 42, "pull_request": 99, "pull_request_number": 99},
            "certificate_commit_policy": {
                "mode": "result-only-child", "allowed_paths": [SCOPED_CERT_PATH, SCOPED_CLOSURE_PATH],
            },
        }
        self.parts = SCOPED_CERT_PATH.split("/")
        self.tree_oids = [f"{n:040x}" for n in range(1, len(self.parts) + 1)]
        self.leaf_mode = "100644"
        self.tree_updates = {}
        self.commit = {"sha": HEAD, "parents": [{"sha": MATERIAL}], "tree": {"sha": self.tree_oids[0]}}
        self.compare = {"total_commits": 1, "files": [
            {"filename": SCOPED_CERT_PATH, "status": "added"}, {"filename": SCOPED_CLOSURE_PATH, "status": "added"},
        ]}
        git = patch("session_review_evidence.file_at", side_effect=self.file_at)
        api = patch("session_review_evidence.api", side_effect=self.api)
        self.addCleanup(git.stop)
        self.addCleanup(api.stop)
        self.reader = git.start()
        api.start()

    def file_at(self, repository, path, head):
        self.assertEqual((repository, path, head), (REPO, SCOPED_CERT_PATH, HEAD))
        raw = self.certificate_bytes()
        return raw.decode(), evidence.digest(raw)

    def api(self, endpoint):
        if endpoint == f"/repos/{REPO}/git/commits/{HEAD}":
            return self.commit
        if endpoint.startswith(f"/repos/{REPO}/git/trees/"):
            oid = endpoint.rsplit("/", 1)[1]
            level = self.tree_oids.index(oid)
            leaf = level == len(self.parts) - 1
            entry = {"path": self.parts[level], "type": "blob" if leaf else "tree",
                     "mode": self.leaf_mode if leaf else "040000",
                     "sha": evidence.git_sha(self.certificate_bytes()) if leaf else self.tree_oids[level + 1]}
            data = {"sha": oid, "truncated": False, "tree": [entry]}
            if level in self.tree_updates:
                self.tree_updates[level](data, entry)
            return data
        self.assertEqual(endpoint, f"/repos/{REPO}/compare/{MATERIAL}...{HEAD}")
        return self.compare

    def certificate_bytes(self):
        return json.dumps(self.certificate).encode()

    def collect(self):
        evidence.write_scoped_evidence_from_git(self.junit, self.out, REPO, 99, BASE, HEAD,
                                       issue=42, material=MATERIAL)

    def test_local_checkout_certificate_never_supplies_evidence_bytes(self):
        fake_worktree = self.path / "candidate"
        wrong = fake_worktree / SCOPED_CERT_PATH
        wrong.parent.mkdir(parents=True)
        wrong.write_bytes(b"not committed")
        old = fake_worktree / ".audit/entregar-issue/handoff-ready.json"
        old.write_bytes(b"unrelated old record")
        current = Path.cwd()
        try:
            os.chdir(fake_worktree)
            self.collect()
        finally:
            os.chdir(current)
        self.reader.assert_called_once_with(REPO, SCOPED_CERT_PATH, HEAD)
        self.assertEqual((self.out / "handoff-ready.json").read_bytes(), self.certificate_bytes())

    def test_absent_scoped_git_certificate_does_not_fall_back(self):
        self.reader.side_effect = ValueError("selected certificate missing")
        with self.assertRaisesRegex(ValueError, "selected certificate missing"):
            self.collect()
        self.reader.assert_called_once_with(REPO, SCOPED_CERT_PATH, HEAD)
        self.assertFalse(self.out.exists())

    def test_foreign_pr_and_wrong_git_digest_block(self):
        self.certificate["subject"]["pull_request_number"] = 809
        with self.assertRaisesRegex(ValueError, "exact issue/PR/base/material"):
            self.collect()
        self.certificate["subject"]["pull_request_number"] = 99
        self.reader.side_effect = None
        self.reader.return_value = (self.certificate_bytes().decode(), "0" * 64)
        with self.assertRaisesRegex(ValueError, "authenticated Git bytes"):
            self.collect()
        self.assertFalse(self.out.exists())

    def test_wrong_parent_and_incomplete_result_allowlist_block(self):
        self.commit["parents"] = [{"sha": BASE}]
        with self.assertRaisesRegex(ValueError, "not the direct material child"):
            self.collect()
        self.commit["parents"] = [{"sha": MATERIAL}]
        self.compare["files"].append({"filename": "unexpected.txt", "status": "added"})
        with self.assertRaisesRegex(ValueError, "differs from the exact Git child"):
            self.collect()
        self.assertFalse(self.out.exists())

    def test_legacy_writer_keeps_the_same_archive_contract(self):
        previous = self.path / "legacy.json"
        previous.write_bytes(self.certificate_bytes())
        legacy = self.path / "legacy"
        evidence.write_evidence(self.junit, previous, legacy, REPO, 99, BASE, HEAD)
        self.collect()
        for filename in ("junit.xml", "handoff-ready.json", "session-review-evidence.json"):
            self.assertEqual((legacy / filename).read_bytes(), (self.out / filename).read_bytes())

    def test_regular_executable_blob_is_an_allowed_git_file_mode(self):
        self.leaf_mode = "100755"
        self.collect()
        self.assertEqual((self.out / "handoff-ready.json").read_bytes(), self.certificate_bytes())

    def test_tree_mode_inventory_and_identity_fail_before_contents_read(self):
        leaf = len(self.parts) - 1
        for level, update, reason in (
            (leaf, lambda _d, e: e.update(mode="120000"), "regular file"),
            (leaf, lambda _d, e: e.update(type="commit", mode="160000"), "regular file"),
            (1, lambda _d, e: e.update(type="blob", mode="100644"), "ordinary tree"),
            (0, lambda d, _e: d.update(truncated=True), "identity or inventory"),
            (0, lambda d, _e: d.update(sha="d" * 40), "identity or inventory"),
            (leaf, lambda d, _e: d.update(tree=[]), "missing or ambiguous"),
            (leaf, lambda d, e: d["tree"].append(dict(e)), "missing or ambiguous"),
            (leaf, lambda _d, e: e.update(sha="not-an-oid"), "blob object ID"),
        ):
            with self.subTest(level=level, reason=reason):
                self.tree_updates = {level: update}
                with self.assertRaisesRegex(ValueError, reason):
                    self.collect()
                self.reader.assert_not_called()
                self.assertFalse(self.out.exists())

    def test_authenticated_contents_digest_must_also_match_exact_tree_blob_oid(self):
        leaf = len(self.parts) - 1
        self.tree_updates[leaf] = lambda _d, e: e.update(sha="d" * 40)
        with self.assertRaisesRegex(ValueError, "authenticated tree blob"):
            self.collect()
        self.reader.assert_called_once_with(REPO, SCOPED_CERT_PATH, HEAD)
        self.assertFalse(self.out.exists())
