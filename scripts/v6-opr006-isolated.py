"""OPR-006 deterministic synthetic premium, uncertainty and round-trip cost grid."""
import json, math, statistics, sys, time

def cdf(x): return .5*(1+math.erf(x/math.sqrt(2)))
R=.02; Q=0.0

def bsm(flag,spot,strike,days,vol):
    if flag not in ("c","p"): raise ValueError("flag")
    if any(not math.isfinite(x) or x<0 for x in (spot,strike,days,vol)): raise ValueError("negative_or_nonfinite")
    if days==0:
        return max(spot-strike,0.) if flag=="c" else max(strike-spot,0.)
    t=days/365.
    if spot==0 or strike==0 or vol==0:
        return max(spot*math.exp(-Q*t)-strike*math.exp(-R*t),0.) if flag=="c" else max(strike*math.exp(-R*t)-spot*math.exp(-Q*t),0.)
    d1=(math.log(spot/strike)+(R-Q+.5*vol*vol)*t)/(vol*math.sqrt(t));d2=d1-vol*math.sqrt(t)
    price=spot*math.exp(-Q*t)*cdf(d1)-strike*math.exp(-R*t)*cdf(d2) if flag=="c" else strike*math.exp(-R*t)*cdf(-d2)-spot*math.exp(-Q*t)*cdf(-d1)
    return max(price,0.0)

def peak_working_set():
    if sys.platform!="win32":return None
    import ctypes,ctypes.wintypes as wt
    class PMC(ctypes.Structure):
        _fields_=[("cb",wt.DWORD),("faults",wt.DWORD),("peak",ctypes.c_size_t),("working",ctypes.c_size_t),
          ("qpeak_paged",ctypes.c_size_t),("paged",ctypes.c_size_t),("qpeak_nonpaged",ctypes.c_size_t),
          ("nonpaged",ctypes.c_size_t),("pagefile",ctypes.c_size_t),("peak_pagefile",ctypes.c_size_t)]
    p=PMC();p.cb=ctypes.sizeof(PMC)
    try:
        if not ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.windll.kernel32.GetCurrentProcess(),ctypes.byref(p),p.cb):return None
        return int(p.peak)
    except Exception:return None

