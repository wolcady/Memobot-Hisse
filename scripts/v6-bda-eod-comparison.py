"""BDA-001: deterministic synthetic EOD comparison arithmetic; never fetches data."""
from collections import Counter
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from copy import deepcopy

FIELDS = ("open", "high", "low", "close")
def parse_stamp(value):
    if not isinstance(value, str):
        raise ValueError("timestamp required")
    result = datetime.fromisoformat(value)
    if result.utcoffset() is None:
        raise ValueError("offset required")
    return result

def normalize(rows, expected, cutoff, currency, adjustment):
    counts = Counter()
    seen = Counter()
    values = {}
    for row in rows:
        if not isinstance(row, dict):
            counts["invalid"] += 1
            continue
        symbol, session = row.get("symbol"), row.get("session")
        if not isinstance(symbol, str) or not isinstance(session, str):
            counts["invalid"] += 1
            continue
        key = (symbol, session)
        if key not in expected:
            counts["unexpected"] += 1
            continue
        seen[key] += 1
        if seen[key] > 1:
            counts["duplicate"] += 1
            values.pop(key, None)
            continue
        if row.get("currency") != currency or row.get("adjustment") != adjustment:
            counts["incomparable"] += 1
            continue
        try:
            session_day = date.fromisoformat(session)
            stamp = parse_stamp(row.get("known_at"))
            if session_day > cutoff.date() or stamp > cutoff:
                counts["late"] += 1
                continue
            if stamp.date() < session_day:
                raise ValueError("known before session")
            nums = tuple(Decimal(str(row[f])) for f in FIELDS)
            o, h, l, c = nums
            vol = row["volume"]
            if not all(n.is_finite() and n > 0 for n in nums) or l > min(o,c) or h < max(o,c) or type(vol) is not int or vol < 0:
                raise ValueError("invalid OHLCV")
        except (KeyError, ValueError, TypeError, InvalidOperation, OverflowError):
            counts["invalid"] += 1
            continue
        values[key] = (nums,vol)
    counts["usable"] = len(values)
    counts["missing_or_unusable"] = len(expected) - len(values)
    return values, dict(counts)

def compare(baseline, challenger, expected, cutoff, currency, adjustment):
    if not expected or len(set(expected)) != len(expected):
        raise ValueError("nonempty unique expected keys required")
    expected = set(expected)
    cutoff = parse_stamp(cutoff)
    a, ac = normalize(baseline, expected, cutoff, currency, adjustment)
    b, bc = normalize(challenger, expected, cutoff, currency, adjustment)
    pairs = a.keys() & b.keys()
    max_abs = {field: max((abs(a[key][0][i] - b[key][0][i]) for key in pairs), default=None) for i,field in enumerate(FIELDS)}
    mismatches = sum(a[key] != b[key] for key in pairs)
    return {"expected": len(expected), "matched": len(pairs), "baseline": ac, "challenger": bc,
            "max_abs_ohlc": max_abs, "volume_mismatch": sum(a[key][1] != b[key][1] for key in pairs),
            "row_mismatch": mismatches, "real_latency": "UNKNOWN", "dataset_kind": "SYNTHETIC"}

def self_test():
    keys = [("SYN-A","2026-12-08"),("SYN-B","2026-12-08")]
    stamp = "2026-12-08T19:00:00+03:00"
    cutoff = "2026-12-08T20:00:00+03:00"
    a = [{"symbol": s,"session":d,"known_at":stamp,"currency":"TRY","adjustment":"RAW",
          "open":"10","high":"12","low":"9","close":"11","volume":100} for s,d in keys]
    def check(b):
        return compare(a,b,keys,cutoff,"TRY","RAW")
    equal = check(deepcopy(a))
    assert equal["expected"] == equal["matched"] == 2 and equal["row_mismatch"] == 0
    assert equal["max_abs_ohlc"]["close"] == 0
    assert equal["dataset_kind"] == "SYNTHETIC" and equal["real_latency"] == "UNKNOWN"
    b = deepcopy(a); b[0].update(close="11.25",volume=101)
    result = check(b)
    assert result["max_abs_ohlc"]["close"] == Decimal("0.25") and result["volume_mismatch"] == result["row_mismatch"] == 1
    assert check(a[:1])["challenger"]["missing_or_unusable"] == 1
    b = deepcopy(a); b.append(deepcopy(a[0]))
    result = check(b)
    assert result["matched"] == 1 and result["challenger"]["duplicate"] == 1
    b = deepcopy(a); b[0]["known_at"] = "2026-12-08T20:01:00+03:00"
    assert check(b)["challenger"]["late"] == 1
    b = deepcopy(a); b[0]["known_at"] = "2026-12-08T19:00:00"
    assert check(b)["challenger"]["invalid"] == 1
    b = deepcopy(a); b[0]["currency"] = "USD"
    assert check(b)["challenger"]["incomparable"] == 1
    b = deepcopy(a); b[0]["adjustment"] = "ADJUSTED"
    assert check(b)["challenger"]["incomparable"] == 1
    b = deepcopy(a); b[0]["high"] = "NaN"
    assert check(b)["challenger"]["invalid"] == 1
    b = deepcopy(a); b[0]["volume"] = -1
    assert check(b)["challenger"]["invalid"] == 1
    b = deepcopy(a); b[0]["symbol"] = "SYN-X"
    assert check(b)["challenger"]["unexpected"] == 1
    empty = check([])
    assert empty["matched"] == 0 and empty["max_abs_ohlc"]["close"] is None
    for bad in ([],keys+keys):
        try:
            compare(a,a,bad,cutoff,"TRY","RAW")
        except ValueError:
            pass
        else:
            raise AssertionError("invalid expected universe")
    print("BDA-001 EOD matched synthetic comparison PASS: 14 scenarios; actual provider benchmark NOT RUN.")

if __name__ == "__main__":
    self_test()
