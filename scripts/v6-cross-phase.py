"""V6 cross-phase governance: offline validation, query and draft IDs.
Repository edits are reviewed and committed together; this tool never writes runtime state.
"""
import argparse
import copy
import json
from pathlib import Path
from jsonschema import Draft202012Validator
ROOT = Path(__file__).resolve().parents[1] / "docs" / "v6"
ACTIVE = {"OPEN", "IN_PROGRESS", "VALIDATING", "REOPENED"}
TRANSITIONS = {
    "OPEN": {"IN_PROGRESS", "VALIDATING", "CLOSED", "DEFERRED"},
    "IN_PROGRESS": {"VALIDATING", "CLOSED", "DEFERRED"},
    "VALIDATING": {"IN_PROGRESS", "CLOSED", "DEFERRED"},
    "CLOSED": {"REOPENED"},
    "DEFERRED": {"REOPENED"},
    "REOPENED": {"IN_PROGRESS", "VALIDATING", "CLOSED", "DEFERRED"},
}
def load(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))
def need(ok, msg):
    if not ok:
        raise ValueError(msg)
def next_id(records):
    n = max((int(r["id"].rsplit("-", 1)[1]) for r in records), default=0) + 1
    need(n <= 9999, "ID exhausted")
    return f"V6-XPH-{n:04d}"
def verify_cross(register, tasks, phases):
    Draft202012Validator(load("schemas/register.schema.json")).validate(register)
    need(register["kind"] == "cross_phase", "not cross_phase")
    task_by = {t["id"]: t for t in tasks}
    phase_by = {p["id"]: p for p in phases}
    rows = register["records"]
    by_id = {r["id"]: r for r in rows}
    need(len(by_id) == len(rows), "duplicate cross-phase ID")
    seen = set()
    for r in rows:
        rid = r["id"]
        src, dst = r["source_task_id"], r["target_task_id"]
        need(src in task_by and dst in task_by, rid + " unknown task")
        target = task_by[dst]["phase_id"]
        need(task_by[src]["phase_id"] != target, rid + " same-phase finding")
        need(r["target_phase_id"] == target and target in phase_by, rid + " target phase mismatch")
        need(r["due_phase_id"] == target, rid + " due phase must match target")
        need(r["owner"] in (target, target.removeprefix("V6-")), rid + " owner must be target phase")
        need(r["relation"] != "BLOCKS" or r["blocking"], rid + " BLOCKS must be blocking")
        parent = r["related_id"]
        if parent:
            need(parent in by_id and parent < rid, rid + " invalid root link")
            root = by_id[parent]
            need(root["related_id"] is None and root["source_task_id"] == src and root["target_task_id"] != dst, rid + " invalid related target")
        key = (parent or rid, dst)
        need(key not in seen, rid + " duplicate target")
        seen.add(key)
        hist = r["history"]
        need(hist[0]["status"] == "OPEN" and hist[-1]["status"] == r["status"], rid + " history/status mismatch")
        for i, h in enumerate(hist):
            state = h["status"]
            if i:
                need(state in TRANSITIONS[hist[i-1]["status"]], rid + " invalid lifecycle transition")
            if state == "CLOSED":
                need(h["commit_sha"] and h["ci_run_id"] and h["acceptance_evidence"] and h["retest_evidence"], rid + " missing closure/retest evidence")
                if i == len(hist)-1:
                    need(r["verification"] == "VERIFIED", rid + " unverified closure")
            if state == "DEFERRED":
                need(not r["blocking"] and r["severity"] in ("LOW", "MEDIUM") and r["relation"] != "REQUIRES_RETEST", rid + " cannot defer blocker/critical/retest")
                dest = h["deferred_to_task_id"]
                need(h["approval_ref"] and dest in task_by and dest != dst, rid + " missing approved deferral destination")
                need(phase_by[task_by[dest]["phase_id"]]["number"] > phase_by[target]["number"], rid + " deferral must target later phase")
                # Destination must have a separately tracked finding with its own gate.
                linked = [x for x in rows if x["id"] != rid and x["target_task_id"] == dest and (x["related_id"] == (parent or rid) or (parent and x["id"] == parent))]
                need(bool(linked), rid + " missing deferral follow-up")
        if r["status"] in ACTIVE:
            need(phase_by[target]["status"] != "DONE", rid + " unresolved incoming finding; reopen target phase")
            if r["blocking"] or r["severity"] in ("HIGH", "CRITICAL") or r["relation"] == "REQUIRES_RETEST":
                need(task_by[dst]["status"] != "DONE", rid + " unresolved blocker/retest; reopen target task")
    return by_id
def report(register, tasks, phase):
    task_phase = {t["id"]: t["phase_id"] for t in tasks}
    rows = register["records"]
    incoming = [r for r in rows if r["target_phase_id"] == phase]
    outgoing = [r for r in rows if task_phase[r["source_task_id"]] == phase]
    unresolved = [r for r in incoming if r["status"] in ACTIVE]
    return {"phase_id":phase,"incoming":incoming,"outgoing":outgoing,
            "open_incoming":[r["id"] for r in unresolved],
            "blocking":[r["id"] for r in unresolved if r["blocking"] or r["severity"] in ("HIGH","CRITICAL") or r["relation"]=="REQUIRES_RETEST"],
            "closure_ready":not unresolved}