def run():
    start=time.perf_counter(); rows=[]; uncertainty=[]
    ratios=(.9,1.,1.1); dayss=(7,30,90); vols=(.1875,.25,.3125)
    for ratio in ratios:
      strike=100*ratio
      for days in dayss:
       for vol in vols:
        for flag in ("c","p"):
         theo=bsm(flag,100.,strike,days,vol)
         vals=[bsm(flag,100*(1+ds),strike,days,vol*(1+dv)) for ds in (-.1,0,.1) for dv in (-.25,0,.25)]
         uncertainty.append({"ratio":ratio,"days":days,"iv":vol,"flag":flag,"base":theo,"min":min(vals),"max":max(vals),"count":len(vals)})
         for premium in (-.1,0.,.1):
          mid=theo*(1+premium)
          for spread_frac in (.02,.10,.25):
           width=mid*spread_frac;bid=mid-width/2;ask=mid+width/2
           for fee_rate in (0.,.005,.01):
            for side in ("long","short"):
             entry,exit=(ask,bid) if side=="long" else (bid,ask)
             fee=fee_rate*(entry+exit)
             gross=(exit-entry) if side=="long" else (entry-exit)
             net=gross-fee
             rows.append({"ratio":ratio,"days":days,"iv":vol,"flag":flag,"theoretical":theo,
               "premium_shift":premium,"mid":mid,"premium_gap":mid-theo,"spread_fraction":spread_frac,
               "bid":bid,"ask":ask,"spread_width":width,"fee_rate_per_side":fee_rate,"side":side,
               "entry":entry,"exit":exit,"gross_round_trip":gross,"fee_cost":fee,
               "net_round_trip":net,"break_even_favorable_premium_move":width+fee})
    # Repeated deterministic closed-form case is an exact arithmetic check.
    repeat=bsm("c",100.,100.,30,.25)==bsm("c",100.,100.,30,.25)
    parity=max(abs((bsm("c",100.,k,30,.25)-bsm("p",100.,k,30,.25))-(100-k*math.exp(-R*30/365))) for k in (90.,100.,110.))
    quote_ok=all(x["bid"]<=x["mid"]<=x["ask"] and abs((x["ask"]-x["bid"])-x["spread_width"])<1e-12 for x in rows)
    symmetric=all(abs(rows[i]["gross_round_trip"]-rows[i+1]["gross_round_trip"])<1e-12 and
      abs(rows[i]["net_round_trip"]-rows[i+1]["net_round_trip"])<1e-12 for i in range(0,len(rows),2))
    fee_groups={}
    for x in rows:
        key=(x["ratio"],x["days"],x["iv"],x["flag"],x["premium_shift"],x["spread_fraction"],x["side"])
        fee_groups.setdefault(key,[]).append(x)
    fee_worsens=all(all(a["net_round_trip"]>=b["net_round_trip"] for a,b in zip(sorted(v,key=lambda x:x["fee_rate_per_side"]),sorted(v,key=lambda x:x["fee_rate_per_side"])[1:])) for v in fee_groups.values())
    spread_monotone=True
    # Group by contract, premium, fee and side, then ensure larger width has no cheaper round trip.
    groups={}
    for x in rows:
        key=(x["ratio"],x["days"],x["iv"],x["flag"],x["premium_shift"],x["fee_rate_per_side"],x["side"])
        groups.setdefault(key,[]).append(x)
    for vals in groups.values():
        vals.sort(key=lambda x:x["spread_fraction"])
        if not all(a["net_round_trip"]>=b["net_round_trip"] for a,b in zip(vals,vals[1:])):spread_monotone=False
    gaps=all(abs(x["premium_gap"]-x["theoretical"]*x["premium_shift"])<1e-12 for x in rows)
    boundaries={"reject_negative_spot":False,"zero_time_intrinsic":bsm("c",110,100,0,.25)}
    try:bsm("c",-1,100,30,.25)
    except ValueError:boundaries["reject_negative_spot"]=True
    elapsed=time.perf_counter()-start
    result={"task":"V6-OPR-006","base_cases":len(uncertainty),"quote_cost_cases":len(rows),
      "scenario_grid":{"spot":100,"strike_spot_ratios":ratios,"iv":vols,"days":dayss,
        "premium_shifts":(-.1,0,.1),"full_spreads":(.02,.10,.25),"per_side_fees":(0,.005,.01),"sides":("long","short")},
      "uncertainty":uncertainty,"quote_costs":rows,"checks":{"repeat":repeat,"max_parity_error":parity,
        "quote_bounds_and_spread":quote_ok,"symmetric_gross_spread_cost":symmetric,"fees_worsen_result":fee_worsens,
        "larger_spread_not_cheaper":spread_monotone,"premium_gap_identity":gaps,"negative_spot_rejected":boundaries["reject_negative_spot"]},
      "boundaries":boundaries,"elapsed_seconds":elapsed,"peak_working_set_bytes":peak_working_set(),"target_pc_resources":"UNKNOWN"}
    nonnegative=all(math.isfinite(z[k]) and z[k]>=0 for z in uncertainty for k in ("base","min","max"))
    quotes_finite=all(math.isfinite(z[k]) for z in rows for k in ("mid","bid","ask","spread_width","fee_cost","net_round_trip"))
    if len(uncertainty)!=54 or len(rows)!=2916 or not repeat or parity>1e-10 or not nonnegative or not quotes_finite or not all(v for k,v in result["checks"].items() if k!="max_parity_error"):
        raise RuntimeError("acceptance_invariant_failed "+json.dumps({"uncertainty":len(uncertainty),"rows":len(rows),"checks":result["checks"]}))
    if elapsed>120:raise RuntimeError("120_second_budget_exceeded")
    print(json.dumps(result,sort_keys=True,separators=(",",":")))

if __name__=="__main__":run()
