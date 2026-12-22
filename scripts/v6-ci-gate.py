"""GOV-006: offline CI evidence gates and progress. No Git writes or network.
Caller must independently obtain fresh GitHub API data; stored JSON is evidence, not live status.
"""
import argparse
import copy
import json
import re
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
DOCS=ROOT/"docs"/"v6"
ACTIVE={"queued","in_progress","waiting","requested","pending"}
IMPLEMENTED={"IMPLEMENTED","CI_PENDING","CI_PASSED","VALIDATING","DONE"}
def load(name): return json.loads((DOCS/name).read_text(encoding="utf-8"))
def need(ok,msg):
    if not ok: raise ValueError(msg)
def sha(value): return isinstance(value,str) and re.fullmatch(r"[0-9a-f]{40}",value) is not None
def evidence_row(task_id, head, main, run, jobs, policy):
    need(main==policy["protected_main_sha"],"Main SHA changed; stop and reconcile explicit approval")
    need(sha(head) and run.get("head_sha")==head,"CI SHA mismatch")
    need(run.get("head_branch")==policy["development_branch"],"wrong CI branch")
    need(run.get("path")==policy["workflow"],"wrong workflow")
    need(run.get("status")=="completed" and run.get("conclusion")=="success","CI not successful")
    need(type(run.get("id")) is int and run["id"]>0,"invalid run ID")
    matching=[j for j in jobs if j.get("name")==policy["required_job"]]
    need(len(matching)==1 and matching[0].get("conclusion")=="success","required job absent or failed")
    j=matching[0]; need(type(j.get("id")) is int and j["id"]>0,"invalid job ID")
    steps={s["name"]:s.get("conclusion") for s in j.get("steps",[])}
    need(all(steps.get(s)=="success" for s in policy["required_steps"]),"required CI step missing/skipped/failed")
    url=f"https://github.com/{policy['repository']}/actions/runs/{run['id']}"
    need(run.get("html_url")==url,"wrong CI run URL")
    return {"task_id":task_id,"head_sha":head,"branch":policy["development_branch"],"run_id":run["id"],"job_id":j["id"],"status":"completed","conclusion":"success","required_steps":{s:"success" for s in policy["required_steps"]},"url":url}
def verify(tasks,phases,proof,policy,findings,cp):
    need(policy["plan_version"]==proof["plan_version"]=="1.1","plan version")
    need(policy["repository"]==proof["repository"]=="wolcady/Memobot-Hisse","repository mismatch")
    need(policy["development_branch"]=="v6-foundation" and policy["protected_branch"]=="main","branch contract")
    need(policy["protected_main_sha"]==proof["protected_main_sha"]==cp["main_sha"],"protected main mismatch")
    need(policy["workflow"]==proof["workflow"]==".github/workflows/ci.yml","workflow mismatch")
    need(policy["progress"]["denominator"]==len(tasks)==146 and policy["progress"]["phase_denominator"]==len(phases)==24,"progress denominator")
    need(policy["rollback"]["force_push"] is False,"force push prohibited")
    need(set(policy["approval_required"])=={"MAIN_MERGE","DEPLOY","PUBLIC","RISK_CHANGE","ORDER_PERMISSION","MODEL_ACTIVATION","PAID_RESOURCE","RESOURCE_LIMIT_CHANGE"},"approval policy changed")
    by={t["id"]:t for t in tasks}; p={x["id"]:x for x in phases}
    rows=proof["records"]; indexed={r["task_id"]:r for r in rows}
    need(len(indexed)==len(rows),"duplicate CI proof")
    for r in rows:
        t=by.get(r["task_id"]); need(t is not None,"unknown CI proof task")
        need(sha(r["head_sha"]) and type(r["run_id"]) is int and r["run_id"]>0 and type(r["job_id"]) is int and r["job_id"]>0,"invalid CI proof identity")
        need(r["branch"]==policy["development_branch"] and r["status"]=="completed" and r["conclusion"]=="success","invalid CI proof status")
        need(all(r["required_steps"].get(s)=="success" for s in policy["required_steps"]),"CI required steps")
        need(r["url"]==f"https://github.com/{policy['repository']}/actions/runs/{r['run_id']}","CI URL mismatch")
        if t["status"]=="DONE":
            need(t["commit_sha"]==r["head_sha"] and t["ci_run_id"]==r["run_id"] and r["url"] in t["evidence"],"task CI proof mismatch")
    for t in tasks:
        if t["status"]=="DONE":
            need(t["id"] in indexed and t["acceptance"] and t["evidence"],"DONE without CI proof")
    for phase in phases:
        own=[by[i] for i in phase["task_ids"]]
        if phase["status"]=="DONE":
            need(all(t["status"]=="DONE" for t in own),"phase DONE with incomplete task")
            need(all(p[i]["status"]=="DONE" for i in phase["dependencies"]),"phase DONE with missing prerequisite")
            need(not any(f["target_phase_id"]==phase["id"] and f["status"] in ("OPEN","IN_PROGRESS","VALIDATING","REOPENED") for f in findings),"phase DONE with incoming finding")
        for i,t in enumerate(own):
            if t["status"] in ("IN_PROGRESS","IMPLEMENTED","CI_PENDING","CI_PASSED","VALIDATING"):
                need(all(prev["status"]=="DONE" for prev in own[:i]),"task started before prior acceptance")
                need(all(p[d]["status"]=="DONE" for d in phase["dependencies"]),"task started before phase prerequisite")
    return True