def self_test():
    tasks = load("TASK_REGISTER.json")["records"]
    phases = load("PHASE_REGISTER.json")["records"]
    live = load("CROSS_PHASE_REGISTER.json")
    verify_cross(live, tasks, phases)
    # Synthetic tests must not depend on future real phase completion.
    tasks = copy.deepcopy(tasks)
    phases = copy.deepcopy(phases)
    for t in tasks:
        if t["id"] in ("V6-UDA-003", "V6-VAL-004"):
            t["status"] = "PLANNED"
    for p in phases:
        if p["id"] in ("V6-UDA", "V6-VAL"):
            p["status"] = "PLANNED"
    sample = load("fixtures/cross_phase.example.json")
    verify_cross(sample, tasks, phases)
    need(len(sample["records"]) == 2 and next_id(sample["records"]) == "V6-XPH-0003", "multi-target ID")
    need(report(sample,tasks,"V6-UDA")["blocking"] == ["V6-XPH-0001"], "incoming")
    need(len(report(sample,tasks,"V6-AUD")["outgoing"]) == 2, "outgoing")
    need(report(sample,tasks,"V6-VAL")["blocking"] == ["V6-XPH-0002"], "secondary retest")
    def closed(r):
        h = copy.deepcopy(r["history"][0])
        h.update(status="CLOSED",reason="synthetic only",commit_sha="a"*40,ci_run_id=1,acceptance_evidence=["fixture test PASS"],retest_evidence=["fixture retest PASS"])
        r["history"].append(h)
        r.update(status="CLOSED",verification="VERIFIED")
    good = copy.deepcopy(sample)
    closed(good["records"][0])
    verify_cross(good,tasks,phases)
    need(report(good,tasks,"V6-UDA")["closure_ready"], "closed gate")
    reopened = copy.deepcopy(good)
    r = reopened["records"][0]
    h = copy.deepcopy(r["history"][0])
    h.update(status="REOPENED",reason="synthetic new finding")
    r["history"].append(h)
    r["status"]="REOPENED"
    verify_cross(reopened,tasks,phases)
    need(len(r["history"]) == 3 and not report(reopened,tasks,"V6-UDA")["closure_ready"], "reopen history")
    deferred = copy.deepcopy(sample)
    r = deferred["records"][0]
    r.update(severity="LOW",blocking=False,relation="AFFECTS",status="DEFERRED")
    h = copy.deepcopy(r["history"][0])
    h.update(status="DEFERRED",reason="synthetic deferral",approval_ref="synthetic user approval",deferred_to_task_id="V6-VAL-004")
    r["history"].append(h)
    verify_cross(deferred,tasks,phases)
    def reject(reg, ts=tasks, ps=phases):
        try:
            verify_cross(reg,ts,ps)
        except (ValueError, __import__("jsonschema").ValidationError):
            return
        raise AssertionError("invalid cross-phase record accepted")
    for key,value in (("target_phase_id","V6-AUD"),("target_task_id","V6-UDA-999"),("blocking",False),("related_id","V6-XPH-9999")):
        bad=copy.deepcopy(sample); bad["records"][0][key]=value; reject(bad)
    bad=copy.deepcopy(good); bad["records"][0]["history"][-1]["retest_evidence"]=[]; reject(bad)
    bad=copy.deepcopy(good); bad["records"][0]["verification"]="PENDING_VERIFICATION"; reject(bad)
    bad=copy.deepcopy(deferred); bad["records"][0]["blocking"]=True; reject(bad)
    bad=copy.deepcopy(deferred); bad["records"][0]["history"][-1]["approval_ref"]=None; reject(bad)
    bad=copy.deepcopy(deferred); bad["records"].pop(); reject(bad)
    ts=copy.deepcopy(tasks); next(t for t in ts if t["id"]=="V6-UDA-003")["status"]="DONE"; reject(sample,ts)
    ps=copy.deepcopy(phases); next(p for p in ps if p["id"]=="V6-UDA")["status"]="DONE"; reject(sample,tasks,ps)
    bad=copy.deepcopy(sample); bad["records"].append(copy.deepcopy(bad["records"][0])); reject(bad)
    print("V6 GOV-003 PASS: multi-target, incoming/outgoing, close/reopen, approved deferral; 12 negative checks.")
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("command", choices=["verify","report","next-id","self-test"])
    parser.add_argument("--phase")
    args=parser.parse_args()
    if args.command=="self-test":
        self_test()
        return
    live=load("CROSS_PHASE_REGISTER.json")
    tasks=load("TASK_REGISTER.json")["records"]
    phases=load("PHASE_REGISTER.json")["records"]
    verify_cross(live,tasks,phases)
    if args.command=="report":
        need(args.phase in {p["id"] for p in phases}, "valid --phase required")
        print(json.dumps(report(live,tasks,args.phase),ensure_ascii=True,indent=2))
    elif args.command=="next-id":
        print(next_id(live["records"]))
    else:
        print("Cross-phase register valid.")
if __name__=="__main__":
    main()
