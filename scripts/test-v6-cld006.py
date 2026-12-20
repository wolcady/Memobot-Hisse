import copy
import hashlib
import runpy
import tempfile
import unittest
from datetime import datetime,timedelta,timezone
from pathlib import Path
from unittest.mock import patch

A=runpy.run_path(str(Path(__file__).with_name("v6-cld006-artifact.py")))
M,G=A["M"],A["G"]
C,D=A["C"],A["D"]
NOW=datetime(2026,12,20,12,tzinfo=timezone.utc)
CODE="a"*40


def bundle(kind="RESULT",ids=(0,1),model_value=1,secret=False):
    payloads=[C({"fixture_value":i}) for i in range(2)]
    if secret: payloads[0]=C({"fixture_value":"FAKE_SECRET_FIXTURE"})
    raws=[M["frame"](r,C({"fixture_state":i+1})) for i,r in enumerate(payloads)]
    h=hashlib.sha256();parts=[];prev=D(C({"fixture_state":0}))
    for i,b in enumerate(raws):
        h.update(len(b).to_bytes(8,"big"));h.update(b)
        after=D(C({"fixture_state":i+1}));parts.append(dict(id=i,start=f"2026-12-1{6+i}T00:00:00Z",end=f"2026-12-1{7+i}T00:00:00Z",size=len(b),sha256=D(b),input_state_sha256=prev,output_state_sha256=after));prev=after
    p=dict(version="1.0.0",engine="BIST",experiment_id="fixture-exp",run_id="fixture-run",dataset_id="fixture-data",source_id="SYNTHETIC_FIXTURE",feed="SYNTHETIC_FIXTURE",as_of="2026-12-19T00:00:00Z",range_start="2026-12-16T00:00:00Z",range_end="2026-12-18T00:00:00Z",schema_version="1",model_version="1",license="SYNTHETIC_FIXTURE_ONLY",status="SYNTHETIC_REFERENCE",missing_ranges=[],data_revision="r1",code_sha=CODE,config_sha256="b"*64,cost_model_sha256="c"*64,seed=42,mode="SEQUENTIAL_REFERENCE",initial_state_sha256=D(C({"fixture_state":0})),parts=parts,expected_part_count=2,payload_sha256=h.hexdigest(),expires_at="2026-12-21T00:00:00Z")
    model=dict(format="SYNTHETIC_LINEAR_JSON_V1",coefficients=[model_value,2],intercept=0) if kind=="MODEL_CANDIDATE" else None
    m=dict(version="1.0.0",kind=kind,format="CANONICAL_FIXTURE_JSON_V1",code_sha=CODE,dataset_manifest_sha256=D(C(p)),expires_at=p["expires_at"],part_ids=list(ids),complete=list(ids)==[0,1],content_class="SYNTHETIC_RESULT",license="SYNTHETIC_FIXTURE_ONLY",model_sha256=D(C(model)) if model is not None else None)
    return dict(manifest=m,dataset=p,parts=[dict(id=i,hex=raws[i].hex()) for i in ids],model=model),raws


def binding(o):
    raw=C(o);return raw,dict(manifest_sha256=D(C(o["manifest"])),payload_sha256=D(raw),dataset_manifest_sha256=D(C(o["dataset"])),trusted_code_sha=CODE)


