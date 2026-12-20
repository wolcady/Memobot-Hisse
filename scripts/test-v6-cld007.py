"""Focused CLD-007 synthetic tests; no account, API, research job or remote storage."""
import copy
import runpy
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

M=runpy.run_path(str(Path(__file__).with_name("v6-cld007-quota.py")))
NOW=datetime(2026,12,20,12,tzinfo=timezone.utc)

def inputs(now=NOW, run="fixture-a"):
    job=dict(fixture_only=True,engine="BIST",reference_run_id=run,
        paid_fallback=False,heavy_local_fallback=False,keepalive=False,attempt=0,
        units=8,sample_units=1,sample_elapsed_ms=1000,workers=1,native_threads_per_worker=1,
        estimated_peak_ram_bytes=1024,sample_peak_ram_bytes=1024,estimated_disk_bytes=1024,
        init_seconds=60,data_seconds=60,checkpoint_seconds=120,upload_seconds=180,
        sample_scope_matches=True,streaming_bounded=True,gpu_requested=False,
        timeout_seconds=3600,independent_or_verified_checkpoint=True)
    job["class"]="HEAVY_CLOUD"
    cap=dict(fixture_only=True,queue_depth=0,ci_idle=True,ci_cancel_requested=False,research_cancel_requested=False,
        observed_at=now.isoformat(),measurement_verified=True,schedule_verified=True,active_heavy_jobs=0,
        cpu_threads_available=2,ram_available_bytes=8192,disk_available_bytes=8192,runner="ubuntu-latest",
        standard_hosted=True,zero_cost_reference_eligible=True,source_route_reference_eligible=True,
        lease=dict(owner="HISSE",scope="CROSS_BOT_HEAVY",exclusive=True,reference_run_id=run,
                   expires_at=(now+timedelta(hours=2)).isoformat()),
        other_schedule_clear_until=(now+timedelta(hours=2)).isoformat())
    cost=dict(fixture_only=True,runner="ubuntu-latest",standard_hosted=True,
        purpose="SOFTWARE_PROJECT_TEST_RESEARCH",terms_verified=True,rights_verified=True,
        publication_approved=True,paid_api=False,paid_llm=False,paid_storage=False,paid_fallback=False,
        heavy_local_fallback=False,keepalive=False,timeout_minutes=60,soft_deadline_minutes=55,
        incremental_charge_cents=0)
    quota=dict(fixture_only=True,budget_hard_stop_verified=True,additional_budget_cents=0,
        quota_verified=True,account_scope_verified=True,shared_lease_held=True,
        observed_at=now.isoformat(),active_heavy_jobs=0,visibility="private",
        compute_cents=dict(included=1000,used=10,reserved=20,requested=120),
        storage_byte_hours=dict(included=100000,used=100,reserved=200,requested=24000))
    plan=dict(fixture_only=True,schedule_verified=True,missed_schedule=False,retention_verified=True,
        storage_route_verified=True,peak_retained_bytes=1000,retention_hours=24,upper_compute_cents_per_minute=2)
    return [job,cap,cost,quota,plan]

