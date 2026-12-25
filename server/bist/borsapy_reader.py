"""MemoBot's read-only borsapy worker. JSON in, JSON out."""
import json
import math
import re
import sys
import time
import unicodedata
from calendar import monthrange
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time as clock_time, timedelta, timezone
from itertools import groupby
from zoneinfo import ZoneInfo

import borsapy as bp
import httpx
from borsapy._providers.isyatirim import IsYatirimProvider

IST = ZoneInfo("Europe/Istanbul")
UTC = timezone.utc
FRAMES = {"15m": 15, "30m": 30, "1h": 60, "4h": 240, "1d": None, "1w": None}
HISTORY_PERIODS = {"15m": "1mo", "30m": "1mo", "1h": "1mo", "4h": "6mo", "1d": "2y", "1w": "5y"}
SYMBOL = re.compile(r"[A-Z0-9]{1,16}")
TABLE_NAMES = {"balance_sheet": "balance", "income_stmt": "income", "cashflow": "cash"}
# KAP filings use a fiscal year starting in February for MAVI and in June for these clubs.
FISCAL_START_MONTHS = {"MAVI": 2, "BJKAS": 6, "FENER": 6, "GSRAY": 6, "TSPOR": 6}
# 52 haftalık zirve/dip için 252 seans ve EMA200 için pay bırakılır.
LIMIT = 260
LOOKBACK = 20
SESSION_CLOSE = clock_time(18, 15)
# Prefer the specific sector indices over the broad BIST sector families.
SECTOR_INDICES = (
    ("XBANK", "Banka"), ("XSGRT", "Sigorta"), ("XAKUR", "Aracı Kurumlar"),
    ("XFINK", "Finansal Kiralama ve Faktoring"), ("XGMYO", "Gayrimenkul Yatırım Ortaklığı"),
    ("XGSYO", "Girişim Sermayesi Yatırım Ortaklığı"), ("XYORT", "Menkul Kıymet Yatırım Ortaklığı"),
    ("XHOLD", "Holding ve Yatırım"), ("XBLSM", "Bilişim"), ("XILTM", "İletişim"),
    ("XELKT", "Elektrik"), ("XULAS", "Ulaştırma"), ("XKNKL", "Konaklama"),
    ("XYIHZ", "Yiyecek ve İçecek Hizmetleri"), ("XTRZM", "Turizm"),
    ("XPTIC", "Perakende Ticaret"), ("XTTIC", "Toptan Ticaret"), ("XTCRT", "Ticaret"),
    ("XGIDA", "Gıda ve İçecek"), ("XTEKS", "Tekstil ve Deri"), ("XKMYA", "Kimya, Petrol ve Plastik"),
    ("XTAST", "Taş ve Toprak"), ("XMANA", "Metal Ana Sanayi"), ("XMESY", "Metal Eşya ve Makine"),
    ("XMADN", "Madencilik"), ("XKAGT", "Orman, Kâğıt ve Basım"), ("XINSA", "İnşaat"), ("XSPOR", "Spor"),
    ("XUSIN", "Sanayi"), ("XUHIZ", "Hizmetler"), ("XUMAL", "Mali"), ("XUTEK", "Teknoloji"),
)


def iso(stamp):
    return stamp.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def checked_symbols(index):
    raw = bp.Index(index).component_symbols
    if any(not isinstance(item, str) or not SYMBOL.fullmatch(item) for item in raw):
        return []
    return sorted(set(raw))


def constituent_names(index):
    return {row["symbol"]: row["name"].strip() for row in bp.Index(index).components
             if isinstance(row, dict) and isinstance(row.get("symbol"), str) and SYMBOL.fullmatch(row["symbol"])
             and isinstance(row.get("name"), str) and row["name"].strip()}


