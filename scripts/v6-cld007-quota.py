"""CLD-007: disposable, offline quota/lease and stop reference. No dispatch or egress."""
import hashlib
import json
import runpy
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
Q = runpy.run_path(str(ROOT / "scripts/v6-cld005-queue.py"))
Z = runpy.run_path(str(ROOT / "scripts/v6-zero-cost.py"))
POLICY = json.loads((ROOT / "docs/v6/SEC-005-ZERO-COST-POLICY.json").read_text(encoding="utf-8"))
Z["verify_policy"](POLICY)
MAX_BYTES = 10 * 1024 * 1024
MAX_RETENTION_HOURS = 24 * 7

def result(reason, **fields):
    return dict(reason=reason, dispatch_allowed=False, upload_allowed=False,
                publication_allowed=False, paid_fallback_allowed=False,
                heavy_local_fallback_allowed=False, keepalive_allowed=False, **fields)

def whole(x, lo=0, hi=2**53):
    return type(x) is int and lo <= x <= hi

def stamp(x):
    return Q["bounded_time"](x)

def digest(x):
    return hashlib.sha256(json.dumps(x, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()

def preflight(job, capacity, cost_job, quota, plan, now):
    try:
        return _preflight(job, capacity, cost_job, quota, plan, now)
    except (KeyError, TypeError, ValueError, OverflowError, AttributeError):
        return result("BLOCKED_FREE_DATA")

def _preflight(job, capacity, cost_job, quota, plan, now):
    """All input evidence is synthetic. Actual authenticated account/runner evidence is external."""
    if not all(isinstance(x, dict) for x in (job, capacity, cost_job, quota, plan)):
        return result("BLOCKED_FREE_DATA")
    if not isinstance(now, datetime) or now.tzinfo is None or now.utcoffset() is None:
        return result("BLOCKED_FREE_DATA")
    if any(x.get("fixture_only") is not True for x in (job, capacity, cost_job, quota, plan)):
        return result("BLOCKED_REAL_ACTIVATION")
    if job.get("class") != "HEAVY_CLOUD":
        return result("NO_HEAVY_LOCAL_FALLBACK")
    if plan.get("schedule_verified") is not True or plan.get("missed_schedule") is not False:
        return result("DEFER_MISSED_OR_UNKNOWN_SCHEDULE")
    if plan.get("retention_verified") is not True or plan.get("storage_route_verified") is not True:
        return result("BLOCKED_FREE_DATA")
    # Include checkpoint and final-result peak bytes for the entire approved retention horizon.
    b, h, rate = (plan.get(k) for k in ("peak_retained_bytes","retention_hours","upper_compute_cents_per_minute"))
    if not whole(b,1,MAX_BYTES) or not whole(h,1,MAX_RETENTION_HOURS) or not whole(rate,0,100000):
        return result("BLOCKED_FREE_DATA")
    if rate == 0 and (quota.get("visibility") != "public" or plan.get("zero_compute_rate_verified") is not True):
        return result("BLOCKED_FREE_DATA")
    q = Q["evaluate"](job, capacity, now)
    if q["reason"] != "ELIGIBLE_REFERENCE_ONLY":
        return result(q["reason"])
    # Reserve full configured job timeout, not optimistic compute estimate.
    timeout = q["timeout_seconds"]
    if timeout != Q["HEAVY_TIMEOUT"] or timeout > Q["HOSTED_HARD_LIMIT"] or timeout % 60:
        return result("BLOCKED_FREE_DATA")
    if cost_job.get("runner") != "ubuntu-latest" or cost_job.get("timeout_minutes") != timeout // 60 or cost_job.get("soft_deadline_minutes") != q["soft_deadline_seconds"] // 60:
        return result("BLOCKED_FREE_DATA")
    compute, storage = (timeout//60)*rate, b*h
    for key, required in (("compute_cents",compute),("storage_byte_hours",storage)):
        v=quota.get(key)
        if not isinstance(v,dict) or not whole(v.get("requested")) or v["requested"] != required:
            return result("BLOCKED_FREE_DATA")
    cost=Z["evaluate"](POLICY,cost_job,quota,now)
    if cost not in ("ELIGIBLE_REFERENCE_ONLY","ELIGIBLE_WITH_WARNING"):
        return result(cost)
    end=now+timedelta(seconds=timeout)
    if stamp(capacity["lease"].get("expires_at")) is None or stamp(capacity["lease"]["expires_at"]) < end:
        return result("LEASE_TOO_SHORT")
    if stamp(capacity.get("other_schedule_clear_until")) is None or stamp(capacity["other_schedule_clear_until"]) < end or not Q["fixed_window_clear"](now,end):
        return result("LEASE_OR_SCHEDULE_CONFLICT")
    return result(cost, compute_cents=compute, storage_byte_hours=storage,
                  timeout_seconds=timeout, soft_deadline_seconds=q["soft_deadline_seconds"],
                  units=q["units"], lease_until=end.isoformat())

class FixtureLedger:
    """Single disposable SQLite DB for both simulated bots; never a real account reservation.
    Expired/abandoned reservations stay charged and block until external reconciliation.
    No automatic release, quota reset or stale takeover.
    """
    def __init__(self, root):
        root=Path(root)
        if not root.is_dir() or root.is_symlink():
            raise ValueError("fixture directory required")
        self.path=root/"cld007.fixture.sqlite"
        if self.path.is_symlink():
            raise ValueError("fixture path")
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute("CREATE TABLE IF NOT EXISTS lease (slot INTEGER PRIMARY KEY CHECK(slot=1), run TEXT NOT NULL, fingerprint TEXT NOT NULL, expiry TEXT NOT NULL, compute INTEGER NOT NULL, storage INTEGER NOT NULL)")
    def reserve(self, job, capacity, cost_job, quota, plan, now):
        decision=preflight(job,capacity,cost_job,quota,plan,now)
        if decision["reason"] not in ("ELIGIBLE_REFERENCE_ONLY","ELIGIBLE_WITH_WARNING"):
            return decision
        run=job.get("reference_run_id")
        if not isinstance(run,str) or not 1<=len(run)<=128:
            return result("BLOCKED_FREE_DATA")
        try:
            fp=digest([job,capacity,cost_job,quota,plan])
            with closing(sqlite3.connect(self.path, timeout=1)) as c, c:
                c.execute("BEGIN IMMEDIATE")
                row=c.execute("SELECT run,fingerprint,expiry FROM lease WHERE slot=1").fetchone()
                if row:
                    expiry=stamp(row[2])
                    if expiry is None or now>=expiry:
                        return result("DEFER_RECONCILIATION_REQUIRED")
                    if row[:2]==(run,fp):
                        return result("RESERVATION_REPLAY_REFERENCE_ONLY",lease_until=row[2])
                    return result("DEFER_SHARED_LEASE")
                c.execute("INSERT INTO lease VALUES (1,?,?,?,?,?)",(run,fp,decision["lease_until"],decision["compute_cents"],decision["storage_byte_hours"]))
                return result("RESERVED_REFERENCE_ONLY",lease_until=decision["lease_until"],quota_warning=decision["reason"]=="ELIGIBLE_WITH_WARNING")
        except (sqlite3.Error,TypeError,ValueError,OverflowError):
            return result("DEFER_LEDGER_UNAVAILABLE")

def stop_reference(elapsed, soft, timeout, *, cancel, oom, disk_low, quota_ok, checkpoint_verified):
    """No process cancellation or upload. A failed checkpoint cannot create a final result."""
    if not whole(timeout,1,Q["HEAVY_TIMEOUT"]) or not whole(soft,1,timeout-1) or not whole(elapsed):
        return result("STOP_UNKNOWN", complete=False)
    if any(type(x) is not bool for x in (cancel,oom,disk_low,quota_ok,checkpoint_verified)):
        return result("STOP_UNKNOWN",complete=False)
    if elapsed>=timeout:
        return result("HARD_STOP_INCOMPLETE",complete=False,resume_reference=checkpoint_verified)
    if elapsed>=soft or cancel or oom or disk_low or not quota_ok:
        return result("STOP_CHECKPOINT_REFERENCE" if checkpoint_verified else "STOP_INCOMPLETE_NO_CHECKPOINT",complete=False,resume_reference=checkpoint_verified)
    return result("CONTINUE_REFERENCE_ONLY",complete=False)
