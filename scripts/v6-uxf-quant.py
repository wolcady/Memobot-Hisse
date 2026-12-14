"""UXF-004 static source inventory and demo lineage checks; no model execution."""
import copy
import json
import re
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def need(ok,msg):
    if not ok:
        raise ValueError(msg)
def section(h,a,b):
    return h.split(a,1)[1].split(b,1)[0]
def check(d,h):
    need(d["status"]=="DESIGN_CONTRACT_ONLY" and d["fixture_scope"]=="SYNTHETIC_REFERENCE_ONLY","scope")
    need(d["actual"]=={"dataset":"UNKNOWN","rights":"UNKNOWN","host":"UNKNOWN","scientific":"UNKNOWN","registry":"UNKNOWN","activation":"DISABLED"},"actual evidence")
    need(d["authority"]=={k:False for k in ("dispatch","training","activation","rollback","remote_write","paid_fallback","heavy_local_fallback")},"authority")
    tabs=re.findall(r"\['([^']+)','([^']+)'\]",section(h,"const qlTabs=","let qlTab="))
    need(len(tabs)==6 and [(x["id"],x["label"]) for x in d["tabs"]]==tabs,"tab source")
    fs=re.findall(r"\['(FAC-[^']+)','([^']+)','([^']+)','([^']+)','([^']+)','([^']+)'",section(h,"const qlFactorDefs=","const qlExp="))
    need(len(fs)==13 and [(x["id"],x["name"],x["group"]," ".join(x["markets"]),x["method"],x["repos"]) for x in d["factors"]]==fs,"factor source")
    es=re.findall(r"\{id:'([^']+)',k:'([^']+)',name:'([^']+)',job:'([^']+)',test:(null|'[^']+'),status:'([^']+)',method:'([^']+)',trials:(\d+),seed:(\d+),folds:(\d+),snapshot:'([^']+)',model:(null|'[^']+')\}",section(h,"const qlExp=","const qlModels="))
    nullable=lambda x:"null" if x is None else "'"+x+"'"
    need(len(es)==7 and [(x["id"],x["market"],x["name"],x["job"],nullable(x["test"]),x["status"],x["method"],str(x["trials"]),str(x["seed"]),str(x["folds"]),x["snapshot"],nullable(x["model"])) for x in d["experiments"]]==es,"experiment source")
    js=re.findall(r"\{id:'([^']+)',test:(null|'[^']+'),k:'([^']+)',name:'[^']+',symbol:'[^']+',status:'([^']+)'",section(h,"const abJobs=","const abInitial="))
    need(len(js)==8 and [(x["id"],nullable(x["test"]),x["market"],x["status"]) for x in d["jobs"]]==js,"job source")
    bs=re.findall(r"\['(BT-\d+)','([^']+)','(bist|us|opt)'",section(h,"const btDefs=","const btById="))
    need([(x["id"],x["mode"],x["market"]) for x in d["backtests"]]==bs,"backtest source")
    ms=re.findall(r"\{id:'([^']+)',k:'([^']+)',role:'([^']+)',version:'([^']+)',name:'([^']+)',snapshot:'([^']+)',metrics:\[[^\]]+\],state:'([^']+)'\}",section(h,"const qlModels=","const qlMetricNames="))
    need(len(ms)==6 and [(x["id"],x["market"],x["role"],x["version"],x["name"],x["snapshot"],x["state"]) for x in d["models"]]==ms,"model source")
    gs=re.findall(r"\['(G\d+)','([^']+)','([^']+)'\]",section(h,"const qlGates=","const qlScope="))
    need(len(gs)==11 and [(x["id"],x["name"],x["evidence"]) for x in d["gates"]]==gs and all(x["actual"]=="UNKNOWN" for x in d["gates"]),"gate source or evidence")
    jobs={x["id"]:x for x in d["jobs"]}
    bt={x["id"]:x for x in d["backtests"]}
    models={x["id"]:x for x in d["models"]}
    need(all(x["provenance"]=="DEMO" and x["active"] is False for x in models.values()),"demo model")
    for e in d["experiments"]:
        j=jobs[e["job"]]
        need(e["provenance"]=="DEMO" and (j["market"],j["test"],j["status"])==(e["market"],e["test"],e["status"]),"experiment lineage")
        need(e["test"] is None or bt[e["test"]]["market"]==e["market"],"backtest market")
        if e["model"] is not None:
            m=models[e["model"]]
            need(e["status"]=="done" and m["market"]==e["market"] and m["snapshot"]==e["snapshot"] and m["role"]=="challenger","model lineage")
    need(len(d["comparisons"])==3 and {x["market"] for x in d["comparisons"]}=={"bist","us","opt"},"comparison scope")
    for c in d["comparisons"]:
        a,b=models[c["champion"]],models[c["challenger"]]
        need(a["market"]==b["market"]==c["market"] and a["snapshot"]==b["snapshot"] and a["role"]=="champion" and b["role"]=="challenger" and c["actual_equivalence"]=="UNKNOWN" and c["promotion"] is False,"comparison parity/promotion")
    need(set(d["job_statuses"])=={"QUEUED","RUNNING","INCOMPLETE","FAILED","CANCELLED","BLOCKED","DONE_VERIFIED","UNKNOWN"},"job status")
    need("qlDemo=false" in h and "UNKNOWN · BLOKE" in h and "Bu ekranda aktifleştir, sil veya rollback komutu yok." in h,"prototype safety markers")
def main():
    d=json.loads((ROOT/"docs/v6/UXF-004-QUANT-CONTRACT.json").read_text(encoding="utf-8"))
    h=(ROOT/d["source"]).read_text(encoding="utf-8")
    check(d,h)
    changes=[
        lambda x:x["tabs"].pop(),
        lambda x:x["experiments"][0].update(market="opt"),
        lambda x:x["experiments"][4].update(model="QL-U-02"),
        lambda x:x["gates"][0].update(actual="PASS"),
        lambda x:x["models"][0].update(active=True),
        lambda x:x["comparisons"][0].update(challenger="QL-U-02"),
        lambda x:x["comparisons"][1].update(promotion=True),
        lambda x:x["authority"].update(dispatch=True),
        lambda x:x["job_statuses"].remove("INCOMPLETE"),
        lambda x:x["authority"].update(heavy_local_fallback=True),
        lambda x:x["experiments"][1].update(provenance="REAL"),
        lambda x:x["actual"].update(rights="PASS")
    ]
    for mutate in changes:
        bad=copy.deepcopy(d)
        mutate(bad)
        try:check(bad,h)
        except ValueError:continue
        raise AssertionError("invalid quant contract accepted")
    print("V6 UXF-004 static Quant Lab PASS: 6 tabs, 13 factors, 7 demo experiments, 11 gates, 6 demo models, 3 comparisons, 12 negatives; scientific/runtime UNKNOWN.")
if __name__=="__main__":
    main()
