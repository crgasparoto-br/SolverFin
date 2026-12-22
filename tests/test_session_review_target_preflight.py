import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "scripts/session_review_target_preflight.py"
SKILL_ROOT = Path(os.environ.get("SOLVERFIN_PREFLIGHT_SKILL_ROOT", ROOT / "skill"))
AUDIT = Path(".audit/entregar-issue/handoff-ready.json")
REPO = "test-owner/test-repo"


def git(root, *args):
    env = dict(os.environ, GIT_AUTHOR_NAME="Synthetic QA", GIT_AUTHOR_EMAIL="qa@example.invalid",
               GIT_COMMITTER_NAME="Synthetic QA", GIT_COMMITTER_EMAIL="qa@example.invalid")
    return subprocess.check_output(["git", "-C", str(root), *args], env=env, text=True).strip()


def certificate(number, issue, base, material, head_ref):
    return dict(
        schema_version=2, status="ready",
        identity=dict(base_sha=base, material_head_sha=material, head_sha=material),
        subject=dict(repository=REPO, work_item_kind="issue", work_item_number=issue,
                     issue_number=issue, pull_request=number, pull_request_number=number,
                     base_ref="develop", head_ref=head_ref)
    )


class TargetPreflightTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        self.base_dir = self.home / "trusted"
        self.candidate = self.home / "candidate"
        self.base_dir.mkdir()
        git(self.base_dir, "init", "--quiet", "-b", "develop")
        self.old = json.dumps(certificate(809, 808, "a" * 40, "b" * 40, "feature/old"))
        (self.base_dir / AUDIT).parent.mkdir(parents=True)
        (self.base_dir / AUDIT).write_text(self.old)
        git(self.base_dir, "add", ".")
        git(self.base_dir, "commit", "--quiet", "-m", "preserve historic handoff")
        self.base = git(self.base_dir, "rev-parse", "HEAD")
        git(self.home, "clone", "--quiet", str(self.base_dir), str(self.candidate))
        git(self.candidate, "checkout", "--quiet", "-b", "feature/new")
        (self.candidate / "material.txt").write_text("synthetic material")
        self.commit("material")
        self.material = git(self.candidate, "rev-parse", "HEAD")
        self.own = certificate(900, 762, self.base, self.material, "feature/new")

    def commit(self, message):
        git(self.candidate, "add", "--all")
        git(self.candidate, "commit", "--quiet", "--allow-empty", "-m", message)

    def write_handoff(self, text):
        (self.candidate / AUDIT).write_text(text)
        self.commit("handoff")

    def run_cli(self, expected, phrase, wrong_head=False):
        cert = self.candidate / AUDIT
        before = cert.read_bytes() if cert.exists() else None
        event = {"repository": {"full_name": REPO}, "pull_request": {
            "number": 900, "body": "Refs #762", "base": {"ref": "develop", "sha": self.base},
            "head": {"ref": "feature/new", "sha": "f" * 40 if wrong_head else
                     git(self.candidate, "rev-parse", "HEAD"), "repo": {"full_name": REPO}},
        }}
        path = self.home / "event.json"
        path.write_text(json.dumps(event))
        p = subprocess.run([sys.executable, str(CLI), "--event", str(path),
                            "--trusted", str(self.base_dir), "--candidate", str(self.candidate),
                            "--skill", str(SKILL_ROOT)], capture_output=True, text=True)
        self.assertEqual(p.returncode, expected, p.stdout + p.stderr)
        self.assertIn(phrase, p.stdout + p.stderr)
        self.assertEqual(cert.read_bytes() if cert.exists() else None, before)
        self.assertEqual((self.base_dir / AUDIT).read_text(), self.old)

    def test_own_passes(self):
        self.write_handoff(json.dumps(self.own))
        self.run_cli(0, "no test result, certificate or approval produced")

    def test_inherited_blocks(self):
        self.commit("no new handoff")
        self.run_cli(2, "handoff inherited from the exact base")

    def test_absent_blocks(self):
        (self.candidate / AUDIT).unlink()
        self.commit("no handoff")
        self.run_cli(2, "own handoff is missing")

    def test_foreign_blocks(self):
        self.own["subject"]["pull_request"] = 812
        self.own["subject"]["pull_request_number"] = 812
        self.write_handoff(json.dumps(self.own))
        self.run_cli(2, "does not belong to the exact delivery target")

    def test_other_material_blocks(self):
        self.own["identity"].update(material_head_sha="c" * 40, head_sha="c" * 40)
        self.write_handoff(json.dumps(self.own))
        self.run_cli(2, "base or material parent differs")

    def test_other_base_blocks(self):
        self.own["identity"]["base_sha"] = "d" * 40
        self.write_handoff(json.dumps(self.own))
        self.run_cli(2, "base or material parent differs")

    def test_checkout_mismatch_blocks(self):
        self.write_handoff(json.dumps(self.own))
        self.run_cli(2, "checkout differs from exact event SHA", wrong_head=True)

    def test_dirty_audit_blocks(self):
        self.write_handoff(json.dumps(self.own))
        (self.candidate / AUDIT).write_text("{}")
        self.run_cli(2, "audit identity differs from exact checkout")


if __name__ == "__main__":
    unittest.main()
