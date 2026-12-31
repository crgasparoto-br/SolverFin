"""Adversarial controls for freshness and authenticated certificate provenance."""
import io
import json
import re
import sys
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import session_review_certificate as source
import session_review_evidence as evidence

REPO = "owner/repo"
BASE, HEAD, MATERIAL = "b" * 40, "a" * 40, "c" * 40
DIGEST = "d" * 64


def zip_data(fact):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr(source.ATTESTATION_NAME, json.dumps(fact))
    return out.getvalue()


def successful_run(number=10):
    return {"id": 10, "name": source.RUN_NAME, "path": source.WORKFLOW,
            "head_sha": HEAD, "event": "pull_request",
            "status": "completed", "conclusion": "success",
            "pull_requests": [{"number": number}]}


def facts():
    return {"schema_version": 1, "repository": REPO, "pull_request": 10,
            "base_sha": BASE, "head_sha": HEAD,
            "material_head_sha": MATERIAL, "certificate_sha256": DIGEST,
            "run_id": 10}


def api(path, newer=None):
    if path == f"/repos/{REPO}":
        return {"default_branch": "main"}
    if path == f"/repos/{REPO}/branches/main":
        return {"commit": {"sha": "e" * 40}}
    if path.startswith(f"/repos/{REPO}/actions/runs?"):
        runs = [successful_run()]
        if newer:
            runs.append(newer)
        return {"total_count": len(runs), "workflow_runs": runs}
    if path.endswith("/actions/runs/10/jobs?per_page=100"):
        return {"total_count": 1, "jobs": [{"name": "provenance", "conclusion": "success"}]}
    if path.endswith("/actions/runs/10/artifacts?per_page=100"):
        return {"total_count": 1, "artifacts": [{
            "id": 33, "name": source.ARTIFACT_PREFIX + HEAD,
            "expired": False, "digest": "sha256:" + source.digest(zip_data(facts()))}]}
    raise AssertionError(path)


def trusted_file(repo, path, sha):
    assert path in source.TRUSTED_PATHS
    return "trusted", "a" * 64


def verify(**kw):
    return source.verify_attestation(
        REPO, 10, BASE, HEAD, MATERIAL, DIGEST,
        api=lambda path: api(path, **kw),
        file_at=trusted_file, download=lambda repo, aid: zip_data(facts()))


def test_provenance_positive_and_exact_identity():
    assert verify()["run_id"] == 10
    with patch.object(source, "parse_artifact", return_value={
            **facts(), "pull_request": 11}):
        with pytest.raises(ValueError, match="foreign"):
            verify()


@pytest.mark.parametrize("state", ["failure", "cancelled", "pending"])
def test_newer_failed_or_pending_producer_revokes_old_green(state):
    newer = {**successful_run(), "id": 11,
             "conclusion": state, "status": "completed" if state != "pending" else "in_progress"}
    with pytest.raises(ValueError, match="newest trusted certificate producer"):
        verify(newer=newer)


def test_modified_candidate_producer_fails_before_green_status():
    refs = []
    def file_at(repo, path, sha):
        refs.append(sha)
        return ("tampered" if sha == HEAD else "trusted", "a" * 64)
    with pytest.raises(ValueError, match="differs from protected base"):
        source.verify_attestation(
            REPO, 10, BASE, HEAD, MATERIAL, DIGEST,
            api=lambda path: api(path), file_at=file_at)
    assert HEAD in refs


@pytest.mark.parametrize("path", ["scripts/session_review.py", ".github/session-review-policy.json"])
@pytest.mark.parametrize("ref", [HEAD, "e" * 40])
def test_producer_rejects_drift_of_selection_authority_before_run_lookup(path, ref):
    reads = []
    def read(repo, name, sha):
        reads.append((name, sha))
        if name == path and sha == ref:
            return "tampered", "b" * 64
        return trusted_file(repo, name, sha)
    def protected_api(endpoint):
        assert "/actions/" not in endpoint, "authority drift must block before run lookup"
        return api(endpoint)
    with pytest.raises(ValueError, match="differs from protected base: " + re.escape(path)):
        source.verify_attestation(REPO, 10, BASE, HEAD, MATERIAL, DIGEST,
                                  api=protected_api, file_at=read)
    assert (path, BASE) in reads and (path, ref) in reads


