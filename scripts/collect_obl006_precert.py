"""One-shot read-only documentary evidence. Never execute candidate code."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from xml.etree import ElementTree as ET

REPO = "crgasparoto-br/SolverFin"
PR = 813
HEAD = "4cf414765302742c25b6b5e3c2650651a69f9cc6"
TEST = "tests/test_session_review_verifier.py"
TEST_BLOB = "1184fe55ead20cbb11e55253ba537ff807717f9d"
CASE = "test_workflow_never_checkout_candidate_under_writable_token"
WORKFLOW = ".github/workflows/obl006-precert.yml"
INPUTS = (".github/workflows/session-review.yml", ".github/workflows/session-review-evidence.yml")
ROOT = Path(__file__).resolve().parents[1]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def blob_id(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()


def command(*argv, cwd=ROOT):
    return subprocess.check_output(argv, cwd=cwd)


def api(endpoint):
    return json.loads(command("gh", "api", "--hostname", "github.com", f"repos/{REPO}/{endpoint}"))


def git_blob(ref, path):
    return command("git", "show", f"{ref}:{path}")


def identity():
    workflow_sha = os.environ["GITHUB_WORKFLOW_SHA"]
    require(os.environ["GITHUB_REPOSITORY"].lower() == REPO.lower(), "wrong repository")
    require(os.environ["GITHUB_EVENT_NAME"] == "push", "wrong event")
    require(os.environ["GITHUB_REF"] == "refs/heads/develop", "wrong ref")
    require(os.environ["GITHUB_REF_PROTECTED"] == "true", "ref not protected")
    require(command("git", "rev-parse", "HEAD").decode().strip() == workflow_sha, "workflow checkout mismatch")
    pr = api(f"pulls/{PR}")
    require(pr["number"] == PR and pr["state"] == "open", "wrong PR")
    require(pr["base"]["repo"]["id"] == pr["head"]["repo"]["id"] == int(os.environ["GITHUB_REPOSITORY_ID"]),
            "foreign repository")
    require(pr["base"]["ref"] == "develop" and pr["base"]["sha"] == workflow_sha, "base changed")
    require(pr["head"]["sha"] == HEAD, "candidate changed")
    preview = pr["merge_commit_sha"]
    require(isinstance(preview, str) and re.fullmatch(r"[0-9a-f]{40}", preview), "no preview available")
    commit = api(f"git/commits/{preview}")
    require(commit["sha"] == preview and [p["sha"] for p in commit["parents"]] == [workflow_sha, HEAD],
            "preview parent mismatch")
    return {"repository": REPO, "pr": PR, "head_sha": HEAD, "base_sha": workflow_sha, "preview_sha": preview,
            "workflow_sha": workflow_sha, "workflow_path": WORKFLOW, "job": os.environ["GITHUB_JOB"],
            "run_id": os.environ["GITHUB_RUN_ID"], "run_attempt": os.environ["GITHUB_RUN_ATTEMPT"]}


def prepare(out):
    import base64
    facts = identity()
    out.mkdir(mode=0o700)
    isolated = out / "test-root"
    (isolated / "tests").mkdir(parents=True)
    shutil.copytree(ROOT / "scripts", isolated / "scripts")
    files = {}
    for path in (*INPUTS, TEST):
        candidate = api(f"contents/{path}?ref={HEAD}")
        require(candidate["type"] == "file" and candidate["encoding"] == "base64", "unexpected input type")
        data = base64.b64decode(candidate["content"])
        require(blob_id(data) == candidate["sha"], "candidate blob mismatch")
        if path == TEST:
            trusted_test = git_blob(facts["base_sha"], TEST)
            require(candidate["sha"] == TEST_BLOB and data == trusted_test,
                    "candidate test differs from pinned protected-base test")
            data = trusted_test
        target = isolated / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        files[path] = {"git_blob": candidate["sha"], "sha256": digest(data)}
    facts.update(
        purpose="precertificate-documentary-evidence-only", test=f"{TEST}::{CASE}", inputs=files,
        workflow_sha256=digest(git_blob(facts["base_sha"], WORKFLOW)),
        collector_sha256=digest(Path(__file__).read_bytes()),
    )
    (out / "prepared.json").write_text(json.dumps(facts, indent=2) + "\n")


def run(out):
    require(not os.environ.get("GH_TOKEN") and not os.environ.get("GITHUB_TOKEN"), "unexpected token")
    env = {**os.environ, "PYTEST_DISABLE_PLUGIN_AUTOLOAD": "1"}
    subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-o", "addopts=", f"{TEST}::{CASE}",
         f"--junitxml={out / 'junit.xml'}"],
        cwd=out / "test-root", env=env, check=True,
    )


def verify_junit(data):
    require(len(data) <= 65536 and b"<!" not in data, "invalid JUnit")
    root = ET.fromstring(data)
    cases = list(root.iter("testcase"))
    require(len(cases) == 1, "expected one case")
    case = cases[0]
    require(case.get("name") == CASE and case.get("classname") == "tests.test_session_review_verifier",
            "unexpected test identity")
    require(not any(child.tag in {"failure", "error", "skipped"} for child in case), "test did not pass")


def finalize(out):
    facts = json.loads((out / "prepared.json").read_text())
    require(all(facts[key] == value for key, value in identity().items()), "identity changed during run")
    data = (out / "junit.xml").read_bytes()
    verify_junit(data)
    facts["junit_sha256"] = digest(data)
    facts["python"] = sys.version.split()[0]
    facts["pytest"] = "9.0.2"
    (out / "manifest.json").write_text(json.dumps(facts, indent=2) + "\n")


if __name__ == "__main__":
    {"prepare": prepare, "run": run, "finalize": finalize}[sys.argv[1]](Path(sys.argv[2]).resolve())