def catalog(*, monitor=False):
    bist100 = constituent_names("XU100")
    if len(bist100) != 100:
        return {"status": "SOURCE_UNAVAILABLE"}
    if monitor:
        names = constituent_names("XUTUM")
        if len(names) <= len(bist100) or not bist100.keys() <= names.keys():
            return {"status": "SOURCE_UNAVAILABLE"}
        groups = {symbol: [] for symbol in names}
        sectors = {}
        for index, label in SECTOR_INDICES:
            for symbol in checked_symbols(index):
                if symbol in groups:
                    groups[symbol].append(index)
                    sectors.setdefault(symbol, label)
        indices = {}
        for code, size in (("XU030", 30), ("XU050", 50)):
            try:
                members = set(checked_symbols(code))
            except Exception:
                continue
            if len(members) == size and members <= names.keys():
                indices[code] = sorted(members)
        return {"status": "READY", "indexMembers": indices, "members": sorted(names), "names": names, "bist100": sorted(bist100),
                "sectorIndexes": groups, "sectors": sectors}
    return {"status": "READY", "members": sorted(bist100), "names": bist100,
            "banks": checked_symbols("XBANK"), "insurers": checked_symbols("XSGRT"),
            "all": checked_symbols("XUTUM"), "bist30": checked_symbols("XU030")}


