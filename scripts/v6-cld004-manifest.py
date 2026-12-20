"""CLD-004 offline, bounded synthetic manifest/checkpoint reference; no execution or egress."""
import hashlib
import json
import os
import re
import tempfile
from datetime import datetime, timezone
from pathlib import Path

MAX_PARTS = 64
MAX_PART_BYTES = 1024 * 1024
MAX_TOTAL_BYTES = 4 * MAX_PART_BYTES
MAX_CHECKPOINT_BYTES = 32 * 1024
FIELDS = set("version engine experiment_id run_id dataset_id source_id feed as_of range_start range_end schema_version model_version license status missing_ranges data_revision code_sha config_sha256 cost_model_sha256 seed mode initial_state_sha256 parts expected_part_count payload_sha256 expires_at".split())
PART_FIELDS = set("id start end size sha256 input_state_sha256 output_state_sha256".split())


class Blocked(ValueError):
    """No partial result is accepted on invalid or missing evidence."""


def require(condition, reason):
    if not condition:
        raise Blocked(reason)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode("ascii")


def hexdigest(value, size=64):
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{" + str(size) + "}", value) is not None


def token(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.:-]{1,100}", value) is not None


def utc(value):
    require(isinstance(value, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", value), "INVALID_UTC")
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError as exc:
        raise Blocked("INVALID_UTC") from exc


def validate(plan, expected_manifest_sha256, now):
    require(isinstance(plan, dict) and set(plan) == FIELDS, "INVALID_MANIFEST_FIELDS")
    require(plan["version"] == "1.0.0" and plan["status"] == "SYNTHETIC_REFERENCE" and plan["license"] == "SYNTHETIC_FIXTURE_ONLY", "BLOCKED_REAL_DATA")
    require(plan["engine"] in ("BIST", "US", "OPT") and plan["mode"] in ("INDEPENDENT", "SEQUENTIAL_REFERENCE"), "INVALID_MODE")
    require(all(token(plan[k]) for k in ("experiment_id", "run_id", "dataset_id", "source_id", "feed", "schema_version", "model_version", "data_revision")), "INVALID_IDENTITY")
    require(plan["source_id"] == "SYNTHETIC_FIXTURE" and plan["feed"] == "SYNTHETIC_FIXTURE", "BLOCKED_REAL_DATA")
    require(hexdigest(plan["code_sha"], 40) and all(hexdigest(plan[k]) for k in ("config_sha256", "cost_model_sha256", "payload_sha256")), "INVALID_DIGEST")
    require(type(plan["seed"]) is int and 0 <= plan["seed"] < 2**32, "INVALID_SEED")
    require(isinstance(now, datetime) and now.tzinfo is not None and now.utcoffset() is not None, "INVALID_NOW")
    start, end, as_of, expiry = (utc(plan[k]) for k in ("range_start", "range_end", "as_of", "expires_at"))
    require(start < end <= as_of <= now < expiry, "INVALID_OR_EXPIRED_RANGE")
    require(plan["missing_ranges"] == [], "INCOMPLETE_DATASET")
    parts = plan["parts"]
    require(isinstance(parts, list) and type(plan["expected_part_count"]) is int and 1 <= len(parts) == plan["expected_part_count"] <= MAX_PARTS, "INVALID_PART_COUNT")
    sequential = plan["mode"] == "SEQUENTIAL_REFERENCE"
    prev = plan["initial_state_sha256"]
    require(hexdigest(prev) if sequential else prev is None, "INVALID_INITIAL_STATE")
    cursor, total = start, 0
    for i, part in enumerate(parts):
        require(isinstance(part, dict) and set(part) == PART_FIELDS, "INVALID_PART_FIELDS")
        require(type(part["id"]) is int and part["id"] == i, "DUPLICATE_OR_UNORDERED_PART")
        a, b = utc(part["start"]), utc(part["end"])
        require(a == cursor and a < b <= end, "PART_GAP_OVERLAP_OR_RANGE")
        cursor = b
        require(type(part["size"]) is int and 0 < part["size"] <= MAX_PART_BYTES and hexdigest(part["sha256"]), "INVALID_PART_SIZE_OR_HASH")
        total += part["size"]
        require(total <= MAX_TOTAL_BYTES, "CACHE_BUDGET_EXCEEDED")
        if sequential:
            require(part["input_state_sha256"] == prev and hexdigest(part["output_state_sha256"]), "STATE_CHAIN_MISMATCH")
            prev = part["output_state_sha256"]
        else:
            require(part["input_state_sha256"] is None and part["output_state_sha256"] is None, "UNEXPECTED_STATE")
    require(cursor == end, "PART_GAP_OVERLAP_OR_RANGE")
    require(hexdigest(expected_manifest_sha256) and digest(canonical(plan)) == expected_manifest_sha256, "MANIFEST_HASH_MISMATCH")


def frame(payload, state=b""):
    require(type(payload) is bytes and type(state) is bytes and len(payload) > 0 and 8 + len(payload) + len(state) <= MAX_PART_BYTES, "INVALID_PART_BYTES")
    return len(payload).to_bytes(8, "big") + payload + state


def verify_part(part, raw):
    require(type(raw) is bytes and len(raw) == part["size"] and digest(raw) == part["sha256"], "PART_HASH_OR_SIZE_MISMATCH")
    require(len(raw) > 8, "INVALID_FRAME")
    size = int.from_bytes(raw[:8], "big")
    require(0 < size <= len(raw) - 8, "INVALID_FRAME")
    state = raw[8 + size:]
    expected = part["output_state_sha256"]
    require((bool(state) and digest(state) == expected) if expected is not None else not state, "STATE_HASH_MISMATCH")


def atomic_write(path, raw):
    # Single-writer reference; an actual cross-run lease is a CLD-005/007 gate.
    fd, name = tempfile.mkstemp(prefix=".cld-tmp-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(raw)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(name, path)
        if os.name == "posix":
            dfd = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(dfd)
            finally:
                os.close(dfd)
    finally:
        if os.path.exists(name):
            os.unlink(name)


class FixtureStore:
    """Local disposable fixture directory, not an approved data route or model artifact store."""
    def __init__(self, root, plan, expected_manifest_sha256, now):
        validate(plan, expected_manifest_sha256, now)
        self.plan = json.loads(canonical(plan))
        self.manifest_hash = expected_manifest_sha256
        self.root = Path(root)
        require(self.root.is_dir() and not self.root.is_symlink(), "INVALID_FIXTURE_DIRECTORY")

    def _path(self, i):
        return self.root / f"part-{i:04d}.bin"

    def _read(self, path, limit):
        require(path.is_file() and not path.is_symlink() and path.stat().st_size <= limit, "UNSAFE_OR_OVERSIZE_FILE")
        with path.open("rb") as handle:
            raw = handle.read(limit + 1)
        require(len(raw) <= limit, "UNSAFE_OR_OVERSIZE_FILE")
        return raw

    def _scan(self, now):
        validate(self.plan, self.manifest_hash, now)
        checkpoint = self.root / "checkpoint.json"
        expected = {self._path(p["id"]).name for p in self.plan["parts"]}
        for path in self.root.iterdir():
            require(path.name in expected or path.name == checkpoint.name or path.name.startswith(".cld-tmp-"), "UNEXPECTED_OR_DUPLICATE_FILE")
            require(not path.is_symlink() and path.is_file(), "UNSAFE_FILE")
        present = []
        combined = hashlib.sha256()
        for part in self.plan["parts"]:
            path = self._path(part["id"])
            if path.exists():
                raw = self._read(path, MAX_PART_BYTES)
                verify_part(part, raw)
                present.append(part["id"])
                combined.update(len(raw).to_bytes(8, "big"))
                combined.update(raw)
        if self.plan["mode"] == "SEQUENTIAL_REFERENCE":
            require(present == list(range(len(present))), "SEQUENTIAL_RESUME_GAP")
        if checkpoint.exists():
            raw = self._read(checkpoint, MAX_CHECKPOINT_BYTES)
            try:
                cp = json.loads(raw)
            except (ValueError, UnicodeError, RecursionError) as exc:
                raise Blocked("CORRUPT_CHECKPOINT") from exc
            require(isinstance(cp, dict) and set(cp) == {"version", "manifest_sha256", "completed", "checksum"}, "CORRUPT_CHECKPOINT")
            checksum = cp.pop("checksum")
            require(hexdigest(checksum) and digest(canonical(cp)) == checksum and cp["version"] == "1.0.0" and cp["manifest_sha256"] == self.manifest_hash, "CHECKPOINT_HASH_MISMATCH")
            completed = cp["completed"]
            require(isinstance(completed, list) and all(type(i) is int and i in present for i in completed) and completed == sorted(set(completed)), "CHECKPOINT_MISSING_OR_DUPLICATE_PART")
        complete = len(present) == len(self.plan["parts"])
        if complete:
            require(combined.hexdigest() == self.plan["payload_sha256"], "PAYLOAD_HASH_MISMATCH")
        return present, complete

    def resume(self, now):
        present, complete = self._scan(now)
        cp = dict(version="1.0.0", manifest_sha256=self.manifest_hash, completed=present)
        cp["checksum"] = digest(canonical(cp))
        atomic_write(self.root / "checkpoint.json", canonical(cp))
        return dict(status="COMPLETE_REFERENCE_ONLY" if complete else "INCOMPLETE", completed=present,
                    missing=[p["id"] for p in self.plan["parts"] if p["id"] not in present],
                    manifest_sha256=self.manifest_hash, research_allowed=False, egress_allowed=False, model_activation_allowed=False)

    def commit_part(self, i, raw, now):
        present, _ = self._scan(now)
        require(type(i) is int and 0 <= i < len(self.plan["parts"]), "UNKNOWN_PART")
        verify_part(self.plan["parts"][i], raw)
        if i in present:
            require(self._read(self._path(i), MAX_PART_BYTES) == raw, "CONFLICTING_RETRY")
        else:
            require(self.plan["mode"] != "SEQUENTIAL_REFERENCE" or i == len(present), "SEQUENTIAL_RESUME_GAP")
            atomic_write(self._path(i), raw)
        return self.resume(now)
