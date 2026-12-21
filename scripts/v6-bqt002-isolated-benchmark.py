"""Opt-in BQT-002 synthetic candidate probe. Runs only in a disposable GitHub job."""
# Qlib is wheel-probed separately because its gym extra is unavailable in Windows binary-only CI.
import importlib
import json
import platform
import statistics
import sys
import time
import tracemalloc

PINS = {
    "polars": "2.2.0",
    "pandera": "0.37.1",
    "qlib": "0.9.7",
    "alphalens": "0.5.1",
    "talib": "0.8.4",
}
MODULES = {"polars": "polars", "pandera": "pandera", "qlib": "qlib", "alphalens": "alphalens", "talib": "talib"}


def measure(fn, repeats=7):
    fn()
    times = []
    tracemalloc.start()
    for _ in range(repeats):
        start = time.perf_counter()
        value = fn()
        times.append((time.perf_counter() - start) * 1000)
    _, peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    return value, {"p50_ms": round(statistics.median(times), 3), "p95_ms": round(sorted(times)[-1], 3), "python_peak_bytes": peak}


def main():
    # Same stable synthetic cross-section and factor expressions for each dataframe candidate.
    n = 500
    rows = [{"symbol": f"S{i:04d}", "sector": f"G{i % 10}", "value": float(i), "quality": float((i * 17) % 101),
             "momentum": float((i * 31) % 997) / 997, "liquidity": float(i + 1) * 1000} for i in range(n)]
    output = {"kind": "BQT002_ISOLATED_SYNTHETIC", "python": sys.version.split()[0], "platform": platform.platform(),
              "rows": n, "pins": PINS, "candidates": {}}
    # Native Python is a transparent algorithm baseline; JS reference is recorded separately in the repo.
    def native():
        return [(r["symbol"], r["value"] / max(r["liquidity"], 1), r["quality"] / 100,
                 r["momentum"], r["liquidity"]) for r in rows]
    gold, native_metrics = measure(native)
    output["native_python_baseline"] = native_metrics
    try:
        import polars as pl
        def polars_calc():
            df = pl.DataFrame(rows)
            result = df.select("symbol", (pl.col("value") / pl.col("liquidity")).alias("value"),
                               (pl.col("quality") / 100).alias("quality"), "momentum", "liquidity").sort("symbol")
            return list(result.iter_rows())
        got, metrics = measure(polars_calc)
        expected = [(x[0], x[1], x[2], x[3], x[4]) for x in sorted(gold)]
        parity = len(got) == len(expected) and all(a[0] == b[0] and all(abs(float(a[i])-float(b[i])) <= 1e-12 for i in range(1, 5)) for a,b in zip(got, expected))
        if not parity:
            raise RuntimeError("Polars output differs from declared native golden")
        output["candidates"]["polars"] = {"status": "PASS", **metrics, "parity": "PASS", "version": pl.__version__}
        # Validate an explicit schema with Pandera only after creating the actual dataframe.
        import pandera.pandas as pa
        schema = pa.DataFrameSchema({"symbol": pa.Column(str, unique=True, nullable=False),
             "sector": pa.Column(str, nullable=False), "value": pa.Column(float, checks=pa.Check.ge(0)),
             "quality": pa.Column(float), "momentum": pa.Column(float), "liquidity": pa.Column(float, checks=pa.Check.gt(0))},
             strict=True, coerce=False)
        import pandas as pd
        frame = pd.DataFrame(rows)
        _, pm = measure(lambda: schema.validate(frame))
        broken = frame.copy()
        broken.loc[0, "liquidity"] = -1
        detected = False
        try:
            schema.validate(broken)
        except Exception:
            detected = True
        if not detected:
            raise RuntimeError("Pandera missed injected negative liquidity")
        output["candidates"]["pandera"] = {"status": "PASS", **pm, "fault_injection": "PASS", "false_negative": False}
    except Exception as exc:
        output["candidates"]["tabular"] = {"status": "FAIL", "error": f"{type(exc).__name__}: {exc}"}
        raise
    # Verify isolated package imports and versions. These packages need domain-specific,
    # fully valid feature/label fixtures before scientific parity is meaningful.
    for name, module in MODULES.items():
        try:
            loaded = importlib.import_module(module)
            version = getattr(loaded, "__version__", getattr(loaded, "version", "unknown"))
            output["candidates"].setdefault(name, {"status": "DISCOVERY_ONLY", "version": str(version),
                "reason": "Package imports; no formula/IC contract or independent parity fixture executed."})
        except Exception as exc:
            output["candidates"][name] = {"status": "IMPORT_FAILED", "error": f"{type(exc).__name__}: {exc}"}
    print(json.dumps(output, sort_keys=True))
    print("BQT002 isolated synthetic probe complete; only Polars/Pandera parity and validation probe are performance evidence.")



