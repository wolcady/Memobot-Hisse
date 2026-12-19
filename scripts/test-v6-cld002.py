"""Focused offline CLD-002 tests, synthetic identities and metadata only."""
import copy
import runpy
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
G = runpy.run_path(str(ROOT / "scripts/v6-cld002-admission.py"))
NOW = datetime(2026, 12, 20, tzinfo=timezone.utc)


class AdmissionTests(unittest.TestCase):
    def setUp(self):
        self.p = {name: G["load"](file) for name, file in {
            "source_policy": "SEC-004-RIGHTS-POLICY.json",
            "source_register": "SOURCE_REGISTER.json",
            "dataset_register": "DATASET_REGISTER.json",
            "public_policy": "SEC-006-PUBLIC-POLICY.json",
            "cost_policy": "SEC-005-ZERO-COST-POLICY.json",
        }.items()}
        self.q = dict(content_class="SYNTHETIC_FIXTURE", contains_private=False,
            contains_secret=False, quota_bypass=False, unauthorized_access=False, paid_fallback=False,
            surface="RUNNER_INPUT", code_sha="a"*40, manifest_sha256="b"*64, payload_sha256="c"*64,
            destination="synthetic.invalid/research", trusted_commit=True, security_scan_pass=True,
            manifest_verified=True, complete=True, code_license_verified=True, provenance_verified=True,
            source_ids=[], source_free_available=True, source_scope="synthetic-only", training_used=False,
            cloud_job=True, dataset_id=None, engine="BIST", origin="SYNTHETIC_GENERATED",
            contains_trade_log=False, contains_account_identifier=False, contains_private_location=False)
        self.p["cost_job"] = dict(runner="ubuntu-latest", standard_hosted=True,
            purpose=self.p["cost_policy"]["allowed_workload"], terms_verified=True, rights_verified=True,
            publication_approved=True, paid_api=False, paid_llm=False, paid_storage=False, paid_fallback=False,
            heavy_local_fallback=False, keepalive=False, timeout_minutes=60, soft_deadline_minutes=50,
            incremental_charge_cents=0)
        self.p["snapshot"] = dict(budget_hard_stop_verified=True, additional_budget_cents=0,
            quota_verified=True, account_scope_verified=True, shared_lease_held=True, observed_at=NOW.isoformat(),
            active_heavy_jobs=0, visibility="public",
            compute_cents=dict(included=0, used=0, reserved=0, requested=0),
            storage_byte_hours=dict(included=1000, used=0, reserved=0, requested=1))
        self.p["now"] = NOW
        self.approve()

    def approve(self):
        self.p["public_policy"]["approved_publications"] = [dict(self.q,
            status="APPROVED", explicit_owner_approval=True, approval_ref="fixture approval",
            approved_at=(NOW-timedelta(minutes=1)).isoformat(), expires_at=(NOW+timedelta(minutes=1)).isoformat())]

    def derived(self):
        self.q.update(content_class="PERMITTED_AGGREGATE", origin="PROVIDER_DERIVED",
                      source_scope="fixture-feed", source_ids=["V6-SRC-9999"], dataset_id="V6-D-BIST-9999")
        self.p["source_register"]["records"].append(dict(id="V6-SRC-9999",status="REGISTERED",license="fixture"))
        self.p["source_policy"]["records"].append(dict(source_id="V6-SRC-9999",source_status="REGISTERED",
            rights={op:"ALLOW" for op in ("acquisition","retention","cloud","redistribution")},
            authorization=dict(purpose="PERSONAL_NON_COMMERCIAL",scope="fixture-feed",
                rights_evidence="fixture",approval_ref="fixture",
                operations=["acquisition","retention","cloud","redistribution"])))
        self.p["dataset_register"]["records"].append(dict(id="V6-D-BIST-9999",engine="BIST",
            source_id="V6-SRC-9999",status="REGISTERED",evidence=["fixture"]))
        self.approve()

    def check(self, expected, **changes):
        r = G["evaluate_reference"](dict(self.q, **changes), **self.p)
        self.assertEqual(r["reason"], expected)
        self.assertEqual(r["reference_eligible"], expected=="ELIGIBLE_REFERENCE_ONLY")
        for k in ("transfer_allowed","research_activation_allowed","model_activation_allowed"):
            self.assertFalse(r[k])

    def test_synthetic_three_engines(self):
        for engine in ("BIST","US","OPT"):
            self.q["engine"] = engine
            self.approve()
            self.check("ELIGIBLE_REFERENCE_ONLY")

    def test_raw_sensitive_and_unknown_classes(self):
        for cls in ("PRIVATE_TRADES","PRIVATE_ACCOUNT","CREDENTIAL","DATABASE","BACKUP",
                    "RAW_MARKET_DATA","RUNTIME_CONFIG","UNKNOWN","VERIFIED_MODEL_CANDIDATE"):
            self.check("BLOCKED_PRIVATE_DATA", content_class=cls)

    def test_private_flags_and_unknown(self):
        for flag in ("contains_private","contains_secret","contains_trade_log",
                     "contains_account_identifier","contains_private_location"):
            for value in (True,None,"false"):
                self.check("BLOCKED_PRIVATE_DATA", **{flag:value})

    def test_metadata_only(self):
        self.check("BLOCKED_SECURITY", raw_payload="fixture")
        self.check("BLOCKED_SECURITY", surface="LOG")
        self.check("BLOCKED_SECURITY", engine="UNKNOWN")
        self.check("BLOCKED_SECURITY", destination="C:\\private\\fixture")
        self.check("BLOCKED_LICENSE", source_scope="private/path")

    def test_synthetic_cannot_relabel_provider(self):
        self.check("BLOCKED_LICENSE", origin="PROVIDER_DERIVED")
        self.check("BLOCKED_LICENSE", source_ids=["V6-SRC-0001"])
        self.check("BLOCKED_LICENSE", dataset_id="V6-D-BIST-0001")
        self.check("BLOCKED_LICENSE", training_used=True)

    def test_derived_positive_reference(self):
        self.derived()
        self.check("ELIGIBLE_REFERENCE_ONLY")

    def test_derived_exact_registry_lineage(self):
        self.derived()
        for change in (dict(engine="US"),dict(dataset_id="V6-D-BIST-1234"),
                       dict(source_ids=[]),dict(source_ids=["V6-SRC-9999","V6-SRC-0001"]),
                       dict(source_ids=["V6-SRC-0001"]),dict(origin="SYNTHETIC_GENERATED")):
            self.check("BLOCKED_LICENSE", **change)
        self.p["dataset_register"]["records"][0]["status"]="PLANNED"
        self.check("BLOCKED_LICENSE")

    def test_each_source_operation_required(self):
        self.derived()
        row=self.p["source_policy"]["records"][-1]
        for op in ("acquisition","retention","cloud","redistribution"):
            for state in ("DENY","UNKNOWN","CONDITIONAL","DENY_PENDING"):
                with self.subTest(op=op,state=state):
                    row["rights"][op]=state
                    self.check("BLOCKED_LICENSE")
            row["rights"][op]="ALLOW"
        row["authorization"]["scope"]="other-feed"
        self.check("BLOCKED_LICENSE")

    def test_exact_public_approval_and_integrity(self):
        self.check("BLOCKED_APPROVAL", payload_sha256="d"*64)
        self.check("BLOCKED_APPROVAL", manifest_sha256="e"*64)
        self.check("BLOCKED_APPROVAL", destination="other.invalid/research")
        self.check("BLOCKED_APPROVAL", engine="US")
        self.check("BLOCKED_SECURITY", complete=False)
        self.p["public_policy"]["approved_publications"]=[]
        self.check("BLOCKED_APPROVAL")

    def test_unverified_quota(self):
        self.p["snapshot"]={}
        self.check("BLOCKED_FREE_DATA")

    def test_current_registry_empty_and_every_source_denied(self):
        # Actual committed registers only: no synthetic record added to them.
        for row in self.p["source_policy"]["records"]:
            with self.subTest(source=row["source_id"]):
                q=dict(self.q, origin="PROVIDER_DERIVED", content_class="PERMITTED_AGGREGATE",
                       source_ids=[row["source_id"]], dataset_id="V6-D-BIST-0001",source_scope="fixture-feed")
                result=G["evaluate_current"](q, self.p["cost_job"], self.p["snapshot"], NOW)
                self.assertIn(result["reason"], ("BLOCKED_LICENSE","BLOCKED_FREE_DATA"))
                self.assertFalse(result["transfer_allowed"])
        result=G["evaluate_current"](self.q,self.p["cost_job"],self.p["snapshot"],NOW)
        self.assertEqual(result["reason"],"BLOCKED_APPROVAL")
        self.assertFalse(result["transfer_allowed"])

    def test_duplicate_registry_id_denied(self):
        self.p["source_register"]["records"].append(copy.deepcopy(self.p["source_register"]["records"][0]))
        self.check("BLOCKED_SECURITY")


if __name__ == "__main__":
    unittest.main()
