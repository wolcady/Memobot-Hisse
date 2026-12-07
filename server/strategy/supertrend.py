"""Supertrend signal scoring for closed, single-instrument OHLCV series."""

import json
import sys
from dataclasses import dataclass
from numbers import Integral, Real
from typing import Literal

import numpy as np
import pandas as pd


OHLCV = ("open", "high", "low", "close", "volume")
SCORE_COLUMNS = (
    "breakout_score", "adx_score", "rsi_score", "rvol_score", "structure_score",
)
SUMMARY_INDICATORS = ("st_trend", "st_line", "st_flat_bars", "adx", "rsi", "rvol", "ema_200", "htf_st_trend", "atr")
DECISION_COLUMNS = (
    "signal", *SCORE_COLUMNS, "raw_score", "penalty", "veto_reason",
    "final_score", "grade", "action", "risk_multiplier",
    "stop_loss_price", "stop_distance_atr",
)
TimestampLike = str | pd.Timestamp


@dataclass(frozen=True)
class StrategyConfig:
    """Indicator lengths, veto thresholds and bar timestamp conventions.

    Project intraday candle starts map to timestamp. An optional end column
    supplies the actual close time for session-dependent or shortened bars.
    Naive time values are treated as UTC. HTF defaults to hourly bars.
    """

    atr_period: int = 10
    supertrend_multiplier: float = 3.0
    adx_period: int = 14
    rsi_period: int = 14
    rvol_period: int = 20
    ema_period: int = 200
    div_lookback: int = 14
    divergence_penalty: int = 25
    wide_stop_atr_multiple: float = 2.5
    choppy_adx_threshold: float = 18.0
    choppy_lookback: int = 20
    choppy_flip_threshold: int = 3
    ltf_interval: str = "15min"
    htf_interval: str = "1h"
    ltf_timestamp: Literal["start", "end"] = "start"
    htf_timestamp: Literal["start", "end"] = "start"

    def __post_init__(self) -> None:
        """Reject values that make indicator or bar timing rules undefined."""
        integer_limits = {
            "atr_period": (5, 50), "adx_period": (1, None),
            "rsi_period": (1, None), "rvol_period": (1, None),
            "ema_period": (1, None), "div_lookback": (1, None),
            "divergence_penalty": (0, 100), "choppy_lookback": (1, None),
            "choppy_flip_threshold": (1, self.choppy_lookback),
        }
        for name, (minimum, maximum) in integer_limits.items():
            value = getattr(self, name)
            if (isinstance(value, bool) or not isinstance(value, Integral)
                    or value < minimum or (maximum is not None and value > maximum)):
                raise ValueError(f"Invalid {name}: {value!r}")
        for name in ("supertrend_multiplier", "wide_stop_atr_multiple", "choppy_adx_threshold"):
            value = getattr(self, name)
            if (isinstance(value, bool) or not isinstance(value, Real)
                    or not np.isfinite(value) or value <= 0
                    or (name == "choppy_adx_threshold" and value > 100)):
                raise ValueError(f"Invalid {name}: {value!r}")
        for name in ("ltf_interval", "htf_interval"):
            value = getattr(self, name)
            try:
                interval = pd.Timedelta(value) if isinstance(value, str) else pd.NaT
            except (ValueError, OverflowError) as error:
                raise ValueError(f"Invalid {name}: {value!r}") from error
            if pd.isna(interval) or interval <= pd.Timedelta(0):
                raise ValueError(f"Invalid {name}: {value!r}")
        for name in ("ltf_timestamp", "htf_timestamp"):
            if getattr(self, name) not in ("start", "end"):
                raise ValueError(f"{name} must be 'start' or 'end'")


def _wilder(values: pd.Series, period: int) -> pd.Series:
    """Seed with the first full SMA, then update with Wilder's recurrence."""
    result = np.full(len(values), np.nan)
    previous = np.nan
    for position, (value, seed) in enumerate(zip(values, values.rolling(period).mean())):
        if not np.isfinite(value):
            previous = np.nan
        elif np.isnan(previous):
            previous = seed
        else:
            previous += (value - previous) / period
        result[position] = previous
    return pd.Series(result, index=values.index)


def _true_range(bars: pd.DataFrame) -> pd.Series:
    """Measure each range against the preceding close when available."""
    previous = bars["close"].shift()
    return pd.concat([
        bars["high"] - bars["low"],
        (bars["high"] - previous).abs(),
        (bars["low"] - previous).abs(),
    ], axis=1).max(axis=1)


