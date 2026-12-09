"""SEC-004 offline reference rights gate for NEW V6 source research; not runtime authorization."""
import copy
import json
from pathlib import Path

DOCS = Path(__file__).resolve().parents[1] / "docs" / "v6"
PURPOSE = "PERSONAL_NON_COMMERCIAL"
OPERATIONS = {"acquisition", "retention", "model_training", "cloud", "redistribution"}
STATES = {"ALLOW", "DENY", "UNKNOWN", "CONDITIONAL", "DENY_PENDING"}
ELIGIBLE = {"CANDIDATE", "REGISTERED", "CI_PASSED"}
def require(condition, message):
    if not condition:
        raise ValueError(message)

def allowed(row, purpose, operations, scope):
    # A commercial-use restriction is not a veto on authorized personal use.
    # No approval or rights are inferred from source status, personal use, or CI.
    if not isinstance(row, dict) or purpose != PURPOSE or not isinstance(operations, (list, tuple, set)) or not operations:
        return False
    if any(not isinstance(op, str) or op not in OPERATIONS for op in operations):
        return False
    if row.get("source_status") not in ELIGIBLE or not isinstance(scope, str) or not scope.strip():
        return False
    rights = row.get("rights")
    auth = row.get("authorization")
    if not isinstance(rights, dict) or not isinstance(auth, dict):
        return False
    if auth.get("purpose") != PURPOSE or auth.get("scope") != scope:
        return False
    if any(not isinstance(auth.get(k), str) or not auth[k].strip() for k in ("rights_evidence", "approval_ref")):
        return False
    approved = auth.get("operations")
    if not isinstance(approved, list) or any(not isinstance(op, str) or op not in OPERATIONS for op in approved):
        return False
    return all(rights.get(op) == "ALLOW" and op in approved for op in operations)

def verify(policy, register):
    require(policy.get("schema_version") == "1.0.0" and policy.get("scope") == "NEW_V6_SOURCE_RESEARCH_ONLY", "policy scope")
    require(policy.get("purpose") == PURPOSE and policy.get("default") == "DENY", "policy default")
    records = policy["records"]
    by = {r["id"]: r["status"] for r in register["records"]}
    require(len(records) == len(by) == len({r["source_id"] for r in records}), "source identity coverage")
    require({r["source_id"] for r in records} == set(by), "source identity mismatch")
    for row in records:
        require(row["source_status"] == by[row["source_id"]], "source status mismatch")
        require(set(row["rights"]) == OPERATIONS | {"commercial"} and all(v in STATES for v in row["rights"].values()), "operation rights")
        require(bool(row["evidence"]), "source evidence")
        # This version is a baseline, not an authorization registry. Any future
        # activation requires explicit reviewed migration and provider evidence.
        require(row["authorization"] is None and "ALLOW" not in row["rights"].values(), "unreviewed source authorization")
        require(not allowed(row, PURPOSE, ["acquisition"], "unverified"), "default-deny")

def self_test():
    policy = json.loads((DOCS / "SEC-004-RIGHTS-POLICY.json").read_text(encoding="utf-8"))
    register = json.loads((DOCS / "SOURCE_REGISTER.json").read_text(encoding="utf-8"))
    verify(policy, register)
    row = {"source_status": "CANDIDATE", "rights": {op: "UNKNOWN" for op in OPERATIONS | {"commercial"}}, "authorization": {"purpose": PURPOSE, "scope": "synthetic-feed-only", "rights_evidence": "synthetic evidence", "approval_ref": "synthetic approval", "operations": ["acquisition", "retention"]}}
    row["rights"].update(acquisition="ALLOW", retention="ALLOW", commercial="DENY")
    scope = "synthetic-feed-only"
    require(allowed(row, PURPOSE, ["acquisition", "retention"], scope), "personal positive control")
    for purpose, ops, target in (("COMMERCIAL", ["acquisition"], scope), (PURPOSE, ["cloud"], scope), (PURPOSE, ["model_training"], scope), (PURPOSE, ["redistribution"], scope), (PURPOSE, ["acquisition"], "other-feed"), (PURPOSE, [], scope), (PURPOSE, ["acquisition", "bad"], scope)):
        require(not allowed(row, purpose, ops, target), "unexpected authorization")
    for value in ("DENY", "UNKNOWN", "CONDITIONAL", "DENY_PENDING"):
        bad = copy.deepcopy(row)
        bad["rights"]["acquisition"] = value
        require(not allowed(bad, PURPOSE, ["acquisition"], scope), "unverified right")
    for field in ("rights_evidence", "approval_ref", "operations"):
        bad = copy.deepcopy(row)
        del bad["authorization"][field]
        require(not allowed(bad, PURPOSE, ["acquisition"], scope), "missing approval/evidence")
    bad = copy.deepcopy(row)
    bad["source_status"] = "BLOCKED_LICENSE"
    require(not allowed(bad, PURPOSE, ["acquisition"], scope), "blocked source")
    bad = copy.deepcopy(policy)
    bad["records"][0]["rights"]["acquisition"] = "ALLOW"
    try:
        verify(bad, register)
    except ValueError:
        pass
    else:
        raise AssertionError("unreviewed policy upgrade accepted")
    print(f"SEC-004 rights gate PASS: {len(policy['records'])} source identities, synthetic personal positive and 16 negative checks; no source authorized.")

if __name__ == "__main__":
    self_test()
