import copy
import json
import runpy
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

G=runpy.run_path(str(Path(__file__).with_name("v6-cld005-queue.py")))
NOW=datetime(2026,12,20,12,tzinfo=timezone.utc)
GIB=G["GIB"]


def fixture(now=NOW):
    q=dict(fixture_only=True,engine="BIST",**{"class":"HEAVY_CLOUD"},reference_run_id="fixture-run",attempt=0,
           paid_fallback=False,heavy_local_fallback=False,keepalive=False,units=32,sample_units=4,sample_elapsed_ms=20000,
           workers=1,native_threads_per_worker=1,estimated_peak_ram_bytes=2*GIB,estimated_disk_bytes=GIB,
           sample_peak_ram_bytes=GIB,init_seconds=60,data_seconds=60,checkpoint_seconds=60,upload_seconds=60,
           sample_scope_matches=True,streaming_bounded=True,gpu_requested=False,timeout_seconds=3600,
           independent_or_verified_checkpoint=True)
    s=dict(fixture_only=True,queue_depth=0,ci_idle=True,ci_cancel_requested=False,research_cancel_requested=False,
           observed_at=now.isoformat(),measurement_verified=True,schedule_verified=True,active_heavy_jobs=0,
           cpu_threads_available=2,ram_available_bytes=6*GIB,disk_available_bytes=8*GIB,runner="ubuntu-latest",
           standard_hosted=True,zero_cost_reference_eligible=True,source_route_reference_eligible=True,
           other_schedule_clear_until=(now+timedelta(hours=2)).isoformat(),
           lease=dict(owner="HISSE",scope="CROSS_BOT_HEAVY",exclusive=True,reference_run_id="fixture-run",expires_at=(now+timedelta(hours=2)).isoformat()))
    return q,s


