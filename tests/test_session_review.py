"""Discriminating controls for the explicit single-operator trust model."""
from __future__ import annotations

import copy
import importlib
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
gate = importlib.import_module("session_review")


def policy():
    return {"schema_version": 1, "mode": "enabled", "assurance": gate.ASSURANCE,
            "acknowledgement": gate.ACKNOWLEDGEMENT, "operators": [{"id": 123, "login": "owner"}]}


def fixtures():
    source = "def verify(value):\n    assert value == 'expected'\n"
    identity = {"repository": "owner/repo", "pull_request": 10, "issue": 9,
                "base_ref": "develop", "base_sha": "b" * 40, "head_sha": "a" * 40,
                "merge_preview_sha": "c" * 40, "issue_sha256": "d" * 64, "policy_sha256": "e" * 64}
    packet = {"identity": identity, "requirements": [{"candidate_key": "f" * 64}],
              "certified_at": "2026-10-26T10:00:00Z", "artifact_digest": "sha256:" + "a" * 64,
              "technical_check_ids": [11, 12, 13]}
    report = {"schema_version": 1, "identity": copy.deepcopy(identity), "assurance": gate.ASSURANCE,
              "acknowledgement": gate.ACKNOWLEDGEMENT,
              "sessions": {"implementation": "operator-supplied-implementation", "audit": "operator-supplied-review",
                           "separate_context_attested": True}, "conclusion": "approved", "blocking_findings": [],
              "limitations": [], "requirements": [{"candidate_key": "f" * 64,
              "analysis": "The required value is checked on the actual validation path, with discriminating negative evidence.",
              "sources": [{"path": "head/verify.py", "start_line": 1, "end_line": 2,
                           "sha256": gate.digest(source.rstrip('\n').encode())}],
              "controls": [{"kind": k, "test_case_id": "suite::" + k,
                            "rationale": "This real test exercises the required assertion and rejects the competing behavior."}
                           for k in ("positive", "negative", "regression")]}]}
    comment = {"id": 20, "user": {"id": 123, "login": "owner", "type": "User"},
               "created_at": "2026-10-26T11:00:00Z", "updated_at": "2026-10-26T11:00:00Z",
               "body": gate.PREFIX + json.dumps(report)}
    return packet, report, comment, {"head/verify.py": source}, {"suite::" + k for k in ("positive", "negative", "regression")}


def verify(change=None, *, selected_policy=None):
    packet, report, comment, files, tests = fixtures()
    if change:
        change(packet, report, comment, files, tests)
    comment["body"] = gate.PREFIX + json.dumps(report)
    return gate.verify_review(comment, packet, policy() if selected_policy is None else selected_policy, files, tests)


def test_single_account_can_submit_only_explicitly_limited_review():
    receipt = verify()
    assert receipt["assurance"] == gate.ASSURANCE
    assert receipt["third_party_identity_proven"] is False
    assert receipt["session_separation"] == "operator-declared"
    assert len(receipt["fingerprint"]) == 64
    assert receipt == verify()  # Stable input, stable fingerprint; no recursive audit.


@pytest.mark.parametrize("field,value", [
    ("mode", "disabled"), ("acknowledgement", "independent"), ("assurance", "third-party"),
    ("operators", []), ("schema_version", True), ("schema_version", 2),
])
def test_policy_cannot_silently_downgrade_existing_guarantee(field, value):
    selected = policy()
    selected[field] = value
    with pytest.raises(ValueError):
        verify(selected_policy=selected)


@pytest.mark.parametrize("field,value", [
    ("repository", "other/repo"), ("pull_request", 11), ("issue", 10), ("base_ref", "main"),
    ("base_sha", "f" * 40), ("head_sha", "f" * 40), ("merge_preview_sha", "f" * 40),
    ("issue_sha256", "f" * 64), ("policy_sha256", "f" * 64),
])
def test_stale_or_foreign_report_fails(field, value):
    with pytest.raises(ValueError, match="stale"):
        verify(lambda p, r, *_: r["identity"].update({field: value}))


