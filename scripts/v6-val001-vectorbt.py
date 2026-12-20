"""Run only in a separately reviewed, hash-locked VectorBT experiment environment."""
import argparse
import json
import math
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def fixture():
    raw = subprocess.run(["node", "scripts/v6-val001-export.mjs"], cwd=ROOT,
                         capture_output=True, timeout=15, check=True, text=True).stdout
    f = json.loads(raw)
    assert f["synthetic"] is True and f["schema"] == 1 and len(f["rows"]) == 12
    assert f["cost"]["commissionBps"] == 10 and f["cost"]["slippageBps"] == 20
    assert f["initialCash"] == 1000 and f["seed"] == 1729
    assert [r["index"] for r in f["rows"]] == list(range(12))
    assert sum(r["signedQty"] != 0 for r in f["rows"]) == 6
    assert sum(r["signedQty"] for r in f["rows"]) == 0
    return f


def near(a, b, label):
    if not math.isclose(float(a), float(b), rel_tol=0, abs_tol=1e-8):
        raise AssertionError(label)


def benchmark(f):
    import numpy as np
    import pandas as pd
    import vectorbt as vbt
    if vbt.__version__ != "1.2.2":
        raise RuntimeError("unexpected VectorBT version")
    rows = f["rows"]
    close = pd.Series([r["close"] for r in rows], dtype=float)
    size = np.array([r["signedQty"] or np.nan for r in rows], dtype=float)
    prices = np.array([r["open"] if r["signedQty"] > 0 else r["close"] for r in rows])
    pf = vbt.Portfolio.from_orders(close, size=size, price=prices, size_type="amount",
                                   direction="longonly", init_cash=f["initialCash"],
                                   fees=f["cost"]["commissionBps"]/10000,
                                   slippage=f["cost"]["slippageBps"]/10000,
                                   allow_partial=False, raise_reject=True, seed=f["seed"], engine="numba")
    records = pf.orders.records_arr
    expected = [r for r in rows if r["expectedFill"] is not None]
    assert len(records) == len(expected)
    for order, row in zip(records, expected, strict=True):
        fill = row["expectedFill"]
        assert int(order["idx"]) == row["index"]
        assert int(order["side"]) == (0 if fill["side"] == "BUY" else 1)
        near(order["size"], fill["qty"], "size")
        slip = f["cost"]["slippageBps"]/10000
        price = fill["rawPrice"] * (1+slip if fill["side"] == "BUY" else 1-slip)
        near(order["price"], price, "slipped price")
        fee = price * fill["qty"] * f["cost"]["commissionBps"]/10000
        near(order["fees"], fee, "fee")
        delta = (-price*fill["qty"]-fee if fill["side"] == "BUY" else price*fill["qty"]-fee)
        near(delta, fill["cashDelta"], "cash delta")
    cash, equity = list(pf.cash()), list(pf.value())
    assert len(cash) == len(equity) == len(rows)
    for c, e, row in zip(cash, equity, rows, strict=True):
        near(c, row["expectedCash"], "cash path")
        near(e, row["expectedEquity"], "equity path")
    print(json.dumps({"scope": "synthetic fixed external order stream", "vectorbt": "PASS",
                      "orders": len(records), "cash_equity_rows": len(rows), "version": vbt.__version__}))
    # This only supports order/cash/equity parity, not decision/PIT or checkpoint state parity in VectorBT.


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-reviewed-environment", action="store_true")
    args = parser.parse_args()
    data = fixture()
    if args.run_reviewed_environment:
        benchmark(data)
    else:
        print("VAL-001 canonical synthetic comparator input validated; external library NOT RUN.")