def test_forged_artifact_digest_and_foreign_zip_path_rejected():
    wrong = zip_data({**facts(), "certificate_sha256": "0" * 64})
    with pytest.raises(ValueError, match="transport digest mismatch"):
        source.verify_attestation(
            REPO, 10, BASE, HEAD, MATERIAL, DIGEST, api=api,
            file_at=trusted_file, download=lambda _repo, _id: wrong)
    payload = io.BytesIO()
    with zipfile.ZipFile(payload, "w") as archive:
        archive.writestr(source.ATTESTATION_NAME, json.dumps(facts()))
        archive.writestr("../escape", "bad")
    with pytest.raises(ValueError, match="foreign or unsafe"):
        source.parse_artifact(payload.getvalue())


def test_evidence_latest_failed_or_running_never_reuses_older_green():
    old = {"id": 21, "name": evidence.RUN_NAME, "path": evidence.WORKFLOW,
           "head_sha": HEAD, "event": "pull_request", "status": "completed",
           "conclusion": "success", "pull_requests": [{"number": 10}]}
    for state, conclusion in (("completed", "failure"), ("in_progress", None)):
        new = {**old, "id": 22, "status": state, "conclusion": conclusion}
        with patch.object(evidence, "authenticate_ci_workflows"), \
             patch.object(evidence, "prove_ci", return_value={}), \
             patch.object(evidence, "api", return_value={
                 "total_count": 2, "workflow_runs": [old, new]}):
            with pytest.raises(ValueError, match="newest exact-SHA evidence workflow"):
                evidence.collect_verified(REPO, 10, BASE, HEAD, MATERIAL, DIGEST)


def test_workflow_is_read_only_and_uses_base_producer_and_pinned_skill():
    source_text = (Path(__file__).resolve().parents[1] / source.WORKFLOW).read_text()
    assert "checks: write" not in source_text
    assert "persist-credentials: false" in source_text
    assert "trusted/scripts/session_review_certificate.py" in source_text
    assert "candidate/scripts/session_review_certificate.py" not in source_text
    assert "62ee7ae7c0d3c58c63304cfbc83805b1a18e8a22" in source_text


def test_trusted_producer_runs_official_validator_or_fails_closed(tmp_path, monkeypatch):
    import prepare_session_review_packet as collector
    import session_review_packet_handoff as handoff
    from types import SimpleNamespace

    monkeypatch.chdir(tmp_path)
    path = Path("candidate/.audit/entregar-issue/handoff-ready.json")
    path.parent.mkdir(parents=True)
    path.write_text('{"schema_version":2}')
    proof = {"certificate_sha256": source.digest(path.read_bytes()),
             "material_head_sha": MATERIAL,
             "result_only_changed_paths": [".audit/entregar-issue/handoff-ready.json"],
             "certificate": {"scope": {"issue_changed_paths": ["scripts/foo.py"]}}}
    pr = {"number": 10, "state": "open",
          "base": {"sha": BASE, "ref": "develop", "repo": {"id": 123, "full_name": REPO}},
          "head": {"sha": HEAD, "ref": "feature/governance", "repo": {"id": 123, "full_name": REPO}}}
    with patch.object(collector, "api", return_value=pr), \
         patch.object(collector, "issue_reference", return_value=9), \
         patch.object(collector, "layout_for_pr", return_value=__import__("session_review_handoff_layout").HandoffLayout(9, 10, False)), \
         patch.object(handoff, "inspect_handoff", return_value=proof), \
         patch.object(source.subprocess, "run", return_value=SimpleNamespace(
             returncode=0, stdout="PASS", stderr="")) as runner:
        source.produce(REPO, 10, BASE, HEAD, 42, Path("skill"),
                       Path("out/session-review-handoff-attestation.json"))
    args = runner.call_args.args[0]
    assert "validate_handoff_certificate.py" in args[1]
    assert "--candidate-parent-sha" in args
    assert "--candidate-changed-path" in args
    attested = json.loads(Path("out/session-review-handoff-attestation.json").read_text())
    assert attested["run_id"] == 42 and attested["material_head_sha"] == MATERIAL

    with patch.object(collector, "api", return_value=pr), \
         patch.object(collector, "issue_reference", return_value=9), \
         patch.object(collector, "layout_for_pr", return_value=__import__("session_review_handoff_layout").HandoffLayout(9, 10, False)), \
         patch.object(handoff, "inspect_handoff", return_value=proof), \
         patch.object(source.subprocess, "run", return_value=SimpleNamespace(
             returncode=2, stdout="BLOCK: invalid certified closure", stderr="")):
        with pytest.raises(ValueError, match="official Skill certificate validation failed"):
            source.produce(REPO, 10, BASE, HEAD, 43, Path("skill"), Path("failed.json"))
    assert not Path("failed.json").exists()


