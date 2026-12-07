"""Cross-check independent replay observations with PyBroker's portfolio book."""

import contextlib
import json
import sys
from decimal import Decimal


def audit(plan):
    try:
        import numpy
        from pybroker.portfolio import Portfolio
    except ModuleNotFoundError:
        return {"status": "MISSING"}

    fee = Decimal(str(plan["commissionBps"])) / Decimal(10000)
    slip = Decimal(str(plan["slippageBps"])) / Decimal(10000)
    one = Decimal(1)
    largest_difference = 0.0
    for trade in plan["trades"]:
        buy = Decimal(str(trade["entry"])) * (one + slip) * (one + fee)
        sell = Decimal(str(trade["exit"])) * (one - slip) * (one - fee)
        cash = float(buy * 2)
        book = Portfolio(cash=cash)
        initial = book.cash
        start = numpy.datetime64(trade["from"].removesuffix("Z"), "ms")
        end = numpy.datetime64(trade["through"].removesuffix("Z"), "ms")
        if book.buy(start, trade["symbol"], one, buy) is None:
            return {"status": "FAILED"}
        if book.sell(end, trade["symbol"], one, sell) is None:
            return {"status": "FAILED"}
        result = float((book.cash - initial) / buy * Decimal(100))
        largest_difference = max(largest_difference, abs(result - trade["expected"]))
    return {"status": "READY", "compared": len(plan["trades"]), "maxDifference": largest_difference}


if __name__ == "__main__":
    with contextlib.redirect_stdout(sys.stderr):
        result = audit(json.load(sys.stdin))
    print(json.dumps(result))