def extended():
    import numpy as np
    import pandas as pd
    import polars as pl
    import pandera.pandas as pa
    import talib
    from alphalens.performance import factor_information_coefficient, factor_rank_autocorrelation, quantile_turnover
    from scipy.stats import spearmanr
    out = {}
    n = 100000
    rows = [(i, float(i % 997), float(i+1)) for i in range(n)]
    gold, nm = measure(lambda: [(i,v/l) for i,v,l in rows], 3)
    got, pm = measure(lambda: list(pl.DataFrame(rows, schema=["id","v","l"], orient="row").select("id",(pl.col("v")/pl.col("l")).alias("score")).iter_rows()), 3)
    assert np.allclose(np.asarray(gold), np.asarray(got), rtol=1e-12, atol=1e-12)
    out["polars_100k"] = {"native":nm,"candidate":pm,"parity":True}
    frame = pd.DataFrame({"symbol":["A","B","C"],"liquidity":[1.,2.,3.]})
    schema = pa.DataFrameSchema({"symbol":pa.Column(str,unique=True,nullable=False),"liquidity":pa.Column(float,checks=pa.Check.gt(0),nullable=False)},strict=True)
    def native_valid(f):
        return list(f.columns)==["symbol","liquidity"] and f.symbol.notna().all() and f.symbol.map(lambda x:isinstance(x,str)).all() and f.symbol.is_unique and f.liquidity.notna().all() and (f.liquidity>0).all()
    def candidate_valid(f):
        try:
            schema.validate(f)
            return True
        except (pa.errors.SchemaError, pa.errors.SchemaErrors):
            return False
    fixtures=[frame,frame.assign(symbol=["A","A","C"]),frame.assign(liquidity=[0.,2.,3.]),frame.assign(liquidity=[np.nan,2.,3.]),frame.assign(symbol=["A",None,"C"]),frame.assign(extra=1)]
    expected=[True,False,False,False,False,False]
    assert [bool(native_valid(f)) for f in fixtures]==expected
    assert [candidate_valid(f) for f in fixtures]==expected
    out["pandera_faults"]={"cases":len(fixtures),"native":measure(lambda:native_valid(frame))[1],"candidate":measure(lambda:candidate_valid(frame))[1]}
    dates=pd.date_range("2020-01-01",periods=8)
    assets=list("ABCDE")
    idx=pd.MultiIndex.from_product([dates,assets],names=["date","asset"])
    factors=np.array([((i*3+j*2)%7)+j/10 for i in range(8) for j in range(5)])
    returns=np.array([((i+j*3)%11)/100 for i in range(8) for j in range(5)])
    fd=pd.DataFrame({"factor":factors,"1D":returns,"2D":returns[::-1],"factor_quantile":np.tile([1,1,2,2,3],8)},index=idx)
    ic=factor_information_coefficient(fd)
    for horizon in ["1D","2D"]:
        expected_ic=[spearmanr(g.factor,g[horizon]).statistic for _,g in fd.groupby(level="date")]
        assert np.allclose(ic[horizon],expected_ic)
    ranks=fd.factor.unstack().rank(axis=1)
    autoc=factor_rank_autocorrelation(fd)
    assert np.allclose(autoc.iloc[1:], [ranks.iloc[i].corr(ranks.iloc[i-1]) for i in range(1,len(ranks))])
    turnover=quantile_turnover(fd.factor_quantile,1,period=1)
    sets=[set(g.index.get_level_values("asset")[g==1]) for _,g in fd.factor_quantile.groupby(level="date")]
    assert np.allclose(turnover.dropna(),[len(b-a)/len(b) for a,b in zip(sets,sets[1:])])
    out["alphalens"]={"rank_ic_horizons":2,"rank_autocorrelation":True,"turnover":True,"pearson_ic_native_only":True,"metrics":measure(lambda:factor_information_coefficient(fd))[1]}
    # Directly invoke the authoritative FAC-002 TypeScript implementation with the same fixture.
    import subprocess
    fac_rows=[]
    for i,date in enumerate(dates):
        as_of=int(date.timestamp()*1000)
        day_rows=[]
        for j,symbol in enumerate(assets):
            day_rows.append({
                "engine":"BIST","market":"BIST","feed":"alphalens-fixture","interval":"1d","currency":"TRY",
                "priceBasis":"RAW","symbol":symbol,"sector":None,"factorId":"alpha-fixture",
                "asOf":as_of,"knownAt":as_of,"value":float(factors[i*len(assets)+j]),
                "forward":{"1":{"value":float(returns[i*len(assets)+j]),"knownAt":as_of+86400000},
                           "2":{"value":float(np.array([((k+l*3)%11)/100 for k in range(8) for l in range(5)])[i*len(assets)+j]),"knownAt":as_of+2*86400000}}
            })
        fac_rows.extend(day_rows)
    fac_options={"lowerQuantile":0,"upperQuantile":1,"neutralizeMarket":False,"neutralizeSector":False,
                 "topN":2,"sourceHash":"a"*64}
    node_code=("import {analyzeFactor} from './server/backtest/v6-fac002-analysis.ts';"
               "let s='';for await(const c of process.stdin)s+=c;"
               "const x=JSON.parse(s);console.log(JSON.stringify(analyzeFactor(x.rows,x.options)))")
    proc=subprocess.run(["node","--input-type=module","-e",node_code],input=json.dumps({"rows":fac_rows,"options":fac_options}),
                        text=True,capture_output=True,check=True)
    native=json.loads(proc.stdout)
    al_ic=factor_information_coefficient(fd)
    for h,column in [(1,"1D"),(2,"2D")]:
        native_series=[m["rankIc"]["value"] for snap in native["snapshots"] for m in snap["metrics"] if m["horizon"]==h]
        candidate=list(al_ic[column].dropna().astype(float))
        assert len(native_series)==len(candidate)==len(dates)
        assert np.allclose(native_series,candidate,rtol=0,atol=1e-10)
        decay=next(x for x in native["decay"] if x["horizon"]==h)
        assert abs(decay["meanRankIc"]-float(al_ic[column].mean()))<=1e-10
        assert abs(decay["rankIcir"]["value"]-float(al_ic[column].mean()/al_ic[column].std(ddof=1)))<=1e-10
    turnover=quantile_turnover(fd.factor_quantile,3,period=1).dropna().astype(float)
    native_turn=[x["replacementRate"] for x in native["turnover"] if x["status"]=="OK"]
    assert len(native_turn)==len(turnover)
    assert np.allclose(native_turn,list(turnover),rtol=0,atol=1e-12)
    out["alphalens_fac002_parity"]={"rank_ic_horizons":2,"dates_per_horizon":len(dates),
       "mean_rank_ic":True,"rank_icir":True,"top2_turnover_pairs":len(native_turn),
       "all_parity":"PASS","native":"FAC-002 TypeScript","candidate":"Alphalens-reloaded 0.5.1"}
    out["alphalens"]={"rank_ic_horizons":2,"rank_autocorrelation":True,"turnover":True,
       "direct_fac002_parity":"PASS","metrics":measure(lambda:factor_information_coefficient(fd))[1]}
    close=np.array([100+i*.2+np.sin(i*.7)*2 for i in range(200)])
    high=close+1.2; low=close-.8; p=14
    def wilder(x):
        y=np.full(len(x),np.nan); valid=np.flatnonzero(np.isfinite(x)); start=valid[0]+p-1
        y[start]=np.mean(x[valid[0]:start+1])
        for i in range(start+1,len(x)): y[i]=(y[i-1]*(p-1)+x[i])/p
        return y
    tr=np.r_[np.nan,np.maximum.reduce([high[1:]-low[1:],abs(high[1:]-close[:-1]),abs(low[1:]-close[:-1])])]
    atr=wilder(tr)
    ema=np.full(len(close),np.nan); ema[p-1]=np.mean(close[:p])
    for i in range(p,len(close)): ema[i]=ema[i-1]+2/(p+1)*(close[i]-ema[i-1])
    roc=np.r_[np.full(p,np.nan),(close[p:]/close[:-p]-1)*100]
    for a,b in [(atr,talib.ATR(high,low,close,p)),(ema,talib.EMA(close,p)),(roc,talib.ROC(close,p))]:
        assert np.allclose(a,b,equal_nan=True,atol=1e-10)
    # ADX uses TA-Lib's initial p-1 directional sums before first smoothing.
    up=np.diff(high); down=-np.diff(low)
    plus=np.where((up>down)&(up>0),up,0.); minus=np.where((down>up)&(down>0),down,0.)
    s1=plus[:p-1].sum(); s2=minus[:p-1].sum(); dx=np.full(len(close),np.nan)
    for i in range(p,len(close)):
        s1=s1-s1/p+plus[i-1]; s2=s2-s2/p+minus[i-1]
        dx[i]=100*abs(s1-s2)/(s1+s2) if s1+s2 else 0.
    assert np.allclose(wilder(dx),talib.ADX(high,low,close,p),equal_nan=True,atol=1e-9)
    out["talib"]={"ATR":True,"EMA":True,"ROC":True,"ADX":True}
    out["qlib"]={"status":"BLOCKED","reason":"Windows binary-only gym dependency unavailable; no bypass or fabricated parity"}
    print(json.dumps(out,sort_keys=True))

if __name__ == "__main__":
    extended()
