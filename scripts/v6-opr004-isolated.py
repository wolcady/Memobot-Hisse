"""OPR-004 isolated synthetic EWMA/GARCH/HAR-RV volatility forecast benchmark."""
import hashlib,json,math,os,pathlib,platform,subprocess,sys,tempfile,time,urllib.parse,urllib.request

def run(args, timeout=300):
    p=subprocess.run(args,text=True,capture_output=True,timeout=timeout)
    if p.returncode:
        raise RuntimeError("command_failed stdout="+p.stdout[-4000:]+" stderr="+p.stderr[-2000:])
    return p.stdout

def resolve(py, report):
    run([py,"-m","pip","--isolated","install","--dry-run","--report",str(report),
         "--index-url","https://pypi.org/simple","--no-cache-dir","--only-binary=:all:","--ignore-installed","arch==9.0.0","packaging","typing-extensions"],240)
    rows={}
    for item in json.loads(report.read_text(encoding="utf-8")).get("install",[]):
        m=item.get("metadata",{}); d=item.get("download_info",{}); hashes=d.get("archive_info",{}).get("hashes",{})
        name=m.get("name"); version=m.get("version"); url=d.get("url","")
        if not name or not version or not hashes.get("sha256") or urllib.parse.urlparse(url).netloc!="files.pythonhosted.org":
            raise RuntimeError("invalid_resolved_artifact")
        key=name.lower().replace("_","-").replace(".","-")
        if key in rows: raise RuntimeError("duplicate_resolved_package")
        rows[key]={"name":name,"version":version,"sha256":hashes["sha256"]}
    if rows.get("arch",{}).get("version")!="9.0.0" or not rows: raise RuntimeError("arch_pin_mismatch")
    return rows

def osv_scan(rows):
    queries=[{"package":{"ecosystem":"PyPI","name":x["name"]},"version":x["version"]} for x in rows.values()]
    req=urllib.request.Request("https://api.osv.dev/v1/querybatch",data=json.dumps({"queries":queries}).encode(),
                               headers={"Content-Type":"application/json"})
    with urllib.request.urlopen(req,timeout=60) as r: out=json.loads(r.read().decode()).get("results",[])
    if len(out)!=len(queries): raise RuntimeError("incomplete_osv_response")
    findings=[{"name":x["name"],"version":x["version"],"vulns":v.get("vulns",[])}
              for x,v in zip(rows.values(),out) if v.get("vulns")]
    print(json.dumps({"stage":"OSV_PREFLIGHT","packages":len(rows),"findings":findings},sort_keys=True))
    if findings: raise RuntimeError("advisory_gate_failed")

def simulate(np, seed=20261222, n=2200, intraday=78):
    rng=np.random.default_rng(seed)
    ret=np.empty(n,dtype=float); rv=np.empty(n,dtype=float)
    h=0.0004; alpha=0.08; beta=0.88; base=0.0004*(1-alpha-beta)
    for i in range(n):
        omega=base*(4.0 if 1720<=i<1970 else 1.0)
        x=rng.normal(0.0,math.sqrt(h/intraday),intraday)
        ret[i]=float(x.sum()); rv[i]=float(np.dot(x,x))
        h=omega+alpha*ret[i]*ret[i]+beta*h
    return ret,rv

def har_row(np, rv, t):
    logs=np.log(rv)
    return np.array([1.0,logs[t-1],float(logs[t-5:t].mean()),float(logs[t-22:t].mean())],dtype=float)

def forecast_once():
    import numpy as np
    from arch import arch_model
    seed=20261222; n=2200; train_n=1600; window=22; lam=0.94
    ret,rv=simulate(np,seed,n,78)
    train=ret[:train_n]
    fit_started=time.perf_counter()
    fit=arch_model(train*100.0,mean="Zero",vol="GARCH",p=1,q=1,dist="normal",rescale=False).fit(
        disp="off",show_warning=False,options={"maxiter":1000})
    fit_seconds=time.perf_counter()-fit_started
    if int(fit.convergence_flag)!=0: raise RuntimeError("arch_fit_not_converged")
    par=fit.params
    omega=float(par["omega"]); a=float(par["alpha[1]"]); b=float(par["beta[1]"])
    if not all(math.isfinite(x) for x in (omega,a,b)) or omega<=0 or a<0 or b<0 or a+b>=1:
        raise RuntimeError("arch_parameters_out_of_domain")
    last_h=float(np.asarray(fit.conditional_volatility,dtype=float)[-1]**2)
    arch_first=float(fit.forecast(horizon=1,reindex=False).variance.iloc[-1,0])
    manual_first=omega+a*float((train[-1]*100.0)**2)+b*last_h
    parity=abs(manual_first-arch_first)
    if parity>1e-10: raise RuntimeError("arch_one_step_parity_failure")
    garch_h=manual_first
    ewma_h=float(np.var(train[:window],ddof=1))
    for x in train[window:]:
        ewma_h=lam*ewma_h+(1-lam)*float(x*x)
    X=np.vstack([har_row(np,rv,t) for t in range(22,train_n)])
    y=np.log(rv[22:train_n])
    coef,_,rank,_=np.linalg.lstsq(X,y,rcond=None)
    if rank<4 or not np.all(np.isfinite(coef)): raise RuntimeError("har_fit_failed")
    pred={"historical":[],"ewma":[],"garch_arch":[],"har_rv":[]}
    actual=[]; regimes=[]
    for t in range(train_n,n):
        hv=float(np.var(ret[t-window:t],ddof=1))
        har=float(math.exp(float(har_row(np,rv,t)@coef)))
        vals=(hv,ewma_h,garch_h/10000.0,har)
        if any(not math.isfinite(v) or v<=0 for v in vals): raise RuntimeError("invalid_forecast")
        for name,val in zip(pred,vals): pred[name].append(val)
        actual.append(float(rv[t])); regimes.append("shock" if 1720<=t<1970 else "base")
        ewma_h=lam*ewma_h+(1-lam)*float(ret[t]*ret[t])
        garch_h=omega+a*float((ret[t]*100.0)**2)+b*garch_h
    actual=np.asarray(actual,dtype=float)
    if len(actual)!=600 or np.any(~np.isfinite(actual)) or np.any(actual<=0): raise RuntimeError("invalid_realized_targets")
    scores={}; regime_scores={}
    for name,items in pred.items():
        f=np.asarray(items,dtype=float)
        if len(f)!=600 or np.any(~np.isfinite(f)) or np.any(f<=0): raise RuntimeError("invalid_predictions")
        scores[name]={"n":600,"qlike_mean":float(np.mean(np.log(f)+actual/f)),
                      "mse_daily_variance":float(np.mean((actual-f)**2)),
                      "mse_annualized_variance":float(np.mean(((actual-f)*252.0)**2)),
                      "mean_forecast_daily_variance":float(f.mean()),
                      "mean_forecast_annualized_variance":float(f.mean()*252.0)}
        regime_scores[name]={}
        for label in ("base","shock"):
            mask=np.asarray([z==label for z in regimes]); fr=f[mask]; ar=actual[mask]
            regime_scores[name][label]={"n":int(mask.sum()),"qlike_mean":float(np.mean(np.log(fr)+ar/fr)),
                                        "mse_daily_variance":float(np.mean((ar-fr)**2))}
    return {"seed":seed,"sessions":n,"intraday_returns_per_session":78,"train_sessions":train_n,
            "test_sessions":600,"regime_shock_test_range":[1720,1969],"ewma_lambda":lam,
            "arch_parameters_percent_squared":{"omega":omega,"alpha1":a,"beta1":b},
            "arch_fit_convergence_flag":int(fit.convergence_flag),"arch_fit_seconds":fit_seconds,
            "garch_one_step_parity_scaled_variance_abs":parity,"har_coefficients":coef.tolist(),
            "scores":scores,"regime_scores":regime_scores}