def progress(tasks,phases):
    def count(rows):
        done=sum(r["status"]=="DONE" for r in rows)
        implemented=sum(r["status"] in IMPLEMENTED for r in rows)
        return {"accepted":done,"implemented":implemented,"pending_acceptance":implemented-done,"total":len(rows),"accepted_pct":round(100*done/len(rows),2) if rows else 0}
    by={t["id"]:t for t in tasks}
    return {"overall":count(tasks),"phases_accepted":sum(p["status"]=="DONE" for p in phases),"phase_total":len(phases),"phases":{p["id"]:count([by[i] for i in p["task_ids"]]) for p in phases}}
def context():
    return (load("TASK_REGISTER.json")["records"],load("PHASE_REGISTER.json")["records"],load("CI_EVIDENCE.json"),load("CI_POLICY.json"),load("CROSS_PHASE_REGISTER.json")["records"],load("CHECKPOINT.json"))
def preflight(task_id,head,main,run,jobs,runs,policy):
    row=evidence_row(task_id,head,main,run,jobs,policy)
    need(not any(r.get("head_branch")==policy["development_branch"] and r.get("status") in ACTIVE for r in runs),"active V6 CI; no new push")
    return row
def self_test():
    tasks,phases,proof,policy,findings,cp=context()
    verify(tasks,phases,proof,policy,findings,cp)
    # Independent fixture: five accepted GOV tasks and last task pending.
    ts=copy.deepcopy(tasks); ps=copy.deepcopy(phases)
    for t in ts: t["status"]="PLANNED"
    for p in ps: p["status"]="PLANNED"
    for t in ts[:5]: t["status"]="DONE"
    ts[5]["status"]="CI_PENDING"; ps[0]["status"]="IN_PROGRESS"
    stat=progress(ts,ps)
    need(stat["overall"]["accepted"]==5 and stat["overall"]["implemented"]==6 and stat["overall"]["accepted_pct"]==3.42,"progress calculation")
    # Test against historical proof, independent of future GOV completion.
    pr=copy.deepcopy(proof); pr["records"]=[r for r in pr["records"] if r["task_id"] in {t["id"] for t in ts[:5]}]
    verify(ts,ps,pr,policy,[],cp)
    row=pr["records"][-1]
    run={"head_sha":row["head_sha"],"head_branch":row["branch"],"path":policy["workflow"],"status":"completed","conclusion":"success","id":row["run_id"],"html_url":row["url"]}
    job={"name":policy["required_job"],"conclusion":"success","id":row["job_id"],"steps":[{"name":s,"conclusion":"success"} for s in policy["required_steps"]]}
    need(preflight(row["task_id"],row["head_sha"],cp["main_sha"],run,[job],[],policy)==row,"preflight evidence")
    def reject(fn):
        try: fn()
        except ValueError: return
        raise AssertionError("unsafe state accepted")
    reject(lambda:preflight(row["task_id"],"a"*40,cp["main_sha"],run,[job],[],policy))
    reject(lambda:preflight(row["task_id"],row["head_sha"],"b"*40,run,[job],[],policy))
    reject(lambda:preflight(row["task_id"],row["head_sha"],cp["main_sha"],{**run,"conclusion":"cancelled"},[job],[],policy))
    reject(lambda:preflight(row["task_id"],row["head_sha"],cp["main_sha"],run,[{**job,"steps":job["steps"][1:]}],[],policy))
    reject(lambda:preflight(row["task_id"],row["head_sha"],cp["main_sha"],run,[job],[{"head_branch":"v6-foundation","status":"queued"}],policy))
    reject(lambda:verify(ts,ps,{**pr,"records":pr["records"][:-1]},policy,[],cp))
    bad=copy.deepcopy(ps); bad[0]["status"]="DONE"; reject(lambda:verify(ts,bad,pr,policy,[],cp))
    bad=copy.deepcopy(ts); bad[4]["status"]="PLANNED"; reject(lambda:verify(bad,ps,pr,policy,[],cp))
    print("V6 GOV-006 PASS: exact CI evidence, single active run gate, progress, phase acceptance; 8 negative checks.")
def main():
    p=argparse.ArgumentParser(); p.add_argument("command",choices=["verify","progress","preflight","self-test"]); p.add_argument("--task"); p.add_argument("--snapshot",type=Path); a=p.parse_args()
    if a.command=="self-test": self_test(); return
    tasks,phases,proof,policy,findings,cp=context(); verify(tasks,phases,proof,policy,findings,cp)
    if a.command=="progress": print(json.dumps(progress(tasks,phases),indent=2))
    elif a.command=="preflight":
        need(a.snapshot and a.task in {t["id"] for t in tasks},"snapshot and valid task required")
        data=json.loads(a.snapshot.read_text(encoding="utf-8"))
        print(json.dumps(preflight(a.task,data["branch_head"],data["main_head"],data["run"],data["jobs"],data["runs"],policy),indent=2))
    else: print("CI evidence and progress valid; fresh GitHub verification still required.")
if __name__=="__main__": main()
