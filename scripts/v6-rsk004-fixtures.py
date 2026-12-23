"""Generate deterministic synthetic RSK-004 optimizer fixtures (no market data).

Every fixture carries a returns matrix and the exact ddof=1 sample covariance of
that matrix, so covariance-based and returns-based libraries see identical
inputs. Run: python scripts/v6-rsk004-fixtures.py > docs/v6/RSK-004-FIXTURES.json
"""
from __future__ import annotations

import json
import math

import numpy as np

SEED = 20261223


def exact_returns(cov: np.ndarray, rows: int, rng: np.random.Generator, mean: float = 0.0004) -> np.ndarray:
    """Returns whose ddof=1 sample covariance equals cov exactly (up to fp)."""
    n = cov.shape[0]
    z = rng.standard_normal((rows, n))
    z -= z.mean(axis=0)
    q, _ = np.linalg.qr(z)  # orthonormal, centered columns
    q *= math.sqrt(rows - 1)
    return q @ np.linalg.cholesky(cov).T + mean


def cov_from(vols, corr) -> np.ndarray:
    v = np.asarray(vols, dtype=float)
    return np.outer(v, v) * np.asarray(corr, dtype=float)


def fixture(name, purpose, returns, cap=1.0, confidence=0.95, expect="SOLVE"):
    returns = np.round(np.asarray(returns, dtype=float), 12)
    cov = np.cov(returns, rowvar=False, ddof=1)
    cov = (cov + cov.T) / 2
    n = returns.shape[1]
    return {"name": name, "purpose": purpose, "assets": [f"A{i + 1}" for i in range(n)],
            "returns": returns.tolist(), "covariance": cov.tolist(), "maximum_weight": cap,
            "cvar_confidence": confidence, "expect": expect}


def main() -> None:
    rng = np.random.default_rng(SEED)
    out = []
    out.append(fixture("two_asset_analytic", "Closed-form MV [0.6923,0.3077], ERC/IV [0.6,0.4]",
                       exact_returns(np.diag([0.04, 0.09]) / 252, 100, rng)))
    loadings = rng.uniform(0.4, 1.2, 8)
    idio = rng.uniform(0.005, 0.02, 8)
    multi = np.outer(loadings, loadings) * 0.0002 + np.diag(idio ** 2)
    out.append(fixture("multi_asset_8", "Eight-asset one-factor covariance", exact_returns(multi, 250, rng)))
    hi = np.full((4, 4), 0.95); np.fill_diagonal(hi, 1)
    out.append(fixture("high_correlation", "rho=0.95, distinct vols", exact_returns(cov_from([0.010, 0.012, 0.015, 0.020], hi), 250, rng)))
    neg = [[1, -0.6, 0.2], [-0.6, 1, -0.3], [0.2, -0.3, 1]]
    out.append(fixture("negative_correlation", "Negative correlations (negative marginal RC possible)", exact_returns(cov_from([0.012, 0.018, 0.010], neg), 250, rng)))
    mixed = np.eye(5) * 0.7 + 0.3
    out.append(fixture("mixed_volatility", "Vols 0.3%..4% daily", exact_returns(cov_from([0.003, 0.006, 0.012, 0.024, 0.04], mixed), 250, rng)))
    out.append(fixture("weight_cap", "Eight-asset covariance with max weight 0.14 (binds MV, ERC and HRP)", exact_returns(multi, 250, rng), cap=0.14))
    near = np.array([[1, 1 - 1e-12, 0.1], [1 - 1e-12, 1, 0.1], [0.1, 0.1, 1]])
    base = exact_returns(np.diag([1e-4, 1e-4, 1e-4]), 120, rng)
    near_ret = base.copy(); near_ret[:, 1] = base[:, 0] + 1e-9 * base[:, 1]
    out.append(fixture("near_singular", "Two assets nearly collinear; must fail closed", near_ret, expect="REJECT"))
    del near
    out.append(fixture("infeasible_cap", "Five assets with cap 0.10 (n*cap<1); must fail closed",
                       exact_returns(np.diag([1e-4] * 5), 120, rng), cap=0.10, expect="REJECT"))
    t = 400
    tail = rng.standard_normal((t, 4)) * [0.008, 0.010, 0.012, 0.009] + 0.0005
    shock_rows = rng.choice(t, 20, replace=False)
    tail[shock_rows] += np.array([-0.06, -0.02, -0.09, -0.01])
    out.append(fixture("tail_loss", "Fat left tail concentrated in A1/A3", tail))
    tied = np.repeat(rng.standard_normal((50, 3)) * 0.01, 4, axis=0)
    out.append(fixture("tied_observations", "Every scenario repeated 4x (exact ties at VaR)", tied, confidence=0.9))
    calm = rng.standard_normal((300, 5)) * 0.006
    stress_cov = cov_from([0.02, 0.025, 0.03, 0.015, 0.02], np.eye(5) * 0.2 + 0.8)
    stress = rng.multivariate_normal(np.full(5, -0.003), stress_cov, 60)
    out.append(fixture("regime_stress", "300 calm + 60 correlated stress rows", np.vstack([calm, stress])))
    print(json.dumps({"seed": SEED, "generator": "scripts/v6-rsk004-fixtures.py", "synthetic_only": True, "fixtures": out}, indent=1))


if __name__ == "__main__":
    main()