@pytest.mark.parametrize("field,value", [("id", 999), ("login", "another"), ("type", "Bot")])
def test_operator_is_authenticated_by_account_id_and_login(field, value):
    with pytest.raises(ValueError, match="unauthorized"):
        verify(lambda p, r, c, *_: c["user"].update({field: value}))


@pytest.mark.parametrize("change", [
    lambda p, r, c, f, t: r.update(assurance="cryptographically-independent"),
    lambda p, r, c, f, t: r["sessions"].update(audit=r["sessions"]["implementation"]),
    lambda p, r, c, f, t: r["sessions"].update(separate_context_attested=False),
    lambda p, r, c, f, t: r.update(conclusion="rejected"),
    lambda p, r, c, f, t: r.update(blocking_findings=["unfixed"]),
    lambda p, r, c, f, t: r.update(limitations=["not executed"]),
    lambda p, r, c, f, t: r.update(requirements=[]),
    lambda p, r, c, f, t: r["requirements"][0].update(analysis="passed"),
    lambda p, r, c, f, t: r["requirements"][0].update(candidate_key="0" * 64),
    lambda p, r, c, f, t: r["requirements"][0]["sources"][0].update(sha256="0" * 64),
    lambda p, r, c, f, t: r["requirements"][0]["sources"][0].update(path="../secret"),
    lambda p, r, c, f, t: r["requirements"][0]["sources"][0].update(end_line=300),
    lambda p, r, c, f, t: r["requirements"][0]["controls"][1].update(test_case_id="suite::positive"),
    lambda p, r, c, f, t: r["requirements"][0]["controls"][1].update(rationale="yes"),
    lambda p, r, c, f, t: t.remove("suite::negative"),
    lambda p, r, c, f, t: c.update(updated_at="2026-10-26T12:00:00Z"),
    lambda p, r, c, f, t: p.update(certified_at="2026-10-26T12:00:00Z"),
])
def test_counterexamples_cannot_be_approved(change):
    with pytest.raises(ValueError):
        verify(change)


def test_no_fallback_after_rejection_edit_or_deletion():
    _, report, first, _, _ = fixtures()
    rejected = copy.deepcopy(first)
    rejected["id"] = 21
    report["conclusion"] = "rejected"
    rejected["body"] = gate.PREFIX + json.dumps(report)
    assert gate.latest_review([first, rejected], policy())["id"] == 21
    with pytest.raises(ValueError, match="deleted"):
        gate.latest_review([first], policy(), watermark=21)
    rejected["updated_at"] = "2026-10-26T12:00:00Z"
    with pytest.raises(ValueError, match="edited"):
        gate.latest_review([first, rejected], policy())


@pytest.mark.parametrize("text", ['{"a":1,"a":2}', '[]', 'null', '{"x":' + '"x"' * 60001 + '}'],
                         ids=["duplicate", "array", "null", "too-large"])
def test_ambiguous_or_oversized_json_rejected(text):
    with pytest.raises(ValueError):
        gate.strict_json(text)


def test_main_is_bound_to_same_exact_evidence_requirements():
    receipt = verify(lambda p, r, *_: (p["identity"].update(base_ref="main"), r["identity"].update(base_ref="main")))
    assert receipt["identity"]["base_ref"] == "main"


