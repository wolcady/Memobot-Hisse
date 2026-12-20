"""Offline CLD-003 source route preflight. No network, secrets or dispatch."""
import hashlib
import json
import re
import runpy
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs/v6"
ADMISSION = runpy.run_path(str(ROOT / "scripts/v6-cld002-admission.py"))
RIGHTS = ADMISSION["RIGHTS"]
COST = runpy.run_path(str(ROOT / "scripts/v6-zero-cost.py"))["evaluate"]
IDENTITY = ("route", "engine", "source_id", "scope", "content_class", "training_requested",
            "code_sha", "manifest_sha256", "payload_sha256", "destination_sha256")
TRUE_FLAGS = ("classification_verified", "trusted_commit", "endpoint_scope_verified",
              "free_entitlement_verified", "isolated_runner", "no_raw_egress",
              "no_secret_logging", "bounded_request")
FALSE_FLAGS = ("contains_account", "contains_trade", "contains_secret", "contains_private_location",
               "paid_fallback", "quota_bypass", "unauthorized_access")
FIELDS = set(IDENTITY + TRUE_FLAGS + FALSE_FLAGS)


def result(reason, eligible=False):
    return dict(reason=reason, reference_eligible=eligible, acquisition_allowed=False,
                training_allowed=False, transfer_allowed=False, dispatch_allowed=False,
                create_repo_allowed=False, automatic_fallback_allowed=False)


def load(name):
    return json.loads((DOCS / name).read_text(encoding="utf-8"))


def ishex(x, length):
    return isinstance(x, str) and re.fullmatch("[0-9a-f]{" + str(length) + "}", x) is not None


def approval_matches(a, q, now):
    if not isinstance(a, dict) or a.get("status") != "APPROVED" or a.get("explicit_owner_approval") is not True:
        return False
    if not isinstance(a.get("approval_ref"), str) or not a["approval_ref"].strip():
        return False
    if any(k not in a or a[k] != q[k] for k in IDENTITY):
        return False
    try:
        return datetime.fromisoformat(a["approved_at"]) <= now < datetime.fromisoformat(a["expires_at"])
    except (KeyError, TypeError, ValueError, OverflowError):
        return False


