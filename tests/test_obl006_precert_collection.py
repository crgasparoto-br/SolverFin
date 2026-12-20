"""Synthetic, credential-free fixtures for the precertificate contract."""
import base64
import copy
import json
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import collect_obl006_precert as collector

BASE, PREVIEW = "a" * 40, "b" * 40
ENV = {
    "GITHUB_WORKFLOW_SHA": BASE, "GITHUB_REPOSITORY": collector.REPO, "GITHUB_EVENT_NAME": "push",
    "GITHUB_REF": "refs/heads/develop", "GITHUB_REF_PROTECTED": "true", "GITHUB_REPOSITORY_ID": "42",
    "GITHUB_JOB": "collect", "GITHUB_RUN_ID": "19", "GITHUB_RUN_ATTEMPT": "1",
}
PR = {
    "number": 813, "state": "open", "merge_commit_sha": PREVIEW,
    "base": {"sha": BASE, "ref": "develop", "repo": {"id": 42}},
    "head": {"sha": collector.HEAD, "repo": {"id": 42}},
}
PREVIEW_COMMIT = {"sha": PREVIEW, "parents": [{"sha": BASE}, {"sha": collector.HEAD}]}


def junit(name=collector.CASE, child="", classname="tests.test_session_review_verifier",
          suite_attr="", root="testsuites", attributes=""):
    return (
        f'<{root}><testsuite {suite_attr}><testcase name="{name}" classname="{classname}" {attributes}>'
        f"{child}</testcase></testsuite></{root}>"
    ).encode()


class EvidenceContractTest(TestCase):
    def test_accepts_only_the_named_pass(self):
        collector.verify_junit(junit(suite_attr='tests="1" errors="0" failures="0" skipped="0"'))

    def test_rejects_unrelated_or_inconsistent_results(self):
        for invalid in (
            junit(name="other"), junit(classname="different_suite"), junit(root="report"),
            junit(child="<failure/>"), junit(child="<error/>"), junit(child="<skipped/>"),
            junit(suite_attr='failures="1"'), junit(suite_attr='skipped="1"'),
            junit(suite_attr='tests="2"'), junit(suite_attr='errors="1"'),
            junit(attributes='disabled="1"'), junit(attributes='status="failed"'),
            junit(child="<properties><property><failure/></property></properties>"),
            ('<?xml version="1.0" encoding="UTF-16"?><!DOCTYPE testsuites>' + junit().decode()).encode("utf-16"),
            b"<testsuites/>",
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                collector.verify_junit(invalid)

    def read_identity(self, pr=PR, preview=PREVIEW_COMMIT, env=None):
        with mock.patch.dict(os.environ, ENV | (env or {}), clear=True):
            with mock.patch.object(collector, "command", return_value=(BASE + "\n").encode()):
                with mock.patch.object(collector, "api", side_effect=[pr, preview]):
                    return collector.identity()

    def test_valid_protected_identity(self):
        facts = self.read_identity()
        self.assertEqual((facts["head_sha"], facts["base_sha"], facts["preview_sha"]),
                         (collector.HEAD, BASE, PREVIEW))
        self.assertEqual((facts["run_id"], facts["job"]), ("19", "collect"))

    def test_rejects_wrong_ref_event_and_protection(self):
        for env in ({"GITHUB_REF_PROTECTED": "false"}, {"GITHUB_EVENT_NAME": "pull_request"},
                    {"GITHUB_REF": "refs/heads/elsewhere"}, {"GITHUB_REPOSITORY": "other/project"}):
            with self.subTest(env=env), self.assertRaises(ValueError):
                self.read_identity(env=env)

    def test_rejects_changed_pr_or_preview(self):
        for key, field, value in (
            ("head", "sha", "0" * 40), ("base", "sha", "1" * 40), ("head", "repo", {"id": 99}),
        ):
            changed = copy.deepcopy(PR)
            changed[key][field] = value
            with self.subTest(key=key, field=field), self.assertRaises(ValueError):
                self.read_identity(pr=changed)
        with self.assertRaises(ValueError):
            self.read_identity(preview=PREVIEW_COMMIT | {"parents": list(reversed(PREVIEW_COMMIT["parents"]))})

    def test_prepare_binds_bytes_and_never_uses_a_different_test(self):
        facts = self.read_identity()
        good = b"trusted test fixture\n"

        def read_blob(endpoint):
            if collector.TEST in endpoint:
                data = test_content
            else:
                data = b"workflow data\n"
            return {"type": "file", "encoding": "base64", "sha": forced_blob or collector.blob_id(data),
                    "content": base64.b64encode(data).decode()}

        for test_content, forced_blob, succeeds in (
            (good, None, True), (b"not the trusted test\n", None, False), (good, "0" * 40, False),
        ):
            with self.subTest(test_content=test_content, forced_blob=forced_blob), TemporaryDirectory() as temp:
                out = Path(temp) / "out"
                with mock.patch.object(collector, "identity", return_value=facts), \
                     mock.patch.object(collector, "api", side_effect=read_blob), \
                     mock.patch.object(collector, "git_blob", return_value=good), \
                     mock.patch.object(collector, "TEST_BLOB", collector.blob_id(good)):
                    if succeeds:
                        collector.prepare(out)
                        self.assertEqual((out / "test-root" / collector.TEST).read_bytes(), good)
                        metadata = json.loads((out / "prepared.json").read_bytes())
                        self.assertEqual(metadata["inputs"][collector.TEST]["sha256"], collector.digest(good))
                    else:
                        with self.assertRaises(ValueError):
                            collector.prepare(out)
                        self.assertFalse((out / "prepared.json").exists())

    def test_run_refuses_token_or_failed_test(self):
        with TemporaryDirectory() as temp, mock.patch.object(subprocess, "run") as runner:
            out = Path(temp)
            for token in ("GH_TOKEN", "GITHUB_TOKEN"):
                with mock.patch.dict(os.environ, {token: "fixture-only"}, clear=True):
                    with self.assertRaises(ValueError):
                        collector.run(out)
            runner.assert_not_called()
            runner.side_effect = subprocess.CalledProcessError(1, "synthetic")
            with mock.patch.dict(os.environ, clear=True), self.assertRaises(subprocess.CalledProcessError):
                collector.run(out)
            self.assertTrue(runner.call_args.kwargs["check"])
            self.assertIn(f"{collector.TEST}::{collector.CASE}", runner.call_args.args[0])

    def test_finalization_refuses_changed_identity_or_failed_xml(self):
        facts = self.read_identity()
        for live, data, succeeds in (
            (facts, junit(), True), (facts | {"preview_sha": "0" * 40}, junit(), False),
            (facts, junit(suite_attr='failures="1"'), False),
        ):
            with self.subTest(succeeds=succeeds), TemporaryDirectory() as temp:
                out = Path(temp)
                (out / "prepared.json").write_text(json.dumps(facts))
                (out / "junit.xml").write_bytes(data)
                with mock.patch.object(collector, "identity", return_value=live):
                    if succeeds:
                        collector.finalize(out)
                        self.assertEqual(json.loads((out / "manifest.json").read_bytes())["junit_sha256"],
                                         collector.digest(data))
                    else:
                        with self.assertRaises(ValueError):
                            collector.finalize(out)
                        self.assertFalse((out / "manifest.json").exists())