class Tests(unittest.TestCase):
    def check(self,args,reason,now=NOW):
        r=M["preflight"](*args,now)
        self.assertEqual(r["reason"],reason)
        self.assertFalse(any(v for k,v in r.items() if k.endswith("_allowed")))
        return r
    def test_exact_reserve(self):
        r=self.check(inputs(),"ELIGIBLE_REFERENCE_ONLY")
        self.assertEqual((r["compute_cents"],r["storage_byte_hours"],r["soft_deadline_seconds"]),(120,24000,3300))
    def test_no_real_input(self):
        a=inputs();a[3]["fixture_only"]=False;self.check(a,"BLOCKED_REAL_ACTIVATION")
    def test_budget_stale_exhausted(self):
        for k,v in [("additional_budget_cents",1),("budget_hard_stop_verified",False),("observed_at",(NOW-timedelta(minutes=16)).isoformat())]:
            a=inputs();a[3][k]=v;self.check(a,"BLOCKED_FREE_DATA")
        a=inputs();a[3]["compute_cents"]["used"]=900;self.check(a,"BLOCKED_FREE_DATA")
    def test_warning(self):
        a=inputs();a[3]["compute_cents"]["used"]=800;self.check(a,"ELIGIBLE_WITH_WARNING")
    def test_retention_and_underreserve(self):
        for k,v in [("retention_hours",169),("retention_verified",False),("peak_retained_bytes",False),("upper_compute_cents_per_minute",0)]:
            a=inputs();a[4][k]=v;self.check(a,"BLOCKED_FREE_DATA")
        a=inputs();a[3]["storage_byte_hours"]["requested"]-=1;self.check(a,"BLOCKED_FREE_DATA")
    def test_no_fallback(self):
        a=inputs();a[0]["class"]="SMALL_LOCAL";self.check(a,"NO_HEAVY_LOCAL_FALLBACK")
        a=inputs();a[2]["paid_fallback"]=True;self.check(a,"BLOCKED_FREE_DATA")
    def test_schedule_ci(self):
        a=inputs();a[4]["missed_schedule"]=True;self.check(a,"DEFER_MISSED_OR_UNKNOWN_SCHEDULE")
        a=inputs();a[1]["ci_idle"]=False;self.check(a,"CI_PRIORITY")
    def test_timeout_and_lease(self):
        a=inputs();a[0]["timeout_seconds"]=21601;self.check(a,"WORKFLOW_TIMEOUT_MISMATCH")
        a=inputs();a[1]["lease"]["expires_at"]=(NOW+timedelta(minutes=30)).isoformat();self.check(a,"LEASE_TOO_SHORT")
    def test_public_zero(self):
        a=inputs();a[3]["visibility"]="public";a[4]["upper_compute_cents_per_minute"]=0;a[4]["zero_compute_rate_verified"]=True;a[3]["compute_cents"]["requested"]=0;self.check(a,"ELIGIBLE_REFERENCE_ONLY")
    def test_atomic_race_and_replay(self):
        with tempfile.TemporaryDirectory() as tmp:
            ledger=M["FixtureLedger"](tmp)
            with ThreadPoolExecutor(2) as pool:
                reasons=list(pool.map(lambda run:ledger.reserve(*inputs(run=run),NOW)["reason"],["fixture-a","fixture-b"]))
            self.assertCountEqual(reasons,["RESERVED_REFERENCE_ONLY","DEFER_SHARED_LEASE"])
            winner=["fixture-a","fixture-b"][reasons.index("RESERVED_REFERENCE_ONLY")]
            self.assertEqual(M["FixtureLedger"](tmp).reserve(*inputs(run=winner),NOW)["reason"],"RESERVATION_REPLAY_REFERENCE_ONLY")
            a=inputs(run=winner);a[4]["retention_hours"]=48;a[3]["storage_byte_hours"]["requested"]=48000
            self.assertEqual(ledger.reserve(*a,NOW)["reason"],"DEFER_SHARED_LEASE")
    def test_restart_expired_no_takeover(self):
        with tempfile.TemporaryDirectory() as tmp:
            self.assertEqual(M["FixtureLedger"](tmp).reserve(*inputs(),NOW)["reason"],"RESERVED_REFERENCE_ONLY")
            later=NOW+timedelta(hours=1)
            self.assertEqual(M["FixtureLedger"](tmp).reserve(*inputs(later,"fixture-b"),later)["reason"],"DEFER_RECONCILIATION_REQUIRED")
    def test_stop(self):
        f=M["stop_reference"];base=dict(cancel=False,oom=False,disk_low=False,quota_ok=True,checkpoint_verified=True)
        self.assertEqual(f(3299,3300,3600,**base)["reason"],"CONTINUE_REFERENCE_ONLY")
        for key in ("cancel","oom","disk_low","quota_ok"):
            b=copy.deepcopy(base);b[key]=not b[key]
            r=f(10,3300,3600,**b);self.assertEqual(r["reason"],"STOP_CHECKPOINT_REFERENCE");self.assertFalse(r["complete"])
        self.assertEqual(f(3300,3300,3600,**base)["reason"],"STOP_CHECKPOINT_REFERENCE")
        self.assertEqual(f(3600,3300,3600,**base)["reason"],"HARD_STOP_INCOMPLETE")
        base["checkpoint_verified"]=False
        self.assertEqual(f(3300,3300,3600,**base)["reason"],"STOP_INCOMPLETE_NO_CHECKPOINT")
if __name__=="__main__":
    unittest.main()