def test_junit_builder_runs_governance_and_documentary_suites():
    source_text = (Path(__file__).resolve().parents[1] /
                   ".github/workflows/session-review-evidence.yml").read_text()
    assert "session-review-governance.xml" in source_text
    assert "session-review-visual.xml" in source_text
    assert 'python -m pytest -q' in source_text
    assert "tests/test_session_review_certificate.py" in source_text
    assert "checks: write" not in source_text


def test_code_growth_check_uses_official_pinned_tool_and_exact_pr_sha():
    workflow = (Path(__file__).resolve().parents[1] /
                ".github/workflows/session-review-contract.yml").read_text()
    assert "fetch-depth: 0" in workflow
    assert "entregar-issue/scripts/check_code_growth.py" in workflow
    assert '--base-sha "$BASE_SHA" --head-sha "$HEAD_SHA"' in workflow
    assert "62ee7ae7c0d3c58c63304cfbc83805b1a18e8a22" in workflow
    assert "session-review-code-growth-" in workflow

def test_scoped_producer_uses_pinned_skill_and_checks_all_git_bytes(tmp_path, monkeypatch):
    import hashlib
    import os
    import subprocess
    from session_review_handoff_layout import HandoffLayout
    skill = os.environ.get("SOLVERFIN_PREFLIGHT_SKILL_ROOT")
    assert skill, "pinned Skill checkout required for scoped producer test"
    monkeypatch.chdir(tmp_path)
    root = tmp_path / "candidate"
    root.mkdir()
    layout = HandoffLayout(9, 10, True)
    cert_path = root / layout.certificate
    cert_path.parent.mkdir(parents=True)
    closure = cert_path.parent / "requirement-closure.json"
    closure.write_text('{"schema_version":1,"obligations":[]}')
    sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
    cert = {"phase": "final", "subject": {"repository": REPO, "work_item_kind": "issue",
             "issue_number": 9, "work_item_number": 9, "pull_request": 10, "pull_request_number": 10},
            "certificate_commit_policy": {"allowed_paths": [layout.certificate,
                                                            layout.prefix + closure.name]},
            "artifacts": {"requirement_closure": {"name": closure.name, "sha256": sha(closure)}}}
    cert_path.write_text(json.dumps(cert))
    def git(*args):
        return subprocess.check_output(["git", "-C", str(root), "-c", "user.name=fixture",
            "-c", "user.email=fixture@example.invalid", *args], text=True).strip()
    git("init", "-q")
    git("add", ".")
    git("commit", "-qm", "synthetic scoped delivery")
    head = git("rev-parse", "HEAD")
    proof = {"certificate_sha256": sha(cert_path), "certificate": cert,
             "verified_paths": {layout.certificate: sha(cert_path), layout.prefix + closure.name: sha(closure)}}
    source.prove_scoped_checkout(Path(skill), layout, REPO, 10, head, proof)
    original = closure.read_bytes()
    closure.write_bytes(original + b" ")
    with pytest.raises(ValueError, match="differs from authenticated Git"):
        source.prove_scoped_checkout(Path(skill), layout, REPO, 10, head, proof)
    closure.unlink()
    other = tmp_path / "historical-closure.json"
    other.write_bytes(original)
    closure.symlink_to(other)
    with pytest.raises(ValueError, match="unsafe selected handoff"):
        source.prove_scoped_checkout(Path(skill), layout, REPO, 10, head, proof)

def test_scoped_producer_checks_namespace_before_reading_checkout(tmp_path, monkeypatch):
    import prepare_session_review_packet as collector
    import session_review_packet_handoff as handoff
    from session_review_handoff_layout import HandoffLayout
    monkeypatch.chdir(tmp_path)
    layout = HandoffLayout(9, 10, True)
    path = Path("candidate") / layout.certificate
    path.parent.mkdir(parents=True)
    path.symlink_to(tmp_path / "foreign-absent.json")
    pr = {"number": 10, "state": "open",
          "head": {"sha": HEAD, "ref": "fix/example", "repo": {"id": 123, "full_name": REPO}},
          "base": {"sha": BASE, "ref": "develop", "repo": {"id": 123, "full_name": REPO}}}
    with patch.object(collector, "api", return_value=pr), \
         patch.object(collector, "issue_reference", return_value=9), \
         patch.object(collector, "layout_for_pr", return_value=layout), \
         patch.object(handoff, "inspect_handoff", return_value={"certificate": {}}), \
         patch.object(source, "prove_scoped_checkout", side_effect=ValueError("scope guard rejected")) as guard:
        with pytest.raises(ValueError, match="scope guard rejected"):
            source.produce(REPO, 10, BASE, HEAD, 42, Path("skill"), Path("failed.json"))
    guard.assert_called_once()
    assert not Path("failed.json").exists()
