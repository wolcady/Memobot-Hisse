"""CLD-002 offline metadata-only dataset admission reference. No egress."""
import json
import re
import runpy
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs/v6"
PUBLIC = runpy.run_path(str(ROOT / "scripts/v6-public-gate.py"))
RIGHTS = PUBLIC["rights_allowed"]
CLASSES = {"SYNTHETIC_FIXTURE", "PERMITTED_AGGREGATE"}
PUBLIC_FIELDS = {
    "content_class", "contains_private", "contains_secret", "quota_bypass",
    "unauthorized_access", "paid_fallback", "surface", "code_sha",
    "manifest_sha256", "payload_sha256", "destination", "trusted_commit",
    "security_scan_pass", "manifest_verified", "complete", "code_license_verified",
    "provenance_verified", "source_ids", "source_free_available", "source_scope",
    "training_used", "cloud_job",
}
CLASS_FIELDS = {
    "dataset_id", "engine", "origin", "contains_trade_log",
    "contains_account_identifier", "contains_private_location",
}


def verdict(reason):
    # Neither a synthetic positive nor an unverified metadata record is permission.
    return {"reason": reason, "reference_eligible": reason == "ELIGIBLE_REFERENCE_ONLY",
            "transfer_allowed": False, "research_activation_allowed": False,
            "model_activation_allowed": False}


def load(name):
    return json.loads((DOCS / name).read_text(encoding="utf-8"))


def index(register, key="id"):
    rows = register["records"]
    if not isinstance(rows, list) or len(rows) > 10000:
        raise ValueError("invalid register")
    by = {row[key]: row for row in rows}
    if len(by) != len(rows):
        raise ValueError("duplicate register identity")
    return by


def evaluate_reference(q, *, source_policy, source_register, dataset_register,
                       public_policy, cost_policy, cost_job, snapshot, now):
    """Only evaluates metadata. Injected evidence is never independently trusted."""
    if not isinstance(q, dict) or set(q) != PUBLIC_FIELDS | CLASS_FIELDS:
        return verdict("BLOCKED_SECURITY")
    if any(q[k] is not False for k in ("contains_private", "contains_secret",
            "contains_trade_log", "contains_account_identifier", "contains_private_location")):
        return verdict("BLOCKED_PRIVATE_DATA")
    if not isinstance(q["content_class"], str) or q["content_class"] not in CLASSES:
        return verdict("BLOCKED_PRIVATE_DATA")
    if q["engine"] not in ("BIST", "US", "OPT") or q["surface"] != "RUNNER_INPUT":
        return verdict("BLOCKED_SECURITY")
    if (not isinstance(q["destination"], str) or len(q["destination"]) > 200
            or not re.fullmatch(r"[A-Za-z0-9.-]+/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)?", q["destination"])):
        return verdict("BLOCKED_SECURITY")
    if (not isinstance(q["source_scope"], str) or not 1 <= len(q["source_scope"]) <= 160
            or not re.fullmatch(r"[A-Za-z0-9_.:-]+", q["source_scope"])):
        return verdict("BLOCKED_LICENSE")
    if q["training_used"] is not False:
        # CLD-002 input admission is not a training approval.
        return verdict("BLOCKED_LICENSE")
    ids = q["source_ids"]
    if not isinstance(ids, list) or len(ids) > 1 or any(
            not isinstance(s, str) or not re.fullmatch(r"V6-SRC-[0-9]{4}", s) for s in ids):
        return verdict("BLOCKED_LICENSE")
    try:
        sources = index(source_register)
        rights = index(source_policy, "source_id")
        datasets = index(dataset_register)
    except (TypeError, ValueError, KeyError, AttributeError):
        return verdict("BLOCKED_SECURITY")
    if q["content_class"] == "SYNTHETIC_FIXTURE":
        if (q["origin"] != "SYNTHETIC_GENERATED" or ids or q["dataset_id"] is not None
                or q["source_scope"] != "synthetic-only"):
            return verdict("BLOCKED_LICENSE")
    else:
        # Existing dataset schema has exactly one source_id. Multi-source lineage
        # cannot be silently flattened: CLD-004 must introduce its manifest.
        if (q["origin"] != "PROVIDER_DERIVED" or len(ids) != 1
                or not isinstance(q["dataset_id"], str)
                or not re.fullmatch(r"V6-D-" + q["engine"] + r"-[0-9]{4}", q["dataset_id"])):
            return verdict("BLOCKED_LICENSE")
        source = sources.get(ids[0])
        row = rights.get(ids[0])
        ds = datasets.get(q["dataset_id"])
        if isinstance(source, dict) and source.get("status") == "BLOCKED_FREE_DATA":
            return verdict("BLOCKED_FREE_DATA")
        if (not isinstance(source, dict) or not isinstance(row, dict)
                or source.get("status") != row.get("source_status")
                or not isinstance(source.get("license"), str) or not source["license"].strip()
                or not isinstance(ds, dict) or ds.get("engine") != q["engine"]
                or ds.get("source_id") != ids[0] or ds.get("status") not in ("REGISTERED", "CI_PASSED", "DONE")
                or not isinstance(ds.get("evidence"), list) or not ds["evidence"]
                or any(not isinstance(e, str) or not e.strip() for e in ds["evidence"])):
            return verdict("BLOCKED_LICENSE")
        # Research input may persist; require retention in addition to cloud
        # and redistribution. No model training implied.
        if not RIGHTS(row, "PERSONAL_NON_COMMERCIAL",
                      ["acquisition", "retention", "cloud", "redistribution"], q["source_scope"]):
            return verdict("BLOCKED_LICENSE")
    request = {key: q[key] for key in PUBLIC_FIELDS}
    # Dataset classification/identity is checked above. SEC-006 approval binds
    # exact content/manifest digest, destination, source scope and source IDs.
    # The real byte-to-manifest binding is deliberately not implemented here.
    # Additional CLD-002 approval fields bind dataset classification and engine.
    approvals = public_policy["approved_publications"]
    if not isinstance(approvals, list):
        return verdict("BLOCKED_APPROVAL")
    matching = [a for a in approvals if isinstance(a, dict)
                and all(k in a and a[k] == q[k] for k in CLASS_FIELDS)]
    result = PUBLIC["evaluate"](public_policy, request, matching,
                                rights, cost_policy, cost_job, snapshot, now)
    return verdict(result)


def evaluate_current(q, cost_job=None, snapshot=None, now=None):
    """Real policy baseline only; no caller-injected approvals, files or network."""
    return evaluate_reference(q, source_policy=load("SEC-004-RIGHTS-POLICY.json"),
        source_register=load("SOURCE_REGISTER.json"), dataset_register=load("DATASET_REGISTER.json"),
        public_policy=load("SEC-006-PUBLIC-POLICY.json"), cost_policy=load("SEC-005-ZERO-COST-POLICY.json"),
        cost_job=cost_job, snapshot=snapshot, now=now or datetime.now(timezone.utc))
