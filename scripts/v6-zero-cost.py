"""SEC-005 offline preflight reference. No GitHub billing call, reservation or dispatch."""
import copy
import json
from datetime import datetime, timezone, timedelta
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
def require(ok, msg):
    if not ok:
        raise ValueError(msg)
def integer(value):
    return type(value) is int and value >= 0
def evaluate(policy, job, snapshot, now):
    # All assertions must be backed by trusted fresh account evidence at CLD-007.
    # This pure function does not authenticate snapshots or reserve shared quota.
    blocked = "BLOCKED_FREE_DATA"
    if not isinstance(job, dict) or not isinstance(snapshot, dict):
        return blocked
    if job.get("runner") not in policy["allowed_runner_labels"] or job.get("standard_hosted") is not True:
        return blocked
    if job.get("purpose") != policy["allowed_workload"] or job.get("terms_verified") is not True:
        return blocked
    if any(job.get(k) is not False for k in ("paid_api","paid_llm","paid_storage","paid_fallback","heavy_local_fallback","keepalive")):
        return blocked
    if job.get("rights_verified") is not True or job.get("publication_approved") is not True:
        return "BLOCKED_LICENSE_OR_APPROVAL"
    timeout = job.get("timeout_minutes")
    if not integer(timeout) or not 0 < timeout <= policy["research_timeout_minutes_max"]:
        return blocked
    if not integer(job.get("soft_deadline_minutes")) or not 0 < job["soft_deadline_minutes"] < timeout:
        return blocked
    if snapshot.get("budget_hard_stop_verified") is not True or snapshot.get("additional_budget_cents") != 0 or not integer(snapshot.get("additional_budget_cents")):
        return blocked
    if snapshot.get("quota_verified") is not True or snapshot.get("account_scope_verified") is not True or snapshot.get("shared_lease_held") is not True:
        return blocked
    try:
        age = (now - datetime.fromisoformat(snapshot["observed_at"])).total_seconds()
    except (KeyError, TypeError, ValueError, OverflowError):
        return blocked
    if not 0 <= age <= policy["quota_snapshot_max_age_seconds"]:
        return blocked
    if not integer(snapshot.get("active_heavy_jobs")) or snapshot["active_heavy_jobs"] >= policy["max_concurrent_heavy_jobs"]:
        return blocked
    # No guessed compute credit or storage. Use conservative verified estimates,
    # including other bot reservations, on the actual account and billing cycle.
    for key in ("compute_cents","storage_byte_hours"):
        q = snapshot.get(key)
        if not isinstance(q,dict) or not all(integer(q.get(k)) for k in ("included","used","reserved","requested")):
            return blocked
        if q["used"] + q["reserved"] + q["requested"] > q["included"]:
            return blocked
        if q["included"] == 0 and q["requested"] != 0:
            return blocked
    if not integer(job.get("incremental_charge_cents")) or job["incremental_charge_cents"] != 0:
        return blocked
    if snapshot.get("visibility") not in ("public","private"):
        return blocked
    # Public standard compute can have zero marginal included-credit usage;
    # storage and other product costs are still checked independently.
    warning = any(q["included"] > 0 and 100*(q["used"]+q["reserved"]+q["requested"]) >= policy["warning_percent"]*q["included"] for q in (snapshot["compute_cents"],snapshot["storage_byte_hours"]))
    return "ELIGIBLE_WITH_WARNING" if warning else "ELIGIBLE_REFERENCE_ONLY"

