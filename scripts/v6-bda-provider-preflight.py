"""BDA-001 offline provider preflight: no network, no market data, no runtime authorization."""
import copy
import json
import runpy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RIGHTS = runpy.run_path(str(ROOT / "scripts" / "v6-source-rights.py"))
allowed = RIGHTS["allowed"]
purpose = RIGHTS["PURPOSE"]
operations = ["acquisition", "retention"]
BIST_IDS = ("V6-SRC-0001", "V6-SRC-0002", "V6-SRC-0003", "V6-SRC-0004", "V6-SRC-0005", "V6-SRC-0019")

def require(condition, message):
    if not condition:
        raise ValueError(message)

def ready(row, scope, quota, free):
    # Explicit verified positive quota is required; no probes or implied unlimited quota.
    return (free is True and type(quota) is int and quota > 0
            and allowed(row, purpose, operations, scope))

def self_test():
    docs = ROOT / "docs" / "v6"
    policy = json.loads((docs / "SEC-004-RIGHTS-POLICY.json").read_text(encoding="utf-8"))
    by_id = {row["source_id"]: row for row in policy["records"]}
    # All real BIST routes remain unapproved at the BDA-001 entry baseline.
    for source_id in BIST_IDS:
        require(source_id in by_id, "missing source identity")
        require(not ready(by_id[source_id], "unverified", 1, True), "unauthorized provider")
    scope = "synthetic-fixture-only"
    row = {"source_status": "CANDIDATE",
           "rights": {"acquisition": "ALLOW", "retention": "ALLOW", "commercial": "DENY"},
           "authorization": {"purpose": purpose, "scope": scope,
                             "rights_evidence": "synthetic only", "approval_ref": "synthetic only",
                             "operations": operations}}
    require(ready(row, scope, 1, True), "synthetic positive")
    for quota in (None, 0, -1, True, 1.5, "1"):
        require(not ready(row, scope, quota, True), "invalid quota accepted")
    require(not ready(row, scope, 1, False), "paid provider accepted")
    require(not ready(row, scope, 1, None), "unknown cost accepted")
    require(not ready(row, "other-feed", 1, True), "wrong scope accepted")
    for state in ("UNKNOWN", "DENY", "CONDITIONAL", "DENY_PENDING"):
        bad = copy.deepcopy(row)
        bad["rights"]["retention"] = state
        require(not ready(bad, scope, 1, True), "unverified retention accepted")
    require(not allowed(row, purpose, ["model_training"], scope), "training without permission")
    require(not allowed(row, purpose, ["cloud"], scope), "cloud without permission")
    print("BDA-001 offline preflight PASS: 6 real identities denied, 1 synthetic positive, 15 negative controls; real provider benchmark NOT RUN.")

if __name__ == "__main__":
    self_test()
