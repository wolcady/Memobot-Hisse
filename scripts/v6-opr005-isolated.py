"""OPR-005 bounded synthetic option Monte Carlo/bootstrap and Heston challenger."""
import json, math, random, statistics, sys, time

ROOT = 20261222
PATHS = 12000
R = 0.02
Q = 0.0
S0 = K = 100.0

def peak_working_set():
    if sys.platform != "win32": return None
    import ctypes, ctypes.wintypes as wt
    class PMC(ctypes.Structure):
        _fields_=[("cb",wt.DWORD),("page_fault_count",wt.DWORD),("peak_working_set",ctypes.c_size_t),
                  ("working_set",ctypes.c_size_t),("quota_peak_paged_pool",ctypes.c_size_t),
                  ("quota_paged_pool",ctypes.c_size_t),("quota_peak_nonpaged_pool",ctypes.c_size_t),
                  ("quota_nonpaged_pool",ctypes.c_size_t),("pagefile",ctypes.c_size_t),
                  ("peak_pagefile",ctypes.c_size_t)]
    p=PMC(); p.cb=ctypes.sizeof(PMC)
    if not ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.windll.kernel32.GetCurrentProcess(),ctypes.byref(p),p.cb):
        return None
    return int(p.peak_working_set)

def cdf(x):
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))

def bsm(flag, spot, strike, days, vol):
    for x in (spot, strike, days, vol):
        if not math.isfinite(x) or x < 0:
            raise ValueError("invalid_nonnegative_input")
    if flag not in ("c", "p"):
        raise ValueError("invalid_option_flag")
    if days == 0:
        return max(spot-strike, 0.0) if flag == "c" else max(strike-spot, 0.0)
    if spot == 0 or strike == 0 or vol == 0:
        t=days/365.0
        if flag == "c": return max(spot*math.exp(-Q*t)-strike*math.exp(-R*t), 0.0)
        return max(strike*math.exp(-R*t)-spot*math.exp(-Q*t), 0.0)
    t=days/365.0
    d1=(math.log(spot/strike)+(R-Q+0.5*vol*vol)*t)/(vol*math.sqrt(t))
    d2=d1-vol*math.sqrt(t)
    if flag=="c": return spot*math.exp(-Q*t)*cdf(d1)-strike*math.exp(-R*t)*cdf(d2)
    return strike*math.exp(-R*t)*cdf(-d2)-spot*math.exp(-Q*t)*cdf(-d1)

def se(values):
    return statistics.stdev(values)/math.sqrt(len(values)) if len(values)>1 else 0.0

def simulate(flag, spot, strike, days, vol, method, seed, paths=PATHS):
    if method not in ("mc", "bootstrap"): raise ValueError("invalid_method")
    if paths < 2 or paths > PATHS: raise ValueError("path_limit")
    if days <= 0 or vol <= 0 or spot <= 0 or strike <= 0: raise ValueError("simulation_domain")
    steps=min(days,30); dt=days/365.0/steps; rootdt=math.sqrt(dt)
    rng=random.Random(seed)
    pool=None
    if method=="bootstrap":
        pr=random.Random(seed+7919); pool=[pr.gauss(0,1) for _ in range(2048)]
        mean=statistics.mean(pool); sd=statistics.pstdev(pool)
        pool=[(z-mean)/sd for z in pool]
    discounts=math.exp(-R*days/365.0); payoffs=[]
    drift=(R-Q-0.5*vol*vol)*dt
    half=(paths+1)//2
    for i in range(half):
        zlist=[rng.gauss(0,1) for _ in range(steps)] if method=="mc" else None
        for sign in (1.0,-1.0):
            if len(payoffs)>=paths: break
            st=spot
            for j in range(steps):
                z=zlist[j]*sign if method=="mc" else pool[rng.randrange(len(pool))]
                st*=math.exp(drift+vol*rootdt*z)
            payoffs.append(discounts*max(st-strike,0.0) if flag=="c" else discounts*max(strike-st,0.0))
    return {"price":statistics.mean(payoffs),"se":se(payoffs),"paths":len(payoffs),"steps":steps}

def heston(seed=20261223, paths=5000):
    rng=random.Random(seed); steps=30; days=30; dt=days/365.0/steps
    v0=.25**2; theta=.20**2; kappa=2.; xi=.30; rho=-.70
    forward=S0*math.exp((R-Q)*days/365.0); disc=math.exp(-R*days/365.0)
    terminal=[]; calls=[]; puts=[]; minv=float("inf"); neg=0
    for _ in range(paths):
        s=S0; v=v0
        for _ in range(steps):
            z1=rng.gauss(0,1); z2=rng.gauss(0,1)
            zvar=rho*z1+math.sqrt(1-rho*rho)*z2
            vp=max(v,0.0); minv=min(minv,vp); neg+=int(v<0)
            s*=math.exp((R-Q-.5*vp)*dt+math.sqrt(vp*dt)*z1)
            v=max(v+kappa*(theta-vp)*dt+xi*math.sqrt(vp*dt)*zvar,0.0)
        terminal.append(s); calls.append(disc*max(s-K,0)); puts.append(disc*max(K-s,0))
    mean=statistics.mean(terminal); fse=se(terminal)
    return {"paths":paths,"steps":steps,"mean_terminal":mean,"forward":forward,"mean_forward_error":mean-forward,
      "forward_se":fse,"within_4se":abs(mean-forward)<=4*fse,"min_variance":minv,"negative_variance_visits":neg,
      "call":statistics.mean(calls),"call_se":se(calls),"put":statistics.mean(puts),"put_se":se(puts)}