class Queue(unittest.TestCase):
    def setUp(self): self.q,self.s=fixture()
    def check(self,reason,*,q=None,s=None,now=NOW):
        r=G["evaluate"](self.q if q is None else q,self.s if s is None else s,now)
        self.assertEqual(r["reason"],reason)
        self.assertTrue(all(v is False for k,v in r.items() if k.endswith("_allowed")))
        return r
    def local(self):
        self.q.update({"class":"SMALL_LOCAL"},local_small_preclassified=True,priority="BELOW_NORMAL",timeout_seconds=1200)
        self.s.update(local_host_verified=True,live_latency_ok=True,live_ram_bytes=3*GIB,hot_disk_used_bytes=100*10**9)
    def test_cloud_reference_budget(self):
        r=self.check("ELIGIBLE_REFERENCE_ONLY")
        self.assertEqual((r["route"],r["units"],r["soft_deadline_seconds"],r["estimated_total_seconds"]),("CLOUD_CPU_REFERENCE",32,3480,440))
        self.assertEqual(r["projected_ram_bytes"],5*GIB//2)
    def test_ci_priority_distinct_research_cancel(self):
        self.check("CI_PRIORITY",s=dict(self.s,ci_idle=False)); self.check("CI_PRIORITY",s=dict(self.s,ci_cancel_requested=True))
        self.assertTrue(self.check("RESEARCH_STOP_REFERENCE_ONLY",s=dict(self.s,research_cancel_requested=True))["checkpoint_required"])
    def test_queue_backoff_bounds(self):
        self.check("QUEUE_FULL_OR_UNKNOWN",s=dict(self.s,queue_depth=32)); self.check("QUEUE_FULL_OR_UNKNOWN",q=dict(self.q,attempt=11))
        self.assertEqual([G["backoff"](i) for i in (0,1,5,10)],[30,60,900,900])
    def test_stale_future_and_unknown_capacity(self):
        for t in (NOW-timedelta(seconds=301),NOW+timedelta(seconds=1)):
            self.check("STALE_OR_UNKNOWN_MEASUREMENT",s=dict(self.s,observed_at=t.isoformat()))
        self.check("UNKNOWN_CAPACITY",s=dict(self.s,ram_available_bytes=None))
    def test_lease_owner_expiry_and_concurrency(self):
        self.check("RESOURCE_OR_LEASE_UNKNOWN",s=dict(self.s,active_heavy_jobs=1))
        self.check("RESOURCE_OR_LEASE_UNKNOWN",s=dict(self.s,lease=dict(self.s["lease"],owner="CRYPTO")))
        self.check("RESOURCE_OR_LEASE_UNKNOWN",s=dict(self.s,lease=dict(self.s["lease"],reference_run_id="other")))
        self.check("LEASE_OR_SCHEDULE_CONFLICT",s=dict(self.s,lease=dict(self.s["lease"],expires_at=NOW.isoformat())))
    def test_crypto_windows_and_unknown_clearance(self):
        for hour,minute in ((1,17),(18,0),(21,0)):
            now=NOW.replace(hour=hour,minute=minute);q,s=fixture(now)
            self.check("LEASE_OR_SCHEDULE_CONFLICT",q=q,s=s,now=now)
        self.check("LEASE_OR_SCHEDULE_CONFLICT",s=dict(self.s,other_schedule_clear_until=NOW.isoformat()))
    def test_cost_and_route_fail_closed(self):
        self.check("BLOCKED_FREE_DATA_OR_ROUTE",s=dict(self.s,zero_cost_reference_eligible=False))
        self.check("BLOCKED_FREE_DATA_OR_ROUTE",s=dict(self.s,source_route_reference_eligible=False))
        self.check("BLOCKED_POLICY",q=dict(self.q,paid_fallback=True));self.check("BLOCKED_POLICY",q=dict(self.q,heavy_local_fallback=True))
    def test_cpu_only_current_cloud_workflow(self):
        self.check("CPU_ONLY_SINGLE_THREAD_CLOUD",q=dict(self.q,gpu_requested=True))
        self.check("CPU_ONLY_SINGLE_THREAD_CLOUD",q=dict(self.q,native_threads_per_worker=2))
        self.check("WORKFLOW_TIMEOUT_MISMATCH",q=dict(self.q,timeout_seconds=7200))
        self.check("WORKFLOW_TIMEOUT_MISMATCH",q=dict(self.q,timeout_seconds=21601))
    def test_memory_disk_and_thread_capacity(self):
        self.check("INSUFFICIENT_CAPACITY",s=dict(self.s,ram_available_bytes=GIB))
        self.check("INSUFFICIENT_CAPACITY",s=dict(self.s,disk_available_bytes=GIB))
    def test_soft_deadline_partition_and_no_fit(self):
        q=dict(self.q,units=1000,sample_elapsed_ms=800000)
        r=self.check("ELIGIBLE_REFERENCE_ONLY",q=q);self.assertLess(r["units"],32);self.assertLessEqual(r["estimated_total_seconds"],3600)
        self.check("PARTITION_STATE_UNKNOWN",q=dict(q,independent_or_verified_checkpoint=False))
        self.check("DEFER_NO_UNIT_FITS",q=dict(q,sample_elapsed_ms=100000000))
        self.check("NO_CHECKPOINT_UPLOAD_RESERVE",q=dict(self.q,upload_seconds=0))
        self.check("INSUFFICIENT_TIME_RESERVE",q=dict(self.q,upload_seconds=3600))
    def test_local_small_cpu_budgets(self):
        self.local();self.assertEqual(self.check("ELIGIBLE_REFERENCE_ONLY")["route"],"LOCAL_CPU_REFERENCE")
        self.check("LOCAL_GATE_UNKNOWN",q=dict(self.q,priority="NORMAL")); self.check("LOCAL_GATE_UNKNOWN",s=dict(self.s,live_latency_ok=False))
        self.check("LOCAL_BUDGET_EXCEEDED",q=dict(self.q,workers=3,native_threads_per_worker=2))
        self.check("LOCAL_BUDGET_EXCEEDED",q=dict(self.q,estimated_peak_ram_bytes=8*GIB))
        self.check("LOCAL_BUDGET_EXCEEDED",s=dict(self.s,hot_disk_used_bytes=150*10**9))
        self.check("LOCAL_TOO_HEAVY",q=dict(self.q,timeout_seconds=1800))
    def test_gpu_requires_measured_fit_and_parity(self):
        self.local();self.q["gpu_requested"]=True;self.check("GPU_EVIDENCE_UNKNOWN")
        self.q.update(gpu_dependency_approved=True,cpu_parity_verified=True,cpu_fallback_measured=True,gpu_overhead_measured=True,gpu_peak_vram_bytes=2*GIB)
        self.s["gpu_free_vram_bytes"]=GIB;self.check("GPU_PRESSURE_DEFER")
        self.s["gpu_free_vram_bytes"]=3*GIB;self.assertEqual(self.check("ELIGIBLE_REFERENCE_ONLY")["route"],"LOCAL_GPU_REFERENCE")
        self.check("GPU_PRESSURE_DEFER",q=dict(self.q,gpu_peak_vram_bytes=4*GIB))
    def test_no_real_activation_and_missing_sample(self):
        self.check("BLOCKED_REAL_ACTIVATION",q=dict(self.q,fixture_only=False))
        self.check("UNMEASURED_WORKLOAD",q=dict(self.q,sample_units=0));self.check("UNMEASURED_WORKLOAD",q=dict(self.q,streaming_bounded=False))
    def test_bounded_probe(self):
        p=G["bounded_probe"]();self.assertEqual(p["scope"],"SYNTHETIC_HASH_IO_ONLY");self.assertGreater(p["wall_ns"],0);self.assertGreater(p["python_traced_peak_bytes"],0);self.assertFalse(p["activation_allowed"])
        print("CLD-005 bounded fixture probe: "+json.dumps(p,sort_keys=True))


if __name__=="__main__": unittest.main(verbosity=2)