def recovered_fixture():
    """A GitHub history is factual provenance, never a fabricated ChatGPT session."""
    packet, report, comment, files, tests = fixtures()
    packet["artifact_id"] = 42
    source = {"type": gate.PROVENANCE_TYPE, "repository": packet["identity"]["repository"],
              "pull_request": packet["identity"]["pull_request"], "issue": packet["identity"]["issue"],
              "base_sha": packet["identity"]["base_sha"], "head_sha": packet["identity"]["head_sha"],
              "commits": ["b" * 40, packet["identity"]["head_sha"]],
              "handoff": {"artifact_id": 42, "digest": packet["artifact_digest"]}}
    packet["implementation_provenance"] = source
    report["sessions"]["implementation"] = {
        "type": gate.PROVENANCE_TYPE, "original_session_unavailable": True,
        "github": copy.deepcopy(source)}
    report["sessions"]["audit"] = "https://example.com/c/separate-review-operator-declared"
    active = policy()
    active["implementation_provenance"] = {"mode": "enabled", "type": gate.PROVENANCE_TYPE}
    return packet, report, comment, files, tests, active


def recovered_verify(change=None):
    packet, report, comment, files, tests, active = recovered_fixture()
    if change:
        change(packet, report, comment, files, tests, active)
    comment["body"] = gate.PREFIX + json.dumps(report)
    return gate.verify_review(comment, packet, active, files, tests)


def test_recovered_github_provenance_requires_real_separate_audit_and_preserves_controls():
    receipt = recovered_verify()
    assert receipt["implementation_provenance_type"] == gate.PROVENANCE_TYPE
    assert len(receipt["implementation_provenance_sha256"]) == 64
    assert receipt["session_separation"] == "operator-declared"
    assert receipt["third_party_identity_proven"] is False


@pytest.mark.parametrize("mutation", [
    "absent-policy", "disabled-policy", "wrong-policy-type",
    "missing-source", "original-not-unavailable", "wrong-type",
    "wrong-issue", "wrong-pr", "wrong-head", "wrong-base",
    "replaced-commit", "removed-commit", "reordered-commits",
    "wrong-handoff-digest", "wrong-handoff-id", "extra-field",
    "missing-audit", "github-audit", "same-context", "unauthorized-author",
])
def test_recovered_provenance_adversarial_mutations_block(mutation):
    def change(packet, report, comment, files, tests, active):
        declaration = report["sessions"]["implementation"]
        github = declaration["github"]
        if mutation == "absent-policy":
            del active["implementation_provenance"]
        elif mutation == "disabled-policy":
            active["implementation_provenance"]["mode"] = "disabled"
        elif mutation == "wrong-policy-type":
            active["implementation_provenance"]["type"] = "chatgpt-session"
        elif mutation == "missing-source":
            del packet["implementation_provenance"]
        elif mutation == "original-not-unavailable":
            declaration["original_session_unavailable"] = False
        elif mutation == "wrong-type":
            declaration["type"] = "chatgpt-session"
        elif mutation == "wrong-issue":
            github["issue"] += 1
        elif mutation == "wrong-pr":
            github["pull_request"] += 1
        elif mutation == "wrong-head":
            github["head_sha"] = "f" * 40
        elif mutation == "wrong-base":
            github["base_sha"] = "f" * 40
        elif mutation == "replaced-commit":
            github["commits"][0] = "f" * 40
        elif mutation == "removed-commit":
            github["commits"].pop()
        elif mutation == "reordered-commits":
            github["commits"].reverse()
        elif mutation == "wrong-handoff-digest":
            github["handoff"]["digest"] = "sha256:" + "0" * 64
        elif mutation == "wrong-handoff-id":
            github["handoff"]["artifact_id"] = 4
        elif mutation == "extra-field":
            declaration["claimed_original_chat_url"] = "https://example.com/c/fabricated"
        elif mutation == "missing-audit":
            report["sessions"]["audit"] = ""
        elif mutation == "github-audit":
            report["sessions"]["audit"] = "https://github.com/owner/repo/pull/10"
        elif mutation == "same-context":
            report["sessions"]["separate_context_attested"] = False
        elif mutation == "unauthorized-author":
            comment["user"]["id"] = 999

    with pytest.raises(ValueError):
        recovered_verify(change)


@pytest.mark.parametrize("value", [None, [], 123, {"mode": "enabled"},
                                     {"mode": "enabled", "type": gate.PROVENANCE_TYPE, "bypass": True}])