def verify_policy(p):
    require(p["schema_version"]=="1.0.0" and p["default"]=="BLOCKED_FREE_DATA" and p["currency"]=="USD","policy identity")
    require(type(p["additional_spend_limit_cents"]) is int and p["additional_spend_limit_cents"]==0,"zero spend")
    require(p["allowed_runner_labels"]==["ubuntu-latest","windows-latest"] and p["allowed_workload"]=="SOFTWARE_PROJECT_TEST_RESEARCH","runner/workload")
    require(p["research_timeout_minutes_max"]==120 and p["hosted_hard_limit_minutes"]==360 and p["max_concurrent_heavy_jobs"]==1,"bounded workload")
    require(p["warning_percent"]==90 and p["stop_percent"]==100 and p["quota_snapshot_max_age_seconds"]==900,"quota contract")
    require(all(p[k] is False for k in ("paid_fallback","heavy_local_fallback","keepalive","research_activation_authorized")),"no activation")
    require(p["owner_billing_evidence"]=="UNKNOWN","unverified owner state")
def main():
    p=json.loads((ROOT/"docs/v6/SEC-005-ZERO-COST-POLICY.json").read_text(encoding="utf-8"))
    verify_policy(p)
    now=datetime(2026,12,10,tzinfo=timezone.utc)
    j={"runner":"ubuntu-latest","standard_hosted":True,"purpose":p["allowed_workload"],"terms_verified":True,"rights_verified":True,"publication_approved":True,"paid_api":False,"paid_llm":False,"paid_storage":False,"paid_fallback":False,"heavy_local_fallback":False,"keepalive":False,"timeout_minutes":120,"soft_deadline_minutes":105,"incremental_charge_cents":0}
    s={"budget_hard_stop_verified":True,"additional_budget_cents":0,"quota_verified":True,"account_scope_verified":True,"shared_lease_held":True,"observed_at":now.isoformat(),"active_heavy_jobs":0,"visibility":"public","compute_cents":{"included":0,"used":0,"reserved":0,"requested":0},"storage_byte_hours":{"included":1000,"used":100,"reserved":100,"requested":100}}
    require(evaluate(p,j,s,now)=="ELIGIBLE_REFERENCE_ONLY","positive")
    warn=copy.deepcopy(s);warn["storage_byte_hours"]["used"]=700
    require(evaluate(p,j,warn,now)=="ELIGIBLE_WITH_WARNING","warning")
    negatives=[
      ("job","runner","large-runner"),("job","standard_hosted",False),("job","purpose","LIVE_TRADING"),("job","terms_verified",False),
      ("job","paid_api",True),("job","paid_llm",True),("job","paid_storage",True),("job","paid_fallback",True),("job","heavy_local_fallback",True),("job","keepalive",True),
      ("job","timeout_minutes",121),("job","soft_deadline_minutes",120),("job","incremental_charge_cents",1),
      ("snapshot","budget_hard_stop_verified",False),("snapshot","additional_budget_cents",1),("snapshot","quota_verified",False),("snapshot","account_scope_verified",False),("snapshot","shared_lease_held",False),("snapshot","active_heavy_jobs",1),("snapshot","observed_at",(now-timedelta(minutes=16)).isoformat()),("snapshot","observed_at",(now+timedelta(seconds=1)).isoformat()),("snapshot","visibility","unknown"),("snapshot","compute_cents",{"included":100,"used":90,"reserved":10,"requested":1}),("snapshot","storage_byte_hours",{"included":100,"used":90,"reserved":0,"requested":11}),("snapshot","storage_byte_hours",None)]
    for scope,key,value in negatives:
        a,b=copy.deepcopy(j),copy.deepcopy(s)
        (a if scope=="job" else b)[key]=value
        require(evaluate(p,a,b,now)=="BLOCKED_FREE_DATA","unexpected free eligibility: "+key)
    for key in ("rights_verified","publication_approved"):
        a=copy.deepcopy(j);a[key]=False
        require(evaluate(p,a,s,now)=="BLOCKED_LICENSE_OR_APPROVAL","rights gate")
    require(evaluate(p,j,{},now)=="BLOCKED_FREE_DATA","unknown snapshot")
    print(f"SEC-005 zero-cost reference PASS: 2 positive/warning controls, {len(negatives)+3} negative checks; billing evidence UNKNOWN, no research activation.")
if __name__=="__main__":
    main()