def evaluate_reference(q, *, route_policy, source_policy, source_register,
                       dataset_register, public_policy, cost_policy, cost_job,
                       snapshot, now, public_input=None):
    if not isinstance(q, dict) or set(q) != FIELDS:
        return result("BLOCKED_SECURITY")
    if any(q[k] is not False for k in FALSE_FLAGS[:4]) or q["classification_verified"] is not True:
        return result("BLOCKED_PRIVATE_DATA")
    if q["route"] not in ("PUBLIC_SOURCE", "PRIVATE_SOURCE"):
        return result("BLOCKED_PRIVATE_DATA")
    if q["content_class"] not in ("PERMITTED_AGGREGATE", "LICENSED_MARKET_INPUT"):
        return result("BLOCKED_PRIVATE_DATA")
    if q["route"] == "PUBLIC_SOURCE" and q["content_class"] != "PERMITTED_AGGREGATE":
        return result("BLOCKED_PRIVATE_DATA")
    if any(q[k] is not False for k in FALSE_FLAGS[4:]) or any(q[k] is not True for k in TRUE_FLAGS[1:] if k != "free_entitlement_verified"):
        return result("BLOCKED_SECURITY")
    if q["engine"] not in ("BIST", "US", "OPT") or type(q["training_requested"]) is not bool:
        return result("BLOCKED_SECURITY")
    if not all(ishex(q[k], n) for k, n in (("code_sha",40),("manifest_sha256",64),
            ("payload_sha256",64),("destination_sha256",64))):
        return result("BLOCKED_SECURITY")
    if not isinstance(q["source_id"], str) or not re.fullmatch(r"V6-SRC-[0-9]{4}",q["source_id"]):
        return result("BLOCKED_LICENSE")
    if not isinstance(q["scope"], str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,160}",q["scope"]):
        return result("BLOCKED_LICENSE")
    try:
        src = ADMISSION["index"](source_register).get(q["source_id"])
        row = ADMISSION["index"](source_policy, "source_id").get(q["source_id"])
    except (KeyError, TypeError, ValueError, AttributeError):
        return result("BLOCKED_SECURITY")
    if (isinstance(src,dict) and src.get("status") == "BLOCKED_FREE_DATA") or q["free_entitlement_verified"] is not True:
        return result("BLOCKED_FREE_DATA")
    if (not isinstance(src, dict) or not isinstance(row, dict)
            or src.get("status") != row.get("source_status")
            or not isinstance(src.get("license"),str) or not src["license"].strip()):
        return result("BLOCKED_LICENSE")
    required = ["acquisition", "retention", "cloud"]
    if q["route"] == "PUBLIC_SOURCE":
        required.append("redistribution")
    if q["training_requested"]:
        required.append("model_training")
    if not RIGHTS(row, "PERSONAL_NON_COMMERCIAL", required, q["scope"]):
        return result("BLOCKED_LICENSE")
    # No implicit switch to private or to a different source/destination.
    approvals = route_policy.get("approved_routes")
    if not isinstance(approvals, list) or not any(approval_matches(a,q,now) for a in approvals):
        return result("BLOCKED_PRIVATE_DATA" if q["route"] == "PRIVATE_SOURCE" else "BLOCKED_APPROVAL")
    visibility = "public" if q["route"] == "PUBLIC_SOURCE" else "private"
    if not isinstance(snapshot, dict) or snapshot.get("visibility") != visibility:
        return result("BLOCKED_FREE_DATA")
    cost = COST(cost_policy, cost_job, snapshot, now)
    if cost not in ("ELIGIBLE_REFERENCE_ONLY","ELIGIBLE_WITH_WARNING"):
        return result("BLOCKED_APPROVAL" if cost == "BLOCKED_LICENSE_OR_APPROVAL" else "BLOCKED_FREE_DATA")
    if q["route"] == "PUBLIC_SOURCE":
        # Public CLD-002 is validation-only, not a training permission.
        if q["training_requested"]:
            return result("BLOCKED_LICENSE")
        if not isinstance(public_input,dict) or not isinstance(public_input.get("destination"),str):
            return result("BLOCKED_APPROVAL")
        expected = {"engine":q["engine"],"source_ids":[q["source_id"]],"source_scope":q["scope"],
                    "content_class":q["content_class"],"code_sha":q["code_sha"],
                    "manifest_sha256":q["manifest_sha256"],"payload_sha256":q["payload_sha256"]}
        if any(public_input.get(k) != v for k,v in expected.items()) or hashlib.sha256(public_input["destination"].encode()).hexdigest() != q["destination_sha256"]:
            return result("BLOCKED_SECURITY")
        gate = ADMISSION["evaluate_reference"](public_input,source_policy=source_policy,source_register=source_register,
                   dataset_register=dataset_register,public_policy=public_policy,cost_policy=cost_policy,
                   cost_job=cost_job,snapshot=snapshot,now=now)
        if gate["reference_eligible"] is not True:
            return result(gate["reason"])
    elif public_input is not None:
        return result("BLOCKED_SECURITY")
    return result("ELIGIBLE_REFERENCE_ONLY", True)


def evaluate_current(q, cost_job=None, snapshot=None, now=None, public_input=None):
    return evaluate_reference(q,route_policy=load("CLD-003-ROUTE-POLICY.json"),
        source_policy=load("SEC-004-RIGHTS-POLICY.json"), source_register=load("SOURCE_REGISTER.json"),
        dataset_register=load("DATASET_REGISTER.json"), public_policy=load("SEC-006-PUBLIC-POLICY.json"),
        cost_policy=load("SEC-005-ZERO-COST-POLICY.json"), cost_job=cost_job,
        snapshot=snapshot, now=now or datetime.now(timezone.utc), public_input=public_input)