def test_malformed_opt_in_policy_is_not_accepted(value):
    selected = policy()
    selected["implementation_provenance"] = value
    with pytest.raises(ValueError):
        gate.validate_policy(selected)


def test_legacy_real_sessions_still_work_with_provenance_feature_enabled():
    active = policy()
    active["implementation_provenance"] = {"mode": "enabled", "type": gate.PROVENANCE_TYPE}
    assert verify(selected_policy=active)["identity"]["pull_request"] == 10


# Exact #727/#831 technical-review selection: synthetic GitHub facts only.
@pytest.fixture
def technical_review_facts(monkeypatch):
    import prepare_session_review_packet as collector

    root = Path(__file__).resolve().parents[1]
    repo = gate.TECHNICAL_REVIEW_TARGET["repository"]
    base, head, default, preview = ("a" * 40, "b" * 40, "c" * 40, "d" * 40)
    refs = {base: "1" * 40, head: "2" * 40, default: "3" * 40}
    origin = {"full_name": repo, "id": 123}
    pr = {"number": 831, "state": "open", "draft": True, "body": "Refs #727",
          "base": {"ref": "develop", "sha": base, "repo": dict(origin)},
          "head": {"ref": "fix/727", "sha": head, "repo": dict(origin)},
          "merge_commit_sha": preview}
    def branch(ref, sha):
        return {"name": ref, "protected": True, "commit": {"sha": sha},
                "protection": {"enabled": False, "required_status_checks": {"contexts": [], "checks": []}}}
    rules = [{"type": key} for key in ("deletion", "non_fast_forward", "pull_request")]
    rules.append({"type": "required_status_checks", "parameters": {
        "required_status_checks": [{"context": "Delivery V2 gate", "integration_id": 15368}]}})
    paths = [*root.glob("scripts/session_review*.py"), *root.glob("scripts/ci*"),
             *root.glob(".github/workflows/*.yml"), root / "scripts/verify_session_review.py",
             root / "scripts/prepare_session_review_packet.py", root / gate.POLICY_PATH,
             root / "docs/adr/0019-operator-attested-session-review.md"]
    entries = [{"path": str(p.relative_to(root)), "type": "blob", "mode": "100644",
                "sha": collector.git_sha(p.read_bytes())} for p in paths if p.is_file()]
    records = {"": {**origin, "default_branch": "main"}, "/pulls/831": pr,
               "/issues/727": {"number": 727, "state": "open", "body": "canonical issue"},
               "/branches/develop": branch("develop", base), "/branches/main": branch("main", default),
               "/rules/branches/develop": rules,
               f"/git/commits/{preview}": {"sha": preview, "tree": {"sha": "4" * 40},
                                           "parents": [{"sha": base}, {"sha": head}]}}
    for ref, tree in refs.items():
        records[f"/git/commits/{ref}"] = {"sha": ref, "tree": {"sha": tree}}
        records[f"/git/trees/{tree}?recursive=1"] = {"sha": tree, "truncated": False,
                                                    "tree": copy.deepcopy(entries)}
    associated = [copy.deepcopy(pr)]
    prefix = f"/repos/{repo}"
    monkeypatch.setattr(collector, "api", lambda path: copy.deepcopy(records[path[len(prefix):]]))
    monkeypatch.setattr(collector, "paged", lambda *_: copy.deepcopy(associated))
    file_overrides = {}
    def file_at(_repo, path, ref):
        data = file_overrides.get((path, ref), (root / path).read_text(encoding="utf-8"))
        return data, gate.digest(data.encode())
    monkeypatch.setattr(collector, "file_at", file_at)
    return collector, repo, base, head, default, records, associated, file_overrides