def _ratio(numerator: pd.Series, denominator: pd.Series, zero: float = 0.0) -> pd.Series:
    """Preserve unavailable inputs and return an explicit value for zero denominators."""
    valid_zero = denominator.eq(0) & numerator.notna()
    return numerator.div(denominator.where(denominator.ne(0))).mask(valid_zero, zero)


def _adx(bars: pd.DataFrame, true_range: pd.Series, period: int) -> pd.Series:
    """Calculate Wilder directional movement and smooth DX into ADX."""
    up = bars["high"].diff()
    down = -bars["low"].diff()
    plus_dm = up.where((up > down) & (up > 0), 0.0).where(up.notna())
    minus_dm = down.where((down > up) & (down > 0), 0.0).where(down.notna())
    smoothed_tr = _wilder(true_range.where(up.notna()), period)
    plus_di = 100 * _ratio(_wilder(plus_dm, period), smoothed_tr)
    minus_di = 100 * _ratio(_wilder(minus_dm, period), smoothed_tr)
    dx = 100 * _ratio((plus_di - minus_di).abs(), plus_di + minus_di)
    return _wilder(dx, period)


def _rsi(close: pd.Series, period: int) -> pd.Series:
    """Calculate Wilder RSI, using 50 for a flat series."""
    delta = close.diff()
    gain = _wilder(delta.clip(lower=0), period)
    loss = _wilder(-delta.clip(upper=0), period)
    return (100 * _ratio(gain, gain + loss, zero=0.5)).clip(0, 100)


def _supertrend(bars: pd.DataFrame, atr: pd.Series, multiplier: float) -> pd.DataFrame:
    """Ratchet both bands and start in the upper band without an initial signal."""
    middle = bars["low"] + (bars["high"] - bars["low"]) / 2
    close = bars["close"].to_numpy()
    basic_upper = (middle + multiplier * atr).to_numpy()
    basic_lower = (middle - multiplier * atr).to_numpy()
    trend = np.full(len(bars), np.nan)
    line = trend.copy()
    flat_bars = np.zeros(len(bars), dtype=int)
    upper = lower = np.nan
    direction = -1
    for i, (next_upper, next_lower) in enumerate(zip(basic_upper, basic_lower)):
        if not np.isfinite(next_upper) or not np.isfinite(next_lower):
            upper = lower = np.nan
            direction = -1
            continue
        if np.isnan(upper):
            upper, lower = next_upper, next_lower
        else:
            upper = min(next_upper, upper) if close[i - 1] <= upper else next_upper
            lower = max(next_lower, lower) if close[i - 1] >= lower else next_lower
            if direction == -1 and close[i] > upper:
                direction = 1
            elif direction == 1 and close[i] < lower:
                direction = -1
        trend[i] = direction
        line[i] = lower if direction == 1 else upper
        flat_bars[i] = flat_bars[i - 1] + 1 if i and line[i] == line[i - 1] else 1
    return pd.DataFrame(
        {"st_trend": trend, "st_line": line, "st_flat_bars": flat_bars},
        index=bars.index,
    )