def finite(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (ValueError, TypeError, OverflowError):
        return None
    return number if math.isfinite(number) else None


def completed_start(stamp, frame, cutoff):
    if not isinstance(stamp, datetime) or stamp.tzinfo is None:
        return None
    local = stamp.astimezone(IST)
    if local.weekday() > 4:
        return None
    if frame in ("1d", "1w"):
        start = local.date()
        if frame == "1w":
            start -= timedelta(days=local.weekday())
        last_day = start + timedelta(days=4) if frame == "1w" else start
        return start.isoformat() if datetime.combine(last_day, SESSION_CLOSE, IST) <= cutoff else None
    # Allow for the shorter final auction bar at the end of the equity session.
    end = min(local + timedelta(minutes=FRAMES[frame]), local.replace(hour=18, minute=15, second=0, microsecond=0))
    return iso(local) if local < end <= cutoff else None


def history(symbol, frame, cutoff, limit, *, index=False, daily_through=None, since=None):
    # The package publishes BIST data on an approximately 15-minute delay.
    interval = "1wk" if frame == "1w" else frame
    period = HISTORY_PERIODS[frame] if limit > 1 or daily_through is not None else ("1mo" if frame == "1w" else "5d")
    try:
        instrument = bp.Index(symbol) if index else bp.Ticker(symbol)
        if since is not None:
            data = instrument.history(start=since, interval=interval)
        else:
            data = instrument.history(period=period, interval=interval)
    except Exception as err:
        message = str(err).lower()
        if "429" in message or "too many requests" in message:
            return "RATE_LIMITED", []
        if any(code in message for code in ("401", "403", "forbidden", "permission denied", "not entitled")):
            return "ACCESS_DENIED", []
        if any(term in message for term in ("symbol_error", "invalid_symbol", "unknown_symbol", "no data received")):
            return "NO_DATA", []
        return "SOURCE_UNAVAILABLE", []
    columns = ["Open", "High", "Low", "Close", "Volume"]
    if data.empty:
        return "NO_DATA", []
    if not all(col in data for col in columns):
        return "SCHEMA_ERROR", []
    result = []
    # A daily series has one observation per Istanbul session, including when
    # duplicate rows arrive with different intraday timestamps.
    keys = data.index
    if frame == "1d":
        if getattr(keys, "tz", None) is None:
            return "SCHEMA_ERROR", []
        keys = keys.tz_convert(IST).normalize()
    duplicates = keys.duplicated(keep=False)
    if index and duplicates.any():
        return "SCHEMA_ERROR", []
    distinct = data.loc[~duplicates, columns].sort_index(ascending=False)
    for stamp, o, h, l, c, v in distinct.itertuples(name=None):
        if not isinstance(stamp, datetime) or stamp.tzinfo is None:
            continue
        if daily_through is None:
            start = completed_start(stamp, frame, cutoff)
        else:
            day = stamp.astimezone(IST).date()
            start = day.isoformat() if day.weekday() < 5 and day <= daily_through else None
        if not start:
            continue
        o, h, l, c = map(finite, (o, h, l, c))
        if None in (o, h, l, c) or l <= 0 or l > min(o, c) or h < max(o, c):
            if index:
                return "SCHEMA_ERROR", []
            continue
        volume = finite(v)
        volume = int(volume) if volume is not None and 0 <= volume <= 2**53 - 1 and volume.is_integer() else None
        result.append({"symbol": symbol, "start": start, "open": o, "high": h, "low": l, "close": c, "volume": volume})
        if len(result) >= limit:
            break
    return ("READY" if result else "NO_DATA"), result


def scan_histories(symbols, frame, cutoff, limit, *, daily_through=None, since_by_symbol=None):
    series = {}
    checked = 0
    failures = []
    deadline = time.monotonic() + 200
    with ThreadPoolExecutor(max_workers=2) as pool:
        for offset in range(0, len(symbols), 2):
            if time.monotonic() >= deadline:
                failures.append("SOURCE_UNAVAILABLE")
                break
            batch = symbols[offset:offset + 2]
            if since_by_symbol is None:
                results = pool.map(lambda s: history(s, frame, cutoff, limit, daily_through=daily_through), batch)
            else:
                results = pool.map(lambda s: history(s, frame, cutoff, limit, index=s == "XU100",
                                                     since=since_by_symbol[s]), batch)
            for symbol, (status, bars) in zip(batch, results):
                checked += 1
                if status == "READY":
                    series[symbol] = bars
                else:
                    failures.append(status)
            if "ACCESS_DENIED" in failures or "RATE_LIMITED" in failures:
                break
            if checked >= 6 and all(f == "SOURCE_UNAVAILABLE" for f in failures) and len(failures) == checked:
                break
    status = next((s for s in ("RATE_LIMITED", "ACCESS_DENIED") if s in failures), None)
    if not status:
        status = "READY" if series else next((f for f in failures if f != "NO_DATA"), "NO_DATA")
    return status, checked, series


def scan(symbols, frame, cutoff):
    status, checked, series = scan_histories(symbols, frame, cutoff, 1)
    return {"status": status, "checked": checked, "rows": [bars[0] for bars in series.values()]}


def session_windows(index_bars, cutoff):
    sessions = sorted(bar["start"] for bar in index_bars)
    daily = [[session] for session in sessions[-(LOOKBACK + 1):]]

    def monday(session):
        day = date.fromisoformat(session)
        return day - timedelta(days=day.weekday())

    weeks = []
    for start, group in groupby(sessions, monday):
        end = datetime.combine(start + timedelta(days=4), SESSION_CLOSE, IST)
        if end <= cutoff:
            weeks.append(list(group))
    # The history request can begin midweek. Only later weeks have an observed
    # session before their Monday boundary to establish full source coverage.
    return {"daily": daily, "weekly": weeks[1:][-(LOOKBACK + 1):]}


def opportunity_metric(symbol, by_day, windows):
    if len(windows) != LOOKBACK + 1:
        return None
    expected = {session for group in windows for session in group}
    first, last = windows[0][0], windows[-1][-1]
    actual = {day for day in by_day if first <= day <= last}
    if actual != expected:
        return None
    # The package maps absent volume to zero. Such a zero cannot
    # establish a comparable daily or weekly volume observation.
    if any(by_day[day]["volume"] is None or by_day[day]["volume"] <= 0 for day in expected):
        return None
    prior = [by_day[day] for group in windows[:-1] for day in group]
    volume = sum(by_day[day]["volume"] for day in windows[-1])
    average_volume = sum(bar["volume"] for bar in prior) / LOOKBACK
    return {"symbol": symbol, "close": by_day[last]["close"],
            "previousClose": by_day[windows[-2][-1]]["close"],
            "priorHigh": max(bar["high"] for bar in prior),
            "volumeRatio": volume / average_volume}


def archive_history(symbol, since, adjust):
    """Gecmise donuk gunluk seri. history()'den ayri bir fonksiyon, cunku farkli bir is yapiyor:
    o canli taramanin tamamlanmis mumlarini verir, bu ise arsiv icin ham gecmisi ceker.

    adjust=False ham (duzeltmemis) fiyat dondurur; borsapy bunu Is Yatirim bolunme verisiyle geri
    alir. adjust=True bolunmeye gore duzeltilmis seridir ve borsapy'nin VARSAYILANIDIR -- bu yuzden
    bugune kadar hep o alinmis.
    """
    try:
        data = bp.Ticker(symbol).history(start=since, interval="1d", adjust=adjust)
    except Exception as err:
        message = str(err).lower()
        if "429" in message or "too many requests" in message:
            return "RATE_LIMITED", []
        if any(code in message for code in ("401", "403", "forbidden", "permission denied", "not entitled")):
            return "ACCESS_DENIED", []
        if any(term in message for term in ("symbol_error", "invalid_symbol", "unknown_symbol", "no data received")):
            return "NO_DATA", []
        return "SOURCE_UNAVAILABLE", []
    columns = ["Open", "High", "Low", "Close", "Volume"]
    if data.empty:
        return "NO_DATA", []
    if not all(col in data for col in columns):
        return "SCHEMA_ERROR", []
    keys = data.index
    if getattr(keys, "tz", None) is not None:
        keys = keys.tz_convert(IST)
    rows = []
    for stamp, o, h, l, c, v in data[columns].itertuples(name=None):
        day = stamp.date() if hasattr(stamp, "date") else None
        if day is None:
            continue
        o, h, l, c = map(finite, (o, h, l, c))
        if None in (o, h, l, c) or l <= 0 or l > min(o, c) or h < max(o, c):
            continue
        volume = finite(v)
        volume = int(volume) if volume is not None and 0 <= volume <= 2**53 - 1 and volume.is_integer() else 0
        rows.append({"symbol": symbol, "day": day.isoformat(), "open": o, "high": h, "low": l, "close": c, "volume": volume})
    return ("READY" if rows else "NO_DATA"), rows


def archive_actions(symbol, since):
    """Sermaye islemleri: bolunme ve nakit temettu. actions=True bu iki sutunu ekler.
    BONUS (bedelsiz) ve RIGHTS (ruchan) bu kaynakta YOKTUR; kapsam bu yuzden kismidir."""
    try:
        data = bp.Ticker(symbol).history(start=since, interval="1d", actions=True)
    except Exception as err:
        message = str(err).lower()
        if "429" in message or "too many requests" in message:
            return "RATE_LIMITED", []
        return "SOURCE_UNAVAILABLE", []
    if data.empty:
        return "NO_DATA", []
    out = []
    keys = data.index
    if getattr(keys, "tz", None) is not None:
        keys = keys.tz_convert(IST)
    for stamp, row in zip(keys, data.to_dict("records")):
        day = stamp.date() if hasattr(stamp, "date") else None
        if day is None:
            continue
        split = finite(row.get("Stock Splits"))
        dividend = finite(row.get("Dividends"))
        if split is not None and split > 0:
            out.append({"symbol": symbol, "effectiveDay": day.isoformat(), "kind": "SPLIT", "amount": split})
        if dividend is not None and dividend > 0:
            out.append({"symbol": symbol, "effectiveDay": day.isoformat(), "kind": "CASH_DIVIDEND", "amount": dividend})
    return ("READY" if out else "NO_DATA"), out


def opportunities(symbols, cutoff):
    # One reference daily history and one split-adjusted daily history per
    # stock suffice for both scales. No stock supplies the exchange calendar.
    status, benchmark = history("XU100", "1d", cutoff, LIMIT, index=True)
    windows = session_windows(benchmark, cutoff)
    periods = {frame: {"date": groups[-1][-1] if groups else None, "metrics": []}
               for frame, groups in windows.items()}
    checked = 0
    if status == "READY" and any(len(groups) == LOOKBACK + 1 for groups in windows.values()):
        status, checked, series = scan_histories(symbols, "1d", cutoff, LIMIT)
        for symbol, bars in series.items():
            by_day = {bar["start"]: bar for bar in bars}
            for frame, groups in windows.items():
                metric = opportunity_metric(symbol, by_day, groups)
                if metric:
                    periods[frame]["metrics"].append(metric)
    if status == "READY" and not any(period["metrics"] for period in periods.values()):
        status = "NO_DATA"
    return {"status": status, "checked": checked, "periods": periods}


def completed_quarters(day, start_month=1):
    fiscal_year = day.year - (day.month < start_month)
    fiscal_quarter = ((day.month - start_month) % 12) // 3
    end = fiscal_year * 4 + fiscal_quarter - 1
    return [(i // 4, (i % 4 + 1) * 3) for i in range(end, end - 4, -1)]


def monitor_periods(day, start_month=1):
    """Latest two completed quarters and the same quarters one year earlier.

    Income statement values are cumulative within the fiscal year, so column 0
    is compared with column 2 and column 1 with column 3 for year-on-year growth.
    """
    recent = completed_quarters(day, start_month)[:2]
    return recent + [(year - 1, months) for year, months in recent]


MONITOR_COMPARISONS = {0: 2, 1: 3}


def period_end(year, months, start_month=1):
    years, month = divmod(start_month + months - 2, 12)
    year += years
    month += 1
    return date(year, month, monthrange(year, month)[1])


def tables_from(items, periods, start_month=1):
    tables = {}
    for name, prefixes in IsYatirimProvider.ITEM_CODE_PREFIXES.items():
        rows = []
        for item in items:
            if not isinstance(item, dict) or not str(item.get("itemCode", "")).startswith(prefixes):
                continue
            label = item.get("itemDescTr") or item.get("itemDescEng")
            values = [finite(item.get("value" + str(i))) for i in range(1, len(periods) + 1)]
            if isinstance(label, str) and label.strip() and any(v is not None for v in values):
                rows.append({"label": label.strip(), "values": values})
        if rows:
            used = [i for i in range(len(periods)) if any(row["values"][i] is not None for row in rows)]
            tables[TABLE_NAMES[name]] = {
                "periods": [period_end(*periods[i], start_month).strftime("%Y/%m") for i in used],
                "rows": [{"label": row["label"], "values": [row["values"][i] for i in used]} for row in rows],
            }
    return tables


def statement_items(client, symbol, group, periods):
    # The 0.11.0 high-level helper starts at June until December. Ask the same
    # İş Yatırım service about the last four completed periods in one response.
    params = {"companyCode": symbol, "exchange": "TRY", "financialGroup": group}
    for i, (year, month) in enumerate(periods, 1):
        params["year" + str(i)] = year
        params["period" + str(i)] = month
    url = IsYatirimProvider.BASE_URL + "/Data.aspx/MaliTablo"
    response = client.get(url, params=params)
    if response.status_code == 429:
        return "RATE_LIMITED", []
    if response.status_code in (401, 403):
        return "ACCESS_DENIED", []
    response.raise_for_status()
    content = response.json()
    items = content.get("value") if isinstance(content, dict) else None
    return ("READY", items) if isinstance(items, list) else ("SCHEMA_ERROR", [])


def statements(symbol, preferred_group, now):
    start_month = FISCAL_START_MONTHS.get(symbol, 1)
    periods = completed_quarters(now.date(), start_month)
    groups = [preferred_group, "XI_29" if preferred_group == "UFRS" else "UFRS"]
    with httpx.Client(timeout=12) as client:
        for group in groups:
            status, items = statement_items(client, symbol, group, periods)
            if status != "READY":
                return {"status": status}
            tables = tables_from(items, periods, start_month)
            if tables:
                return {"status": "READY", "group": group, "tables": tables}
    return {"status": "NO_DATA"}


def normalized_label(item):
    label = str(item.get("itemDescTr", "")).lower().replace("ı", "i")
    return " ".join(unicodedata.normalize("NFKD", label).encode("ascii", "ignore").decode("ascii").split())


def fundamental_summary(items, periods, group, observed_at, start_month=1, comparisons=None):
    finance = group == "UFRS"
    required = {"1Z": r"^aktif toplami$", "2O": r"(?:^|\. )(?:oz\s*kaynak(?:lar)?|oz\s*sermaye)(?: toplami)?$",
                "3Z": r"(?:net donem kari/zarari|donem net kari veya zarari)"} if finance else {
        "1BL": r"^toplam varliklar$", "2N": r"^oz\s*kaynak(?:lar)?(?: toplami)?$", "3L": r"^donem kari \(zarari\)$"}
    additional = {} if finance else {
        "1A": r"^donen varliklar$", "1AA": r"^nakit ve nakit benzerleri$",
        "2A": r"^kisa vadeli yukumlulukler$", "2AA": r"^finansal borclar$", "2BA": r"^finansal borclar$",
        "3C": r"^(?:satis gelirleri|hasilat)$", "3CAC": r"^faiz, ucret, prim, komisyon ve diger gelirler$",
        "4C": r"^isletme faaliyetlerinden kaynaklanan net nakit",
    }
    codes = {**required, **additional}
    required_codes = list(required)
    rows = {}
    duplicate_codes = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        code = item.get("itemCode")
        if isinstance(code, str) and code in codes and re.search(codes[code], normalized_label(item)):
            if code in rows:
                duplicate_codes.add(code)
            rows[code] = item
    for code in duplicate_codes:
        del rows[code]
    if not required.keys() <= rows.keys():
        return None
    for column, (year, months) in enumerate(periods, 1):
        values = {code: finite(row.get(f"value{column}")) for code, row in rows.items()}
        assets, equity, profit = (values[code] for code in required)
        # Do not mix balance-sheet data with an older income statement.
        # A missing cash flow in an otherwise available period stays missing.
        latest = any(value is not None for value in values.values())
        if not latest:
            continue
        if assets is None or assets <= 0 or profit is None or equity is None:
            return None
        annualized = profit * (12 / months)
        snapshot = {"periodEnd": period_end(year, months, start_month).isoformat(), "observedAt": observed_at,
                    "finance": finance, "profit": profit, "equity": equity,
                    "roe": finite(100 * annualized / equity) if equity > 0 else None,
                    "roa": finite(100 * annualized / assets), "equityRatio": finite(100 * equity / assets),
                    "operatingCash": values.get("4C")}
        # Missing provider fields and unusable supplied values have different coverage implications.
        invalid_metrics = []
        if not finance:
            dependencies = {"operatingCash": ("4C",), "cashConversion": ("4C",),
                            "currentRatio": ("1A", "2A"), "netDebtToEquity": ("1AA", "2AA", "2BA"),
                            "netProfitMargin": ("3C", "3CAC")}
            def invalid(code):
                raw = rows.get(code, {}).get(f"value{column}")
                return code in duplicate_codes or (raw not in (None, "") and values.get(code) is None)
            invalid_metrics.extend(metric for metric, inputs in dependencies.items() if any(invalid(code) for code in inputs))
            current_assets, current_liabilities = values.get("1A"), values.get("2A")
            cash, short_debt, long_debt = (values.get(code) for code in ("1AA", "2AA", "2BA"))
            sales, financial_income = values.get("3C"), values.get("3CAC")
            snapshot["currentRatio"] = finite(current_assets / current_liabilities) if (
                current_assets is not None and current_assets >= 0
                and current_liabilities is not None and current_liabilities > 0
            ) else None
            snapshot["netDebtToEquity"] = finite(100 * (short_debt + long_debt - cash) / equity) if (
                equity > 0 and all(value is not None and value >= 0 for value in (cash, short_debt, long_debt))
            ) else None
            revenue = (sales + financial_income) if sales is not None and financial_income is not None else None
            snapshot["netProfitMargin"] = finite(100 * profit / revenue) if revenue is not None and revenue > 0 else None
            if current_liabilities is not None and current_liabilities <= 0:
                invalid_metrics.append("currentRatio")
            if revenue is not None and revenue <= 0:
                invalid_metrics.append("netProfitMargin")
        if invalid_metrics:
            snapshot["invalidMetrics"] = sorted(set(invalid_metrics))
        partner = (comparisons or {}).get(column - 1)
        if partner is not None and partner < len(periods):
            previous = {code: finite(row.get(f"value{partner + 1}")) for code, row in rows.items()}
            prior_profit = previous.get(required_codes[2])
            snapshot["priorProfit"] = prior_profit
            snapshot["profitGrowth"] = finite(100 * (profit - prior_profit) / abs(prior_profit)) if (
                prior_profit is not None and prior_profit != 0) else None
            if not finance:
                prior_sales, prior_income = previous.get("3C"), previous.get("3CAC")
                prior_revenue = (prior_sales + prior_income) if prior_sales is not None and prior_income is not None else None
                snapshot["revenueGrowth"] = finite(100 * (revenue / prior_revenue - 1)) if (
                    revenue is not None and prior_revenue is not None and prior_revenue > 0) else None
        return snapshot
    return None


def monitor_financials(symbols, regulated, now):
    snapshots = {}
    failures = 0
    deadline = time.monotonic() + 200
    with httpx.Client(timeout=10) as client:
        for symbol in symbols:
            if time.monotonic() >= deadline or failures == 6:
                break
            start_month = FISCAL_START_MONTHS.get(symbol, 1)
            periods = monitor_periods(now.date(), start_month)
            groups = ("UFRS",) if symbol in regulated else ("XI_29", "UFRS")
            try:
                for group in groups:
                    status, items = statement_items(client, symbol, group, periods)
                    if status in ("RATE_LIMITED", "ACCESS_DENIED"):
                        return {"status": status, "snapshots": snapshots}
                    if status != "READY":
                        break
                    snapshot = fundamental_summary(items, periods, group, iso(datetime.now(UTC)), start_month,
                                                   MONITOR_COMPARISONS)
                    if snapshot is not None:
                        snapshots[symbol] = snapshot
                        break
                failures = 0
            except (httpx.HTTPError, ValueError):
                failures += 1
    return {"status": "READY" if snapshots or not failures else "SOURCE_UNAVAILABLE", "snapshots": snapshots}


def monitor_quotes(symbols, now):
    received = {}
    try:
        with bp.TradingViewStream() as stream:
            for symbol in symbols:
                stream.subscribe(symbol)
            deadline = time.monotonic() + 9
            while time.monotonic() < deadline and len(received) < len(symbols):
                for symbol in symbols:
                    if symbol in received:
                        continue
                    quote = stream.get_quote(symbol)
                    if not quote or quote.get("currency") != "TRY" or quote.get("exchange") != "BIST":
                        continue
                    price, stamp, previous, volume = (finite(quote.get(key)) for key in ("last", "timestamp", "prev_close", "volume"))
                    if price is None or price <= 0 or stamp is None or not 0 < stamp <= now.timestamp() + 30:
                        continue
                    row = {"symbol": symbol, "price": price, "priceAt": iso(datetime.fromtimestamp(stamp, UTC)),
                           "previousClose": previous if previous is not None and previous > 0 else None,
                           "volume": int(volume) if volume is not None and 0 <= volume <= 2**53 - 1 and volume.is_integer() else None}
                    # Optional fields: valuation and the source's own 52-week range.
                    for key, name in (("market_cap", "marketCap"), ("pe_ratio", "pe"), ("high", "dayHigh"),
                                      ("high_52_week", "high52"), ("low_52_week", "low52")):
                        value = finite(quote.get(key))
                        if value is not None and value > 0:
                            row[name] = value
                    received[symbol] = row
                if len(received) < len(symbols):
                    time.sleep(0.2)
    except Exception as err:
        message = str(err).lower()
        status = "RATE_LIMITED" if "429" in message or "too many requests" in message else (
            "ACCESS_DENIED" if any(term in message for term in ("401", "403", "forbidden")) else "SOURCE_UNAVAILABLE")
        return {"status": status}
    return {"status": "READY" if received else "SOURCE_UNAVAILABLE", "quotes": list(received.values())}


def validated_symbols(members, minimum=1):
    if (not isinstance(members, list) or not minimum <= len(members) <= 100 or
            not all(isinstance(s, str) and SYMBOL.fullmatch(s) for s in members) or len(set(members)) != len(members)):
        raise ValueError("Invalid index")
    return members


def read(request):
    view = request["view"]
    now = datetime.now(IST)
    cutoff = now - timedelta(minutes=15)
    if view in ("catalog", "monitor-catalog"):
        result = catalog(monitor=view == "monitor-catalog")
    elif view == "archive-intraday":
        requests = request["requests"]
        if not isinstance(requests, list) or not 1 <= len(requests) <= 12:
            raise ValueError("Invalid intraday batch")
        minimum = now.date() - timedelta(days=30)
        since_by_symbol = {}
        for row in requests:
            if not isinstance(row, dict):
                raise ValueError("Invalid intraday request")
            symbol = row.get("symbol")
            if not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol) or symbol in since_by_symbol:
                raise ValueError("Invalid symbol")
            since = date.fromisoformat(row["since"]) if row.get("since") is not None else None
            if since is not None and since > now.date():
                raise ValueError("Invalid history range")
            since_by_symbol[symbol] = max(since, minimum).isoformat() if since is not None else None
        status, _, series = scan_histories(list(since_by_symbol), "15m", cutoff, 1100, since_by_symbol=since_by_symbol)
        result = {"status": status, "series": series}
    elif view == "monitor-fx":
        through = date.fromisoformat(request["through"])
        limit = request["limit"]
        if (datetime.combine(through, SESSION_CLOSE, IST) > now
                or type(limit) is not int or not 1 <= limit <= LIMIT):
            raise ValueError("Invalid FX history range")
        fx = bp.FX("USD").history(period="3mo", interval="1d")
        closes = []
        seen = set()
        for stamp, value in fx["Close"].sort_index().items():
            if not isinstance(stamp, datetime):
                continue
            day = stamp.astimezone(IST).date() if stamp.tzinfo else stamp.date()
            close = finite(value)
            if day > through or day.weekday() > 4 or close is None or close <= 0:
                continue
            if day in seen:
                raise ValueError("Duplicate FX close date")
            seen.add(day)
            closes.append({"date": day.isoformat(), "close": close})
        result = {"status": "READY" if closes else "NO_DATA", "fxCloses": closes[-limit:]}
    elif view == "monitor-index":
        through = date.fromisoformat(request["through"])
        limit = request["limit"]
        if through > now.date() or type(limit) is not int or not 1 <= limit <= LIMIT:
            raise ValueError("Invalid history range")
        status, rows = history("XU100", "1d", cutoff, limit, index=True, daily_through=through)
        result = {"status": status, "rows": rows}
    elif view in ("monitor-daily", "monitor-financials", "monitor-quotes"):
        symbols = validated_symbols(request["symbols"])
        if view == "monitor-quotes":
            result = monitor_quotes(symbols, now)
        elif view == "monitor-financials":
            regulated = set(validated_symbols(request["regulated"], minimum=0))
            if not regulated.issubset(symbols):
                raise ValueError("Invalid financial group")
            result = monitor_financials(symbols, regulated, now)
        else:
            through = date.fromisoformat(request["through"])
            limit = request["limit"]
            if through > now.date() or type(limit) is not int or not 1 <= limit <= LIMIT:
                raise ValueError("Invalid history range")
            status, _, series = scan_histories(symbols, "1d", cutoff, limit, daily_through=through)
            result = {"status": status, "series": series}
    elif view == "archive-history":
        symbol = validated_symbols([request["symbol"]])[0]
        adjust = bool(request.get("adjust", False))
        status, rows = archive_history(symbol, request["since"], adjust)
        result = {"status": status, "bars": rows, "adjustment": "split" if adjust else "raw"}
    elif view == "archive-actions":
        symbol = validated_symbols([request["symbol"]])[0]
        status, actions = archive_actions(symbol, request["since"])
        result = {"status": status, "actions": actions,
                  "coveredKinds": ["SPLIT", "CASH_DIVIDEND"], "missingKinds": ["BONUS", "RIGHTS"]}
    elif view in ("scan", "opportunities"):
        members = validated_symbols(request["symbols"], minimum=100)
        if view == "opportunities":
            result = opportunities(members, cutoff)
            result["sampledAt"] = iso(now)
        elif request["frame"] in FRAMES:
            result = scan(members, request["frame"], cutoff)
        else:
            raise ValueError("Invalid timeframe")
    else:
        symbol = request["symbol"]
        if not isinstance(symbol, str) or not SYMBOL.fullmatch(symbol):
            raise ValueError("Invalid symbol")
        if view == "history" and request["frame"] in FRAMES:
            status, rows = history(symbol, request["frame"], cutoff, LIMIT)
            result = {"status": status, "rows": rows}
        elif view == "financials" and request["group"] in ("XI_29", "UFRS"):
            result = statements(symbol, request["group"], now)
        else:
            raise ValueError("Unknown request")
    return {**result, "fetchedAt": iso(datetime.now(UTC))}


if __name__ == "__main__":
    try:
        output = read(json.load(sys.stdin))
    except (httpx.HTTPError, OSError):
        output = {"status": "SOURCE_UNAVAILABLE"}
    except (KeyError, TypeError, ValueError):
        output = {"status": "SCHEMA_ERROR"}
    print(json.dumps(output, allow_nan=False, ensure_ascii=True, separators=(",", ":")))