def test_technical_review_only_exact_target_and_no_self_authorization(technical_review_facts):
    c, repo, base, head, default, records, _, overrides = technical_review_facts
    route = c.technical_review_route(repo, 831, base, head)
    assert route["issue"] == 727 and route["base_ref"] == "develop"
    assert route["head_sha"] == head and route["base_sha"] == base
    assert "fingerprint" not in route and "certificate_sha256" not in route
    assert c.technical_review_route(repo, 828, base, head) is None
    assert c.technical_review_route(repo, 827, base, head) is None
    assert c.technical_review_route("foreign/repo", 831, base, head) is None
    # A candidate-only option cannot activate a new route from the old base.
    overrides[(gate.POLICY_PATH, base)] = json.dumps(policy())
    assert c.technical_review_route(repo, 831, base, head) is None


@pytest.mark.parametrize("attack", [
    "issue", "base-ref", "head-drift", "fork", "wrong-repo", "unprotected",
    "shared-head", "legacy-required", "classic-on", "missing-delivery", "wrong-integration",
    "preview-parents", "tree-truncated", "tree-foreign", "symlink", "candidate-workflow",
    "default-source", "candidate-policy", "malformed-policy", "duplicate-policy",
])
def test_scope_technical_review_attacks_fail_closed(technical_review_facts, attack):
    c, repo, base, head, default, r, shared, overrides = technical_review_facts
    pr = r["/pulls/831"]
    required = r["/rules/branches/develop"][-1]["parameters"]["required_status_checks"]
    tree = r["/git/trees/" + "2" * 40 + "?recursive=1"]
    workflow = ".github/workflows/session-review-certificate.yml"
    if attack == "issue": pr["body"] = "Refs #714"
    if attack == "base-ref": pr["base"]["ref"] = "main"
    if attack == "head-drift": pr["head"]["sha"] = "9" * 40
    if attack == "fork": pr["head"]["repo"]["id"] = 999
    if attack == "wrong-repo": pr["base"]["repo"]["full_name"] = "foreign/repo"
    if attack == "unprotected": r["/branches/develop"]["protected"] = False
    if attack == "shared-head": shared.append({**shared[0], "number": 829})
    if attack == "legacy-required": required.append({"context": gate.CHECK_NAME, "integration_id": 15368})
    if attack == "classic-on": r["/branches/develop"]["protection"]["enabled"] = True
    if attack == "missing-delivery": required.clear()
    if attack == "wrong-integration": required[0]["integration_id"] = 9
    if attack == "preview-parents": r["/git/commits/" + "d" * 40]["parents"].reverse()
    if attack == "tree-truncated": tree["truncated"] = True
    if attack == "tree-foreign": tree["sha"] = "0" * 40
    if attack == "symlink":
        next(row for row in tree["tree"] if row["path"] == workflow)["mode"] = "120000"
    if attack == "candidate-workflow":
        next(row for row in tree["tree"] if row["path"] == workflow)["sha"] = "9" * 40
    if attack == "default-source":
        other = r["/git/trees/" + "3" * 40 + "?recursive=1"]
        next(row for row in other["tree"] if row["path"] == "scripts/session_review.py")["sha"] = "9" * 40
    if attack == "candidate-policy": overrides[(gate.POLICY_PATH, head)] = json.dumps(policy())
    if attack == "malformed-policy":
        overrides[(gate.POLICY_PATH, base)] = json.dumps({**policy(), gate.TECHNICAL_REVIEW_OPTION: {
            **gate.TECHNICAL_REVIEW_TARGET, "issue": 718, "pull_request": 827, "authorization": "https://github.com/crgasparoto-br/SolverFin/pull/827#issuecomment-8307570082"}})
    if attack == "duplicate-policy":
        overrides[(gate.POLICY_PATH, base)] = '{"mode":"enabled","mode":"disabled"}'
    with pytest.raises(ValueError):
        c.technical_review_route(repo, 831, base, head)


