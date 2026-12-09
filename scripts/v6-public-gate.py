"""SEC-006 offline public/egress decision reference. Never publishes or dispatches."""
import copy
import json
import re
import runpy
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
DOCS=ROOT/"docs/v6"
rights_allowed=runpy.run_path(str(ROOT/"scripts/v6-source-rights.py"))["allowed"]
cost_evaluate=runpy.run_path(str(ROOT/"scripts/v6-zero-cost.py"))["evaluate"]
def require(ok,msg):
    if not ok:
        raise ValueError(msg)
def load(name):
    return json.loads((DOCS/name).read_text(encoding="utf-8"))
def hex_digest(v,n):
    return isinstance(v,str) and re.fullmatch("[0-9a-f]{"+str(n)+"}",v) is not None
def evaluate(policy, request, approvals, source_rows, cost_policy, cost_job, snapshot, now):
    # Inputs are reference evidence, not self-authenticating assertions. CLD/REL
    # must obtain trusted evidence and bind the exact bytes at the real boundary.
    if not isinstance(request,dict):
        return "BLOCKED_SECURITY"
    q=request
    if q.get("content_class") not in policy["allowed_public_content"] or q.get("contains_private") is not False or q.get("contains_secret") is not False:
        return "BLOCKED_PRIVATE_DATA"
    if any(q.get(k) is not False for k in ("quota_bypass","unauthorized_access","paid_fallback")):
        return "BLOCKED_SECURITY"
    if q.get("surface") not in policy["allowed_surfaces"] or not hex_digest(q.get("code_sha"),40) or not hex_digest(q.get("manifest_sha256"),64) or not hex_digest(q.get("payload_sha256"),64):
        return "BLOCKED_SECURITY"
    if not isinstance(q.get("destination"),str) or not q["destination"].strip() or q.get("trusted_commit") is not True or q.get("security_scan_pass") is not True or q.get("manifest_verified") is not True or q.get("complete") is not True:
        return "BLOCKED_SECURITY"
    if q.get("code_license_verified") is not True or q.get("provenance_verified") is not True:
        return "BLOCKED_LICENSE"
    ids=q.get("source_ids")
    if not isinstance(ids,list) or any(not isinstance(i,str) or not i for i in ids) or len(set(ids))!=len(ids):
        return "BLOCKED_LICENSE"
    derived=q["content_class"] in ("PERMITTED_AGGREGATE","PERMITTED_MANIFEST","VERIFIED_MODEL_CANDIDATE")
    if derived and not ids:
        return "BLOCKED_LICENSE"
    if q.get("source_free_available") is not True:
        return "BLOCKED_FREE_DATA"
    if not isinstance(q.get("source_scope"),str) or not q["source_scope"].strip() or not isinstance(source_rows,dict):
        return "BLOCKED_LICENSE"
    ops=["acquisition","cloud","redistribution"]
    if q["surface"] in ("CACHE","CHECKPOINT","ARTIFACT","RELEASE"):
        ops.append("retention")
    if q["content_class"]=="VERIFIED_MODEL_CANDIDATE" or q.get("training_used") is True:
        ops.append("model_training")
    if type(q.get("training_used")) is not bool:
        return "BLOCKED_LICENSE"
    for i in ids:
        row=source_rows.get(i)
        if isinstance(row,dict) and row.get("source_status")=="BLOCKED_FREE_DATA":
            return "BLOCKED_FREE_DATA"
        if not rights_allowed(row,"PERSONAL_NON_COMMERCIAL",ops,q["source_scope"]):
            return "BLOCKED_LICENSE"
    if q.get("cloud_job") is not True:
        # All new publication/egress is subject to zero additional cost evidence,
        # even if repository-only; no implicit bypass of cost controls.
        return "BLOCKED_FREE_DATA"
    result=cost_evaluate(cost_policy,cost_job,snapshot,now)
    if result not in ("ELIGIBLE_REFERENCE_ONLY","ELIGIBLE_WITH_WARNING","BLOCKED_LICENSE_OR_APPROVAL"):
        return "BLOCKED_FREE_DATA"
    # Explicit approval matches content, exact digests, destination and surface.
    # Never treat CI success, an existing public repo, or personal use as approval.
    fields=("destination","surface","content_class","code_sha","manifest_sha256","payload_sha256","source_scope","source_ids","training_used")
    if not isinstance(approvals,list):
        return "BLOCKED_APPROVAL"
    for approval in approvals:
        if not isinstance(approval,dict) or approval.get("status")!="APPROVED" or approval.get("explicit_owner_approval") is not True:
            continue
        if not isinstance(approval.get("approval_ref"),str) or not approval["approval_ref"].strip():
            continue
        if any(k not in approval or approval[k]!=q[k] for k in fields):
            continue
        try:
            start=datetime.fromisoformat(approval["approved_at"])
            end=datetime.fromisoformat(approval["expires_at"])
            if not start<=now<end:
                continue
        except (KeyError,TypeError,ValueError,OverflowError):
            continue
        if result=="BLOCKED_LICENSE_OR_APPROVAL":
            return "BLOCKED_APPROVAL"
        return "ELIGIBLE_REFERENCE_ONLY"
    return "BLOCKED_APPROVAL"

