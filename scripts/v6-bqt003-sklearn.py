"""Opt-in BQT-003 Windows CPython 3.12 comparator; no runtime dependency."""
import email, hashlib, json, os, pathlib, subprocess, sys, tempfile, time, urllib.request, zipfile
def call(*args):
    subprocess.run(args, check=True)
def get(url, payload=None):
    request=urllib.request.Request(url, data=None if payload is None else json.dumps(payload).encode(), headers={"Content-Type":"application/json"})
    with urllib.request.urlopen(request, timeout=60) as resp:
        return json.load(resp)
def emit(kind, **data):
    print(json.dumps(dict(kind=kind, **data)),flush=True)
def preflight(root):
    # Download only, no source code builds or package execution. Resolve a complete binary closure.
    wheels=root/"wheels"; wheels.mkdir()
    pins={"scikit-learn":"1.10.0","numpy":"2.5.5","scipy":"1.18.1","joblib":"1.6.0","narwhals":"2.31.0","threadpoolctl":"3.8.0","cloudpickle":"3.1.3"}
    allowed=set(pins)
    call(sys.executable,"-m","pip","--isolated","download","--index-url","https://pypi.org/simple","--no-cache-dir","--only-binary=:all:","--dest",str(wheels),*[n+"=="+v for n,v in pins.items()])
    packages=[]; lines=[]; inventory=[]
    for w in sorted(wheels.glob("*.whl")):
        with zipfile.ZipFile(w) as z:
            meta=[n for n in z.namelist() if n.count("/")==1 and n.endswith(".dist-info/METADATA")]
            if len(meta)!=1: raise RuntimeError("wheel metadata")
            m=email.message_from_bytes(z.read(meta[0]))
            name=m["Name"].lower().replace("_","-"); version=m["Version"]
            if name not in allowed or version!=pins[name] or any(p["package"]["name"]==name for p in packages): raise RuntimeError("unexpected dependency "+name)
            metadata=get("https://pypi.org/pypi/"+name+"/"+version+"/json")
            matches=[a for a in metadata["urls"] if a["filename"]==w.name and not a.get("yanked") and a["packagetype"]=="bdist_wheel"]
            digest=hashlib.sha256(w.read_bytes()).hexdigest()
            if len(matches)!=1 or matches[0]["digests"]["sha256"]!=digest: raise RuntimeError("wheel hash mismatch")
            license_expr=str(m["License-Expression"] or "")
            classifiers=[v for v in m.get_all("Classifier",[]) if v.startswith("License")]
            license_files=[n for n in z.namelist() if not n.endswith("/") and any(t in n.rsplit("/",1)[-1].lower() for t in ("license","licence","copying","notice"))]
            # Package-level licensing; bundled notices retained in wheel and printed as evidence.
            license_text=str(m["License"] or "")
            recognized=any(v in (license_expr+" "+license_text+" "+" ".join(classifiers)).lower() for v in ("bsd","mit","apache"))
            if not recognized or not license_files: raise RuntimeError("license review required: "+name)
            notices=[{"path":n,"sha256":hashlib.sha256(z.read(n)).hexdigest(),"excerpt":z.read(n).decode("utf-8",errors="replace")[:500]} for n in license_files]
            entry={"name":name,"version":version,"file":w.name,"sha256":digest,"bytes":w.stat().st_size,"license_expression":license_expr,"license_classifiers":classifiers,"requires_dist":m.get_all("Requires-Dist",[]),"notices":notices}
            inventory.append(entry); emit("WHEEL_REVIEW",**entry)
            packages.append({"package":{"name":name,"ecosystem":"PyPI"},"version":version})
            lines.append(name+"=="+version+" --hash=sha256:"+digest)
    if {p["package"]["name"] for p in packages}!=allowed: raise RuntimeError("incomplete closure")
    lock=root/"requirements.lock"; lock.write_text("\n".join(lines)+"\n",encoding="ascii")
    audit=get("https://api.osv.dev/v1/querybatch",{"queries":packages})["results"]
    if len(audit)!=len(packages): raise RuntimeError("OSV response incomplete")
    findings=[{"package":p,"vulns":r.get("vulns",[])} for p,r in zip(packages,audit) if r.get("vulns")]
    emit("LOCK_AND_OSV",lock=lines,findings=findings,wheel_bytes=sum(e["bytes"] for e in inventory))
    if findings: raise RuntimeError("advisory review required; no install")
    return wheels,lock
