"""UXF-005 static chart/action contract; does not authorize or exercise runtime writes."""
import copy
import json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def need(ok,msg):
    if not ok: raise ValueError(msg)
def check(d,h,r,a,c):
    need(d["status"]=="DESIGN_CONTRACT_ONLY" and d["actual_runtime"]=="UNKNOWN" and d["rights"]=="UNKNOWN","scope")
    need(d["fixtures_scope"]=="SYNTHETIC_DESIGN_ONLY" and d["chart_dependency"]=="CANDIDATE_ONLY","evidence scope")
    expected={"remote_read":"AUTHORIZED_GET_HEAD_ONLY","remote_server_write":False,"local_server_write":"AUTHENTICATED_AND_ACTION_AUTHORIZED","local_critical":"REAUTH_EXPLICIT_CONFIRMATION_AUDIT","browser_preferences":"NON_SENSITIVE_LOCAL_ONLY","real_orders":False,"options_paper":False,"bist_orders":False,"model_activation":False,"kill_auto_liquidation":False,"kill_protection_continues":True}
    need(d["authority"]==expected,"authority")
    chart_ids={"trade_chart","stock_detail","options_detail","backtest_chart","report_chart","model_chart","quant_chart"}
    need(len(d["charts"])==7 and {x["id"] for x in d["charts"]}==chart_ids,"chart coverage")
    known={x["route"] for x in r["routes"]}
    for x in d["charts"]:
        need(x["anchor"] in h and x["contract"] and x["actual"]=="UNKNOWN" and set(x["routes"])<=known,"chart source")
    need(d["chart_preferences"]==["type","scale","cross","volume","ohlc","grid","last","arrows","path","levels","trail"],"chart preferences")
    need(d["prototype_timeframes"]==["1m","5m","15m","1h","4h","1d"] and "['1m','5m','15m','1h','4h','1d']" in h,"timeframes")
    need("const defaultChart={type:'Candles',scale:'Regular',cross:'Free',volume:true,ohlc:true,grid:true,last:true,arrows:true,path:true,levels:true,trail:true}" in h,"chart source preferences")
    need("if(t.quoteUnknown)" in h and "SENTETİK OHLC" in h and "useChartCursor" in c and "onKeyDown" in c,"missing data/keyboard reference")
    paths={x["path"] for x in r["api"] if "POST" in x["methods"]}
    need(len(paths)==13 and len(d["post_paths"])==13 and {x["path"] for x in d["post_paths"]}==paths,"post coverage")
    exceptions={"/api/bist/portfolio","/api/bist/research","/api/watchdog/approve"}
    need(set(d["legacy_remote_post_exceptions"])==exceptions and {x["path"] for x in d["post_paths"] if x["legacy_remote_exception"]}==exceptions,"legacy exception inventory")
    need("export function portfolioWriteRequest" in a and "tailscaleIdentityRequest(request) && request.headers.origin" in a,"legacy source guard")
    for x in d["post_paths"]:
        need(x["target_remote"]=="DENY" and x["target_local"]=="SERVER_AUTH_AND_ACTION_GATES" and not x["runtime_changed"] and x["anchor"] in h,"target boundary")
    controls={"manual_trade","manual_commit","personal_tracking","risk_draft","protection","connections","backup","kill_switch","notification","watchdog","research_schedule","import","appearance"}
    need(len(d["controls"])==13 and {x["id"] for x in d["controls"]}==controls,"controls")
    need(all(x["anchor"] in h and x["actual"]=="UNKNOWN" and x["contract"] for x in d["controls"]),"control source")
    need("Açık pozisyonları otomatik kapatmaz." in h and "koruyucu emirleri/pozisyon takibini sürdürme" in h,"kill source")
def main():
    d=json.loads((ROOT/"docs/v6/UXF-005-MANUAL-CONTRACT.json").read_text(encoding="utf-8"))
    h=(ROOT/d["source"]).read_text(encoding="utf-8")
    r=json.loads((ROOT/"docs/v6/UXF-001-ROUTE-MAP.json").read_text(encoding="utf-8"))
    a=(ROOT/"server/ui-request.ts").read_text(encoding="utf-8")
    c=(ROOT/"src/components/Charts.tsx").read_text(encoding="utf-8")
    check(d,h,r,a,c)
    changes=[
      lambda x:x["charts"].pop(),
      lambda x:x["post_paths"].pop(),
      lambda x:x["post_paths"][0].update(target_remote="ALLOW"),
      lambda x:x["legacy_remote_post_exceptions"].pop(),
      lambda x:x["authority"].update(remote_server_write=True),
      lambda x:x["authority"].update(real_orders=True),
      lambda x:x["authority"].update(options_paper=True),
      lambda x:x["authority"].update(kill_auto_liquidation=True),
      lambda x:x["authority"].update(kill_protection_continues=False),
      lambda x:x["authority"].update(model_activation=True),
      lambda x:x["controls"].pop(),
      lambda x:x.update(actual_runtime="PASS")
    ]
    for mutate in changes:
        bad=copy.deepcopy(d);mutate(bad)
        try:check(bad,h,r,a,c)
        except ValueError:continue
        raise AssertionError("invalid chart/manual design accepted")
    print("V6 UXF-005 static chart/manual contract PASS: 7 chart groups, 13 POST paths, 13 controls, 12 negatives; runtime authorization UNKNOWN.")
if __name__=="__main__": main()
