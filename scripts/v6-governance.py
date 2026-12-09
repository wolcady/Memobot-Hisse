"""GOV-005 governance contracts. Offline/read-only; no broker or deployment authority."""
import copy
import json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]/"docs"/"v6"
SENSITIVE={"HARDWARE","SCOPE","SECURITY","RISK","ORDER","MODEL","DEPLOY","PUBLIC","COST","RESOURCE"}
NAMES={"decision":"DECISION_LOG","risk":"RISK_REGISTER","change":"CHANGE_LOG","debt":"TECH_DEBT_REGISTER","deferral":"DEFERRAL_REGISTER","bug":"BUG_REGISTER","cross_phase":"CROSS_PHASE_REGISTER"}
def load(name): return json.loads((ROOT/name).read_text(encoding="utf-8"))
def need(ok,msg):
    if not ok: raise ValueError(msg)
def next_id(kind,rows):
    prefix={"decision":"ADR","risk":"RISK","change":"CHG","debt":"DEBT","deferral":"DEF","bug":"BUG"}[kind]
    n=max((int(r["id"].split("-")[-1]) for r in rows),default=0)+1
    need(n<=9999,"ID exhausted")
    return f"V6-{prefix}-{n:04d}"
def check(regs,tasks,lock):
    by={r["id"]:r for r in tasks}
    locked={r["id"]:(r["phase_id"],r["title"]) for r in lock["task_ids"]}
    need(lock["plan_version"]=="1.1" and len(locked)==146 and len(lock["task_ids"])==146,"identity lock")
    need(locked=={r["id"]:(r["phase_id"],r["title"]) for r in tasks},"task identity changed; no reuse")
    allrows={r["id"]:r for rows in regs.values() for r in rows}
    need(len(allrows)==sum(map(len,regs.values())),"duplicate governance ID")
    for kind in ("decision","risk","change","debt","deferral"):
        for r in regs[kind]:
            rid=r["id"]; state=r["status"]; hist=r["history"]
            need(r["owner"]==r["phase_id"],rid+" owner mismatch")
            need(r["source_task_id"] in by,rid+" source unknown")
            need(hist[-1]["status"]==state,rid+" history mismatch")
            for key in ("related_id","supersedes","decision_id"):
                if r.get(key):
                    need(r[key] in allrows and r[key]!=rid,rid+" invalid reference")
            dest=r.get("target_task_id")
            if dest:
                need(dest in by,rid+" unknown target")
                if kind!="deferral": need(by[dest]["phase_id"]==r["phase_id"],rid+" target phase mismatch")
            if kind in ("risk","debt"):
                if r["blocking"] and state!="CLOSED":
                    need(by[dest]["status"]!="DONE",rid+" blocker prevents target DONE")
                if state=="CLOSED":
                    h=hist[-1]
                    need(h["commit_sha"] and h["ci_run_id"] and h["evidence"],rid+" close evidence")
            if kind=="decision":
                if r.get("supersedes"):
                    need(r["supersedes"].startswith("V6-ADR-") and allrows[r["supersedes"]]["status"]=="SUPERSEDED",rid+" old ADR must remain superseded")
                if state=="DONE":
                    need(r["evidence"],rid+" decision evidence")
                    if r["category"] in SENSITIVE: need(r["approval_ref"],rid+" user approval missing")
            if kind=="change":
                need(all(i in by for i in r["affected_task_ids"]),rid+" unknown affected task")
                if r["category"] in SENSITIVE and state in ("APPROVED","IMPLEMENTED","DONE"):
                    need(r["approval_ref"] and r["decision_id"] and r["decision_id"].startswith("V6-ADR-"),rid+" sensitive change approval missing")
                    d=allrows[r["decision_id"]]
                    need(d["status"]=="DONE" and d["category"]==r["category"] and d["approval_ref"]==r["approval_ref"],rid+" matching approved ADR missing")
                if state=="DONE":
                    h=hist[-1]; need(h["commit_sha"] and h["ci_run_id"] and h["evidence"],rid+" change closure evidence")
            if kind=="deferral" and state in ("DEFERRED","WAIVED"):
                need(not r["blocking"] and r["severity"] in ("LOW","MEDIUM"),rid+" cannot defer blocker/high/unknown")
                need(r["approval_ref"] and hist[-1]["approval_ref"]==r["approval_ref"],rid+" deferral approval missing")
                if state=="DEFERRED":
                    need(dest and dest!=r["source_task_id"] and by[dest]["status"]!="DONE",rid+" missing open follow-up")
                if r["related_id"]:
                    linked=allrows[r["related_id"]]
                    need(not linked.get("blocking",False) and linked.get("severity") not in ("HIGH","CRITICAL","UNKNOWN"),rid+" linked blocker cannot be deferred")
    return True
