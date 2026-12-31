# Stage-A trusted producers. Workflow assertions remain in the candidate PR until the protected source bootstrap is complete.
"""Adversarial controls for freshness and authenticated certificate provenance."""
import io
import json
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


def test_junit_aggregates_cannot_hide_invalid_failures_or_test_counts():
    good = b'<testsuites><testsuite tests="1" failures="0" errors="0" skipped="0"><testcase classname="suite" name="case"/></testsuite></testsuites>'
    assert evidence.passed_cases(good) == {"suite::case"}
    for attribute in (b'failures="1"', b'errors="1"', b'skipped="1"',
                      b'tests="0"', b'tests="2"', b'tests="bogus"'):
        key = attribute.split(b"=", 1)[0]
        good_value = b'tests="1"' if key == b"tests" else key + b'="0"'
        malformed = good.replace(good_value, attribute, 1)
        with pytest.raises(ValueError, match="JUnit"):
            evidence.passed_cases(malformed)
    # Also enforce totals on the outer testsuites element, not just the leaf.
    with pytest.raises(ValueError, match="JUnit"):
        evidence.passed_cases(good.replace(b'<testsuites>', b'<testsuites failures="1">'))


@pytest.mark.parametrize("element", ["failure", "error", "skipped", "wrapper"])
def test_namespaced_junit_fails_closed_in_parser_producer_and_consumer(tmp_path, element):
    """A-005: a namespaced failure must never become positive exact-SHA evidence."""
    raw = (
        '<testsuites><testsuite tests="1" failures="0" errors="0" skipped="0">'
        '<testcase classname="suite" name="case">'
        f'<ns:{element} xmlns:ns="urn:untrusted:junit"/>'
        '</testcase></testsuite></testsuites>'
    ).encode()
    with pytest.raises(ValueError, match="JUnit"):
        evidence.passed_cases(raw)

    assert_junit_rejected_across_boundaries(tmp_path, raw)


@pytest.mark.parametrize("xml", [
    '<testsuites><testcase classname="suite" name="case"/></testsuites>',
    '<testsuite tests="1"><properties><testcase classname="suite" name="case"/></properties></testsuite>',
    '<testsuite tests="1"><testcase classname="suite" name="case"><properties><failure/></properties></testcase></testsuite>',
    '<testsuite tests="1"><testcase classname="suite" name="case"><system-out><error/></system-out></testcase></testsuite>',
    '<testsuite tests="1"><testcase classname="suite" name="case"><properties><property name="x"><skipped/></property></properties></testcase></testsuite>',
    '<testsuite tests="1"><testcase classname="suite" name="case"><untrusted/></testcase></testsuite>',
])
def test_junit_hierarchy_fails_closed_in_parser_producer_and_zip_consumer(tmp_path, xml):
    """A-006: reject hidden failures, foreign wrappers, and orphan testcases."""
    raw = xml.encode()
    with pytest.raises(ValueError, match="JUnit"):
        evidence.passed_cases(raw)
    assert_junit_rejected_across_boundaries(tmp_path, raw)


def test_junit_hierarchy_allows_metadata_and_nested_suites():
    raw = (b'<testsuites><testsuite tests="2" failures="0">'
           b'<properties><property name="build" value="ok"/></properties>'
           b'<testcase classname="suite" name="first"><system-out>ok</system-out></testcase>'
           b'<testsuite tests="1"><testcase classname="suite" name="second"/></testsuite>'
           b'</testsuite></testsuites>')
    assert evidence.passed_cases(raw) == {"suite::first", "suite::second"}


