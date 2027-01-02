"""Bind one same-run JUnit archive in an isolated, read-only trusted job."""
from __future__ import annotations

import stat
import tempfile
import zipfile
from pathlib import Path

from session_review import POLICY_PATH, digest, require
from session_review_handoff_layout import LEGACY_CERT, git_blob

TRUSTED_BINDER_PATHS = (
    ".github/workflows/session-review-evidence.yml", POLICY_PATH,
    "scripts/session_review.py", "scripts/session_review_evidence.py",
    "scripts/session_review_evidence_transport.py", "scripts/session_review_handoff_layout.py",
    "scripts/prepare_session_review_packet.py", "scripts/session_review_packet_handoff.py",
    "scripts/session_review_certificate.py", "scripts/session_review_release.py",
)
ROOT = Path(__file__).resolve().parents[1]


def authenticate_binding_source(repository: str, base: str, head: str) -> None:
    """Do not bind material while its authority is still only in a candidate."""
    import prepare_session_review_packet as collector

    repo = collector.api(f"/repos/{repository}")
    default = repo.get("default_branch")
    require(isinstance(default, str) and bool(default), "default branch unavailable")
    branch = collector.api(f"/repos/{repository}/branches/{default}")
    default_sha = branch["commit"]["sha"]
    require(collector.SHA_RE.fullmatch(default_sha), "invalid default branch identity")
    for name in TRUSTED_BINDER_PATHS:
        base_text, base_digest = collector.file_at(repository, name, base)
        require(base_text.encode() == (ROOT / name).read_bytes()
                and digest(base_text.encode()) == base_digest,
                "binder source differs from protected base: " + name)
        for ref in (default_sha, head):
            text, observed = collector.file_at(repository, name, ref)
            require(text == base_text and observed == base_digest,
                    "binder source differs from protected base: " + name)


def read_uploaded_junit(directory: Path) -> bytes:
    """The pinned action verifies transport digest and downloads without extraction."""
    from session_review_evidence import MAX_XML, MAX_ZIP

    require(directory.is_dir() and directory.resolve() == directory.absolute(),
            "unsafe JUnit transfer directory")
    members = list(directory.iterdir())
    require(len(members) == 1 and members[0].is_file() and not members[0].is_symlink()
            and 0 < members[0].stat().st_size <= MAX_ZIP,
            "JUnit transfer must contain exactly one bounded regular archive")
    with zipfile.ZipFile(members[0]) as archive:
        entries = archive.infolist()
        require(len(entries) == 1 and entries[0].filename == "session-review-junit.xml"
                and not entries[0].is_dir() and not stat.S_ISLNK(entries[0].external_attr >> 16)
                and 0 < entries[0].file_size < MAX_XML,
                "JUnit transport contains foreign, duplicate, unsafe or oversized member")
        with archive.open(entries[0]) as stream:
            raw = stream.read(MAX_XML + 1)
        require(0 < len(raw) == entries[0].file_size < MAX_XML,
                "JUnit transport bytes exceed or differ from declared size")
    return raw


def write_routed_evidence(junit: Path, out: Path, repository: str, number: int,
                          base: str, head: str, *, scoped_only: bool = False) -> None:
    """Derive the profile from authenticated live PR and protected policy."""
    import prepare_session_review_packet as collector
    from session_review_evidence import _write_evidence, write_selected_evidence

    pr = collector.api(f"/repos/{repository}/pulls/{number}")
    require(pr.get("state") == "open" and pr.get("number") == number
            and pr["head"]["sha"] == head and pr["base"]["sha"] == base
            and pr["head"]["repo"]["full_name"] == repository
            and pr["base"]["repo"]["full_name"] == repository
            and pr["base"]["ref"] in {"develop", "main"},
            "live evidence target differs")
    require(collector.technical_review_route(repository, number, base, head) is None,
            "legacy evidence not applicable to authorized technical review; no session artifact produced")
    authenticate_binding_source(repository, base, head)
    from session_review_release import require_issue
    require_issue(pr, repository, number, base, head)
    issue = collector.issue_reference(pr)
    layout = collector.layout_for_pr(repository, number, base, issue)
    if layout.scoped:
        write_selected_evidence(junit, out, repository, number, base, head, pr=pr, layout=layout)
        return
    require(not scoped_only, "scoped evidence requires protected scoped selection")
    # Historical layout retains its exact certificate contract; do not use a
    # candidate worktree even for the legacy route.
    commit = collector.api(f"/repos/{repository}/git/commits/{head}")
    require(commit.get("sha") == head, "legacy Git commit identity differs")
    oid = git_blob(repository, commit.get("tree", {}).get("sha"), LEGACY_CERT, api=collector.api)
    text, expected = collector.file_at(repository, LEGACY_CERT, head)
    raw = text.encode("utf-8")
    require(digest(raw) == expected and collector.git_sha(raw) == oid,
            "legacy certificate differs from authenticated Git tree")
    _write_evidence(junit, lambda: raw, out, repository, number, base, head)


def bind_uploaded_junit(directory: Path, out: Path, repository: str, number: int,
                        base: str, head: str) -> None:
    raw = read_uploaded_junit(directory)
    with tempfile.TemporaryDirectory(prefix="solverfin-trusted-junit-") as temporary:
        path = Path(temporary) / "junit.xml"
        path.write_bytes(raw)
        write_routed_evidence(path, out, repository, number, base, head)
