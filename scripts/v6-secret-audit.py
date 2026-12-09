#!/usr/bin/env python3
"""Bounded, read-only heuristic audit. No secret, path, Git stderr or raw finding is emitted."""
import argparse
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

MAX_BLOB = 8 * 1024 * 1024
MAX_TOTAL = 256 * 1024 * 1024
MAX_OBJECTS = 100_000
RULES = {
    "private_key": re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----"),
    "github_token": re.compile(rb"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,})\b"),
    "aws_key_id": re.compile(rb"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"),
    "telegram_token": re.compile(rb"\b[0-9]{8,12}:AA[A-Za-z0-9_-]{30,}\b"),
    "tailscale_key": re.compile(rb"\b(?:tskey-auth-|tskey-api-)[A-Za-z0-9_-]{15,}\b"),
    "credential_url": re.compile(rb"(?i)\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?)://[^\s:/@]+:[^\s/@]+@"),
    "provider_assignment": re.compile(rb'''(?im)\b(?:ALPACA_(?:API_)?(?:KEY|SECRET)(?:_ID)?|APCA_API_(?:KEY_ID|SECRET_KEY)|TELEGRAM_BOT_TOKEN|GMAIL_APP_PASSWORD|BINANCE_(?:API_KEY|API_SECRET)|DATABASE_PASSWORD)\s*[=:]\s*["']?[A-Za-z0-9_+/=-]{16,}["']?'''),
}
OID = re.compile(rb"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")


def git(root, *args, data=None):
    # Never expose git stderr, arguments or raw output in errors/logs.
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GIT_NO_REPLACE_OBJECTS": "1", "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull, "GIT_OPTIONAL_LOCKS": "0", "GIT_NO_LAZY_FETCH": "1"}
    return subprocess.run(["git", "-C", str(root), *args], input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True, timeout=60, env=env).stdout


# Diagnostic output is deliberately an allowlisted vocabulary. Never emit userinfo,
# host names, raw paths, object IDs, commit IDs or source lines in public CI.
GENERIC_USER = {b"user", b"username", b"test", b"dummy", b"example", b"placeholder", b"postgres", b"your_user", b"your_username", b"db_user"}
GENERIC_PASS = {b"pass", b"password", b"test", b"dummy", b"example", b"placeholder", b"changeme", b"your_password", b"db_password", b"postgres"}
PLACEHOLDER_HOST = {b"host", b"hostname", b"server", b"db_host", b"your_host", b"example.com", b"example.org", b"example.net"}


def credential_classes(raw):
    result = []
    for match in RULES["credential_url"].finditer(raw):
        scheme, pair = match.group().split(b"://", 1)
        user, password = pair[:-1].split(b":", 1)
        generic = user.lower() in GENERIC_USER and password.lower() in GENERIC_PASS
        tail = raw[match.end():match.end()+512]
        host_match = re.match(rb"(\[[0-9a-fA-F:]+\]|[A-Za-z0-9_.-]+)(?=[:/?#\s'\"\x60;,)\]}]|$)", tail)
        host = host_match.group(1).lower().rstrip(b".") if host_match else b""
        if host in (b"localhost", b"127.0.0.1", b"[::1]"):
            host_class = "LOOPBACK"
        elif host in PLACEHOLDER_HOST or host.endswith((b".example", b".invalid", b".test")):
            host_class = "PLACEHOLDER_OR_RESERVED"
        else:
            host_class = "OTHER_OR_UNKNOWN"
        label = "PLACEHOLDER_CANDIDATE" if generic and host_class == "PLACEHOLDER_OR_RESERVED" else "LOCAL_TEST_CANDIDATE" if generic and host_class == "LOOPBACK" else "UNRESOLVED"
        result.append({"scheme": scheme.decode("ascii").lower(), "userinfo": "GENERIC_PAIR" if generic else "OTHER_OR_UNKNOWN", "host_class": host_class, "assessment": label})
    return result


def head_blob_ids(root):
    result = set()
    for entry in git(root, "ls-tree", "-r", "-z", "HEAD").split(b"\x00"):
        if not entry:
            continue
        meta = entry.split(b"\t", 1)[0].split()
        if len(meta) == 3 and meta[1] == b"blob" and OID.fullmatch(meta[2]):
            result.add(meta[2])
    return result


