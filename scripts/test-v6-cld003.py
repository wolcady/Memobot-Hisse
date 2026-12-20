import copy
import hashlib
import runpy
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
G=runpy.run_path(str(ROOT/"scripts/v6-cld003-route.py"))
NOW=datetime(2026,12,20,tzinfo=timezone.utc)


class Routes(unittest.TestCase):
    def setUp(self):
        self.p={k:G["load"](v) for k,v in {
            "route_policy":"CLD-003-ROUTE-POLICY.json","source_policy":"SEC-004-RIGHTS-POLICY.json",
            "source_register":"SOURCE_REGISTER.json","dataset_register":"DATASET_REGISTER.json",
            "public_policy":"SEC-006-PUBLIC-POLICY.json","cost_policy":"SEC-005-ZERO-COST-POLICY.json"}.items()}
        self.p["now"]=NOW
        self.p["cost_job"]=dict(runner="ubuntu-latest", standard_hosted=True,purpose=self.p["cost_policy"]["allowed_workload"],
            terms_verified=True,rights_verified=True,publication_approved=True,paid_api=False,paid_llm=False,paid_storage=False,
            paid_fallback=False,heavy_local_fallback=False,keepalive=False,timeout_minutes=60,soft_deadline_minutes=50,incremental_charge_cents=0)
        self.p["snapshot"]=dict(budget_hard_stop_verified=True,additional_budget_cents=0,quota_verified=True,
            account_scope_verified=True,shared_lease_held=True,observed_at=NOW.isoformat(),active_heavy_jobs=0,visibility="private",
            compute_cents=dict(included=100,used=0,reserved=0,requested=1),
            storage_byte_hours=dict(included=1000,used=0,reserved=0,requested=1))
        self.q=dict(route="PRIVATE_SOURCE",engine="BIST",source_id="V6-SRC-9999",scope="fixture-feed",
            content_class="LICENSED_MARKET_INPUT",training_requested=False,code_sha="a"*40,manifest_sha256="b"*64,
            payload_sha256="c"*64,destination_sha256="d"*64)
        self.q.update({k:True for k in G["TRUE_FLAGS"]})
        self.q.update({k:False for k in G["FALSE_FLAGS"]})
        self.p["source_register"]["records"].append(dict(id="V6-SRC-9999",status="REGISTERED",license="fixture"))
        ops=["acquisition","retention","cloud","redistribution","model_training"]
        self.row=dict(source_id="V6-SRC-9999",source_status="REGISTERED",rights={k:"ALLOW" for k in ops},
            authorization=dict(purpose="PERSONAL_NON_COMMERCIAL",scope="fixture-feed",rights_evidence="fixture",
                approval_ref="fixture",operations=ops))
        self.p["source_policy"]["records"].append(self.row)
        self.approve()

    def approve(self):
        self.p["route_policy"]["approved_routes"]=[dict(self.q,status="APPROVED",explicit_owner_approval=True,
            approval_ref="fixture",approved_at=(NOW-timedelta(minutes=1)).isoformat(),expires_at=(NOW+timedelta(minutes=1)).isoformat())]

    def check(self, expected, **changes):
        r=G["evaluate_reference"](dict(self.q,**changes),**self.p)
        self.assertEqual(r["reason"],expected)
        self.assertEqual(r["reference_eligible"],expected=="ELIGIBLE_REFERENCE_ONLY")
        for k,v in r.items():
            if k.endswith("_allowed"): self.assertIs(v,False)

    def public(self):
        self.q.update(route="PUBLIC_SOURCE",content_class="PERMITTED_AGGREGATE",destination_sha256=hashlib.sha256(b"fixture.invalid/research").hexdigest())
        self.p["snapshot"]["visibility"]="public"
        self.p["dataset_register"]["records"].append(dict(id="V6-D-BIST-9999",engine="BIST",source_id="V6-SRC-9999",status="REGISTERED",evidence=["fixture"]))
        q=dict(content_class="PERMITTED_AGGREGATE",contains_private=False,contains_secret=False,quota_bypass=False,
            unauthorized_access=False,paid_fallback=False,surface="RUNNER_INPUT",code_sha="a"*40,manifest_sha256="b"*64,
            payload_sha256="c"*64,destination="fixture.invalid/research",trusted_commit=True,security_scan_pass=True,
            manifest_verified=True,complete=True,code_license_verified=True,provenance_verified=True,source_ids=["V6-SRC-9999"],
            source_free_available=True,source_scope="fixture-feed",training_used=False,cloud_job=True,dataset_id="V6-D-BIST-9999",
            engine="BIST",origin="PROVIDER_DERIVED",contains_trade_log=False,contains_account_identifier=False,contains_private_location=False)
        self.p["public_input"]=q
        self.p["public_policy"]["approved_publications"]=[dict(q,status="APPROVED",explicit_owner_approval=True,approval_ref="fixture",
            approved_at=(NOW-timedelta(minutes=1)).isoformat(),expires_at=(NOW+timedelta(minutes=1)).isoformat())]
        self.approve()

    def test_private_reference_no_public_right_needed(self):
        self.row["rights"]["redistribution"]="DENY"
        self.check("ELIGIBLE_REFERENCE_ONLY")

    def test_training_separate_operation(self):
        self.q["training_requested"]=True
        self.approve()
        self.check("ELIGIBLE_REFERENCE_ONLY")
        self.row["rights"]["model_training"]="UNKNOWN"
        self.check("BLOCKED_LICENSE")

    def test_required_rights(self):
        for op in ("acquisition","retention","cloud"):
            self.row["rights"][op]="UNKNOWN"
            self.check("BLOCKED_LICENSE")
            self.row["rights"][op]="ALLOW"

    def test_private_approval_and_expiry(self):
        self.check("BLOCKED_PRIVATE_DATA",destination_sha256="e"*64)
        self.p["route_policy"]["approved_routes"][0]["expires_at"]=NOW.isoformat()
        self.check("BLOCKED_PRIVATE_DATA")

    def test_private_sensitive_data_and_unknown(self):
        for flag in G["FALSE_FLAGS"][:4]:
            for val in (True,None):
                self.check("BLOCKED_PRIVATE_DATA",**{flag:val})
        self.check("BLOCKED_PRIVATE_DATA",classification_verified=False)
        self.check("BLOCKED_PRIVATE_DATA",content_class="PRIVATE_TRADES")

    def test_bounded_and_zero_cost(self):
        self.check("BLOCKED_SECURITY",bounded_request=False)
        self.check("BLOCKED_FREE_DATA",free_entitlement_verified=False)
        self.p["cost_job"]["paid_api"]=True
        self.check("BLOCKED_FREE_DATA")

    def test_no_automatic_fallback(self):
        self.check("BLOCKED_PRIVATE_DATA",route="LOCAL")
        self.p["snapshot"]["visibility"]="public"
        self.check("BLOCKED_FREE_DATA")

    def test_public_reference_requires_both_gates(self):
        self.public()
        self.check("ELIGIBLE_REFERENCE_ONLY")
        self.p["public_policy"]["approved_publications"]=[]
        self.check("BLOCKED_APPROVAL")

    def test_public_rejects_raw_and_unverified_redistribution(self):
        self.public()
        self.check("BLOCKED_PRIVATE_DATA",content_class="LICENSED_MARKET_INPUT")
        self.row["rights"]["redistribution"]="DENY"
        self.check("BLOCKED_LICENSE")

    def test_public_exact_identity(self):
        self.public()
        self.p["public_input"]["manifest_sha256"]="e"*64
        self.check("BLOCKED_SECURITY")

    def test_no_raw_endpoint_or_secret_fields(self):
        self.check("BLOCKED_SECURITY",url="fixture")
        self.check("BLOCKED_SECURITY",credential="fixture")
        self.check("BLOCKED_SECURITY",code_sha="bad")

    def test_current_all_sources_fail_closed(self):
        p=G["load"]("CLD-003-ROUTE-POLICY.json")
        self.assertEqual(p["approved_routes"],[])
        for row in G["load"]("SEC-004-RIGHTS-POLICY.json")["records"]:
            r=G["evaluate_current"](dict(self.q,source_id=row["source_id"]),self.p["cost_job"],self.p["snapshot"],NOW)
            self.assertIn(r["reason"],("BLOCKED_LICENSE","BLOCKED_FREE_DATA","BLOCKED_PRIVATE_DATA"))
            self.assertFalse(r["acquisition_allowed"])
            self.assertFalse(r["training_allowed"])


if __name__=="__main__":
    unittest.main()
