"""OPR-001 isolated Windows-only synthetic pricing comparison.
No external market data, application imports, persistence, or order path.
"""
import ctypes
import ctypes.wintypes as wt
import email
import json
import math
import os
import pathlib
import platform
import subprocess
import sys
import tempfile
import time
import urllib.request
import urllib.parse
import zipfile
from importlib import metadata

DIRECT = {"QuantLib": "1.44.1", "vollib": "1.0.11"}
OSV = "https://api.osv.dev/v1/querybatch"
PI = math.pi

def run(args, timeout=180):
    p = subprocess.run(args, text=True, capture_output=True, timeout=timeout)
    if p.returncode:
        raise RuntimeError(f"command_failed:{pathlib.Path(args[0]).name}:{p.returncode}:{p.stderr[-600:]}")
    return p.stdout

def resolved_report(py, path):
    run([py, "-m", "pip", "--isolated", "install", "--dry-run", "--report", str(path),
         "--index-url", "https://pypi.org/simple", "--no-cache-dir", "--only-binary=:all:",
         "QuantLib==1.44.1", "vollib==1.0.11"], 240)
    doc = json.loads(path.read_text(encoding="utf-8"))
    rows = {}
    for item in doc.get("install", []):
        m = item.get("metadata", {})
        name, version = m.get("name"), m.get("version")
        if not name or not version:
            raise RuntimeError("resolution_missing_identity")
        key = name.lower().replace("_", "-").replace(".", "-")
        if key in rows:
            raise RuntimeError("duplicate_resolved_identity")
        info = item.get("download_info", {})
        archive = info.get("archive_info", {})
        hashes = archive.get("hashes", {})
        url = info.get("url", "")
        parsed = urllib.parse.urlparse(url)
        if not isinstance(hashes.get("sha256"), str) or len(hashes["sha256"]) != 64:
            raise RuntimeError("resolved_artifact_missing_sha256")
        if parsed.scheme != "https" or parsed.netloc != "files.pythonhosted.org":
            raise RuntimeError("resolved_artifact_host_mismatch")
        rows[key] = {"name": name, "version": version, "download": url,
                     "sha256": hashes["sha256"], "archive": archive}
    for n, v in DIRECT.items():
        if rows.get(n.lower(), {}).get("version") != v:
            raise RuntimeError("direct_pin_resolution_mismatch")
    if not rows:
        raise RuntimeError("empty_resolution")
    return rows

def osv_scan(rows):
    body = {"queries": [{"package":{"ecosystem":"PyPI","name":r["name"]},"version":r["version"]}
                        for r in rows.values()]}
    req = urllib.request.Request(OSV, data=json.dumps(body).encode(),
        headers={"Content-Type":"application/json","User-Agent":"MemoBot-OPR-001-isolated/1"}, method="POST")
    with urllib.request.urlopen(req, timeout=60) as res:
        if res.status != 200 or res.geturl() != OSV:
            raise RuntimeError("osv_unexpected_http")
        data = res.read(4*1024*1024+1)
    if len(data) > 4*1024*1024:
        raise RuntimeError("osv_response_too_large")
    out = json.loads(data).get("results")
    if not isinstance(out, list) or len(out) != len(rows):
        raise RuntimeError("osv_incomplete_response")
    findings = []
    for row, result in zip(rows.values(), out):
        vulns = result.get("vulns", [])
        if not isinstance(vulns, list):
            raise RuntimeError("osv_bad_result")
        if vulns:
            findings.append({"name":row["name"],"version":row["version"],
                             "ids":[v.get("id","UNKNOWN") for v in vulns]})
    print(json.dumps({"stage":"ADVISORY_GATE","source":"OSV querybatch","packages":len(rows),
                      "findings":findings,"result":"PASS" if not findings else "BLOCK"}, sort_keys=True))
    if findings:
        raise RuntimeError("known_advisory_blocks_install")