class SupertrendScoringEngine:
    """Evaluate Supertrend flips and expose the latest evaluated closed bar."""

    def __init__(self, config: StrategyConfig | None = None) -> None:
        """Use the supplied configuration or the project intraday defaults."""
        self.config = config if config is not None else StrategyConfig()
        self._latest: dict[str, str | int | float | None] | None = None

    @staticmethod
    def _closed_bars(
        frame: pd.DataFrame, interval: str, timestamp_kind: str, as_of: pd.Timestamp,
    ) -> pd.DataFrame:
        """Sort valid closed candles, collapse identical repeats and drop conflicts."""
        required = ("timestamp", *OHLCV)
        missing = set(required).difference(frame.columns)
        if missing:
            raise ValueError(f"Missing OHLCV columns: {', '.join(sorted(missing))}")
        has_end = "end" in frame.columns
        columns = [*required, "end"] if has_end else list(required)
        bars = frame.loc[:, columns].copy()
        bars["timestamp"] = pd.to_datetime(
            bars["timestamp"].astype("string"), format="mixed", utc=True, errors="coerce",
        ).dt.as_unit("ns")
        if has_end:
            bars["bar_close_time"] = pd.to_datetime(
                bars.pop("end").astype("string"), format="mixed", utc=True, errors="coerce",
            ).dt.as_unit("ns")
        elif timestamp_kind == "start":
            bars["bar_close_time"] = bars["timestamp"] + pd.Timedelta(interval)
        else:
            bars["bar_close_time"] = bars["timestamp"]
        bars[list(OHLCV)] = bars[list(OHLCV)].apply(pd.to_numeric, errors="coerce").astype(float)
        bars = bars.drop_duplicates().drop_duplicates("timestamp", keep=False)
        valid = (
            bars["timestamp"].notna() & bars["bar_close_time"].le(as_of)
            & (bars["bar_close_time"].gt(bars["timestamp"]) if timestamp_kind == "start"
               else bars["bar_close_time"].eq(bars["timestamp"]))
            & np.isfinite(bars[list(OHLCV)]).all(axis=1)
            & bars["low"].gt(0) & bars["volume"].ge(0)
            & bars["low"].le(bars[["open", "close"]].min(axis=1))
            & bars["high"].ge(bars[["open", "close"]].max(axis=1))
        )
        bars = bars.loc[valid].sort_values("timestamp").reset_index(drop=True)
        if not bars["bar_close_time"].is_monotonic_increasing:
            raise ValueError("Bar close times must follow timestamp order")
        return bars

    def _match_htf(self, bars: pd.DataFrame, htf: pd.DataFrame) -> pd.DataFrame:
        """Make the previous HTF trend eligible at the current HTF bar's close."""
        config = self.config
        htf_atr = _wilder(_true_range(htf), config.atr_period)
        htf_trend = _supertrend(htf, htf_atr, config.supertrend_multiplier)["st_trend"]
        delayed = htf[["bar_close_time"]].assign(htf_st_trend=htf_trend.shift(1))
        return pd.merge_asof(bars, delayed, on="bar_close_time", direction="backward")

    def _score(self, bars: pd.DataFrame, has_htf: bool) -> pd.DataFrame:
        """Apply component scores, divergence penalties and independent vetoes."""
        config = self.config
        trend = bars["st_trend"]
        previous_trend = trend.shift()
        buy_flip = trend.eq(1) & previous_trend.eq(-1)
        sell_flip = trend.eq(-1) & previous_trend.eq(1)
        flips = buy_flip | sell_flip
        adx, rsi, rvol = (bars[name] for name in ("adx", "rsi", "rvol"))
        previous_adx = adx.shift()
        required = bars[["atr", "st_line", "adx", "rsi", "rvol", "ema_200"]]
        ready = np.isfinite(required).all(axis=1) & bars["atr"].gt(0) & np.isfinite(previous_adx)
        if has_htf:
            ready &= bars["htf_st_trend"].isin((-1, 1))
        buy = buy_flip & ready
        sell = sell_flip & ready
        scored = buy | sell
        bars["signal"] = np.select([buy, sell], ["BUY", "SELL"], default="NONE")

        candle_range = bars["high"] - bars["low"]
        body_quality = _ratio((bars["close"] - bars["open"]).abs(), candle_range).ge(0.60)
        close_quality = (
            buy & _ratio(bars["close"] - bars["low"], candle_range).ge(0.75)
            | sell & _ratio(bars["high"] - bars["close"], candle_range).ge(0.75)
        )
        bars["breakout_score"] = 15 + 5 * body_quality.astype(int) + 5 * close_quality.astype(int)
        rising = adx.gt(previous_adx)
        bars["adx_score"] = np.select(
            [adx.gt(25) & rising, adx.gt(25) | (adx.between(20, 25) & rising)],
            [25, 15], default=0,
        )
        bars["rsi_score"] = np.select(
            [buy & rsi.between(52, 68) | sell & rsi.between(32, 48),
             buy & rsi.between(68, 75, inclusive="right")
             | sell & rsi.between(25, 32, inclusive="left")],
            [20, 10], default=0,
        )
        bars["rvol_score"] = np.select([rvol.ge(1.5), rvol.ge(1.0)], [15, 8], default=0)
        ema_aligned = (buy & bars["close"].gt(bars["ema_200"])
                       | sell & bars["close"].lt(bars["ema_200"]))
        if has_htf:
            htf_aligned = bars["htf_st_trend"].eq(trend)
            bars["structure_score"] = np.select(
                [ema_aligned & htf_aligned, ema_aligned | htf_aligned], [15, 8], default=0,
            )
        else:
            bars["structure_score"] = 15 * ema_aligned.astype(int)
        bars.loc[~scored, list(SCORE_COLUMNS)] = 0
        bars["raw_score"] = bars[list(SCORE_COLUMNS)].sum(axis=1)

        previous_high = bars["high"].shift().rolling(config.div_lookback).max()
        previous_low = bars["low"].shift().rolling(config.div_lookback).min()
        previous_rsi = rsi.shift().rolling(config.div_lookback)
        diverged = (
            buy & bars["high"].gt(previous_high) & rsi.lt(previous_rsi.max())
            | sell & bars["low"].lt(previous_low) & rsi.gt(previous_rsi.min())
        )
        bars["penalty"] = np.where(diverged, -config.divergence_penalty, 0)
        bars["stop_loss_price"] = bars["st_line"].where(scored)
        bars["stop_distance_atr"] = _ratio(
            (bars["close"] - bars["stop_loss_price"]).abs(), bars["atr"],
        )
        wide_stop = scored & bars["stop_distance_atr"].gt(config.wide_stop_atr_multiple)
        flip_count = flips.rolling(config.choppy_lookback, min_periods=1).sum()
        choppy = (scored & adx.lt(config.choppy_adx_threshold)
                  & flip_count.ge(config.choppy_flip_threshold))
        veto = wide_stop | choppy
        bars["veto_reason"] = np.select(
            [wide_stop & choppy, wide_stop, choppy],
            ["VETO_WIDE_STOP,VETO_CHOPPY_MARKET", "VETO_WIDE_STOP", "VETO_CHOPPY_MARKET"],
            default="",
        )
        bars["final_score"] = (bars["raw_score"] + bars["penalty"]).clip(0, 100).mask(veto, 0)
        full = bars["final_score"].ge(80)
        half = bars["final_score"].ge(60)
        bars["grade"] = np.select([veto, full, half], ["VETOED", "A+", "B"], default="C")
        bars["action"] = np.select(
            [full, half], ["EXECUTE_FULL", "EXECUTE_HALF_OR_PULLBACK"], default="NO_TRADE",
        )
        bars["risk_multiplier"] = np.select([full, half], [1.0, 0.5], default=0.0)
        return bars

    def evaluate_dataframe(
        self, df_ltf: pd.DataFrame, df_htf: pd.DataFrame | None = None,
        *, as_of: TimestampLike | None = None,
    ) -> pd.DataFrame:
        """Score the closed bars as of a UTC time, defaulting to the current time.

        The optional cutoff supports reproducible historical evaluation. Rows
        with invalid OHLCV or conflicting duplicates are excluded. Session gaps
        are allowed. An explicitly supplied HTF requires a valid delayed trend
        before a flip can be scored.
        """
        self._latest = None
        cutoff = pd.Timestamp.now(tz="UTC") if as_of is None else pd.to_datetime(as_of, utc=True)
        if pd.isna(cutoff):
            raise ValueError("as_of must be a valid timestamp")
        config = self.config
        bars = self._closed_bars(df_ltf, config.ltf_interval, config.ltf_timestamp, cutoff)
        true_range = _true_range(bars)
        bars["atr"] = _wilder(true_range, config.atr_period)
        bars = bars.join(_supertrend(bars, bars["atr"], config.supertrend_multiplier))
        bars["adx"] = _adx(bars, true_range, config.adx_period)
        bars["rsi"] = _rsi(bars["close"], config.rsi_period)
        average_volume = bars["volume"].rolling(config.rvol_period).mean()
        bars["rvol"] = _ratio(bars["volume"], average_volume, zero=np.nan)
        bars["ema_200"] = bars["close"].ewm(span=config.ema_period, adjust=False).mean()
        if df_htf is not None:
            htf = self._closed_bars(df_htf, config.htf_interval, config.htf_timestamp, cutoff)
            bars = self._match_htf(bars, htf)
        bars = self._score(bars, df_htf is not None)
        if not bars.empty:
            fields = ["timestamp", "bar_close_time", *DECISION_COLUMNS]
            fields.extend(name for name in SUMMARY_INDICATORS if name in bars.columns)
            fields.extend(["close"])
            self._latest = {name: self._json_value(value) for name, value in bars.iloc[-1][fields].items()}
        return bars

    @staticmethod
    def _json_value(value: object) -> str | int | float | None:
        """Convert a score field into a finite JSON-compatible scalar."""
        if isinstance(value, pd.Timestamp):
            return value.isoformat()
        if isinstance(value, np.generic):
            value = value.item()
        if isinstance(value, float) and not np.isfinite(value):
            return None
        if isinstance(value, (str, int, float)):
            return value
        return None

    def get_latest_signal(
        self, df_ltf: pd.DataFrame | None = None, df_htf: pd.DataFrame | None = None,
        *, as_of: TimestampLike | None = None,
    ) -> dict[str, str | int | float | None]:
        """Return the latest closed bar, optionally evaluating supplied frames first."""
        if df_ltf is not None:
            self.evaluate_dataframe(df_ltf, df_htf, as_of=as_of)
        elif df_htf is not None or as_of is not None:
            raise ValueError("df_ltf is required with df_htf or as_of")
        if self._latest is not None:
            return {"status": "OK", **self._latest}
        return {
            "status": "NO_CLOSED_BAR", "timestamp": None, "bar_close_time": None,
            "signal": "NONE", **dict.fromkeys(SCORE_COLUMNS, 0), "raw_score": 0,
            "penalty": 0, "veto_reason": "", "final_score": 0, "grade": "C",
            "action": "NO_TRADE", "risk_multiplier": 0.0,
            "stop_loss_price": None, "stop_distance_atr": None,
        }


