"""Common closed-candle normalization and indicator arithmetic for Python strategies."""

import numpy as np
import pandas as pd


PRICES = ["open", "high", "low", "close"]


def _smooth(values: pd.Series, period: int, weight: float) -> pd.Series:
    """Seed with the first complete SMA, then apply the supplied EMA weight."""
    out = np.full(len(values), np.nan)
    level = np.nan
    for i, (value, seed) in enumerate(zip(values, values.rolling(period).mean())):
        if not np.isfinite(value):
            level = np.nan
        else:
            level = seed if np.isnan(level) else level + (value - level) * weight
        out[i] = level
    return pd.Series(out, index=values.index)


def _ema(values: pd.Series, period: int) -> pd.Series:
    return _smooth(values, period, 2 / (period + 1))


def _rma(values: pd.Series, period: int) -> pd.Series:
    return _smooth(values, period, 1 / period)


def _ratio(num: pd.Series, den: pd.Series, zero: float = np.nan) -> pd.Series:
    return num.div(den.where(den.ne(0))).mask(den.eq(0) & num.notna(), zero)


def _closed_bars(frame: pd.DataFrame, cutoff: pd.Timestamp, interval: str | None) -> pd.DataFrame:
    """Normalize one instrument, rejecting conflicting timestamps and invalid OHLC."""
    missing = set(["timestamp", *PRICES]).difference(frame.columns)
    if missing and not frame.empty:
        raise ValueError(f"Missing OHLC columns: {', '.join(sorted(missing))}")
    if missing:
        frame = frame.reindex(columns=[*frame.columns, *sorted(missing)])
    columns = ["timestamp", *PRICES, *(name for name in ("volume", "end") if name in frame)]
    bars = frame[columns].copy()
    bars["timestamp"] = pd.to_datetime(bars["timestamp"].astype("string"), format="mixed", errors="coerce", utc=True).dt.as_unit("ns")
    if "end" in bars:
        bars["bar_close_time"] = pd.to_datetime(bars.pop("end").astype("string"), format="mixed", errors="coerce", utc=True).dt.as_unit("ns")
    else:
        bars["bar_close_time"] = bars["timestamp"] + pd.Timedelta(interval or 0)
    bars[PRICES] = bars[PRICES].apply(pd.to_numeric, errors="coerce").astype(float)
    volume = pd.to_numeric(bars.get("volume", pd.Series(np.nan, index=bars.index)), errors="coerce").astype(float)
    bars["volume"] = volume.where(np.isfinite(volume) & volume.ge(0))
    bars = bars.drop_duplicates().drop_duplicates("timestamp", keep=False)
    valid = (bars["timestamp"].notna() & bars["bar_close_time"].ge(bars["timestamp"])
             & bars["bar_close_time"].le(cutoff) & np.isfinite(bars[PRICES]).all(axis=1)
             & bars["low"].gt(0) & bars["low"].le(bars[["open", "close"]].min(axis=1))
             & bars["high"].ge(bars[["open", "close"]].max(axis=1)))
    bars = bars.loc[valid].sort_values("timestamp").reset_index(drop=True)
    if not bars["bar_close_time"].is_monotonic_increasing or bars["bar_close_time"].duplicated().any():
        raise ValueError("Bar close times must be unique and follow timestamp order")
    return bars


def _true_range(bars: pd.DataFrame) -> pd.Series:
    previous = bars["close"].shift()
    high, low = bars["high"], bars["low"]
    return pd.concat([high - low, (high - previous).abs(), (low - previous).abs()], axis=1).max(axis=1)


def _rsi(close: pd.Series, period: int) -> pd.Series:
    delta = close.diff()
    gain = _rma(delta.clip(lower=0), period)
    loss = _rma(-delta.clip(upper=0), period)
    return (100 * _ratio(gain, gain + loss, 0.5)).clip(0, 100)


def _adx(bars: pd.DataFrame, tr: pd.Series, period: int) -> pd.Series:
    up, down = bars["high"].diff(), -bars["low"].diff()
    plus = _rma(up.where((up > down) & (up > 0), 0.0).where(up.notna()), period)
    minus = _rma(down.where((down > up) & (down > 0), 0.0).where(down.notna()), period)
    smooth_tr = _rma(tr.where(up.notna()), period)
    plus_di, minus_di = 100 * _ratio(plus, smooth_tr, 0), 100 * _ratio(minus, smooth_tr, 0)
    return _rma(100 * _ratio((plus_di - minus_di).abs(), plus_di + minus_di, 0), period)

