"""Synthetic authenticated API inventory controls for release routing."""
import copy
import sys
from pathlib import Path
from unittest.mock import patch

import unittest
from contextlib import redirect_stdout
from io import StringIO

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import prepare_session_review_packet as collector
import session_review_release as release

REPO = "owner/project"
B, H, P, M = (x * 40 for x in "abcd")
BT, HT, MT, O1, O2 = (x * 40 for x in "12345")
RID = {"id": 8, "full_name": REPO}
PR = {"number": 90, "state": "open", "head": {"ref": "develop", "sha": H, "repo": RID},
      "base": {"ref": "main", "sha": B, "repo": RID}, "merge_commit_sha": P, "changed_files": 1}
DELIVERY = {"number": 9, "state": "closed", "merged": True, "merged_at": "date",
            "merge_commit_sha": H, "base": {"ref": "develop", "repo": RID},
            "head": {"repo": RID}, "commits": 1, "body": "Refs #17"}


def tree(oid, blob):
    return {"sha": oid, "truncated": False, "tree": [
        {"path": "doc.md", "type": "blob", "mode": "100644", "sha": blob}]}


def fixture():
    root = f"/repos/{REPO}"
    maps = {
        root: {**RID, "default_branch": "main"},
        root + "/branches/develop": {"name": "develop", "protected": True, "commit": {"sha": H}},
        root + "/branches/main": {"name": "main", "protected": True, "commit": {"sha": B}},
        root + f"/git/commits/{P}": {"sha": P, "tree": {"sha": HT}, "parents": [{"sha": B}, {"sha": H}]},
        root + f"/git/commits/{H}": {"sha": H, "tree": {"sha": HT}},
        root + f"/git/commits/{B}": {"sha": B, "tree": {"sha": BT}},
        root + f"/git/commits/{M}": {"sha": M, "tree": {"sha": MT}},
        root + f"/compare/{B}...{H}": {"base_commit": {"sha": B}, "status": "diverged",
            "ahead_by": 1, "total_commits": 1, "merge_base_commit": {"sha": M}, "commits": [{"sha": H}]},
        root + f"/git/trees/{BT}?recursive=1": tree(BT, O1),
        root + f"/git/trees/{HT}?recursive=1": tree(HT, O2),
        root + f"/git/trees/{MT}?recursive=1": tree(MT, O1),
        root + "/pulls/9": DELIVERY,
        root + "/issues/17": {"number": 17, "body": "real issue"},
        root + "/pulls/90": PR,
    }
    pages = {"pulls/90/files": [{"filename": "doc.md", "status": "modified"}],
             f"commits/{H}/pulls": [DELIVERY], "pulls/9/commits": [{"sha": H}]}
    maps, pages = copy.deepcopy(maps), copy.deepcopy(pages)
    def source(repo, path, ref):
        data = (release.ROOT / path).read_bytes()
        return data.decode(), release.digest(data)
    def classify(pr=None):
        return release.classify(copy.deepcopy(PR if pr is None else pr), REPO, 90, B, H,
            api=maps.__getitem__, paged=lambda repo, path: pages[path],
            file_at=source,
            issue_reference=collector.issue_reference)
    return maps, pages, classify