def _demo_bars(close: np.ndarray, rng: np.random.Generator) -> pd.DataFrame:
    """Build reproducible candles from a synthetic close series."""
    opening = np.r_[close[0], close[:-1]]
    spread = rng.uniform(0.08, 0.18, len(close))
    return pd.DataFrame({
        "timestamp": pd.date_range("2025-01-02", periods=len(close), freq="15min", tz="UTC"),
        "open": opening, "high": np.maximum(opening, close) + spread,
        "low": np.minimum(opening, close) - spread, "close": close,
        "volume": rng.integers(800, 1600, len(close)),
    })


def _serve_batch() -> None:
    """Read validated project candle arrays from stdin and return one summary per symbol."""
    request = json.load(sys.stdin)
    engine = SupertrendScoringEngine(StrategyConfig(ltf_timestamp="end", htf_timestamp="end"))
    summaries = {}
    for symbol, candles in request["series"].items():
        columns = ("timestamp", *OHLCV)
        ltf = pd.DataFrame(candles["main"], columns=columns)
        htf = pd.DataFrame(candles["higher"], columns=columns)
        summaries[symbol] = engine.get_latest_signal(ltf, htf, as_of=request["asOf"])
    json.dump({"status": "READY", "supertrend": summaries}, sys.stdout, allow_nan=False)


