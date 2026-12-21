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


if __name__ == "__main__":
    main()