class ReleaseTests(unittest.TestCase):
    def test_real_release_inventory_and_exact_preview(self):
        _, _, classify = fixture()
        facts = classify()
        self.assertEqual(facts["deliveries"], {9: (17, H, release.digest(b"Refs #17"),
                                                   release.digest(b"real issue"))})
        self.assertEqual(facts["commits"], [H])
        self.assertEqual(facts["attribution"], {H: (9, 17)})
        self.assertEqual(facts["material_paths"], ["doc.md"])
        self.assertEqual(facts["preview"], P)

    def test_normal_issue_is_not_release_and_does_not_read_api(self):
        maps, _, classify = fixture()
        maps.clear()
        pr = copy.deepcopy(PR)
        pr["head"]["ref"] = "fix/issue-804"
        self.assertIsNone(classify(pr))

    def test_release_does_not_fall_back_on_failure(self):
        cases = ("foreign-repo", "unprotected-tip", "stale-tip", "wrong-preview-parent",
                 "wrong-preview-tree", "truncated-graph", "duplicate-commit", "truncated-tree",
                 "no-material-delta", "missing-path", "unattributed-commit", "false-issue",
                 "changed-preview", "incomplete-pr-commits")
        for case in cases:
            with self.subTest(case=case):
                maps, pages, classify = fixture()
                root = f"/repos/{REPO}"
                pr = copy.deepcopy(PR)
                if case == "foreign-repo":
                    pr["head"]["repo"] = {"id": 9, "full_name": REPO}
                elif case == "unprotected-tip":
                    maps[root + "/branches/develop"]["protected"] = False
                elif case == "stale-tip":
                    maps[root + "/branches/develop"]["commit"]["sha"] = B
                elif case == "wrong-preview-parent":
                    maps[root + f"/git/commits/{P}"]["parents"].reverse()
                elif case == "wrong-preview-tree":
                    maps[root + f"/git/commits/{P}"]["tree"]["sha"] = BT
                elif case == "truncated-graph":
                    maps[root + f"/compare/{B}...{H}"]["ahead_by"] = 2
                elif case == "duplicate-commit":
                    cmp = maps[root + f"/compare/{B}...{H}"]
                    cmp.update(ahead_by=2, total_commits=2, commits=[{"sha": H}, {"sha": H}])
                elif case == "truncated-tree":
                    maps[root + f"/git/trees/{BT}?recursive=1"]["truncated"] = True
                elif case == "no-material-delta":
                    maps[root + f"/git/trees/{BT}?recursive=1"] = tree(BT, O2)
                elif case == "missing-path":
                    pages["pulls/90/files"] = []
                elif case == "unattributed-commit":
                    pages[f"commits/{H}/pulls"] = []
                elif case == "false-issue":
                    maps[root + "/issues/17"]["pull_request"] = {}
                elif case == "changed-preview":
                    maps[root + "/pulls/90"]["merge_commit_sha"] = M
                elif case == "incomplete-pr-commits":
                    pages["pulls/9/commits"] = []
                with self.assertRaises(ValueError):
                    classify(pr)

    def test_every_commit_is_queried_and_overlaps_fail(self):
        # A's PR membership covers H; old code never queried H's association.
        a = "0" * 40
        maps, pages, classify = fixture()
        root = f"/repos/{REPO}"
        maps[root + f"/compare/{B}...{H}"].update(
            ahead_by=2, total_commits=2, commits=[{"sha": a}, {"sha": H}])
        maps[root + "/pulls/9"]["commits"] = 2
        pages["pulls/9/commits"] = [{"sha": a}, {"sha": H}]
        pages[f"commits/{a}/pulls"] = [DELIVERY]
        self.assertEqual(classify()["attribution"], {a: (9, 17), H: (9, 17)})
        other = {**DELIVERY, "number": 10, "body": "Refs #18"}
        pages[f"commits/{H}/pulls"] = [DELIVERY, other]
        with self.assertRaisesRegex(ValueError, "one attributable"):
            classify()
        # Even individually unique association endpoints cannot contradict
        # overlapping PR membership.
        pages[f"commits/{H}/pulls"] = [other]
        maps[root + "/pulls/10"] = other
        maps[root + "/issues/18"] = {"number": 18, "body": "other issue"}
        pages["pulls/10/commits"] = [{"sha": H}]
        with self.assertRaisesRegex(ValueError, "overlaps or conflicts"):
            classify()

    def test_malformed_pr_cannot_select_ordinary_route(self):
        for side in ("head", "base"):
            for malformed in (None, [], {}, {"ref": "", "sha": H}, {"ref": ["develop"], "sha": H},
                              {"ref": "../bad", "sha": H}, {"ref": "fix/ok", "sha": None},
                              {"ref": "fix/ok", "sha": H, "repo": []}):
                with self.subTest(side=side, malformed=malformed):
                    _, _, classify = fixture()
                    pr = copy.deepcopy(PR)
                    pr[side] = malformed
                    with self.assertRaises(ValueError):
                        classify(pr)

    def test_malformed_nested_release_api_is_controlled_block(self):
        root = f"/repos/{REPO}"
        cases = ((root, []), (root + "/branches/main", {"name": "main", "protected": True, "commit": []}),
                 (root + f"/git/commits/{H}", {"sha": H, "tree": []}),
                 (root + f"/git/commits/{P}", {"sha": P, "tree": {"sha": HT}, "parents": [None]}),
                 (root + f"/git/trees/{BT}?recursive=1", {"sha": BT, "truncated": False, "tree": [[]]}),
                 (root + f"/compare/{B}...{H}", {"base_commit": []}),
                 (root + "/pulls/9", []), (root + "/issues/17", []))
        for key, value in cases:
            with self.subTest(key=key):
                maps, _, classify = fixture()
                maps[key] = value
                with self.assertRaises(ValueError):
                    classify()
        for malformed in (None, {}, [None], [{"base": []}]):
            _, pages, classify = fixture()
            pages[f"commits/{H}/pulls"] = malformed
            with self.assertRaises(ValueError):
                classify()

    def test_malformed_release_ref_finishes_blocking_check(self):
        import verify_session_review as verifier
        pr = copy.deepcopy(PR)
        pr["base"]["ref"] = None
        with patch.object(collector, "api", return_value=pr), patch.object(verifier, "begin_check", return_value=42), \
                patch.object(verifier, "review_watermark", return_value=0), patch.object(verifier, "finish_check") as finish:
            self.assertEqual(verifier.evaluate(REPO, 90, 17, "1"), 2)
            self.assertFalse(finish.call_args.args[5])
            self.assertIn("ValueError", finish.call_args.args[6])

    def test_classifier_cannot_authorize_its_uninstalled_bytes(self):
        maps, pages, _ = fixture()
        with self.assertRaisesRegex(ValueError, "not installed"):
            release.classify(PR, REPO, 90, B, H, api=maps.__getitem__,
                paged=lambda repo, path: pages[path],
                file_at=lambda repo, path, ref: ("candidate", release.digest(b"candidate")),
                issue_reference=collector.issue_reference)

    def test_release_without_manual_review_never_returns_issue_success(self):
        maps, _, classify = fixture()
        facts = classify()
        runs = {"Repository CI": {"id": 123, "run_attempt": 1}, "Delivery audit workspace": {"id": 124, "run_attempt": 1}}
        maps[f"/repos/{REPO}/actions/runs/123/attempts/1/jobs?per_page=100"] = {"total_count": 3,
            "jobs": [{"name": n, "run_id": 123, "head_sha": H, "status": "completed", "conclusion": "success",
                      "check_run_url": f"https://api.github.com/repos/{REPO}/check-runs/10"}
                     for n in ("Merge preview compatibility", "Delivery V2 gate", "Repository CI gate")]}
        maps[f"/repos/{REPO}/check-runs/10"] = {"id": 10, "name": "Delivery V2 gate",
            "head_sha": H, "status": "completed", "conclusion": "success", "app": {"id": 15368}}
        output = StringIO()
        with patch.object(release, "classify", return_value=facts), patch.object(
            collector, "api", side_effect=maps.__getitem__), patch(
            "session_review_evidence.authenticate_ci_workflows"), patch(
            "session_review_evidence.prove_ci", return_value=runs), redirect_stdout(output):
            with self.assertRaisesRegex(ValueError, "independent release handoff pending"):
                release.require_issue(PR, REPO, 90, B, H)
        self.assertIn('"value": "pending"', output.getvalue())

    def test_release_required_gate_failure_never_emits_checklist(self):
        maps, _, classify = fixture()
        facts = classify()
        runs = {"Repository CI": {"id": 123, "run_attempt": 1}}
        maps[f"/repos/{REPO}/actions/runs/123/attempts/1/jobs?per_page=100"] = {
            "total_count": 0, "jobs": []}
        output = StringIO()
        with patch.object(release, "classify", return_value=facts), patch.object(
            collector, "api", side_effect=maps.__getitem__), patch(
            "session_review_evidence.authenticate_ci_workflows"), patch(
            "session_review_evidence.prove_ci", return_value=runs), redirect_stdout(output):
            with self.assertRaisesRegex(ValueError, "required gate missing"):
                release.require_issue(PR, REPO, 90, B, H)
        self.assertEqual(output.getvalue(), "")

    def test_wrong_required_gate_app_cannot_emit_handoff(self):
        maps, _, classify = fixture()
        facts = classify()
        runs = {"Repository CI": {"id": 123, "run_attempt": 1}}
        maps[f"/repos/{REPO}/actions/runs/123/attempts/1/jobs?per_page=100"] = {
            "total_count": 3, "jobs": [
                {"name": n, "run_id": 123, "head_sha": H, "status": "completed",
                 "conclusion": "success", "check_run_url": f"https://api.github.com/repos/{REPO}/check-runs/10"}
                for n in ("Merge preview compatibility", "Delivery V2 gate", "Repository CI gate")]}
        maps[f"/repos/{REPO}/check-runs/10"] = {"id": 10, "name": "Delivery V2 gate",
            "head_sha": H, "status": "completed", "conclusion": "success", "app": {"id": 1}}
        output = StringIO()
        with patch.object(release, "classify", return_value=facts), patch.object(
            collector, "api", side_effect=maps.__getitem__), patch(
            "session_review_evidence.authenticate_ci_workflows"), patch(
            "session_review_evidence.prove_ci", return_value=runs), redirect_stdout(output):
            with self.assertRaisesRegex(ValueError, "trusted Actions app"):
                release.require_issue(PR, REPO, 90, B, H)
        self.assertEqual(output.getvalue(), "")