def context():
    return {k:load(n+".json")["records"] for k,n in NAMES.items()},load("TASK_REGISTER.json")["records"],load("TASK_ID_LOCK.json")
def summary(regs):
    return {k:{"total":len(rows),"open":[r["id"] for r in rows if r["status"] not in ("CLOSED","DONE","REJECTED","SUPERSEDED","ROLLED_BACK","WAIVED")]} for k,rows in regs.items()}
def self_test():
    regs,tasks,lock=context(); check(regs,tasks,lock)
    # Frozen synthetic cases, not future live statuses.
    base=copy.deepcopy(regs)
    base["change"]=[]; base["decision"]=[]; base["risk"]=[]; base["debt"]=[]; base["deferral"]=[]
    base["bug"]=[]; base["cross_phase"]=[]
    t=copy.deepcopy(tasks); t[0]["status"]="PLANNED"
    def evt(status): return {"status":status,"reason":"synthetic","evidence":["synthetic"],"approval_ref":None,"commit_sha":None,"ci_run_id":None}
    c={"id":"V6-CHG-9999","status":"APPROVAL_PENDING","owner":"V6-GOV","phase_id":"V6-GOV","source_task_id":"V6-GOV-005","category":"HARDWARE","affected_task_ids":["V6-GOV-001"],"history":[evt("APPROVAL_PENDING")],"approval_ref":None,"decision_id":None}
    d={"id":"V6-DEF-9999","status":"PROPOSED","owner":"V6-GOV","phase_id":"V6-GOV","source_task_id":"V6-GOV-005","target_task_id":"V6-GOV-001","history":[evt("PROPOSED")],"blocking":False,"severity":"LOW","approval_ref":None,"related_id":None}
    r={"id":"V6-RISK-9999","status":"OPEN","owner":"V6-GOV","phase_id":"V6-GOV","source_task_id":"V6-GOV-005","target_task_id":"V6-GOV-001","history":[evt("OPEN")],"blocking":True,"related_id":None}
    base["change"]=[c]; base["deferral"]=[d]; base["risk"]=[r]
    check(base,t,lock)
    def reject(a,b=t,l=lock):
        try: check(a,b,l)
        except ValueError: return
        raise AssertionError("invalid governance accepted")
    bad=copy.deepcopy(base); bad["change"][0].update(status="APPROVED",history=[evt("APPROVED")]); reject(bad)
    bad=copy.deepcopy(base); bad["change"][0]["affected_task_ids"]=["V6-GOV-999"]; reject(bad)
    bad=copy.deepcopy(base); bad["risk"][0].update(status="CLOSED",history=[evt("CLOSED")]); reject(bad)
    bad=copy.deepcopy(base); bad["deferral"][0].update(status="WAIVED",history=[evt("WAIVED")]); reject(bad)
    bad=copy.deepcopy(base); h=evt("DEFERRED"); h["approval_ref"]="synthetic"; bad["deferral"][0].update(status="DEFERRED",history=[h],approval_ref="synthetic",blocking=True); reject(bad)
    bad=copy.deepcopy(base); h=evt("DEFERRED"); h["approval_ref"]="synthetic"; bad["deferral"][0].update(status="DEFERRED",history=[h],approval_ref="synthetic",related_id="V6-RISK-9999"); reject(bad)
    badt=copy.deepcopy(t); badt[0]["status"]="DONE"; reject(base,badt)
    badt=copy.deepcopy(t); badt[0]["title"]="reused task"; reject(base,badt)
    bad=copy.deepcopy(base); bad["risk"][0]["owner"]="V6-AUD"; reject(bad)
    bad=copy.deepcopy(base); bad["risk"].append(copy.deepcopy(r)); reject(bad)
    print("V6 GOV-005 PASS: governance links, approvals, closure evidence, deferrals, task identity; 10 negative checks.")
if __name__=="__main__":
    import argparse
    p=argparse.ArgumentParser(); p.add_argument("command",choices=["verify","report","self-test","next-id"]); p.add_argument("--kind",choices=list(NAMES)); a=p.parse_args()
    if a.command=="self-test": self_test()
    else:
        regs,tasks,lock=context(); check(regs,tasks,lock)
        if a.command=="report": print(json.dumps(summary(regs),ensure_ascii=True,indent=2))
        elif a.command=="next-id":
            need(a.kind in ("decision","risk","change","debt","deferral","bug"),"valid --kind required"); print(next_id(a.kind,regs[a.kind]))
        else: print("Governance registers valid; approval and CI evidence must also be externally verified.")