def license_metadata(py, rows):
    out = run([py, "-m", "pip", "--isolated", "install", "--dry-run", "--report",
               str(pathlib.Path(tempfile.gettempdir())/"opr-license-report.json"),
               "--index-url","https://pypi.org/simple","--only-binary=:all:",
               "QuantLib==1.44.1","vollib==1.0.11"], 240)
    report = json.loads((pathlib.Path(tempfile.gettempdir())/"opr-license-report.json").read_text())
    for item in report.get("install", []):
        m=item.get("metadata",{})
        print(json.dumps({"stage":"RESOLVED_METADATA","name":m.get("name"),"version":m.get("version"),
            "license_expression":m.get("license_expression"),"license":m.get("license"),
            "requires_python":m.get("requires_python"),"requires_dist":m.get("requires_dist",[]),
            "wheel_url_host":urllib.request.urlparse(item.get("download_info",{}).get("url","")).netloc
                if hasattr(urllib.request,"urlparse") else ""},sort_keys=True))

def bsm(flag,s,k,t,r,sigma,q):
    if t == 0 or sigma == 0:
        return max((s-k) if flag=="c" else (k-s),0.0) if t==0 else (
            max((s*math.exp(-q*t)-k*math.exp(-r*t)) if flag=="c"
                else (k*math.exp(-r*t)-s*math.exp(-q*t)),0.0))
    z=sigma*math.sqrt(t)
    d1=(math.log(s/k)+(r-q+sigma*sigma/2)*t)/z
    d2=d1-z
    n=lambda x: 0.5*math.erfc(-x/math.sqrt(2))
    if flag=="c": return s*math.exp(-q*t)*n(d1)-k*math.exp(-r*t)*n(d2)
    return k*math.exp(-r*t)*n(-d2)-s*math.exp(-q*t)*n(-d1)

def cr_tree(flag,s,k,t,r,sigma,q,n):
    dt=t/n
    u=math.exp(sigma*math.sqrt(dt)); d=1/u
    p=(math.exp((r-q)*dt)-d)/(u-d)
    if not 0<=p<=1: raise ValueError("risk_neutral_probability_outside_0_1")
    disc=math.exp(-r*dt)
    vals=[max((s*u**j*d**(n-j)-k) if flag=="c" else (k-s*u**j*d**(n-j)),0.0)
          for j in range(n+1)]
    for i in range(n-1,-1,-1):
        for j in range(i+1):
            spot=s*u**j*d**(i-j)
            cont=disc*(p*vals[j+1]+(1-p)*vals[j])
            intrinsic=max((spot-k) if flag=="c" else (k-spot),0.0)
            vals[j]=max(intrinsic,cont)
    return vals[0]

def peak_ws():
    class PMC(ctypes.Structure):
        _fields_=[("cb",wt.DWORD),("PageFaultCount",wt.DWORD),("PeakWorkingSetSize",ctypes.c_size_t),
          ("WorkingSetSize",ctypes.c_size_t),("QuotaPeakPagedPoolUsage",ctypes.c_size_t),
          ("QuotaPagedPoolUsage",ctypes.c_size_t),("QuotaPeakNonPagedPoolUsage",ctypes.c_size_t),
          ("QuotaNonPagedPoolUsage",ctypes.c_size_t),("PagefileUsage",ctypes.c_size_t),
          ("PeakPagefileUsage",ctypes.c_size_t)]
    x=PMC(); x.cb=ctypes.sizeof(PMC)
    h=ctypes.windll.kernel32.GetCurrentProcess()
    if not ctypes.windll.psapi.GetProcessMemoryInfo(h,ctypes.byref(x),x.cb): return None
    return int(x.PeakWorkingSetSize)

def grid():
    for s in (50.,100.,200.):
      for ratio in (.8,1.,1.2):
       for t in (7/365,30/365,.5,1.,2.):
        for vol in (.1,.25,.6):
         for r in (-.01,.02,.08):
          for q in (0.,.04):
           for flag in ("c","p"):
            yield flag,s,s*ratio,t,r,vol,q