def test_technical_review_rechecks_live_identity_before_return(technical_review_facts, monkeypatch):
    c, repo, base, head, _, records, _, _ = technical_review_facts
    original = c._technical_regular_files
    def drift(*args):
        result = original(*args)
        records["/pulls/831"]["body"] = "Refs #714"
        return result
    monkeypatch.setattr(c, "_technical_regular_files", drift)
    with pytest.raises(ValueError, match="PR, issue"):
        c.technical_review_route(repo, 831, base, head)


def test_technical_review_check_is_neutral_and_no_certificate(technical_review_facts, monkeypatch):
    import verify_session_review as verifier
    import session_review_checks as checks

    c, repo, base, head, _, _, _, _ = technical_review_facts
    monkeypatch.setattr(verifier, "begin_check", lambda *_: 12)
    monkeypatch.setattr(verifier, "review_watermark", lambda *_: 39)
    monkeypatch.setattr(verifier, "prepare", lambda *_: pytest.fail("legacy proof invoked"))
    current = {"id": 12, "head_sha": head, "name": gate.CHECK_NAME, "app": {"id": 15368}}
    original = c.api
    monkeypatch.setattr(c, "api", lambda path: current if path.endswith("/check-runs/12") else original(path))
    written = []
    def write_api(_path, method, payload):
        assert method == "PATCH"
        written.append(payload)
        return {**current, "conclusion": payload["conclusion"]}
    monkeypatch.setattr(checks, "write_api", write_api)
    assert verifier.evaluate(repo, 831, 727, "42") == 0
    assert len(written) == 1 and written[0]["conclusion"] == "neutral"
    assert written[0]["external_id"] == "not-applicable-no-approval"
    disposition = json.loads(written[0]["output"]["text"])
    assert disposition["status"] == "not-applicable" and disposition["review_approved"] is False
    assert disposition["minimum_comment_id"] == 39 and "fingerprint" not in disposition
    forged = {**disposition, "fingerprint": "a" * 64}
    with pytest.raises(ValueError, match="neutral disposition"):
        checks.finish_check(repo, head, 12, "42", forged, None, "forged")
    assert len(written) == 1


def test_technical_review_producers_cannot_publish_legacy_artifacts(technical_review_facts, tmp_path):
    import session_review_certificate as source
    import session_review_evidence_transport as transport

    _, repo, base, head, _, _, _, _ = technical_review_facts
    attestation, session = tmp_path / "attestation.json", tmp_path / "session-evidence"
    with pytest.raises(ValueError, match="no attestation produced"):
        source.produce(repo, 831, base, head, 42, tmp_path / "skill", attestation)
    with pytest.raises(ValueError, match="no session artifact produced"):
        transport.write_routed_evidence(tmp_path / "junit.xml", session, repo, 831, base, head)
    assert not attestation.exists() and not session.exists()


def test_technical_review_cli_outputs_only_route_not_approval(technical_review_facts, monkeypatch, capsys):
    c, repo, base, head, _, _, _, _ = technical_review_facts
    args = ["collector", "--repo", repo, "--route-only", "--pr", "831",
            "--base", base, "--head", head]
    monkeypatch.setattr(sys, "argv", args)
    assert c.main() == 0
    output = capsys.readouterr()
    assert output.out == "technical-review-327\n" and "NO approval or certificate" in output.err
    args[5] = "827"
    assert c.main() == 0 and capsys.readouterr().out == "legacy\n"


def test_technical_review_new_required_legacy_check_blocks_neutral_after_readback(
        technical_review_facts, monkeypatch):
    import session_review_checks as checks
    c, repo, base, head, _, records, _, _ = technical_review_facts
    route = c.technical_review_route(repo, 831, base, head)
    old_api = c.api
    required = records["/rules/branches/develop"][-1]["parameters"]["required_status_checks"]
    def mutate_rules_after_check(path):
        if path.endswith("/check-runs/12"):
            required.append({"context": gate.CHECK_NAME, "integration_id": 15368})
            return {"id": 12, "head_sha": head, "name": gate.CHECK_NAME, "app": {"id": 15368}}
        return old_api(path)
    monkeypatch.setattr(c, "api", mutate_rules_after_check)
    monkeypatch.setattr(checks, "write_api", lambda *_: pytest.fail("check illegally published"))
    with pytest.raises(ValueError, match="required checks changed"):
        checks.finish_check(repo, head, 12, "42", {
            "status": "not-applicable", "review_approved": False, "technical_review_327": route,
        }, None, "no approval")


