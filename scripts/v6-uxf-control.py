"""UXF-003 design-only control center contract and synthetic display guard."""
import copy
import json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def need(ok,msg):
    if not ok:
        raise ValueError(msg)
def check_fixture(f,engines):
    e=engines[f["market"]]
    need(f["mode"]==e["mode"],"cross-market mode")
    need(f["display"]==f["kind"],"state mislabel")
    need(f["kind"]!="UNKNOWN" or f["value"] is None,"unknown as numeric")
    need(f["kind"]!="DEMO" or f["provenance"]=="SYNTHETIC","demo provenance")
    need(f["kind"] not in ("STALE","AVAILABLE","EMPTY") or f["as_of"] and f["provenance"]=="SYNTHETIC_TEST","fixture timestamp/provenance")
    need(f["kind"]!="EMPTY" or f["value"]==0,"empty count")
    need(f["mark"] is None or f["mark"] in e["allowed"],"mixed ledger")
    need(f["position_state"]!="OPEN" or f["mark"] in {"MANUAL_CONFIRMED","PAPER_VERIFIED","VIRTUAL"},"unverified open")
    need(f["position_state"]!="PENDING_FILL" or f["value"] is None and f["mark"] is None,"pending presented as open")
def check(data,html,routes):
    need(data["status"]=="DESIGN_CONTRACT_ONLY" and data["runtime_evidence"]=="UNKNOWN","scope")
    e=data["engines"]
    need(set(e)=={"BIST","US","OPT"},"engine coverage")
    need([e[k]["mode"] for k in ("BIST","US","OPT")]==["SIGNAL_MANUAL","PAPER_ONLY","VIRTUAL_ONLY"],"mode")
    need([e[k]["paper_enabled"] for k in ("BIST","US","OPT")]==[False,True,False] and all(not v["real_orders"] for v in e.values()),"authority")
    need([e[k]["currency"] for k in ("BIST","US","OPT")]==["TRY","USD","USD"],"currency")
    need(e["BIST"]["allowed"]==["MANUAL_CONFIRMED","MODEL_VIRTUAL"] and e["US"]["allowed"]==["PAPER_VERIFIED","MODEL_VIRTUAL"] and e["OPT"]["allowed"]==["VIRTUAL","MODEL_VIRTUAL"],"ledger boundary")
    need(data["authorization"]=={"read_method":"GET","remote":"READ_ONLY_TARGET","runtime_mutation":False,"real_orders":False,"host_activation":False},"read-only contract")
    ids={"market_regime","engine_status","opportunities","positions","pnl","performance","health","feed_age","session","cloud","resources","system_map"}
    need(len(data["fields"])==12 and {f["id"] for f in data["fields"]}==ids,"field coverage")
    allowed={r["path"] for r in routes["api"] if "GET" in r["methods"]}
    for f in data["fields"]:
        need(f["anchor"] in html and f["contract"] and f["source_status"]=="UNVERIFIED_RUNTIME","source or status")
        need(set(f["read_paths"])<=allowed,"non-read endpoint")
    need(set(data["states"])=={"LOADING","EMPTY","UNKNOWN","STALE","ERROR","DISABLED","DEMO","AVAILABLE"},"states")
    need(data["fixture_scope"]=="SYNTHETIC_TEST_ONLY" and len(data["fixtures"])==8,"fixture coverage")
    for f in data["fixtures"]:
        check_fixture(f,e)
def main():
    d=json.loads((ROOT/"docs/v6/UXF-003-CONTROL-CONTRACT.json").read_text(encoding="utf-8"))
    h=(ROOT/d["source"]).read_text(encoding="utf-8")
    r=json.loads((ROOT/"docs/v6/UXF-001-ROUTE-MAP.json").read_text(encoding="utf-8"))
    check(d,h,r)
    changes=[
        lambda x:x["engines"]["OPT"].update(paper_enabled=True),
        lambda x:x["engines"]["BIST"].update(real_orders=True),
        lambda x:x["fixtures"][0].update(value=0),
        lambda x:x["fixtures"][1].update(display="AVAILABLE"),
        lambda x:x["fixtures"][4].update(position_state="OPEN"),
        lambda x:x["fixtures"][6].update(mark="PAPER_VERIFIED"),
        lambda x:x["fields"][0]["read_paths"].append("/api/watchdog/approve"),
        lambda x:x["authorization"].update(runtime_mutation=True),
        lambda x:x["fields"].pop()
    ]
    for mutate in changes:
        bad=copy.deepcopy(d)
        mutate(bad)
        try:check(bad,h,r)
        except ValueError:continue
        raise AssertionError("invalid design contract accepted")
    print("V6 UXF-003 static control contract PASS: 3 engines, 12 field groups, 8 synthetic fixtures, 9 negatives; runtime UNKNOWN.")
if __name__=="__main__":
    main()
