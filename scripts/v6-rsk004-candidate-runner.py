"""Run one RSK-004 candidate library over the committed synthetic fixtures.

Executed only inside a temporary, hash-verified candidate venv by
scripts/v6-rsk004-candidate-benchmark.py (or locally for development).
Usage: python v6-rsk004-candidate-runner.py FIXTURES.json CANDIDATE
Prints one JSON line. No network, files or market data are read besides the fixture.
"""
from __future__ import annotations

import ctypes
import json
import os
import sys
import time
import tracemalloc
import warnings

import numpy as np

warnings.filterwarnings("ignore")


def peak_working_set() -> int | None:
    """Process peak memory including native allocations (Windows only)."""
    if os.name != "nt":
        try:
            import resource
            return int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss) * 1024
        except Exception:
            return None

    class Counters(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong), ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t), ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t), ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t), ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t)]
    counters = Counters()
    counters.cb = ctypes.sizeof(Counters)
    # 64-bit pseudo-handle (-1) must not be truncated to a C int.
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    get_info = kernel32.K32GetProcessMemoryInfo
    get_info.argtypes = [ctypes.c_void_p, ctypes.POINTER(Counters), ctypes.c_ulong]
    get_info.restype = ctypes.c_int
    if not get_info(kernel32.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
        return None
    return int(counters.PeakWorkingSetSize)


def frame(fx):
    import pandas as pd
    return pd.DataFrame(np.asarray(fx["returns"], dtype=float), columns=fx["assets"])


def vec(weights, assets):
    if hasattr(weights, "to_dict"):
        weights = weights.to_dict()
    if isinstance(weights, dict):
        keys = list(assets) if all(a in weights for a in assets) else sorted(weights)
        if len(keys) != len(weights):
            raise RuntimeError("WEIGHT_KEYS_MISMATCH")
        return [float(weights[a]) for a in keys]
    return [float(v) for v in np.asarray(weights, dtype=float).reshape(-1)]


# --- cvxpy oracle -------------------------------------------------------------
def oracle(method, fx):
    import cvxpy as cp
    cov = np.asarray(fx["covariance"], dtype=float)
    returns = np.asarray(fx["returns"], dtype=float)
    n, cap = cov.shape[0], fx["maximum_weight"]
    if method == "minimum_variance":
        w = cp.Variable(n)
        problem = cp.Problem(cp.Minimize(cp.quad_form(w, cp.psd_wrap(cov))), [cp.sum(w) == 1, w >= 0, w <= cap])
        problem.solve()
        return w.value, problem.status
    if method == "risk_parity":
        if cap < 1:
            return None, "NOT_COMPARABLE_CAPPED"
        y = cp.Variable(n, pos=True)
        problem = cp.Problem(cp.Minimize(0.5 * cp.quad_form(y, cp.psd_wrap(cov)) - cp.sum(cp.log(y)) / n))
        problem.solve()
        return y.value / y.value.sum(), problem.status
    if method == "cvar":
        t = returns.shape[0]
        beta = fx["cvar_confidence"]
        w, z, u = cp.Variable(n), cp.Variable(), cp.Variable(t)
        problem = cp.Problem(cp.Minimize(z + cp.sum(u) / ((1 - beta) * t)),
                             [u >= -returns @ w - z, u >= 0, cp.sum(w) == 1, w >= 0, w <= cap])
        problem.solve()
        return w.value, problem.status
    return None, "NOT_APPLICABLE"


# --- libraries ----------------------------------------------------------------
def skfolio_run(method, fx):
    from skfolio import RiskMeasure
    from skfolio.optimization import HierarchicalRiskParity, MeanRisk, RiskBudgeting
    from skfolio.cluster import HierarchicalClustering, LinkageMethod
    x = np.asarray(fx["returns"], dtype=float)
    cap = fx["maximum_weight"]
    if method == "minimum_variance":
        model = MeanRisk(risk_measure=RiskMeasure.VARIANCE, min_weights=0.0, max_weights=cap)
    elif method == "risk_parity":
        model = RiskBudgeting(risk_measure=RiskMeasure.VARIANCE, min_weights=0.0, max_weights=cap)
    elif method == "hrp":
        model = HierarchicalRiskParity(risk_measure=RiskMeasure.VARIANCE, min_weights=0.0, max_weights=cap,
                                       hierarchical_clustering_estimator=HierarchicalClustering(linkage_method=LinkageMethod.SINGLE))
    elif method == "cvar":
        model = MeanRisk(risk_measure=RiskMeasure.CVAR, cvar_beta=fx["cvar_confidence"], min_weights=0.0, max_weights=cap)
    else:
        return None, "NOT_APPLICABLE"
    model.fit(x)
    return np.asarray(model.weights_, dtype=float), "fitted"


def pypfopt_run(method, fx):
    from pypfopt import EfficientCVaR, EfficientFrontier, HRPOpt
    cov = np.asarray(fx["covariance"], dtype=float)
    cap = fx["maximum_weight"]
    if method == "minimum_variance":
        ef = EfficientFrontier(None, cov, weight_bounds=(0.0, cap))
        return vec(ef.min_volatility(), range(len(cov))), str(ef._opt.status)
    if method == "hrp":
        if cap < 1:
            return None, "NOT_SUPPORTED_CAP"
        hrp = HRPOpt(frame(fx))
        return vec(hrp.optimize(linkage_method="single"), fx["assets"]), "closed-form"
    if method == "cvar":
        ec = EfficientCVaR(None, frame(fx), beta=fx["cvar_confidence"], weight_bounds=(0.0, cap))
        return vec(ec.min_cvar(), fx["assets"]), str(ec._opt.status)
    return None, "NOT_SUPPORTED"


def riskfolio_run(method, fx):
    import pandas as pd
    import riskfolio as rp
    returns = frame(fx)
    cap = fx["maximum_weight"]
    if method == "hrp":
        port = rp.HCPortfolio(returns=returns, w_max=cap, w_min=0.0)
        w = port.optimization(model="HRP", codependence="pearson", rm="MV", rf=0, linkage="single", leaf_order=False)
        return vec(w.iloc[:, 0], fx["assets"]), "closed-form"
    port = rp.Portfolio(returns=returns)
    port.assets_stats(method_mu="hist", method_cov="hist")
    if cap < 1:
        classes = pd.DataFrame({"Assets": fx["assets"]})
        cons = pd.DataFrame({"Disabled": [False], "Type": ["All Assets"], "Set": [""], "Position": [""], "Sign": ["<="],
                             "Weight": [cap], "Type Relative": [""], "Relative Set": [""], "Relative": [""], "Factor": [""]})
        a, b = rp.assets_constraints(cons, classes)
        port.ainequality, port.binequality = a, b
    if method == "minimum_variance":
        w = port.optimization(model="Classic", rm="MV", obj="MinRisk", hist=True)
    elif method == "cvar":
        port.alpha = 1 - fx["cvar_confidence"]
        w = port.optimization(model="Classic", rm="CVaR", obj="MinRisk", hist=True)
    elif method == "risk_parity":
        if cap < 1:
            return None, "NOT_SUPPORTED_CAP"
        w = port.rp_optimization(model="Classic", rm="MV", hist=True)
    else:
        return None, "NOT_APPLICABLE"
    if w is None:
        return None, "NO_SOLUTION"
    return vec(w.iloc[:, 0], fx["assets"]), "solved"


RUNNERS = {"cvxpy": oracle, "skfolio": skfolio_run, "PyPortfolioOpt": pypfopt_run, "riskfolio-lib": riskfolio_run}
METHODS = ("minimum_variance", "risk_parity", "hrp", "cvar")


def main() -> int:
    fixtures = json.loads(open(sys.argv[1], encoding="utf-8").read())["fixtures"]
    candidate = sys.argv[2]
    run = RUNNERS[candidate]
    started = time.perf_counter()
    import_started = time.perf_counter()
    try:  # time the heavy import separately from the solves
        {"cvxpy": lambda: __import__("cvxpy"), "skfolio": lambda: __import__("skfolio.optimization"),
         "PyPortfolioOpt": lambda: __import__("pypfopt"), "riskfolio-lib": lambda: __import__("riskfolio")}[candidate]()
    except Exception as error:  # noqa: BLE001 - reported, not hidden
        print(json.dumps({"candidate": candidate, "status": "IMPORT_FAILED", "error": repr(error)[:400]}))
        return 2
    import_ms = (time.perf_counter() - import_started) * 1000
    results = {}
    for fx in fixtures:
        if fx["expect"] != "SOLVE":
            continue
        results[fx["name"]] = {}
        for method in METHODS:
            tracemalloc.start()
            t0 = time.perf_counter()
            try:
                weights, status = run(method, fx)
                entry = {"status": status, "elapsed_ms": (time.perf_counter() - t0) * 1000}
                if weights is not None:
                    w = np.asarray(weights, dtype=float).reshape(-1)
                    entry["weights"] = w.tolist()
                    entry["finite"] = bool(np.isfinite(w).all())
            except Exception as error:  # noqa: BLE001 - recorded per method
                entry = {"status": "ERROR", "error": repr(error)[:300], "elapsed_ms": (time.perf_counter() - t0) * 1000}
            entry["python_heap_peak_bytes"] = tracemalloc.get_traced_memory()[1]
            tracemalloc.stop()
            results[fx["name"]][method] = entry
    print(json.dumps({"candidate": candidate, "status": "OK", "import_ms": import_ms,
                      "total_ms": (time.perf_counter() - started) * 1000, "peak_process_memory_bytes": peak_working_set(),
                      "results": results}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