class Artifacts(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
        self.v=A["LocalFixtureVault"](self.root);self.o,self.parts=bundle();self.raw,self.e=binding(self.o)
        self.policy=G["load"]("SEC-006-PUBLIC-POLICY.json");self.cost=G["load"]("SEC-005-ZERO-COST-POLICY.json")
        self.rows={r["source_id"]:r for r in G["load"]("SEC-004-RIGHTS-POLICY.json")["records"]}
        self.job=dict(runner="ubuntu-latest",standard_hosted=True,purpose=self.cost["allowed_workload"],terms_verified=True,rights_verified=True,publication_approved=True,paid_api=False,paid_llm=False,paid_storage=False,paid_fallback=False,heavy_local_fallback=False,keepalive=False,timeout_minutes=60,soft_deadline_minutes=50,incremental_charge_cents=0)
        self.snap=dict(budget_hard_stop_verified=True,additional_budget_cents=0,quota_verified=True,account_scope_verified=True,shared_lease_held=True,observed_at=NOW.isoformat(),active_heavy_jobs=0,visibility="public",compute_cents=dict(included=0,used=0,reserved=0,requested=0),storage_byte_hours=dict(included=1000,used=0,reserved=0,requested=1))
        self.req=dict(content_class="SYNTHETIC_RESULT",contains_private=False,contains_secret=False,quota_bypass=False,unauthorized_access=False,paid_fallback=False,surface="ARTIFACT",destination="fixture.invalid/research",code_sha=CODE,manifest_sha256=self.e["manifest_sha256"],payload_sha256=self.e["payload_sha256"],trusted_commit=True,security_scan_pass=True,manifest_verified=True,complete=True,code_license_verified=True,provenance_verified=True,source_ids=[],source_free_available=True,source_scope="synthetic-only",training_used=False,cloud_job=True)
    def approval(self,q):return dict(q,status="APPROVED",explicit_owner_approval=True,approval_ref="fixture",approved_at=(NOW-timedelta(minutes=1)).isoformat(),expires_at=(NOW+timedelta(minutes=1)).isoformat())
    def gate(self,reason,q=None,approvals=None,raw=None,e=None,**changes):
        q=self.req if q is None else q
        r=A["egress_reference"](self.raw if raw is None else raw,q,expected=self.e if e is None else e,policy=self.policy,approvals=[self.approval(q)] if approvals is None else approvals,source_rows=self.rows,cost_policy=self.cost,cost_job=changes.get("job",self.job),snapshot=changes.get("snap",self.snap),now=NOW)
        self.assertEqual(r["reason"],reason);self.assertTrue(all(v is False for k,v in r.items() if k.endswith("_allowed")))
    def verify(self,o):
        b,e=binding(o);return A["verify"](b,now=NOW,**e)
    def test_complete_and_exact_public_reference_all_surfaces(self):
        self.verify(self.o)
        for surface in A["SURFACES"]:
            q=dict(self.req,surface=surface);self.gate("ELIGIBLE_REFERENCE_ONLY",q)
        self.gate("BLOCKED_APPROVAL",approvals=self.policy["approved_publications"])
    def test_surface_and_destination_approval_binding(self):
        for q in (dict(self.req,surface="RELEASE"),dict(self.req,destination="other.invalid")):
            self.gate("BLOCKED_APPROVAL",q,[self.approval(self.req)])
    def test_actual_payload_manifest_code_binding(self):
        self.gate("BLOCKED_SECURITY",raw=self.raw+b" ")
        for k,n in (("manifest_sha256",64),("payload_sha256",64),("code_sha",40)):
            self.gate("BLOCKED_SECURITY",dict(self.req,**{k:"f"*n}))
        self.gate("BLOCKED_SECURITY",e=dict(self.e,trusted_code_sha="f"*40))
    def test_private_secret_unknown_license_and_cost(self):
        for k,v in (("contains_secret",True),("contains_private",True),("content_class","UNKNOWN")):
            self.gate("BLOCKED_PRIVATE_DATA",dict(self.req,**{k:v}))
        self.gate("BLOCKED_LICENSE",dict(self.req,code_license_verified=False))
        self.gate("BLOCKED_FREE_DATA",snap={});self.gate("BLOCKED_FREE_DATA",job=dict(self.job,paid_storage=True))
        o,_=bundle(secret=True);b,e=binding(o);self.gate("BLOCKED_PRIVATE_DATA",raw=b,e=e)
    def test_unknown_fields_unsafe_model_and_canonical_format(self):
        o,_=bundle("MODEL_CANDIDATE");o["model"]["format"]="pickle";o["manifest"]["model_sha256"]=D(C(o["model"]))
        with self.assertRaises(A["Blocked"]):self.verify(o)
        o=copy.deepcopy(self.o);o["path"]="../outside";self.assertRaises(A["Blocked"],self.verify,o)
        with self.assertRaises(A["Blocked"]):A["parse"](b'{"x":1,"x":1}',100)
    def test_missing_duplicate_corrupt_parts(self):
        for mutate in (lambda o:o["parts"].pop(),lambda o:o["parts"].append(o["parts"][0]),lambda o:o["parts"][0].update(hex="00"*len(self.parts[0]))):
            o=copy.deepcopy(self.o);mutate(o);self.assertRaises(A["Blocked"],self.verify,o)
    def test_incomplete_checkpoint_recovery_idempotent_and_no_egress(self):
        o,raws=bundle("CHECKPOINT",(0,));b,e=binding(o);self.v.stage(b,expected=e,now=NOW)
        self.gate("BLOCKED_SECURITY",raw=b,e=e)
        with tempfile.TemporaryDirectory() as dest:
            r=self.v.restore_checkpoint(dest,expected=e,now=NOW);self.assertEqual(r["status"],"INCOMPLETE")
            r=self.v.restore_checkpoint(dest,expected=e,now=NOW);self.assertEqual(r["completed"],[0])
            s=M["FixtureStore"](dest,o["dataset"],e["dataset_manifest_sha256"],NOW)
            self.assertEqual(s.commit_part(1,raws[1],NOW)["status"],"COMPLETE_REFERENCE_ONLY")
    def test_persisted_corruption_and_expiry(self):
        self.v.stage(self.raw,expected=self.e,now=NOW);self.v.stage(self.raw,expected=self.e,now=NOW)
        with self.assertRaises(A["Blocked"]):self.v.pull(expected=self.e,now=NOW+timedelta(days=1))
        self.v.path(self.e["payload_sha256"]).write_bytes(b"bad")
        with self.assertRaises(A["Blocked"]):self.v.pull(expected=self.e,now=NOW)
    def test_bounds_and_expired_approval(self):
        self.gate("BLOCKED_APPROVAL",approvals=[dict(self.approval(self.req),expires_at=NOW.isoformat())])
        self.gate("BLOCKED_SECURITY",raw=b"x"*(A["MAX_BUNDLE"]+1))
    def test_shadow_swap_only_inert_and_exact_evidence(self):
        def stage(v):
            o,_=bundle("MODEL_CANDIDATE",model_value=v);b,e=binding(o);self.v.stage(b,expected=e,now=NOW)
            return e,dict(fixture_only=True,status="PASS",payload_sha256=e["payload_sha256"],manifest_sha256=e["manifest_sha256"])
        e1,s1=stage(1);e2,s2=stage(2)
        with self.assertRaises(A["Blocked"]):self.v.shadow_swap(expected=e2,now=NOW,shadow_evidence=s1)
        r=self.v.shadow_swap(expected=e1,now=NOW,shadow_evidence=s1);self.assertFalse(r["model_activation_allowed"])
        p=self.root/"shadow-pointer.fixture.json";prior=p.read_bytes()
        with patch.object(M["os"],"replace",side_effect=OSError("fixture failure")):
            with self.assertRaises(OSError):self.v.shadow_swap(expected=e2,now=NOW,shadow_evidence=s2)
        self.assertEqual(p.read_bytes(),prior)
        r=self.v.shadow_swap(expected=e2,now=NOW,shadow_evidence=s2);self.assertEqual(r["previous"],e1["payload_sha256"])
        self.assertFalse(r["runtime_swap_allowed"])
    def test_model_egress_denied_even_synthetic(self):
        o,_=bundle("MODEL_CANDIDATE");b,e=binding(o);self.gate("BLOCKED_SECURITY",raw=b,e=e)
    def test_atomic_failed_stage_no_final_file(self):
        with patch.object(M["os"],"replace",side_effect=OSError("fixture failure")):
            with self.assertRaises(OSError):self.v.stage(self.raw,expected=self.e,now=NOW)
        self.assertFalse(self.v.path(self.e["payload_sha256"]).exists())


if __name__=="__main__":unittest.main(verbosity=2)
