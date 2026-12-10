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

# Offline reference only: planning ceilings, not a network/rate-limiter implementation.
MONTHLY_CAPS = {"eod": 22, "quotes": 88, "history": 300, "actions": 200, "kap_tests": 190}
RESERVE = 200
BENCHMARK_CREDITS = 2

def benchmark_admitted(row, scope, monthly_remaining, rate_remaining, planned_cost, category_remaining, recent_requests):
    values = (monthly_remaining, rate_remaining, planned_cost, category_remaining, recent_requests)
    if any(type(v) is not int or v < 0 for v in values):
        return False
    return (ready(row, scope, monthly_remaining, True)
            and 0 < planned_cost <= BENCHMARK_CREDITS
            and monthly_remaining <= 1000
            and monthly_remaining - planned_cost >= RESERVE
            and planned_cost <= category_remaining
            and 0 < rate_remaining <= 10
            and recent_requests + planned_cost <= 8
            and rate_remaining >= planned_cost)

def quota_self_test():
    assert sum(MONTHLY_CAPS.values()) + RESERVE == 1000
    scope = "synthetic-fixture-only"
    row = {"source_status": "CANDIDATE",
           "rights": {"acquisition": "ALLOW", "retention": "ALLOW"},
           "authorization": {"purpose": purpose, "scope": scope, "rights_evidence": "synthetic",
                             "approval_ref": "synthetic", "operations": operations}}
    args = (202, 2, 2, 2, 6)
    assert benchmark_admitted(row, scope, *args)
    for bad in ((201,2,2,2,6),(202,1,2,2,6),(202,2,3,3,5),
                (202,2,2,1,6),(202,2,2,2,7),(None,2,2,2,6),
                (202,2,None,2,6),(202,True,2,2,6),(202,2,0,2,6),
                (1001,2,2,2,6),(202,11,2,2,6)):
        assert not benchmark_admitted(row, scope, *bad)
    actual = json.loads((ROOT / "docs" / "v6" / "SEC-004-RIGHTS-POLICY.json").read_text(encoding="utf-8"))
    burkut = next(r for r in actual["records"] if r["source_id"] == "V6-SRC-0019")
    assert not benchmark_admitted(burkut, scope, *args)
    print("BDA-001 FREE benchmark admission: synthetic positive and 12 negative controls PASS; real benchmark NOT RUN.")

if __name__ == "__main__":
    self_test()
    quota_self_test()