def measure():
    if sys.platform!="win32" or sys.version_info[:2]!=(3,12): raise RuntimeError("Windows_CPyth3.12_required")
    first=forecast_once(); second=forecast_once()
    def near(a,b):
        if isinstance(a,dict): return a.keys()==b.keys() and all(near(a[k],b[k]) for k in a)
        if isinstance(a,list): return len(a)==len(b) and all(near(x,y) for x,y in zip(a,b))
        if isinstance(a,(int,float)) and not isinstance(a,bool): return abs(float(a)-float(b))<=1e-10
        return a==b
    det=near({k:v for k,v in first.items() if k!="arch_fit_seconds"},
             {k:v for k,v in second.items() if k!="arch_fit_seconds"})
    out={"stage":"OPR004_MEASUREMENT","environment":{"python":sys.version,"os":platform.platform(),
         "cpu_count":os.cpu_count(),"market_data":"NONE","orders":"NONE","peak_working_set_bytes":None},
         "physical_measure_only":True,"risk_neutral_iv_input_used":False,"expected_return_forecast":False,
         "forecast":first,"deterministic_repeat_pass":det,
         "gate_pass":det and first["garch_one_step_parity_scaled_variance_abs"]<=1e-10 and
             all(v["n"]==600 for v in first["scores"].values())}
    print(json.dumps(out,sort_keys=True))
    if not out["gate_pass"]: raise RuntimeError("OPR004_TECHNICAL_GATE_FAILED")

def main():
    if "--measure" in sys.argv: measure(); return
    if sys.platform!="win32" or sys.version_info[:2]!=(3,12): raise RuntimeError("Windows_CPyth3.12_required")
    with tempfile.TemporaryDirectory(prefix="opr004-") as td:
        d=pathlib.Path(td); rows=resolve(sys.executable,d/"resolution.json"); osv_scan(rows)
        venv=d/"venv";run([sys.executable,"-m","venv",str(venv)],120); py=str(venv/"Scripts"/"python.exe")
        lock=d/"resolved.lock";lock.write_text("".join(f'{x["name"]}=={x["version"]} --hash=sha256:{x["sha256"]}\n' for x in rows.values()),encoding="ascii")
        wheels=d/"wheels";wheels.mkdir()
        run([sys.executable,"-m","pip","--isolated","download","--index-url","https://pypi.org/simple","--no-cache-dir","--only-binary=:all:","--no-deps","--require-hashes","--dest",str(wheels),"-r",str(lock)],300)
        for line in lock.read_text(encoding="ascii").splitlines():
            name=line.split("==",1)[0].lower().replace("-","_")
            matches=[p for p in wheels.iterdir() if p.name.lower().startswith(name.replace("_","-")+"-") or p.name.lower().startswith(name+"-")]
            if len(matches)!=1: raise RuntimeError("wheel_identity_mismatch:"+name)
            if hashlib.sha256(matches[0].read_bytes()).hexdigest()!=line.rsplit("sha256:",1)[1]:
                raise RuntimeError("wheel_hash_mismatch:"+name)
        run([py,"-m","pip","--isolated","install","--no-index","--find-links",str(wheels),"--no-cache-dir","--only-binary=:all:","--no-deps","--require-hashes","-r",str(lock)],300)
        run([py,"-m","pip","check"],60)
        print(json.dumps({"stage":"ISOLATED_INSTALL","count":len(rows),"pip_check":"PASS","resolved":rows},sort_keys=True))
        print(run([py,str(pathlib.Path(__file__).resolve()),"--measure"],600))
if __name__=="__main__": main()