def assert_junit_rejected_across_boundaries(tmp_path, raw):
    """Parser, producer and ZIP consumer must all reject the same bad XML."""
    with pytest.raises(ValueError, match="JUnit"):
        evidence.passed_cases(raw)
    certificate = tmp_path / "handoff-ready.json"
    certificate.write_text(json.dumps({
        "schema_version": 2, "status": "ready",
        "subject": {"repository": REPO, "pull_request_number": 10},
        "identity": {"base_sha": BASE, "material_head_sha": MATERIAL},
    }))
    junit = tmp_path / "junit.xml"
    junit.write_bytes(raw)
    with pytest.raises(ValueError, match="JUnit"):
        evidence.write_evidence(junit, certificate, tmp_path / "rejected", REPO, 10, BASE, HEAD)
    assert not (tmp_path / "rejected").exists()
    junit.write_bytes(b'<testsuites><testsuite tests="1"><testcase classname="suite" '
                      b'name="case"/></testsuite></testsuites>')
    accepted = tmp_path / "accepted"
    evidence.write_evidence(junit, certificate, accepted, REPO, 10, BASE, HEAD)
    facts = json.loads((accepted / "session-review-evidence.json").read_text())
    facts["junit_sha256"] = source.digest(raw)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("junit.xml", raw)
        archive.writestr("handoff-ready.json", certificate.read_bytes())
        archive.writestr("session-review-evidence.json", json.dumps(facts))
    with pytest.raises(ValueError, match="JUnit"):
        evidence.consume_zip(buffer.getvalue())


@pytest.mark.parametrize("level, attribute", [
    ("testsuites", 'disabled="1"'),
    ("testsuite", 'disabled="1"'),
    ("testsuite", 'disabled="2"'),
    ("testcase", 'disabled="1"'),
    ("testsuites", 'status="failed"'),
    ("testsuite", 'status="skipped"'),
    ("testcase", 'status="failed"'),
    ("testcase", 'status="skipped"'),
    ("testcase", 'status="error"'),
    ("testcase", 'status="notrun"'),
    ("testcase", 'status="ignored"'),
    ("testcase", 'status="unknown"'),
    ("testcase", 'status=""'),
    ("testcase", 'status="PASSED"'),
])
def test_junit_disabled_or_status_fails_closed_in_all_paths(tmp_path, level, attribute):
    """A-007: producer and archive verifier cannot upgrade failed tests."""
    attrs = {"testsuites": "", "testsuite": 'tests="1" failures="0" errors="0" skipped="0"',
             "testcase": 'classname="suite" name="case"'}
    attrs[level] += " " + attribute
    raw = (f'<testsuites {attrs["testsuites"]}><testsuite {attrs["testsuite"]}>'
           f'<testcase {attrs["testcase"]}/></testsuite></testsuites>').encode()
    assert_junit_rejected_across_boundaries(tmp_path, raw)


@pytest.mark.parametrize("status", [None, "passed", "success", "run"])
def test_junit_successful_statuses_and_zero_disabled_remain_valid(tmp_path, status):
    suffix = "" if status is None else f' status="{status}"'
    xml = (f'<testsuites tests="1" disabled="0" status="passed">'
           f'<testsuite tests="1" failures="0" errors="0" skipped="0" disabled="0" status="run">'
           f'<testcase classname="suite" name="case" disabled="0"{suffix}/>'
           f'</testsuite></testsuites>').encode()
    assert evidence.passed_cases(xml) == {"suite::case"}
    certificate = tmp_path / "handoff-ready.json"
    certificate.write_text(json.dumps({
        "schema_version": 2, "status": "ready",
        "subject": {"repository": REPO, "pull_request_number": 10},
        "identity": {"base_sha": BASE, "material_head_sha": MATERIAL},
    }))
    junit = tmp_path / "junit.xml"
    junit.write_bytes(xml)
    out = tmp_path / "positive"
    evidence.write_evidence(junit, certificate, out, REPO, 10, BASE, HEAD)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for item in ("junit.xml", "handoff-ready.json", "session-review-evidence.json"):
            archive.write(out / item, arcname=item)
    _, cases, _ = evidence.consume_zip(buf.getvalue())
    assert cases == {"suite::case"}

