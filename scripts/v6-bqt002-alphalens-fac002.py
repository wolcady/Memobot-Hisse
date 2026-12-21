"""Direct Alphalens-reloaded 0.5.1 parity check against the FAC-002 TypeScript baseline."""
import json
import subprocess

import numpy as np
import pandas as pd
from alphalens.performance import factor_information_coefficient, quantile_turnover


def main():
    dates = pd.date_range("2020-01-01", periods=8, freq="D")
    assets = list("ABCDE")
    records = []
    rows = []
    for i, date in enumerate(dates):
        values = [float(((i * 3 + j * 2) % 7) + j / 10) for j in range(len(assets))]
        r1 = [float(((i + j * 3) % 11) / 100) for j in range(len(assets))]
        r2 = [float(((i + j * 3) % 11) / 100) for j in range(len(assets))]
        # FAC-002 orders standardized factor values descending, then symbols ascending.
        ranked = sorted(range(len(assets)), key=lambda j: (-values[j], assets[j]))
        quantiles = {j: (3 if pos < 2 else 2 if pos < 4 else 1) for pos, j in enumerate(ranked)}
        as_of = int(date.timestamp() * 1000)
        for j, symbol in enumerate(assets):
            records.append({
                "date": date, "asset": symbol, "factor": values[j], "1D": r1[j], "2D": r2[j],
                "factor_quantile": quantiles[j],
            })
            rows.append({
                "engine": "BIST", "market": "BIST", "feed": "alphalens-fixture", "interval": "1d",
                "currency": "TRY", "priceBasis": "RAW", "symbol": symbol, "sector": None,
                "factorId": "alpha-fixture", "asOf": as_of, "knownAt": as_of, "value": values[j],
                "forward": {
                    "1": {"value": r1[j], "knownAt": as_of + 86400000},
                    "2": {"value": r2[j], "knownAt": as_of + 172800000},
                },
            })
    frame = pd.DataFrame(records).set_index(["date", "asset"]).sort_index()
    al_ic = factor_information_coefficient(frame)
    node_code = (
        "import {analyzeFactor} from './server/backtest/v6-fac002-analysis.ts';"
        "let s='';for await(const c of process.stdin)s+=c;"
        "const x=JSON.parse(s);console.log(JSON.stringify(analyzeFactor(x.rows,x.options)))"
    )
    payload = {
        "rows": rows,
        "options": {
            "lowerQuantile": 0, "upperQuantile": 1, "neutralizeMarket": False,
            "neutralizeSector": False, "topN": 2, "sourceHash": "a" * 64,
        },
    }
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_code],
        input=json.dumps(payload), text=True, capture_output=True, check=True,
    )
    native = json.loads(proc.stdout)
    tolerance = 1e-10
    checks = []
    for horizon, column in [(1, "1D"), (2, "2D")]:
        native_values = [
            metric["rankIc"]["value"]
            for snapshot in native["snapshots"]
            for metric in snapshot["metrics"]
            if metric["horizon"] == horizon
        ]
        candidate_values = list(al_ic[column].dropna().astype(float))
        if len(native_values) != len(dates) or len(candidate_values) != len(dates):
            raise AssertionError(f"horizon {horizon}: incomplete per-date IC output")
        if not np.allclose(native_values, candidate_values, rtol=0, atol=tolerance):
            raise AssertionError(f"horizon {horizon}: per-date Rank IC mismatch")
        decay = next(item for item in native["decay"] if item["horizon"] == horizon)
        candidate_mean = float(al_ic[column].mean())
        candidate_icir = float(al_ic[column].mean() / al_ic[column].std(ddof=1))
        if abs(decay["meanRankIc"] - candidate_mean) > tolerance:
            raise AssertionError(f"horizon {horizon}: mean Rank IC mismatch")
        if abs(decay["rankIcir"]["value"] - candidate_icir) > tolerance:
            raise AssertionError(f"horizon {horizon}: Rank ICIR mismatch")
        checks.append({"horizon": horizon, "dates": len(dates), "mean_rank_ic": candidate_mean,
                       "rank_icir": candidate_icir, "absolute_tolerance": tolerance})
    al_turnover = quantile_turnover(frame["factor_quantile"], 3, period=1).dropna().astype(float)
    native_turnover = [
        item["replacementRate"] for item in native["turnover"] if item["status"] == "OK"
    ]
    if len(native_turnover) != len(al_turnover) or not np.allclose(
        native_turnover, list(al_turnover), rtol=0, atol=1e-12
    ):
        raise AssertionError("Top-2 turnover mismatch")
    print(json.dumps({
        "kind": "BQT002_ALPHALENS_FAC002_PARITY",
        "candidate": "alphalens-reloaded 0.5.1",
        "baseline": native["version"],
        "fixture": {"dates": len(dates), "assets_per_date": len(assets), "rows": len(rows),
                    "synthetic": True, "neutralization": "off", "winsorization": "off"},
        "rank_ic_and_decay": checks,
        "top2_turnover_pairs": len(native_turnover),
        "parity": "PASS",
        "production_dependency_added": False,
    }, sort_keys=True))


if __name__ == "__main__":
    main()