def verify_policy(p,decisions):
    require(p["schema_version"]=="1.0.0" and p["scope"]=="NEW_V6_PUBLIC_RESEARCH_AND_CLOUD_EGRESS" and p["default"]=="DENY","scope/default")
    require(p["publication_decision_id"]=="V6-ADR-0007" and p["publication_decision_status"]=="APPROVAL_PENDING","decision")
    adr=next(r for r in decisions["records"] if r["id"]==p["publication_decision_id"])
    require(adr["status"]=="APPROVAL_PENDING" and adr["approval_ref"] is None and p["approved_publications"]==[],"unapproved publication")
    require(p["allowed_public_content"]==["REVIEWED_CODE","SYNTHETIC_FIXTURE","SYNTHETIC_RESULT","PERMITTED_AGGREGATE","PERMITTED_MANIFEST","VERIFIED_MODEL_CANDIDATE"],"content policy")
    require(p["denied_public_content"]==["PRIVATE_ACCOUNT","PRIVATE_TRADES","CREDENTIAL","RUNTIME_CONFIG","DATABASE","BACKUP","RAW_MARKET_DATA","UNKNOWN"],"denied content")
    require(p["allowed_surfaces"]==["REPOSITORY","RUNNER_INPUT","LOG","CACHE","CHECKPOINT","ARTIFACT","RELEASE"],"surface policy")
    require(p["reason_codes"]==["BLOCKED_PRIVATE_DATA","BLOCKED_LICENSE","BLOCKED_FREE_DATA","BLOCKED_APPROVAL","BLOCKED_SECURITY"],"reason codes")
    require(all(p[k] is False for k in ("paid_fallback","quota_bypass","unauthorized_access","runtime_activation_authorized")),"no activation or bypass")