@pytest.mark.parametrize("encoding", ["utf-8", "utf-16"])
@pytest.mark.parametrize("declaration", [
    '<!DOCTYPE testsuites [<!ENTITY injected "forged-success">]>',
    '<!DOCTYPE testsuites SYSTEM "https://untrusted.invalid/dtd">',
    '<!DOCTYPE testsuites [<!ELEMENT testsuites ANY>]>',
])
def test_junit_dtd_rejected_in_parser_producer_and_zip_consumer(tmp_path, encoding, declaration):
    """A-008: event-based DTD detection is independent of XML byte encoding."""
    raw = (f'<?xml version="1.0" encoding="{encoding}"?>'
           f'{declaration}<testsuites><testsuite tests="1">'
           f'<testcase classname="suite" name="case"/></testsuite></testsuites>').encode(encoding)
    assert_junit_rejected_across_boundaries(tmp_path, raw)


@pytest.mark.parametrize("encoding", ["utf-8", "utf-16"])
def test_junit_valid_predefined_entities_remain_accepted(tmp_path, encoding):
    raw = (f'<?xml version="1.0" encoding="{encoding}"?>'
           '<testsuites><testsuite tests="1" failures="0" errors="0" skipped="0">'
           '<testcase classname="suite" name="valid&amp;safe"/>'
           '</testsuite></testsuites>').encode(encoding)
    assert evidence.passed_cases(raw) == {"suite::valid&safe"}
    certificate = tmp_path / "handoff-ready.json"
    certificate.write_text(json.dumps({
        "schema_version": 2, "status": "ready",
        "subject": {"repository": REPO, "pull_request_number": 10},
        "identity": {"base_sha": BASE, "material_head_sha": MATERIAL},
    }))
    junit = tmp_path / "junit.xml"
    junit.write_bytes(raw)
    out = tmp_path / f"valid-{encoding}"
    evidence.write_evidence(junit, certificate, out, REPO, 10, BASE, HEAD)
    archive = io.BytesIO()
    with zipfile.ZipFile(archive, "w") as z:
        for item in ("junit.xml", "handoff-ready.json", "session-review-evidence.json"):
            z.write(out / item, arcname=item)
    _, cases, _ = evidence.consume_zip(archive.getvalue())
    assert cases == {"suite::valid&safe"}


def test_trusted_github_api_allows_exact_sha_compare_but_never_traversal():
    """Trusted provenance must compare Git commits without weakening path safety."""
    from types import SimpleNamespace
    import prepare_session_review_packet as collector

    canonical = f"/repos/{REPO}/compare/{BASE}...{HEAD}"
    with patch.object(collector.subprocess, "run", return_value=SimpleNamespace(
            returncode=0, stdout=b"{}", stderr=b"")) as run:
        assert collector.api(canonical) == {}
        run.assert_called_once()
        assert run.call_args.args[0] == ["gh", "api", "--method", "GET", canonical]

    for unsafe in (
        f"/repos/{REPO}/../../compare/{BASE}...{HEAD}",
        f"/repos/{REPO}/compare/{BASE}...{HEAD}/../secrets",
        f"/repos/{REPO}/compare/{BASE}...{HEAD}/extra",
        f"/repos/{REPO}/compare/{BASE}...refs/heads/develop",
        f"/repos/{REPO}/compare/{BASE}..{HEAD}",
        f"/repos/../SolverFin/compare/{BASE}...{HEAD}",
        f"/repos/./SolverFin/compare/{BASE}...{HEAD}",
        f"/repos/crgasparoto-br/../compare/{BASE}...{HEAD}",
        f"/repos/crgasparoto-br/./compare/{BASE}...{HEAD}",
        f"/repos/crgasparoto..br/SolverFin/compare/{BASE}...{HEAD}",
        f"/repos/crgasparoto-br/SolverFin..backup/compare/{BASE}...{HEAD}",
        f"/repos/{REPO}/contents/../private",
    ):
        with patch.object(collector.subprocess, "run") as run:
            with pytest.raises(ValueError, match="unsafe GitHub endpoint"):
                collector.api(unsafe)
            run.assert_not_called()