def credential_summary(root, oid, kind, raw, current):
    details = credential_classes(raw)
    # Representative historical path is used only to classify context in memory.
    # Paths/ref names may themselves contain sensitive data and are never emitted.
    # Find-object yields change commits, not every commit containing the object.
    context = "COMMIT_OR_TAG" if kind != b"blob" else "OTHER_OR_UNKNOWN"
    change_count = None
    if kind == b"blob":
        commits = git(root, "log", "--all", "--no-patch", "--format=%H", "--find-object="+oid.decode("ascii")).splitlines()
        commits = [x for x in commits if OID.fullmatch(x)]
        change_count = len(commits)
        categories = set()
        for commit in commits[:20]:
            for entry in git(root, "ls-tree", "-r", "-z", commit.decode("ascii")).split(b"\x00"):
                if b"\t" not in entry:
                    continue
                metadata, path = entry.split(b"\t", 1)
                if metadata.split()[-1:] != [oid]:
                    continue
                lower = path.lower()
                if re.search(rb"(?:^|/)(?:tests?|fixtures?|__tests__)(?:/|$)|(?:\.test\.|\.spec\.)", lower):
                    categories.add("TEST_OR_FIXTURE")
                elif lower.endswith((b".md", b".txt", b".rst")):
                    categories.add("DOCUMENTATION")
                elif b".env" in lower or b"config" in lower:
                    categories.add("CONFIG")
                else:
                    categories.add("OTHER_SOURCE")
        if categories:
            context = "+".join(sorted(categories))
    counts = {}
    for detail in details:
        key = tuple(detail[k] for k in ("scheme", "userinfo", "host_class", "assessment"))
        counts[key] = counts.get(key, 0) + 1
    return {"object_kind": kind.decode("ascii"), "present_in_head": oid in current, "source_category": context, "object_change_commits": change_count, "match_count": len(details), "class_counts": [{"scheme": k[0], "userinfo": k[1], "host_class": k[2], "assessment": k[3], "count": n} for k,n in sorted(counts.items())]}

def audit(root, max_blob=MAX_BLOB, max_total=MAX_TOTAL):
    if git(root, "rev-parse", "--is-shallow-repository").strip() != b"false":
        return {"status": "UNKNOWN", "reason": "shallow_history"}
    refs = git(root, "for-each-ref", "--format=%(objectname)", "refs/heads", "refs/remotes", "refs/tags").splitlines()
    # HEAD may be detached in CI. Include it explicitly, deduplicate refs.
    refs.append(git(root, "rev-parse", "HEAD").strip())
    refs = sorted(set(refs))
    if not refs or not all(OID.fullmatch(x) for x in refs):
        raise ValueError("invalid_ref")
    objects = git(root, "rev-list", "--objects", "--no-object-names", "--stdin", data=b"\n".join(refs)+b"\n").splitlines()
    objects = list(dict.fromkeys(objects))
    if len(objects) > MAX_OBJECTS:
        return {"status": "UNKNOWN", "reason": "object_limit", "reachable_objects": len(objects)}
    if not all(OID.fullmatch(x) for x in objects):
        raise ValueError("invalid_object")
    meta = git(root, "cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)", data=b"\n".join(objects)+b"\n").splitlines()
    if len(meta) != len(objects):
        raise ValueError("incomplete_metadata")
    counts = {k: 0 for k in RULES}
    current = head_blob_ids(root)
    current.add(git(root, "rev-parse", "HEAD").strip())
    credential_findings = []
    out = {"reachable_objects": len(objects), "unique_ref_tips": len(refs), "blobs": 0, "commits_and_tags": 0, "scanned": 0, "skipped_size": 0, "skipped_binary": 0, "lfs_pointers": 0, "matching_objects": 0, "scanned_bytes": 0}
    for expected, row in zip(objects, meta):
        parts = row.split()
        if len(parts) != 3 or parts[0] != expected or not parts[2].isdigit():
            raise ValueError("missing_object")
        oid, kind, size_b = parts
        if kind not in (b"blob", b"commit", b"tag"):
            continue
        out["blobs" if kind == b"blob" else "commits_and_tags"] += 1
        size = int(size_b)
        if size > max_blob or out["scanned_bytes"] + size > max_total:
            out["skipped_size"] += 1
            continue
        raw = git(root, "cat-file", kind.decode("ascii"), oid.decode("ascii"))
        if len(raw) != size:
            raise ValueError("size_mismatch")
        out["scanned_bytes"] += size
        if b"\x00" in raw or raw.startswith((b"PK\x03\x04", b"\x1f\x8b", b"%PDF-")):
            out["skipped_binary"] += 1
            continue
        try:
            raw.decode("utf-8")
        except UnicodeDecodeError:
            out["skipped_binary"] += 1
            continue
        if raw.startswith(b"version https://git-lfs.github.com/spec/v1\n"):
            out["lfs_pointers"] += 1
        out["scanned"] += 1
        matched = [name for name, pattern in RULES.items() if pattern.search(raw)]
        for name in matched:
            counts[name] += 1
        out["matching_objects"] += bool(matched)
        if "credential_url" in matched and len(credential_findings) < 20:
            credential_findings.append(credential_summary(root, oid, kind, raw, current))
    out["credential_findings"] = credential_findings
    out["credential_findings_truncated"] = counts["credential_url"] > len(credential_findings)
    out["rule_object_counts"] = counts
    out["status"] = "REVIEW_REQUIRED" if out["matching_objects"] else "UNKNOWN" if any(out[k] for k in ("skipped_size", "skipped_binary", "lfs_pointers")) else "NO_HEURISTIC_MATCH"
    # NO_HEURISTIC_MATCH never means no secret; coverage is limited to patterns and reachable text.
    return out


