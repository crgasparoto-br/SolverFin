"""Protected-policy handoff routing and authenticated regular Git member reads."""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass

from session_review import digest, require, safe_path

SHA = re.compile(r"[0-9a-f]{40}\Z")
LEGACY_CERT = ".audit/entregar-issue/handoff-ready.json"
SCOPED_PROFILE = "issue-delivery-v1"
LEGACY_PROFILE = "historical-singleton-v1"
SKILL_PIN = "62ee7ae7c0d3c58c63304cfbc83805b1a18e8a22"


@dataclass(frozen=True)
class HandoffLayout:
    issue: int
    pr: int
    scoped: bool

    @property
    def prefix(self) -> str:
        if self.scoped:
            return f".audit/entregar-issue/handoffs/issue-{self.issue}/pr-{self.pr}/"
        return f".audit/entregar-issue/issue-{self.issue}/"

    @property
    def certificate(self) -> str:
        return self.prefix + "handoff-ready.json" if self.scoped else LEGACY_CERT


def select_layout(policy: dict, issue: int, pr: int) -> HandoffLayout:
    """Policy must be authenticated from protected base and default, not candidate."""
    require(all(type(n) is int and 0 < n < 10**12 for n in (issue, pr)),
            "invalid canonical handoff target")
    if "handoff_layout" not in policy:
        return HandoffLayout(issue, pr, False)
    option = policy["handoff_layout"]
    require(isinstance(option, dict) and set(option) == {"profile", "targets"}
            and option["profile"] == SCOPED_PROFILE and isinstance(option["targets"], list)
            and bool(option["targets"]) and len(option["targets"]) <= 200,
            "invalid protected handoff layout policy")
    targets = set()
    for item in option["targets"]:
        require(isinstance(item, dict) and set(item) == {"issue", "pull_request"}
                and all(type(n) is int and 0 < n < 10**12 for n in item.values()),
                "invalid protected handoff layout target")
        pair = item["issue"], item["pull_request"]
        require(pair not in targets, "duplicate protected handoff layout target")
        targets.add(pair)
    return HandoffLayout(issue, pr, (issue, pr) in targets)


def git_blob(repository: str, tree_oid: object, path: str, *, api) -> str:
    """Walk exactly one regular-tree/file chain from the authenticated commit."""
    require(safe_path(path) and not path.endswith("/"), "invalid selected Git member path")
    parts = path.split("/")
    for i, part in enumerate(parts):
        require(isinstance(tree_oid, str) and SHA.fullmatch(tree_oid),
                "scoped certificate tree object ID is invalid")
        tree = api(f"/repos/{repository}/git/trees/{tree_oid}")
        rows = tree.get("tree") if isinstance(tree, dict) else None
        require(isinstance(rows, list) and tree.get("sha") == tree_oid
                and tree.get("truncated") is False
                and all(isinstance(row, dict) and isinstance(row.get("path"), str) for row in rows),
                "scoped certificate tree identity or inventory is invalid")
        matches = [row for row in rows if row["path"] == part]
        require(len(matches) == 1, "scoped certificate tree entry is missing or ambiguous")
        entry = matches[0]
        leaf = i == len(parts) - 1
        require((entry.get("type") == "blob" and entry.get("mode") in ("100644", "100755"))
                if leaf else (entry.get("type") == "tree" and entry.get("mode") == "040000"),
                "scoped certificate Git entry is not an ordinary tree or regular file")
        tree_oid = entry.get("sha")
    require(isinstance(tree_oid, str) and SHA.fullmatch(tree_oid),
            "scoped certificate blob object ID is invalid")
    return tree_oid


def authenticated_reader(repo: str, head: str, tree: str, layout: HandoffLayout, *, api, file_at):
    """Couple every scoped member to the same exact regular Git tree and bytes."""
    def read(path: str) -> tuple[str, str]:
        require(path.startswith(layout.prefix), "foreign scoped handoff path")
        oid = git_blob(repo, tree, path, api=api)
        text, sha = file_at(repo, path, head)
        raw = text.encode("utf-8")
        require(digest(raw) == sha and hashlib.sha1(
            b"blob " + str(len(raw)).encode() + b"\0" + raw).hexdigest() == oid,
            "scoped member differs from authenticated tree blob")
        return text, sha
    return read


def check_scope(cert: dict, layout: HandoffLayout) -> None:
    """Match the pinned Skill's final-only scoped profile, without erasing history."""
    if not layout.scoped:
        return
    require(cert.get("phase") == "final" and not cert.get("previous_independent_rejection")
            and "postcondition_proof" not in cert and "first_escape_bootstrap" not in cert,
            "scoped handoff requires final phase without replay or bootstrap")
    subject = cert.get("subject") or {}
    expected = {"issue_number": layout.issue, "work_item_number": layout.issue,
                "pull_request_number": layout.pr, "pull_request": layout.pr}
    require(subject.get("work_item_kind") == "issue" and all(
        type(subject.get(k)) is int and subject[k] == v for k, v in expected.items()),
        "scoped certificate target differs from trusted selection")
    policy = cert.get("certificate_commit_policy") or {}
    require(policy.get("mode") == "result-only-child", "scoped certificate is not result-only")
    paths = policy.get("allowed_paths")
    require(isinstance(paths, list) and 0 < len(paths) <= 200
            and all(isinstance(p, str) and safe_path(p) and p.startswith(layout.prefix)
                    and not p.endswith("/") and re.fullmatch(r"[A-Za-z0-9_./+-]+", p) for p in paths)
            and len(set(paths)) == len(paths)
            and layout.certificate in paths and layout.prefix + "requirement-closure.json" in paths,
            "scoped certificate result-only inventory is not canonical")