if __name__ == "__main__" and sys.argv[1:] == ["--batch"]:
    _serve_batch()
elif __name__ == "__main__":
    rng = np.random.default_rng(42)
    trend_bars = _demo_bars(np.r_[
        np.linspace(120, 100, 90), np.linspace(100, 125, 45), np.linspace(125, 96, 45),
    ], rng)
    chop_bars = _demo_bars(100 + np.tile([-0.8, 0.8], 40), rng)
    chop_bars["open"] = 100.0
    chop_bars["high"] = chop_bars[["open", "close"]].max(axis=1) + 0.12
    chop_bars["low"] = chop_bars[["open", "close"]].min(axis=1) - 0.12
    engine = SupertrendScoringEngine()
    wide_result = engine.evaluate_dataframe(trend_bars)
    trend_engine = SupertrendScoringEngine(StrategyConfig(supertrend_multiplier=1.5))
    trend_result = trend_engine.evaluate_dataframe(trend_bars)
    chop_engine = SupertrendScoringEngine(StrategyConfig(
        supertrend_multiplier=0.35, wide_stop_atr_multiple=5.0,
    ))
    chop_result = chop_engine.evaluate_dataframe(chop_bars)
    changes = trend_result.loc[trend_result["signal"].ne("NONE")]
    wide = wide_result.loc[wide_result["veto_reason"].eq("VETO_WIDE_STOP")]
    choppy = chop_result.loc[chop_result["veto_reason"].eq("VETO_CHOPPY_MARKET")]
    warmup = engine.get_latest_signal(trend_bars.head(4))
    assert {"BUY", "SELL"} <= set(changes["signal"])
    assert changes["veto_reason"].eq("").all()
    assert not wide.empty
    assert not choppy.empty
    assert warmup["signal"] == "NONE" and warmup["raw_score"] == 0
    fields = ["signal", "raw_score", "final_score", "grade", "veto_reason"]
    print(changes[fields].to_string(index=False))
    print(wide[fields].head(1).to_string(index=False))
    print(choppy[fields].head(2).to_string(index=False))
    print(f"Warm-up: {warmup['signal']}, score={warmup['final_score']}")