def self_test():
    p=load("SEC-006-PUBLIC-POLICY.json");verify_policy(p,load("DECISION_LOG.json"))
    cp=load("SEC-005-ZERO-COST-POLICY.json")
    rows={r["source_id"]:r for r in load("SEC-004-RIGHTS-POLICY.json")["records"]}
    now=datetime(2026,12,10,tzinfo=timezone.utc)
    q={"content_class":"SYNTHETIC_RESULT","contains_private":False,"contains_secret":False,"quota_bypass":False,"unauthorized_access":False,"paid_fallback":False,"surface":"ARTIFACT","code_sha":"a"*40,"manifest_sha256":"b"*64,"payload_sha256":"c"*64,"destination":"synthetic.invalid/research","trusted_commit":True,"security_scan_pass":True,"manifest_verified":True,"complete":True,"code_license_verified":True,"provenance_verified":True,"source_ids":[],"source_free_available":True,"source_scope":"synthetic-only","training_used":False,"cloud_job":True}
    approval={**q,"status":"APPROVED","explicit_owner_approval":True,"approval_ref":"synthetic owner approval","approved_at":(now-timedelta(minutes=1)).isoformat(),"expires_at":(now+timedelta(minutes=1)).isoformat()}
    j={"runner":"ubuntu-latest","standard_hosted":True,"purpose":cp["allowed_workload"],"terms_verified":True,"rights_verified":True,"publication_approved":True,"paid_api":False,"paid_llm":False,"paid_storage":False,"paid_fallback":False,"heavy_local_fallback":False,"keepalive":False,"timeout_minutes":120,"soft_deadline_minutes":105,"incremental_charge_cents":0}
    s={"budget_hard_stop_verified":True,"additional_budget_cents":0,"quota_verified":True,"account_scope_verified":True,"shared_lease_held":True,"observed_at":now.isoformat(),"active_heavy_jobs":0,"visibility":"public","compute_cents":{"included":0,"used":0,"reserved":0,"requested":0},"storage_byte_hours":{"included":1000,"used":100,"reserved":100,"requested":100}}
    def check(req=q,ap=None,rs=rows,job=j,snap=s):
        return evaluate(p,req,[approval] if ap is None else ap,rs,cp,job,snap,now)
    require(check()=="ELIGIBLE_REFERENCE_ONLY","synthetic positive")
    require(check(ap=p["approved_publications"])=="BLOCKED_APPROVAL","real empty approval registry")
    count=1
    cases=[
      ("contains_private",True,"BLOCKED_PRIVATE_DATA"),("contains_secret",True,"BLOCKED_PRIVATE_DATA"),
      ("quota_bypass",True,"BLOCKED_SECURITY"),("unauthorized_access",True,"BLOCKED_SECURITY"),("paid_fallback",True,"BLOCKED_SECURITY"),
      ("surface","UNREVIEWED","BLOCKED_SECURITY"),("code_sha","bad","BLOCKED_SECURITY"),("manifest_sha256","bad","BLOCKED_SECURITY"),("payload_sha256","bad","BLOCKED_SECURITY"),
      ("trusted_commit",False,"BLOCKED_SECURITY"),("security_scan_pass",False,"BLOCKED_SECURITY"),("manifest_verified",False,"BLOCKED_SECURITY"),("complete",False,"BLOCKED_SECURITY"),
      ("code_license_verified",False,"BLOCKED_LICENSE"),("provenance_verified",False,"BLOCKED_LICENSE"),("source_ids",["unknown"],"BLOCKED_LICENSE"),
      ("source_ids",["V6-SRC-0003"],"BLOCKED_LICENSE"),("source_ids",["V6-SRC-0007"],"BLOCKED_FREE_DATA"),("source_ids",["V6-SRC-0006"],"BLOCKED_LICENSE"),
      ("source_free_available",False,"BLOCKED_FREE_DATA"),("cloud_job",False,"BLOCKED_FREE_DATA"),
      ("training_used",None,"BLOCKED_LICENSE"),("content_class","VERIFIED_MODEL_CANDIDATE","BLOCKED_LICENSE"),
      ("destination","other.invalid/research","BLOCKED_APPROVAL"),("surface","RELEASE","BLOCKED_APPROVAL"),("payload_sha256","d"*64,"BLOCKED_APPROVAL"),("code_sha","e"*40,"BLOCKED_APPROVAL")]
    for key,value,expected in cases:
        bad=copy.deepcopy(q);bad[key]=value
        require(check(req=bad)==expected,"request "+key);count+=1
    for cls in p["denied_public_content"]:
        bad=copy.deepcopy(q);bad["content_class"]=cls
        require(check(req=bad)=="BLOCKED_PRIVATE_DATA","denied "+cls);count+=1
    for key,value in (("status","APPROVAL_PENDING"),("explicit_owner_approval",False),("approval_ref",""),("expires_at",now.isoformat()),("approved_at",(now+timedelta(seconds=1)).isoformat())):
        bad=copy.deepcopy(approval);bad[key]=value
        require(check(ap=[bad])=="BLOCKED_APPROVAL","approval "+key);count+=1
    require(check(snap={})=="BLOCKED_FREE_DATA","quota unknown");count+=1
    bad=copy.deepcopy(j);bad["paid_api"]=True
    require(check(job=bad)=="BLOCKED_FREE_DATA","paid API");count+=1
    bad=copy.deepcopy(j);bad["publication_approved"]=False
    require(check(job=bad)=="BLOCKED_APPROVAL","cost approval veto");count+=1
    # All current source identities remain unapproved. No real data may pass.
    for sid in rows:
        bad=copy.deepcopy(q);bad["source_ids"]=[sid]
        require(check(req=bad) in ("BLOCKED_LICENSE","BLOCKED_FREE_DATA"),"unapproved source "+sid);count+=1
    print(f"SEC-006 public reference PASS: 1 synthetic positive, {count} negative checks, 0 real approvals; no publication or dispatch.")
if __name__=="__main__":
    self_test()
