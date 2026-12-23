"""Uniform RSK-004 metric recomputation and parity verdicts (stdlib only).

Objectives are recomputed here from returned weights for every engine, so
library-reported objectives (with differing scale/ddof conventions) are not trusted.
"""
from __future__ import annotations

import math

TOL = {  # pre-registered before the extended CI run
    "minimum_variance": {"weight": 1e-4, "objective_rel": 1e-6},
    "risk_parity": {"weight": 1e-4, "rc_residual": 1e-9},
    "cvar": {"objective_rel": 1e-4},
    "hrp": {"weight": 1e-9},
}


def matvec(cov, w):
    return [sum(c * x for c, x in zip(row, w)) for row in cov]


def variance(cov, w):
    return sum(a * b for a, b in zip(w, matvec(cov, w)))


def fractional_es(returns, w, confidence):
    losses = sorted((-sum(r * x for r, x in zip(row, w)) for row in returns), reverse=True)
    k = (1 - confidence) * len(losses)
    if abs(k - round(k)) < 1e-9:
        k = float(round(k))
    total, remaining = 0.0, k
    for loss in losses:
        if remaining <= 0:
            break
        take = min(1.0, remaining)
        total += take * loss
        remaining -= take
    return total / k


def rc_residual(cov, w, cap):
    m = matvec(cov, w)
    rc = [x * y for x, y in zip(w, m)]
    total = sum(rc)
    free = [rc[i] / total for i in range(len(w)) if w[i] < cap - 1e-9]
    if not free:
        return 0.0, True
    target = sum(free) / len(free)
    capped_ok = all(rc[i] / total <= target + 1e-9 for i in range(len(w)) if w[i] >= cap - 1e-9)
    return max(abs(v - target) for v in free), capped_ok


def metrics(fx, method, w):
    cov, returns, cap = fx["covariance"], fx["returns"], fx["maximum_weight"]
    violation = max([0.0] + [max(-x, x - cap) for x in w] + [abs(sum(w) - 1)])
    residual, capped_ok = rc_residual(cov, w, cap)
    out = {"objective_variance": variance(cov, w), "portfolio_volatility": math.sqrt(max(0.0, variance(cov, w))),
           "cvar": fractional_es(returns, w, fx["cvar_confidence"]), "hhi_concentration": sum(x * x for x in w),
           "max_weight": max(w), "constraint_violation": violation, "rc_residual": residual, "rc_capped_kkt_ok": capped_ok}
    return out


def max_abs(a, b):
    return max(abs(x - y) for x, y in zip(a, b))


def verdict(method, fx, native, reference, reference_name):
    """Compare native against the method reference; returns dict with PASS/FAIL/NOT_COMPARABLE."""
    if native is None:
        return {"verdict": "FAIL", "reason": "native missing"}
    nm = metrics(fx, method, native)
    if nm["constraint_violation"] > 1e-8:
        return {"verdict": "FAIL", "reason": "native constraint violation", "native": nm}
    tol = TOL[method]
    if method == "risk_parity" and fx["maximum_weight"] < 1:
        ok = nm["rc_residual"] <= tol["rc_residual"] and nm["rc_capped_kkt_ok"]
        return {"verdict": "PASS" if ok else "FAIL", "reference": "capped risk-budget KKT self-check", "native_rc_residual": nm["rc_residual"]}
    if reference is None:
        return {"verdict": "NOT_COMPARABLE", "reference": reference_name}
    rm = metrics(fx, method, reference)
    row = {"reference": reference_name, "max_weight_diff": max_abs(native, reference)}
    if method == "minimum_variance":
        rel = (nm["objective_variance"] - rm["objective_variance"]) / rm["objective_variance"]
        row["objective_rel_gap"] = rel
        ok = rel <= tol["objective_rel"] and (row["max_weight_diff"] <= tol["weight"] or abs(rel) <= 1e-9)
    elif method == "risk_parity":
        row["native_rc_residual"] = nm["rc_residual"]
        ok = row["max_weight_diff"] <= tol["weight"] and nm["rc_residual"] <= tol["rc_residual"]
    elif method == "cvar":
        rel = (nm["cvar"] - rm["cvar"]) / abs(rm["cvar"]) if rm["cvar"] else nm["cvar"] - rm["cvar"]
        row["objective_rel_gap"] = rel
        ok = rel <= tol["objective_rel"]
    else:
        ok = row["max_weight_diff"] <= tol["weight"]
    row["verdict"] = "PASS" if ok else "FAIL"
    return row