def test_artifact_binder_accepts_one_exact_junit_member(tmp_path):
    from session_review_evidence_transport import read_uploaded_junit
    xml = b'<testsuite tests="1"><testcase classname="test" name="case"/></testsuite>'
    with zipfile.ZipFile(tmp_path / "artifact.zip", "w") as archive:
        archive.writestr("session-review-junit.xml", xml)
    assert read_uploaded_junit(tmp_path) == xml


@pytest.mark.parametrize("mutation", ["foreign", "duplicate", "traversal", "symlink", "extra-file", "oversized"])
def test_artifact_binder_rejects_unsafe_transport_before_binding(tmp_path, mutation):
    import stat
    from session_review_evidence_transport import bind_uploaded_junit
    xml = b'<testsuite tests="1"><testcase classname="test" name="case"/></testsuite>'
    incoming = tmp_path / "incoming"
    incoming.mkdir()
    with zipfile.ZipFile(incoming / "artifact.zip", "w", compression=zipfile.ZIP_DEFLATED) as archive:
        if mutation == "foreign":
            archive.writestr("other.xml", xml)
        elif mutation == "traversal":
            archive.writestr("../session-review-junit.xml", xml)
        elif mutation == "symlink":
            info = zipfile.ZipInfo("session-review-junit.xml")
            info.create_system = 3
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            archive.writestr(info, "foreign.xml")
        elif mutation == "oversized":
            archive.writestr("session-review-junit.xml", b"x" * evidence.MAX_XML)
        else:
            archive.writestr("session-review-junit.xml", xml)
            if mutation == "duplicate":
                with pytest.warns(UserWarning, match="Duplicate name"):
                    archive.writestr("session-review-junit.xml", xml)
    if mutation == "extra-file":
        (incoming / "additional").write_bytes(b"foreign")
    with patch("session_review_evidence_transport.write_routed_evidence") as binder:
        with pytest.raises(ValueError, match="JUnit transport|JUnit transfer"):
            bind_uploaded_junit(incoming, tmp_path / "out", REPO, 10, BASE, HEAD)
        binder.assert_not_called()
    assert not (tmp_path / "out").exists()


def test_policy_scoped_binder_never_falls_back_to_historical_certificate(tmp_path):
    import prepare_session_review_packet as collector
    from session_review_evidence_transport import write_routed_evidence
    from session_review_handoff_layout import HandoffLayout
    pr = {"state": "open", "number": 10, "body": "Refs #9",
          "base": {"sha": BASE, "ref": "develop", "repo": {"id": 123, "full_name": REPO}},
          "head": {"sha": HEAD, "ref": "fix/example", "repo": {"id": 123, "full_name": REPO}}}
    layout = HandoffLayout(9, 10, True)
    with patch.object(collector, "api", return_value=pr), \
         patch.object(collector, "layout_for_pr", return_value=layout), \
         patch("session_review_evidence_transport.authenticate_binding_source"), \
         patch.object(collector, "file_at") as legacy, \
         patch.object(evidence, "write_selected_evidence", side_effect=ValueError("scoped artifact absent")):
        with pytest.raises(ValueError, match="scoped artifact absent"):
            write_routed_evidence(tmp_path / "junit.xml", tmp_path / "out", REPO, 10, BASE, HEAD)
        legacy.assert_not_called()