def prices():
    import QuantLib as ql
    from vollib.black_scholes_merton import black_scholes_merton
    today=ql.Date(2,1,2026); ql.Settings.instance().evaluationDate=today
    dc=ql.Actual365Fixed(); cal=ql.NullCalendar()
    rows=list(grid())
    ref=[bsm(*x) for x in rows]
    # QuantLib and vollib independent implementations over identical input values.
    def ql_price(x):
        flag,s,k,t,r,v,q=x
        if s<=0 or k<=0 or t<0 or v<0:
            raise ValueError("invalid pricing input")
        payoff=ql.PlainVanillaPayoff(ql.Option.Call if flag=="c" else ql.Option.Put,k)
        forward=s*math.exp((r-q)*t)
        calc=ql.BlackCalculator(payoff,forward,v*math.sqrt(t),math.exp(-r*t))
        return float(calc.value())
    def vollib_price(x):
        flag,s,k,t,r,v,q=x
        return float(black_scholes_merton(flag,s,k,t,r,v,q))
    ql_price(rows[100]); vollib_price(rows[100])
    output={}
    for name,fn in (("QuantLib",ql_price),("vollib",vollib_price)):
        errors=[]; times=[]
        for rep in range(5):
            begin=time.perf_counter()
            got=[fn(x) for x in rows]
            times.append(time.perf_counter()-begin)
            if rep==0:
                errors=[abs(float(z)-y) for z,y in zip(got,ref)]
                violations=0
                for x,p in zip(rows,got):
                    flag,spot,strike,t,r,v,q=x
                    ds=spot*math.exp(-q*t); dk=strike*math.exp(-r*t)
                    lo=max(0.,ds-dk) if flag=="c" else max(0.,dk-ds)
                    hi=ds if flag=="c" else dk
                    if p < lo-1e-8 or p > hi+1e-8: violations+=1
        output[name]={"cases":len(rows),"repeats":5,"median_s":sorted(times)[2],
            "p95_s":sorted(times)[-1],"max_abs_error":float(max(errors)),
            "max_rel_error":float(max(e/max(abs(y),1e-12) for e,y in zip(errors,ref))),
            "over_tolerance":int(sum(e > 1e-8+1e-9*abs(y) for e,y in zip(errors,ref))),
            "no_arbitrage_violations":int(violations)}
    boundaries={}
    for name,fn in (("QuantLib",ql_price),("vollib",vollib_price)):
        cases=[]
        for x in (("c",100.,100.,0.,.02,.25,.04),("p",100.,100.,0.,.02,.25,.04),
                  ("c",100.,100.,1.,.02,0.,.04),("p",100.,100.,1.,.02,0.,.04)):
            try:
                value=float(fn(x))
                cases.append({"input":list(x),"result":"VALUE","value":value,
                              "reference_limit":bsm(*x)})
            except Exception as exc:
                cases.append({"input":list(x),"result":"ERROR","type":type(exc).__name__})
        invalid=[]
        for x in (("c",-1.,100.,1.,.02,.25,0.),("c",100.,0.,1.,.02,.25,0.),
                  ("p",100.,-1.,1.,.02,.25,0.),("c",100.,100.,-1.,.02,.25,0.),
                  ("p",100.,100.,1.,.02,-.1,0.)):
            try:
                fn(x); invalid.append({"input":list(x),"outcome":"ACCEPTED"})
            except Exception as exc:
                invalid.append({"input":list(x),"outcome":"REJECTED","type":type(exc).__name__})
        boundaries[name]={"zero_expiry_and_volatility":cases,"invalid_inputs":invalid}
    # American comparison covers the registered 1,620-cell grid. QuantLib's
    # date/day-count adapter uses nearest whole calendar day under Actual/365;
    # the independent CRR input uses the same explicit effective T.
    import QuantLib as ql
    amer=[]; unsupported=0; worst=0.; convergence=[]
    acases=list(grid())
    american_violations=0
    for x in acases:
        flag,spot,strike,t,r,v,q=x
        effective_t=round(t*365)/365
        try:
            tree=cr_tree(flag,spot,strike,effective_t,r,v,q,1024)
            proc=ql.BlackScholesMertonProcess(ql.QuoteHandle(ql.SimpleQuote(spot)),
                ql.YieldTermStructureHandle(ql.FlatForward(today,q,dc)),
                ql.YieldTermStructureHandle(ql.FlatForward(today,r,dc)),
                ql.BlackVolTermStructureHandle(ql.BlackConstantVol(today,cal,v,dc)))
            opt=ql.VanillaOption(ql.PlainVanillaPayoff(ql.Option.Call if flag=="c" else ql.Option.Put,strike),
                ql.AmericanExercise(today,today+round(t*365)))
            opt.setPricingEngine(ql.BinomialVanillaEngine(proc,"crr",1024))
            qp=float(opt.NPV()); err=abs(qp-tree); worst=max(worst,err)
            intrinsic=max((spot-strike) if flag=="c" else (strike-spot),0.)
            european=bsm(flag,spot,strike,effective_t,r,v,q)
            if qp < intrinsic-1e-8 or qp < european-1e-8: american_violations+=1
            amer.append({"case":list(x),"effective_actual365_t":effective_t,
                         "tree":tree,"quantlib":qp,"abs_error":err})
        except Exception:
            unsupported+=1
    conv_cases=[("c",100.,100.,.5,.02,.1,.04),("c",100.,100.,.5,.02,.25,.04),
                ("c",100.,100.,.5,.02,.6,.04),("p",100.,100.,.5,.02,.1,.04),
                ("p",100.,100.,.5,.02,.25,.04),("p",100.,100.,.5,.02,.6,.04)]
    for x in conv_cases:
        flag,spot,strike,t,r,v,q=x
        effective_t=round(t*365)/365
        ns=(256,512,1024,2048,4096,8192)
        vals=[cr_tree(flag,spot,strike,effective_t,r,v,q,n) for n in ns]
        convergence.append({"case":list(x),"effective_actual365_t":effective_t,
            "steps":list(ns),"values":vals,
            "deltas":[abs(vals[i]-vals[i-1]) for i in range(1,len(vals))]})
    result={"european":output,"boundary_and_validation":boundaries,"american_fd":fd_result,
        "american":{"cases":len(acases),"unsupported":unsupported,"steps":1024,
        "max_abs_quantlib_vs_independent_crr":worst,"intrinsic_or_european_bound_violations":american_violations,
        "effective_actual365_calendar_mapping":"round(T*365) whole days; each effective T recorded",
        "convergence_subset":convergence}}
    print(json.dumps(result,sort_keys=True,default=lambda x:x.item() if hasattr(x,"item") else str(x)))

