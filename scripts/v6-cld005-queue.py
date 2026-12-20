"""Offline reference scheduler. No lease acquisition, process launch or dispatch."""
import hashlib
import os
import shutil
import tempfile
import time
import tracemalloc
from datetime import datetime, timedelta, timezone
from pathlib import Path

GIB = 2**30
MAX_HOT_DISK = 150 * 10**9
MAX_UNITS = 32  # existing CLD-001 fixture bound
HEAVY_TIMEOUT = 3600  # current workflow remains 60 minutes; policy ceiling 120 min
HOSTED_HARD_LIMIT = 6 * 3600
LOCAL_LIMIT = 1800
MAX_QUEUE = 32
MAX_AGE = 300


def whole(x, lo=0, hi=2**53):
    return type(x) is int and lo <= x <= hi


def bounded_time(value):
    try:
        v = datetime.fromisoformat(value)
        return v if v.tzinfo is not None and v.utcoffset() is not None else None
    except (ValueError, TypeError, OverflowError):
        return None


def safety_result(reason, **fields):
    return dict(reason=reason, dispatch_allowed=False, local_launch_allowed=False,
                research_cancel_allowed=False, ci_cancel_allowed=False, lease_acquisition_allowed=False,
                training_allowed=False, paid_fallback_allowed=False, heavy_local_fallback_allowed=False, **fields)


def backoff(attempt):
    if not whole(attempt, 0, 10):
        return None
    return min(900, 30 * 2**attempt)  # reference delay; no auto retry


def fixed_window_clear(now, end):
    # Known UTC crypto snapshot window and Telegram event (conservative fixture guard).
    # Actual crypto optimization duration must be supplied by a trusted schedule/lease.
    day = now.astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    for offset in (-1, 0, 1):
        d = day + timedelta(days=offset)
        for start, stop in ((72, 82), (17*60+55, 18*60+10), (20*60+58, 21*60+10)):
            a,b = d+timedelta(minutes=start),d+timedelta(minutes=stop)
            if now < b and end > a:
                return False
    return True