def self_test():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        git(root, "init", "-q")
        git(root, "config", "user.name", "Synthetic Test")
        git(root, "config", "user.email", "synthetic@example.invalid")
        (root / "clean.txt").write_text("only a synthetic clean fixture\n", encoding="utf-8")
        git(root, "add", "--", "clean.txt")
        git(root, "commit", "-qm", "synthetic clean")
        assert audit(root)["status"] == "NO_HEURISTIC_MATCH"
        # Construct only a fake token, never use a real credential.
        (root / "fixture.txt").write_text("gh" + "p_" + "x" * 36, encoding="utf-8")
        git(root, "add", "--", "fixture.txt")
        git(root, "commit", "-qm", "synthetic positive")
        git(root, "rm", "-q", "--", "fixture.txt")
        git(root, "commit", "-qm", "synthetic removal")
        result = audit(root)
        assert result["status"] == "REVIEW_REQUIRED" and result["rule_object_counts"]["github_token"] == 1
        limited = audit(root, max_blob=8)
        assert limited["status"] == "UNKNOWN" and limited["skipped_size"] > 0
        assert "fixture.txt" not in json.dumps(result)
        (root / "binary.dat").write_bytes(b"\x00" * 32)
        git(root, "add", "--", "binary.dat")
        git(root, "commit", "-qm", "synthetic binary")
        assert audit(root)["skipped_binary"] == 1
        # Build examples from separate fragments so the audit code itself is not a fixture hit.
        proto = "postgresql" + "://"
        sample = proto + "user" + ":" + "password" + "@" + "example.invalid" + "/db"
        local = proto + "user" + ":" + "password" + "@" + "localhost" + "/db"
        unresolved = proto + "sample-account" + ":" + "synthetic-not-a-real-secret" + "@" + "other-host" + "/db"
        assert credential_classes(sample.encode())[0]["assessment"] == "PLACEHOLDER_CANDIDATE"
        assert credential_classes(local.encode())[0]["assessment"] == "LOCAL_TEST_CANDIDATE"
        assert credential_classes(unresolved.encode())[0]["assessment"] == "UNRESOLVED"
        (root / "fixture.test.txt").write_text(sample, encoding="utf-8")
        git(root, "add", "--", "fixture.test.txt")
        git(root, "commit", "-qm", "synthetic URL fixture")
        found = audit(root)["credential_findings"]
        assert len(found) == 1 and found[0]["present_in_head"] and found[0]["source_category"] == "TEST_OR_FIXTURE"
        safe = json.dumps(found)
        assert sample not in safe and "example.invalid" not in safe and "fixture.test.txt" not in safe and "password" not in safe
        git(root, "rm", "-q", "--", "fixture.test.txt")
        git(root, "commit", "-qm", "synthetic URL removal")
        assert not audit(root)["credential_findings"][0]["present_in_head"]
    return {"self_test": "PASS", "checks": 11}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--repo", type=Path)
    args = parser.parse_args()
    try:
        if args.self_test:
            result = self_test()
        elif args.repo is not None:
            result = audit(args.repo)
        else:
            parser.error("choose --self-test or --repo")
        print(json.dumps(result, sort_keys=True))
        return 0
    except Exception:
        print('{"status":"UNKNOWN","reason":"audit_execution_failed"}')
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