def measure_fd():
    if sys.platform!="win32" or sys.version_info[:2]!=(3,12):
        raise RuntimeError("Windows CPython 3.12 required for finite-difference measurement")
    import QuantLib as ql
    today=ql.Date(2,1,2026); ql.Settings.instance().evaluationDate=today
    dc=ql.Actual365Fixed(); cal=ql.NullCalendar()
    cases=list(grid())
    full={}; full_values={}
    critical=[]
    for tg,xg,label in ((100,101,"100x101"),(200,201,"200x201"),(400,401,"400x401"),(800,801,"800x801")):
        began=time.perf_counter(); values=[]; violations=0; unsupported=0
        for x in cases:
            flag,spot,strike,t,r,v,q=x; days=round(t*365); effective_t=days/365
            try:
                process=ql.BlackScholesMertonProcess(ql.QuoteHandle(ql.SimpleQuote(spot)),
                    ql.YieldTermStructureHandle(ql.FlatForward(today,q,dc)),
                    ql.YieldTermStructureHandle(ql.FlatForward(today,r,dc)),
                    ql.BlackVolTermStructureHandle(ql.BlackConstantVol(today,cal,v,dc)))
                option=ql.VanillaOption(
                    ql.PlainVanillaPayoff(ql.Option.Call if flag=="c" else ql.Option.Put,strike),
                    ql.AmericanExercise(today,today+days))
                option.setPricingEngine(ql.FdBlackScholesVanillaEngine(process,tg,xg))
                value=float(option.NPV()); values.append(value)
                intrinsic=max((spot-strike) if flag=="c" else (strike-spot),0.0)
                european=bsm(flag,spot,strike,effective_t,r,v,q)
                if value<intrinsic-1e-8 or value<european-1e-8:
                    violations+=1
                    if label=="800x801":
                        critical.append({"case":list(x),"value":value,"intrinsic":intrinsic,
                            "european":european,"intrinsic_shortfall":max(0.0,intrinsic-value),
                            "european_shortfall":max(0.0,european-value)})
            except Exception as exc:
                unsupported+=1; values.append(None)
        full_values[label]=values
        full[label]={"time_grid":tg,"space_grid":xg,"cases":len(cases),
                     "unsupported":unsupported,"intrinsic_or_european_bound_violations":violations,
                     "elapsed_s":time.perf_counter()-began}
    full["critical_800x801_cases"]=critical
    high=[]
    for tg,xg in ((1600,1601),(3200,3201)):
        began=time.perf_counter(); values=[]; violations=0; unsupported=0
        for row in critical:
            flag,spot,strike,t,r,v,q=row["case"]; days=round(t*365)
            try:
                process=ql.BlackScholesMertonProcess(ql.QuoteHandle(ql.SimpleQuote(spot)),
                    ql.YieldTermStructureHandle(ql.FlatForward(today,q,dc)),
                    ql.YieldTermStructureHandle(ql.FlatForward(today,r,dc)),
                    ql.BlackVolTermStructureHandle(ql.BlackConstantVol(today,cal,v,dc)))
                option=ql.VanillaOption(
                    ql.PlainVanillaPayoff(ql.Option.Call if flag=="c" else ql.Option.Put,strike),
                    ql.AmericanExercise(today,today+days))
                option.setPricingEngine(ql.FdBlackScholesVanillaEngine(process,tg,xg))
                value=float(option.NPV()); values.append(value)
                intrinsic=max((spot-strike) if flag=="c" else (strike-spot),0.0)
                european=bsm(flag,spot,strike,days/365,r,v,q)
                if value<intrinsic-1e-8 or value<european-1e-8: violations+=1
            except Exception:
                unsupported+=1; values.append(None)
        high.append({"time_grid":tg,"space_grid":xg,"cases":len(critical),
            "unsupported":unsupported,"intrinsic_or_european_bound_violations":violations,
            "elapsed_s":time.perf_counter()-began,"values":values})
    full["critical_subset_high_resolution"]=high
    confirmatory_tolerance=1e-6
    final_values=high[-1]["values"]
    final_shortfalls=[max(0.0,row["intrinsic"]-value,row["european"]-value)
        for row,value in zip(critical,final_values) if value is not None]
    full["confirmatory_acceptance"]={
        "bound_tolerance_usd_per_share":confirmatory_tolerance,
        "base_grid":"800x801 full 1,620-cell grid",
        "fallback_trigger":"raw intrinsic/European shortfall > 1e-8 USD/share",
        "fallback_grid":"3200x3201 on every triggered case",
        "fallback_cases":len(critical),
        "fallback_unsupported":high[-1]["unsupported"],
        "final_cases_over_tolerance":sum(x>confirmatory_tolerance for x in final_shortfalls),
        "max_final_abs_shortfall_usd_per_share":max(final_shortfalls) if final_shortfalls else None,
        "gate_pass":bool(len(final_shortfalls)==len(critical) and
            high[-1]["unsupported"]==0 and
            all(x<=confirmatory_tolerance for x in final_shortfalls))}
    cn=[]
    for tg,xg in ((400,401),(800,801),(1600,1601)):
        values=[]; violations=0; unsupported=0; began=time.perf_counter()
        for row in critical:
            flag,spot,strike,t,r,v,q=row["case"]; days=round(t*365)
            try:
                process=ql.BlackScholesMertonProcess(ql.QuoteHandle(ql.SimpleQuote(spot)),
                    ql.YieldTermStructureHandle(ql.FlatForward(today,q,dc)),
                    ql.YieldTermStructureHandle(ql.FlatForward(today,r,dc)),
                    ql.BlackVolTermStructureHandle(ql.BlackConstantVol(today,cal,v,dc)))
                option=ql.VanillaOption(
                    ql.PlainVanillaPayoff(ql.Option.Call if flag=="c" else ql.Option.Put,strike),
                    ql.AmericanExercise(today,today+days))
                scheme=ql.FdmSchemeDesc.CrankNicolson()
                option.setPricingEngine(ql.FdBlackScholesVanillaEngine(process,tg,xg,2,scheme))
                value=float(option.NPV()); values.append(value)
                intrinsic=max((spot-strike) if flag=="c" else (strike-spot),0.0)
                european=bsm(flag,spot,strike,days/365,r,v,q)
                if value<intrinsic-1e-8 or value<european-1e-8: violations+=1
            except Exception:
                unsupported+=1; values.append(None)
        cn.append({"scheme":"Crank-Nicolson","damping_steps":2,"time_grid":tg,
            "space_grid":xg,"cases":len(critical),"unsupported":unsupported,
            "intrinsic_or_european_bound_violations":violations,
            "elapsed_s":time.perf_counter()-began,"values":values})
    full["critical_subset_crank_nicolson"]=cn
    for left,right in (("100x101","200x201"),("200x201","400x401"),("400x401","800x801")):
        paired=[abs(a-b) for a,b in zip(full_values[left],full_values[right])
                if a is not None and b is not None]
        full["grid_difference_"+left+"_vs_"+right]={"paired_cases":len(paired),
            "max_abs":max(paired) if paired else None}
    subset=[("c",100.,100.,.5,.02,.1,.04),("c",100.,100.,.5,.02,.25,.04),
            ("c",100.,100.,.5,.02,.6,.04),("p",100.,100.,.5,.02,.1,.04),
            ("p",100.,100.,.5,.02,.25,.04),("p",100.,100.,.5,.02,.6,.04)]
    convergence=[]
    for x in subset:
        flag,spot,strike,t,r,v,q=x; days=round(t*365); effective_t=days/365
        vals=[]
        for tg,xg in ((100,101),(200,201),(400,401)):
            process=ql.BlackScholesMertonProcess(ql.QuoteHandle(ql.SimpleQuote(spot)),
                ql.YieldTermStructureHandle(ql.FlatForward(today,q,dc)),
                ql.YieldTermStructureHandle(ql.FlatForward(today,r,dc)),
                ql.BlackVolTermStructureHandle(ql.BlackConstantVol(today,cal,v,dc)))
            option=ql.VanillaOption(
                ql.PlainVanillaPayoff(ql.Option.Call if flag=="c" else ql.Option.Put,strike),
                ql.AmericanExercise(today,today+days))
            option.setPricingEngine(ql.FdBlackScholesVanillaEngine(process,tg,xg))
            vals.append(float(option.NPV()))
        crr1024=cr_tree(flag,spot,strike,effective_t,r,v,q,1024)
        crr2048=cr_tree(flag,spot,strike,effective_t,r,v,q,2048)
        convergence.append({"case":list(x),"effective_actual365_t":effective_t,
            "grids":["100x101","200x201","400x401"],"fd_values":vals,
            "fd_deltas":[abs(vals[i]-vals[i-1]) for i in range(1,len(vals))],
            "independent_crr_steps":[1024,2048],"independent_crr_values":[crr1024,crr2048],
            "abs_error_fd400_vs_crr2048":abs(vals[-1]-crr2048)})
    print(json.dumps({"stage":"AMERICAN_FINITE_DIFFERENCE","cases":len(cases),
        "full_grid":full,"convergence_subset":convergence,
        "method":"QuantLib FdBlackScholesVanillaEngine / continuous r,q / Actual365 nearest whole-day maturity",
        "scope":"synthetic only; no market data, orders, fills, or runtime integration"},sort_keys=True))