def bench(fixture):
    import numpy as np
    import sklearn
    from sklearn.linear_model import Ridge, ElasticNet
    from threadpoolctl import threadpool_limits
    from ctypes import Structure, c_ulong, c_size_t, c_void_p, POINTER, byref, sizeof, windll
    class Counters(Structure):
        _fields_=[("cb",c_ulong),("faults",c_ulong)]+[(n,c_size_t) for n in ("peak","working","quota_peak_paged","quota_paged","quota_peak_nonpaged","quota_nonpaged","pagefile","peak_pagefile")]
    def rss():
        c=Counters(); c.cb=sizeof(c)
        windll.kernel32.GetCurrentProcess.restype=c_void_p
        windll.psapi.GetProcessMemoryInfo.argtypes=[c_void_p,POINTER(Counters),c_ulong]
        if not windll.psapi.GetProcessMemoryInfo(windll.kernel32.GetCurrentProcess(),byref(c),sizeof(c)): raise RuntimeError("RSS")
        return c.peak
    f=json.loads(pathlib.Path(fixture).read_text(encoding="utf-8-sig"))
    config=f["config"]
    samples=[]
    with threadpool_limits(limits=1):
        for fold in f["folds"]:
            x=np.asarray(fold["x"],dtype=float); y=np.asarray(fold["y"],dtype=float)
            for model in fold["models"]:
                name=model["model"]
                def new():
                    if name=="ridge": return Ridge(alpha=len(y)*config["ridge"],solver="svd",fit_intercept=True)
                    return ElasticNet(alpha=config["elasticL1"]+config["elasticL2"],l1_ratio=config["elasticL1"]/(config["elasticL1"]+config["elasticL2"]),fit_intercept=True,max_iter=10000,tol=1e-13,selection="cyclic")
                durations=[]; cpu=time.process_time()
                for _ in range(5):
                    start=time.perf_counter(); fitted=new().fit(x,y); durations.append((time.perf_counter()-start)*1000)
                coeff=float(np.max(np.abs(fitted.coef_-np.asarray(model["weights"]))))
                intercept=abs(float(fitted.intercept_)-model["intercept"])
                maxpred=0.0
                for date in fold["validation"]:
                    v=np.asarray([r["x"] for r in date["rows"]])
                    pred=fitted.predict(v)
                    expected=v@np.asarray(model["weights"])+model["intercept"]
                    maxpred=max(maxpred,float(np.max(np.abs(pred-expected))))
                if max(coeff,intercept,maxpred)>1e-7: raise RuntimeError("native mathematical parity failed")
                samples.append(dict(model=name,fold=fold["id"],train_rows=len(y),coef_max_abs=coeff,intercept_abs=intercept,pred_max_abs=maxpred,p50_fit_ms=sorted(durations)[2],cpu_ms=(time.process_time()-cpu)*1000))
    emit("SKLEARN_PARITY",version=sklearn.__version__,fixture_hash=f["hash"],samples=samples,peak_rss_bytes=rss(),threads=1,gpu="NOT_USED",scientific="SYNTHETIC_ONLY")
if __name__=="__main__":
    if len(sys.argv)>1 and sys.argv[1]=="--bench": bench(sys.argv[2])
    else:
        if sys.platform!="win32" or sys.version_info[:2]!=(3,12): raise RuntimeError("Windows CPython 3.12 required")
        with tempfile.TemporaryDirectory(prefix="bqt003-") as tmp:
            root=pathlib.Path(tmp); wheels,lock=preflight(root)
            # User-approved isolated comparator, after hash/license metadata/OSV gate.
            venv=root/"venv"; call(sys.executable,"-m","venv",str(venv))
            python=venv/"Scripts"/"python.exe"
            call(str(python),"-m","pip","--isolated","install","--no-index","--find-links",str(wheels),"--require-hashes","--only-binary=:all:","-r",str(lock))
            call(str(python),"-m","pip","check")
            emit("INSTALL_FOOTPRINT",bytes=sum(p.stat().st_size for p in venv.rglob("*") if p.is_file()))
            env=dict(os.environ,OMP_NUM_THREADS="1",OPENBLAS_NUM_THREADS="1",MKL_NUM_THREADS="1",NUMEXPR_NUM_THREADS="1")
            subprocess.run([str(python),__file__,"--bench",sys.argv[1]],check=True,env=env)
