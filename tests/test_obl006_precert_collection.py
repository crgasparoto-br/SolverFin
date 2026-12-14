import importlib.util
from pathlib import Path
from unittest import TestCase

spec = importlib.util.spec_from_file_location(
    "collect_obl006_precert", Path(__file__).resolve().parents[1] / "scripts/collect_obl006_precert.py"
)
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)


def junit(name=collector.CASE, child="", classname="tests.test_session_review_verifier"):
    return (
        f'<testsuites><testsuite><testcase name="{name}" classname="{classname}">'
        f"{child}</testcase></testsuite></testsuites>"
    ).encode()


class EvidenceContractTest(TestCase):
    def test_accepts_only_the_named_pass(self):
        collector.verify_junit(junit())

    def test_rejects_unrelated_or_incomplete_results(self):
        for invalid in (
            junit(name="other"),
            junit(classname="different_suite"),
            junit(child="<failure/>"),
            junit(child="<error/>"),
            junit(child="<skipped/>"),
            b"<testsuites/>",
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                collector.verify_junit(invalid)