def test_historical_binder_uses_only_authenticated_regular_git_bytes(tmp_path):
    import prepare_session_review_packet as collector
    from session_review_evidence_transport import write_routed_evidence
    from session_review_handoff_layout import HandoffLayout, LEGACY_CERT
    pr = {"state": "open", "number": 10, "body": "Refs #9",
          "base": {"sha": BASE, "ref": "develop", "repo": {"id": 123, "full_name": REPO}},
          "head": {"sha": HEAD, "ref": "fix/example", "repo": {"id": 123, "full_name": REPO}}}
    raw = json.dumps({"schema_version": 2, "status": "ready",
          "subject": {"repository": REPO, "pull_request_number": 10},
          "identity": {"base_sha": BASE, "material_head_sha": MATERIAL}}).encode()
    parts = LEGACY_CERT.split("/")
    tree_ids = [f"{i+1:040x}" for i in range(len(parts))]
    trees = {}
    for i, name in enumerate(parts):
        leaf = i == len(parts) - 1
        oid = tree_ids[i]
        trees[oid] = {"sha": oid, "truncated": False, "tree": [{
            "path": name, "type": "blob" if leaf else "tree",
            "mode": "100644" if leaf else "040000",
            "sha": collector.git_sha(raw) if leaf else tree_ids[i+1]}]}
    def read(endpoint):
        if "/pulls/" in endpoint:
            return pr
        if "/git/commits/" in endpoint:
            return {"sha": HEAD, "tree": {"sha": tree_ids[0]}}
        if "/git/trees/" in endpoint:
            return trees[endpoint.rsplit("/", 1)[-1]]
        raise AssertionError(endpoint)
    xml = tmp_path / "junit.xml"
    xml.write_text('<testsuite tests="1"><testcase classname="test" name="case"/></testsuite>')
    with patch.object(collector, "api", side_effect=read), \
         patch.object(collector, "layout_for_pr", return_value=HandoffLayout(9, 10, False)), \
         patch("session_review_evidence_transport.authenticate_binding_source"), \
         patch.object(collector, "file_at", return_value=(raw.decode(), collector.digest(raw))) as member:
        write_routed_evidence(xml, tmp_path / "out", REPO, 10, BASE, HEAD)
        assert (tmp_path / "out/handoff-ready.json").read_bytes() == raw
        member.assert_called_once_with(REPO, LEGACY_CERT, HEAD)
        trees[tree_ids[-1]]["tree"][0]["mode"] = "120000"
        with pytest.raises(ValueError, match="regular file"):
            write_routed_evidence(xml, tmp_path / "bad", REPO, 10, BASE, HEAD)
    assert not (tmp_path / "bad").exists()


def test_official_workflows_include_previously_uninvoked_producers_suite():
    root = Path(__file__).resolve().parents[1]
    for name in ("session-review-contract.yml", "session-review-evidence.yml"):
        source_text = (root / ".github/workflows" / name).read_text()
        # The file must be included in the actual invocation, not solely paths filter.
        command = next(line for line in source_text.splitlines() if "python -m pytest -q" in line)
        start = source_text.index(command)
        fragment = source_text[start:source_text.index("\n      - name:", start)]
        assert "tests/test_session_review_trusted_producers.py" in fragment

@pytest.mark.parametrize("drift", [None, BASE, HEAD, "e" * 40])
def test_binder_rejects_source_or_installation_drift(drift):
    import prepare_session_review_packet as collector
    import session_review_evidence_transport as transport
    path = "scripts/session_review_evidence_transport.py"
    def api(endpoint):
        if endpoint == f"/repos/{REPO}":
            return {"default_branch": "main"}
        if endpoint == f"/repos/{REPO}/branches/main":
            return {"commit": {"sha": "e" * 40}}
        raise AssertionError(endpoint)
    def file_at(repo, name, sha):
        raw = (transport.ROOT / name).read_bytes()
        if name == path and sha == drift:
            raw += b"\n"
        return raw.decode(), collector.digest(raw)
    with patch.object(collector, "api", side_effect=api), patch.object(collector, "file_at", side_effect=file_at):
        if drift:
            with pytest.raises(ValueError, match="binder source differs from protected base"):
                transport.authenticate_binding_source(REPO, BASE, HEAD)
        else:
            transport.authenticate_binding_source(REPO, BASE, HEAD)
