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
        expiry=today+int(round(t*365))
        proc=ql.BlackScholesMertonProcess(ql.QuoteHandle(ql.SimpleQuote(s)),
            ql.YieldTermStructureHandle(ql.FlatForward(today,q,dc)),
            ql.YieldTermStructureHandle(ql.FlatForward(today,r,dc)),
            ql.BlackVolTermStructureHandle(ql.BlackConstantVol(today,cal,v,dc)))
        opt=ql.VanillaOption(ql.PlainVanillaPayoff(ql.Option.Call if flag=="c" else ql.Option.Put,k),
                             ql.EuropeanExercise(expiry))
        opt.setPricingEngine(ql.AnalyticEuropeanEngine(proc))
        return opt.NPV()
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
            elapsed=time.perf_counter()-begin
            times.append(elapsed)
            if rep==0:
                errors=[abs(a-b) for a,b in zip(got,ref)]
                violations=0
                for x,p in zip(rows,got):
                    flag,s,k,t,r,v,q=x
                    disc_s=s*math.exp(-q*t); disc_k=k*math.exp(-r*t)
                    lo=max(0.,disc_s-disc_k) if flag=="c" else max(0.,disc_k-disc_s)
                    hi=disc_s if flag=="c" else disc_k
                    if p < lo-1e-8 or p > hi+1e-8: violations+=1
        output[name]={"cases":len(rows),"repeats":5,"median_s":sorted(times)[2],
            "p95_s":sorted(times)[-1],"max_abs_error":max(errors),
            "max_rel_error":max(e/max(abs(y),1e-12) for e,y in zip(errors,ref)),
            "over_tolerance":sum(e > 1e-8+1e-9*abs(y) for e,y in zip(errors,ref)),
            "no_arbitrage_violations":violations}
    # American direct comparison: 36 representative deterministic cells, all tree step levels
    # on a smaller 6-cell convergence subset to bound CPU time.
    import QuantLib as ql
    amer=[]; unsupported=0; worst=0.; convergence=[]
    acases=[(flag,s,s*ratio,t,r,v,q) for flag in ("c","p") for s in (50.,100.,200.)
        for ratio in (.8,1.,1.2) for t in (.5,1.) for v in (.1,.25,.6)
        for r,q in ((.02,.04),)]
    # 108 cases; compare 1024-step QuantLib CRR and independent CRR.
    for x in acases:
        flag,s,k,t,r,v,q=x
        try:
            tree=cr_tree(flag,s,k,t,r,v,q,1024)
            proc=ql.BlackScholesMertonProcess(ql.QuoteHandle(ql.SimpleQuote(s)),
                ql.YieldTermStructureHandle(ql.FlatForward(today,q,dc)),
                ql.YieldTermStructureHandle(ql.FlatForward(today,r,dc)),
                ql.BlackVolTermStructureHandle(ql.BlackConstantVol(today,cal,v,dc)))
            opt=ql.VanillaOption(ql.PlainVanillaPayoff(ql.Option.Call if flag=="c" else ql.Option.Put,k),
                ql.AmericanExercise(today,today+int(round(t*365))))
            opt.setPricingEngine(ql.BinomialVanillaEngine(proc,"crr",1024))
            err=abs(opt.NPV()-tree); worst=max(worst,err)
            amer.append({"case":list(x),"tree":tree,"quantlib":opt.NPV(),"abs_error":err})
        except Exception as e:
            unsupported+=1
    for x in acases[:6]:
        vals=[cr_tree(*x,n) for n in (256,512,1024,2048)]
        convergence.append({"case":list(x),"steps":[256,512,1024,2048],
            "values":vals,"deltas":[abs(vals[i]-vals[i-1]) for i in range(1,len(vals))]})
    result={"european":output,"american":{"cases":len(acases),"unsupported":unsupported,
        "steps":1024,"max_abs_quantlib_vs_independent_crr":worst,"convergence_subset":convergence}}
    print(json.dumps(result,sort_keys=True,default=lambda x:x.item() if hasattr(x,"item") else str(x)))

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
        out=run([py,str(pathlib.Path(__file__).resolve()),"--measure"],600)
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
    if "--measure" in sys.argv:
        measure()
    else:
        main()