def evaluate(job, snapshot, now):
    """Strict synthetic reference; all assertions require external trusted evidence in production."""
    if not isinstance(job,dict) or not isinstance(snapshot,dict) or not isinstance(now,datetime) or now.tzinfo is None or now.utcoffset() is None:
        return safety_result("UNKNOWN_INPUT")
    q, s = job, snapshot
    if q.get("fixture_only") is not True or s.get("fixture_only") is not True:
        return safety_result("BLOCKED_REAL_ACTIVATION")
    if q.get("engine") not in ("BIST","US","OPT") or q.get("class") not in ("HEAVY_CLOUD","SMALL_LOCAL"):
        return safety_result("UNKNOWN_WORKLOAD")
    if any(q.get(k) is not False for k in ("paid_fallback","heavy_local_fallback","keepalive")):
        return safety_result("BLOCKED_POLICY")
    delay = backoff(q.get("attempt"))
    if delay is None or not whole(s.get("queue_depth"),0,MAX_QUEUE) or s["queue_depth"] >= MAX_QUEUE:
        return safety_result("QUEUE_FULL_OR_UNKNOWN")
    if s.get("ci_idle") is not True or s.get("ci_cancel_requested") is not False:
        return safety_result("CI_PRIORITY", retry_after_seconds=delay)
    if s.get("research_cancel_requested") is not False:
        return safety_result("RESEARCH_STOP_REFERENCE_ONLY", checkpoint_required=True)
    observed = bounded_time(s.get("observed_at"))
    if observed is None or not 0 <= (now-observed).total_seconds() <= MAX_AGE:
        return safety_result("STALE_OR_UNKNOWN_MEASUREMENT")
    if s.get("measurement_verified") is not True or s.get("schedule_verified") is not True or s.get("active_heavy_jobs") != 0 or type(s.get("active_heavy_jobs")) is not int:
        return safety_result("RESOURCE_OR_LEASE_UNKNOWN", retry_after_seconds=delay)
    for k in ("units","sample_units","sample_elapsed_ms","workers","native_threads_per_worker","estimated_peak_ram_bytes","estimated_disk_bytes","sample_peak_ram_bytes"):
        if not whole(q.get(k),1): return safety_result("UNMEASURED_WORKLOAD")
    for k in ("init_seconds","data_seconds","checkpoint_seconds","upload_seconds"):
        if not whole(q.get(k),0,3600): return safety_result("UNMEASURED_OVERHEAD")
    if not q["checkpoint_seconds"] or not q["upload_seconds"]:
        return safety_result("NO_CHECKPOINT_UPLOAD_RESERVE")
    if q.get("sample_scope_matches") is not True or q.get("streaming_bounded") is not True:
        return safety_result("UNMEASURED_WORKLOAD")
    for k in ("cpu_threads_available","ram_available_bytes","disk_available_bytes"):
        if not whole(s.get(k),1): return safety_result("UNKNOWN_CAPACITY")
    ram=(max(q["sample_peak_ram_bytes"],q["estimated_peak_ram_bytes"])*5+3)//4
    disk=(q["estimated_disk_bytes"]*5+3)//4
    threads=q["workers"]*q["native_threads_per_worker"]
    cloud=q["class"]=="HEAVY_CLOUD"
    gpu_request=q.get("gpu_requested")
    if type(gpu_request) is not bool: return safety_result("UNKNOWN_GPU")
    if cloud:
        if s.get("runner")!="ubuntu-latest" or s.get("standard_hosted") is not True or s.get("zero_cost_reference_eligible") is not True or s.get("source_route_reference_eligible") is not True:
            return safety_result("BLOCKED_FREE_DATA_OR_ROUTE")
        if gpu_request or threads != 1:
            return safety_result("CPU_ONLY_SINGLE_THREAD_CLOUD")
        if q.get("timeout_seconds")!=HEAVY_TIMEOUT:
            return safety_result("WORKFLOW_TIMEOUT_MISMATCH")
        deadline=HEAVY_TIMEOUT
        compute_route="CLOUD_CPU_REFERENCE"
    else:
        if q.get("local_small_preclassified") is not True or s.get("local_host_verified") is not True or s.get("live_latency_ok") is not True or q.get("priority")!="BELOW_NORMAL":
            return safety_result("LOCAL_GATE_UNKNOWN")
        if not whole(s.get("live_ram_bytes"),0,4*GIB) or not whole(s.get("hot_disk_used_bytes"),0,MAX_HOT_DISK):
            return safety_result("LOCAL_BUDGET_EXCEEDED")
        if threads>4 or ram>8*GIB or ram+s["live_ram_bytes"]>12*GIB or disk+s["hot_disk_used_bytes"]>MAX_HOT_DISK:
            return safety_result("LOCAL_BUDGET_EXCEEDED")
        if not whole(q.get("timeout_seconds"),1,LOCAL_LIMIT-1):
            return safety_result("LOCAL_TOO_HEAVY")
        deadline=q["timeout_seconds"]
        compute_route="LOCAL_CPU_REFERENCE"
        if gpu_request:
            # Explicit measured CPU parity/fallback and actual free VRAM; no assumption GPU is idle.
            if q.get("gpu_dependency_approved") is not True or q.get("cpu_parity_verified") is not True or q.get("cpu_fallback_measured") is not True or q.get("gpu_overhead_measured") is not True:
                return safety_result("GPU_EVIDENCE_UNKNOWN")
            if not whole(q.get("gpu_peak_vram_bytes"),1,3*GIB) or not whole(s.get("gpu_free_vram_bytes"),1) or q["gpu_peak_vram_bytes"]>s["gpu_free_vram_bytes"]:
                return safety_result("GPU_PRESSURE_DEFER")
            compute_route="LOCAL_GPU_REFERENCE"
    if threads>s["cpu_threads_available"] or ram>s["ram_available_bytes"] or disk>s["disk_available_bytes"]:
        return safety_result("INSUFFICIENT_CAPACITY")
    reserve=q["checkpoint_seconds"]+q["upload_seconds"]
    soft=deadline-reserve
    available=soft-q["init_seconds"]-q["data_seconds"]
    if available<=0 or deadline>HOSTED_HARD_LIMIT:
        return safety_result("INSUFFICIENT_TIME_RESERVE")
    # Conservative 25% time margin and exact integer arithmetic, never floating overflow.
    unit_den=4000*q["sample_units"]
    unit_num=5*q["sample_elapsed_ms"]
    # No extrapolation beyond 32 fixture units per slice; no silent time-dependent partitioning.
    units=min(q["units"],MAX_UNITS,available*unit_den//unit_num)
    if units <= 0:
        return safety_result("DEFER_NO_UNIT_FITS")
    if units<q["units"] and q.get("independent_or_verified_checkpoint") is not True:
        return safety_result("PARTITION_STATE_UNKNOWN")
    compute=(units*unit_num+unit_den-1)//unit_den
    total=q["init_seconds"]+q["data_seconds"]+compute+reserve
    end=now+timedelta(seconds=total)
    lease=s.get("lease")
    if not isinstance(lease,dict) or lease.get("owner")!="HISSE" or lease.get("scope")!="CROSS_BOT_HEAVY" or lease.get("exclusive") is not True or lease.get("reference_run_id")!=q.get("reference_run_id") or not isinstance(q.get("reference_run_id"),str) or not q["reference_run_id"]:
        return safety_result("RESOURCE_OR_LEASE_UNKNOWN", retry_after_seconds=delay)
    expires=bounded_time(lease.get("expires_at")); clear=bounded_time(s.get("other_schedule_clear_until"))
    if expires is None or clear is None or expires<end or clear<end or not fixed_window_clear(now,end):
        return safety_result("LEASE_OR_SCHEDULE_CONFLICT",retry_after_seconds=delay)
    return safety_result("ELIGIBLE_REFERENCE_ONLY", route=compute_route, units=units, remaining_units=q["units"]-units,
                         timeout_seconds=deadline, soft_deadline_seconds=soft, estimated_total_seconds=total,
                         reserved_checkpoint_upload_seconds=reserve, projected_ram_bytes=ram, projected_disk_bytes=disk,
                         native_thread_budget=threads, retry_after_seconds=delay)


def bounded_probe():
    """Tiny CI/local synthetic hash/I/O sample; not a quant throughput or RSS/host acceptance."""
    raw=b"\x00"*(256*1024)
    started=time.perf_counter_ns(); cpu=time.process_time_ns()
    tracemalloc.start()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"sample.bin"
            available=shutil.disk_usage(tmp).free
            p.write_bytes(raw)
            for _ in range(16): hashlib.sha256(p.read_bytes()).digest()
            if p.read_bytes()!=raw: raise RuntimeError("synthetic I/O mismatch")
        _, peak=tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    elapsed= time.process_time_ns()-cpu
    return dict(scope="SYNTHETIC_HASH_IO_ONLY", units=16, bytes_per_unit=len(raw), wall_ns=time.perf_counter_ns()-started,
                cpu_ns=elapsed if elapsed>0 else None, python_traced_peak_bytes=peak, temp_disk_free_bytes=available,
                logical_cpu_count=os.cpu_count(), process_tree_rss="UNKNOWN", hosted_linux_runner="UNKNOWN", activation_allowed=False)