def main():
    if sys.platform!="win32" or sys.version_info[:2]!=(3,12):
        raise RuntimeError("Windows CPython 3.12 required")
    with tempfile.TemporaryDirectory(prefix="opr001-") as d:
        report=pathlib.Path(d)/"resolution.json"
        rows=resolved_report(sys.executable,report)
        print(json.dumps({"stage":"RESOLUTION","python":sys.version,"os":platform.platform(),
          "resolved":[{"name":v["name"],"version":v["version"],"download":v["download"],
                       "archive":v["archive"]} for v in rows.values()]},sort_keys=True))
        osv_scan(rows) # mandatory before the first install
        venv=pathlib.Path(d)/"venv"
        run([sys.executable,"-m","venv",str(venv)],120)
        py=str(venv/"Scripts"/"python.exe")
        lock=pathlib.Path(d)/"resolved.lock"
        lock.write_text("".join(f'{x["name"]}=={x["version"]} --hash=sha256:{x["sha256"]}\n'
                                for x in rows.values()),encoding="ascii")
        wheels=pathlib.Path(d)/"wheels"; wheels.mkdir()
        run([sys.executable,"-m","pip","--isolated","download","--index-url","https://pypi.org/simple",
             "--no-cache-dir","--only-binary=:all:","--no-deps","--require-hashes",
             "--dest",str(wheels),"-r",str(lock)],300)
        run([py,"-m","pip","--isolated","install","--no-index","--find-links",str(wheels),
             "--no-cache-dir","--only-binary=:all:","--no-deps","--require-hashes","-r",str(lock)],300)
        run([py,"-m","pip","check"],60)
        freeze=run([py,"-m","pip","freeze","--all"],60).splitlines()
        print(json.dumps({"stage":"INSTALL","result":"PASS","pip_check":"PASS",
            "installed":freeze,"packages":len(rows)},sort_keys=True))
        # Rerun only after successful preinstall advisory scan, to record exact installed licenses.
        for dist in sorted(metadata.distributions(path=[str(venv/"Lib"/"site-packages")]),
                           key=lambda x:(x.metadata.get("Name") or "").lower()):
            name=dist.metadata.get("Name")
            if not name: continue
            norm=name.lower().replace("_","-").replace(".","-")
            if norm in rows:
                print(json.dumps({"stage":"INSTALLED_METADATA","name":name,"version":dist.version,
                    "license_expression":dist.metadata.get("License-Expression"),
                    "license":(dist.metadata.get("License") or "")[:120],
                    "requires_python":dist.metadata.get("Requires-Python"),
                    "requires_dist":dist.metadata.get_all("Requires-Dist",[]) or []},sort_keys=True))
        out=run([py,str(pathlib.Path(__file__).resolve()),"--measure-fd"],600)
        print(out.strip())

def measure():
    if sys.platform!="win32" or sys.version_info[:2]!=(3,12):
        raise RuntimeError("Windows CPython 3.12 required for measurement")
    print(json.dumps({"stage":"ENV","python":sys.version,"os":platform.platform(),
        "cpu_count":os.cpu_count(),"peak_working_set_bytes":peak_ws(),
        "cpu_only":True,"market_data":"NONE","paper_order":"NONE","runtime_integration":"NONE"}))
    prices()
    print(json.dumps({"stage":"COMPLETE","peak_working_set_bytes":peak_ws(),"scope":"synthetic mathematical reference only",
      "model_price_is_market_price":False,"paper_fill_claim":False,"production_adoption":False}))

if __name__=="__main__":
    if "--measure-fd" in sys.argv:
        measure_fd()
    elif "--measure" in sys.argv:
        measure()
    else:
        main()