def run():
    started=time.perf_counter(); peak=peak_working_set(); cells=[]
    vols=(.1875,.25,.3125); days_grid=(7,30,90)
    specs=[(S0,v,d) for v in vols for d in days_grid]+[(s,.25,30) for s in (90.,100.,110.)]
    for idx,(spot,vol,days) in enumerate(specs):
        for flag in ("c","p"):
            target=bsm(flag,spot,K,days,vol)
            for method in ("mc","bootstrap"):
                z=simulate(flag,spot,K,days,vol,method,ROOT+idx*101+(0 if flag=="c" else 11)+(0 if method=="mc" else 37))
                err=z["price"]-target
                cells.append({"spot":spot,"iv":vol,"days":days,"flag":flag,"method":method,"reference":target,
                    **z,"error":err,"abs_error":abs(err),"error_se":err/z["se"] if z["se"] else None,
                    "within_4se":abs(err)<=4*z["se"]+1e-12})
    # Exact repeat check on a fixed MC cell.
    rep1=simulate("c",100.,100.,30,.25,"mc",ROOT+999)
    rep2=simulate("c",100.,100.,30,.25,"mc",ROOT+999)
    reproducible=rep1==rep2
    decay=[]
    for vol in vols:
        decay.append({"iv":vol,"call":[bsm("c",100.,100.,d,vol) for d in (30,20,10,1)],
                      "put":[bsm("p",100.,100.,d,vol) for d in (30,20,10,1)]})
    # Boundary and monotonicity checks.
    parity=max(abs((bsm("c",100.,k,30,.25)-bsm("p",100.,k,30,.25))-
        (100*math.exp(-Q*30/365)-k*math.exp(-R*30/365))) for k in (90.,100.,110.))
    boundaries={"zero_time_call":bsm("c",100,100,0,.25),"zero_time_put":bsm("p",100,100,0,.25),
       "zero_vol_call":bsm("c",100,100,30,0),"zero_spot_call":bsm("c",0,100,30,.25),
       "reject_negative_spot":False,"reject_negative_vol":False}
    for args in (("c",-1,100,30,.25),("c",100,100,30,-.1)):
        try: bsm(*args)
        except ValueError: boundaries["reject_negative_spot" if args[1]<0 else "reject_negative_vol"]=True
    # Heston is an exploratory numeric challenger; no model accuracy gate.
    h=heston()
    errors=[c["abs_error"] for c in cells]
    monotonic={"call_spot":bsm("c",90,100,30,.25)<=bsm("c",100,100,30,.25)<=bsm("c",110,100,30,.25),
      "put_spot":bsm("p",90,100,30,.25)>=bsm("p",100,100,30,.25)>=bsm("p",110,100,30,.25),
      "call_iv":bsm("c",100,100,30,.1875)<=bsm("c",100,100,30,.25)<=bsm("c",100,100,30,.3125),
      "put_iv":bsm("p",100,100,30,.1875)<=bsm("p",100,100,30,.25)<=bsm("p",100,100,30,.3125),
      "decay_call":all(a>=b for a,b in zip(decay[1]["call"],decay[1]["call"][1:])),
      "decay_put":all(a>=b for a,b in zip(decay[1]["put"],decay[1]["put"][1:]))}
    elapsed=time.perf_counter()-started
    result={"task":"V6-OPR-005","seed":ROOT,"paths_per_method_cell":PATHS,"cell_count":len(cells),
      "method_count":2,"option_estimates":len(cells),"case_count":len(specs),"scenario_specs":specs,"cells":cells,
      "reproducible":reproducible,"time_decay":decay,"monotonic_checks":monotonic,"max_reference_parity_error":parity,
      "boundaries":boundaries,"heston_forward_experiment":h,"elapsed_seconds":elapsed,
      "peak_working_set_bytes":peak_working_set() or peak,"target_pc_resources":"UNKNOWN"}
    if not reproducible or len(cells)!=48 or not all(math.isfinite(x) and x>=0 for x in errors):
        raise RuntimeError("acceptance_invariant_failed")
    if parity>1e-10 or not boundaries["reject_negative_spot"] or not boundaries["reject_negative_vol"] or not all(monotonic.values()):
        raise RuntimeError("reference_or_boundary_failure")
    if not all(math.isfinite(v) and v>=0 for k,v in boundaries.items() if not k.startswith("reject_")):
        raise RuntimeError("boundary_nonfinite_or_negative")
    if not h["within_4se"] or h["min_variance"]<0: raise RuntimeError("heston_martingale_or_variance_check_failed")
    if elapsed>120: raise RuntimeError("120_second_measurement_budget_exceeded")
    print(json.dumps(result,sort_keys=True,separators=(",",":")))

if __name__=="__main__": run()