def test_technical_review_workflows_keep_real_legacy_upload_requirements():
    root = Path(__file__).resolve().parents[1]
    for name, steps in (
        ("session-review-certificate.yml", ("Produce trusted certificate attestation",
                                            "Upload exact-SHA trusted attestation")),
        ("session-review-evidence.yml", ("Download same-run and attempt JUnit without extraction",
                                         "Bind test execution to immutable certificate and exact SHA",
                                         "Upload real exact-SHA evidence (no approval)")),
    ):
        text = (root / ".github/workflows" / name).read_text()
        assert 'python trusted/scripts/prepare_session_review_packet.py --route-only' in text
        assert 'case "$route" in legacy|technical-review-327) ;; *) exit 1 ;; esac' in text
        condition = "github.repository == 'crgasparoto-br/SolverFin' && github.event.pull_request.number == 831"
        assert "id: review_route\n        if: " + condition in text
        legacy = ("github.repository != 'crgasparoto-br/SolverFin' || "
                  "github.event.pull_request.number != 831 || steps.review_route.outputs.route == 'legacy'")
        for step in steps:
            assert "- name: " + step + "\n        if: " + legacy in text
        # Missing evidence still fails for legacy; no alternate fake artifact.
        assert "if-no-files-found: error" in text


def test_direct_certificate_cli_cannot_create_legacy_artifact_for_831(
        technical_review_facts, tmp_path, monkeypatch, capsys):
    import session_review_evidence as evidence

    _, repo, base, head, _, _, _, _ = technical_review_facts
    out = tmp_path / "legacy-evidence"
    args = ["evidence", "--junit", str(tmp_path / "junit.xml"), "--certificate",
            str(tmp_path / "handoff-ready.json"), "--out", str(out), "--repo", repo,
            "--pr", "831", "--base", base, "--head", head]
    writes = []
    monkeypatch.setattr(sys, "argv", args)
    monkeypatch.setattr(evidence, "write_evidence", lambda *a: writes.append(a))
    assert evidence.main() == 2 and not writes and not out.exists()
    assert "requires isolated trusted evidence routing" in capsys.readouterr().err
    args[args.index("--pr") + 1] = "827"
    assert evidence.main() == 0 and len(writes) == 1 and writes[0][4] == 827


@pytest.mark.parametrize("attack", ["no-installed-authority", "changed-candidate-source"])
def test_direct_neutral_writer_recomputes_full_authority_after_readback(
        technical_review_facts, monkeypatch, attack):
    import session_review_checks as checks

    c, repo, base, head, _, records, _, overrides = technical_review_facts
    route = c.technical_review_route(repo, 831, base, head)
    old_api = c.api
    def mutate(path):
        if path.endswith("/check-runs/12"):
            if attack == "no-installed-authority":
                overrides[(gate.POLICY_PATH, base)] = json.dumps(policy())
            else:
                tree = records["/git/trees/" + "2" * 40 + "?recursive=1"]["tree"]
                next(row for row in tree if row["path"] == "scripts/session_review.py")["sha"] = "9" * 40
            return {"id": 12, "head_sha": head, "name": gate.CHECK_NAME, "app": {"id": 15368}}
        return old_api(path)
    monkeypatch.setattr(c, "api", mutate)
    monkeypatch.setattr(checks, "write_api", lambda *_: pytest.fail("check illegally published"))
    with pytest.raises(ValueError, match="technical-review authority"):
        checks.finish_check(repo, head, 12, "42", {
            "status": "not-applicable", "review_approved": False, "technical_review_327": route,
        }, None, "no approval")
