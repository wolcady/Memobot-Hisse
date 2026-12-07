"""AlphaTrend V2, scored at a crossover of its own two-bar delayed line."""

import json
import sys
from dataclasses import dataclass
from numbers import Integral, Real

import numpy as np
import pandas as pd

from technical_ohlcv import PRICES, _adx, _closed_bars, _ema, _ratio, _rma, _rsi, _true_range


PROFILES = {"default": (14, 1.0), "intraday": (20, 1.75), "daily": (14, 1.0),
            "weekly": (10, 0.9), "choppy": (14, 2.0)}
COMPONENTS = ("alphatrend", "adx", "momentum", "rvol", "structure")


@dataclass(frozen=True)
class StrategyConfig:
    """AlphaTrend parameters. Timestamps denote closed bars unless intervals are supplied."""

    ap: int = 14
    coeff: float = 1.0
    adx_period: int = 14
    macd_fast: int = 12
    macd_slow: int = 26
    macd_signal_period: int = 9
    rvol_period: int = 20
    ema_period: int = 200
    div_lookback: int = 14
    divergence_penalty: int = 25
    wide_stop_atr: float = 2.5
    choppy_adx: float = 18
    choppy_lookback: int = 20
    choppy_crosses: int = 3
    flat_minimum: int = 5
    flat_tolerance: float = 1e-9
    spread_atr: float = 0.15
    full_score: int = 80
    half_score: int = 60
    volumeless: bool = False
    ltf_interval: str | None = None
    htf_interval: str | None = None

    @classmethod
    def for_profile(cls, name: str) -> "StrategyConfig":
        """Provide supported timeframe presets and an optional choppy preset."""
        if not isinstance(name, str) or name not in PROFILES:
            raise ValueError(f"Invalid AlphaTrend profile: {name!r}")
        ap, coeff = PROFILES[name]
        return cls(ap=ap, coeff=coeff)

    def __post_init__(self) -> None:
        """Validate lengths, risk limits and optional bar intervals."""
        for name in ("ap", "adx_period", "macd_fast", "macd_slow", "macd_signal_period",
                     "rvol_period", "ema_period", "div_lookback", "choppy_lookback",
                     "choppy_crosses", "flat_minimum", "half_score", "full_score"):
            value = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, Integral) or value < 1:
                raise ValueError(f"Invalid {name}: {value!r}")
        if self.macd_fast >= self.macd_slow or not self.half_score < self.full_score <= 100:
            raise ValueError("Invalid MACD periods or grade thresholds")
        if self.choppy_crosses > self.choppy_lookback:
            raise ValueError("choppy_crosses must fit in choppy_lookback")
        if (isinstance(self.divergence_penalty, bool) or not isinstance(self.divergence_penalty, Integral)
                or not 0 <= self.divergence_penalty <= 100):
            raise ValueError("divergence_penalty must be an integer from 0 to 100")
        for name in ("coeff", "wide_stop_atr", "choppy_adx", "flat_tolerance", "spread_atr"):
            value = getattr(self, name)
            if (isinstance(value, bool) or not isinstance(value, Real) or not np.isfinite(value)
                    or value < 0 or (value == 0 and name != "flat_tolerance")
                    or (name == "choppy_adx" and value > 100)):
                raise ValueError(f"Invalid {name}: {value!r}")
        if not isinstance(self.volumeless, bool):
            raise ValueError("volumeless must be boolean")
        for name in ("ltf_interval", "htf_interval"):
            value = getattr(self, name)
            if value is None:
                continue
            try:
                duration = pd.Timedelta(value)
            except (ValueError, TypeError, OverflowError) as error:
                raise ValueError(f"Invalid {name}: {value!r}") from error
            if not isinstance(value, str) or pd.isna(duration) or duration <= pd.Timedelta(0):
                raise ValueError(f"Invalid {name}: {value!r}")


def _mfi(bars: pd.DataFrame, period: int) -> pd.Series:
    """Sum the positive and negative money flows of the last complete window."""
    typical = (bars["high"] + bars["low"] + bars["close"]) / 3
    change = typical.diff()
    flow = typical * bars["volume"]
    positive = flow.where(change.gt(0), 0).where(flow.notna() & change.notna()).rolling(period).sum()
    negative = flow.where(change.lt(0), 0).where(flow.notna() & change.notna()).rolling(period).sum()
    return (100 * _ratio(positive, positive + negative, 0.5)).clip(0, 100)


def _veto_codes(*conditions: tuple[bool, str]) -> str:
    return ",".join(code for present, code in conditions if present)


class AlphaTrendScoringEngine:
    """Compute AlphaTrend signals, confidence, the live stop line and generic exits."""

    def __init__(self, config: StrategyConfig | None = None, *, higher_config: StrategyConfig | None = None) -> None:
        self.config = config or StrategyConfig()
        self.higher_config = higher_config or self.config
        self._latest: dict[str, object] | None = None

    @staticmethod
    def _trend(bars: pd.DataFrame, config: StrategyConfig, volumeless: bool) -> None:
        """Seed with the momentum side's own band and restart after unavailable data."""
        bars["atr"] = atr = _rma(_true_range(bars), config.ap)
        bars["mom"] = momentum = _rsi(bars["close"], config.ap) if volumeless else _mfi(bars, config.ap)
        up = bars["low"] - config.coeff * atr
        down = bars["high"] + config.coeff * atr
        trend = np.full(len(bars), np.nan)
        flat = np.zeros(len(bars), dtype=int)
        previous = np.nan
        for i, (lower, upper, mom) in enumerate(zip(up, down, momentum)):
            if not all(np.isfinite((lower, upper, mom))):
                previous = np.nan
                continue
            if np.isnan(previous):
                current = lower if mom >= 50 else upper
            else:
                current = max(lower, previous) if mom >= 50 else min(upper, previous)
                if abs(current - previous) <= config.flat_tolerance:
                    flat[i] = flat[i - 1] + 1
            trend[i] = previous = current
        bars["alpha_trend"] = trend
        bars["alpha_trend_signal"] = bars["alpha_trend"].shift(2)
        bars["flat_bars"] = flat

    def _indicators(self, bars: pd.DataFrame, volumeless: bool) -> None:
        config = self.config
        close = bars["close"]
        self._trend(bars, config, volumeless)
        bars["momentum_mode"] = "RSI" if volumeless else "MFI"
        bars["adx"] = _adx(bars, _true_range(bars), config.adx_period)
        bars["macd_line"] = macd = _ema(close, config.macd_fast) - _ema(close, config.macd_slow)
        bars["macd_signal"] = _ema(macd, config.macd_signal_period)
        bars["macd_hist"] = macd - bars["macd_signal"]
        if volumeless:
            bars["rvol"] = np.nan
        else:
            volume = bars["volume"]
            bars["rvol"] = _ratio(volume, volume.rolling(config.rvol_period).mean(), 0)
        bars["ema_200"] = close.ewm(span=config.ema_period, adjust=False).mean()

    def _match_higher(self, bars: pd.DataFrame, higher: pd.DataFrame, cutoff: pd.Timestamp, volumeless: bool) -> pd.DataFrame:
        closed = _closed_bars(higher, cutoff, self.config.htf_interval)
        self._trend(closed, self.higher_config, volumeless or self.higher_config.volumeless or "volume" not in higher)
        line, lagged = closed["alpha_trend"], closed["alpha_trend_signal"]
        trend = pd.Series(np.where(line.gt(lagged), 1, -1), index=closed.index)
        valid = line.notna() & lagged.notna() & line.shift().notna()
        delayed = closed[["bar_close_time"]].assign(htf_trend=trend.where(valid).shift(1))
        return pd.merge_asof(bars, delayed, on="bar_close_time", direction="backward")

    def _components(self, bars: pd.DataFrame, buy: pd.Series, sell: pd.Series, volumeless: bool,
                    has_htf: bool, close_confirmed: pd.Series) -> None:
        config = self.config
        close, high, low, atr, adx, mom, hist = (
            bars[col] for col in ("close", "high", "low", "atr", "adx", "mom", "macd_hist"))
        size = high - low
        body = _ratio((close - bars["open"]).abs(), size).ge(0.6)
        extreme = (buy & _ratio(close - low, size).ge(0.75)) | (sell & _ratio(high - close, size).ge(0.75))
        gap = (bars["alpha_trend"] - bars["alpha_trend_signal"]).abs()
        expanded = gap.ge(config.spread_atr * atr) | bars["flat_bars"].shift().ge(config.flat_minimum)
        bars["alphatrend_score"] = 15 * close_confirmed.astype(int) + 5 * (body & extreme).astype(int) + 5 * expanded.astype(int)
        rising = adx.gt(adx.shift())
        strong, moderate = (35, 20) if volumeless else (25, 15)
        bars["adx_score"] = np.select(
            [adx.gt(25) & rising, adx.gt(25) | (adx.between(20, 25) & rising)], [strong, moderate], 0)
        hist_aligned = (buy & hist.gt(0)) | (sell & hist.lt(0))
        hist_strength = (buy & hist.gt(hist.shift())) | (sell & hist.lt(hist.shift()))
        hist_score = np.select([hist_aligned & hist_strength, hist_aligned], [10, 5], 0)
        zone_score = np.select(
            [(buy & mom.between(53, 72)) | (sell & mom.between(28, 47)),
             (buy & mom.between(72, 80, inclusive="right")) | (sell & mom.between(20, 28, inclusive="left"))],
            [10, 5], 0)
        bars["momentum_score"] = hist_score + zone_score
        bars["rvol_score"] = 0 if volumeless else np.select([bars.rvol.ge(1.5), bars.rvol.ge(1)], [15, 8], 0)
        macro = (buy & close.gt(bars.ema_200)) | (sell & close.lt(bars.ema_200))
        upper = (buy & bars.htf_trend.eq(1)) | (sell & bars.htf_trend.eq(-1))
        maximum, partial = (20, 10) if volumeless else (15, 8)
        bars["structure_score"] = np.select([macro & upper, macro | upper], [maximum, partial], 0) if has_htf else maximum * macro.astype(int)
        columns = [name + "_score" for name in COMPONENTS]
        bars.loc[~(buy | sell), columns] = 0
        bars["raw_score"] = bars[columns].sum(axis=1)
        bars["score_breakdown"] = [dict(zip(COMPONENTS, values)) for values in bars[columns].itertuples(index=False, name=None)]
        previous_mom = mom.shift().rolling(config.div_lookback)
        divergence = ((buy & high.gt(high.shift().rolling(config.div_lookback).max()) & mom.lt(previous_mom.max()))
                      | (sell & low.lt(low.shift().rolling(config.div_lookback).min()) & mom.gt(previous_mom.min())))
        bars["penalty_applied"] = np.where(divergence, config.divergence_penalty, 0)

    def _risk(self, bars: pd.DataFrame, crossed_up: pd.Series, crossed_down: pd.Series, difference: pd.Series,
              buy: pd.Series, sell: pd.Series, close_confirmed: pd.Series) -> None:
        config = self.config
        active = buy | sell
        stop = bars["alpha_trend"]
        close = bars["close"]
        distance = (close - stop).abs()
        wide = active & distance.gt(config.wide_stop_atr * bars.atr)
        # Carry the last nonzero side through equality, reset it across unavailable lines.
        side = np.sign(difference).replace(0, np.nan).groupby(difference.isna().cumsum()).ffill().where(difference.notna())
        crosses = side.notna() & side.shift().notna() & side.ne(side.shift())
        choppy = active & bars.adx.lt(config.choppy_adx) & crosses.rolling(config.choppy_lookback, min_periods=1).sum().ge(config.choppy_crosses)
        mismatch = active & ~close_confirmed
        bars["close_line_confirmed"] = close_confirmed
        bars["veto_status"] = veto = wide | choppy | mismatch
        bars["veto_reason"] = [_veto_codes((w, "VETO_WIDE_STOP"), (c, "VETO_CHOPPY_MARKET"), (m, "VETO_CLOSE_LINE_MISMATCH"))
                               for w, c, m in zip(wide, choppy, mismatch)]
        bars["final_score"] = score = (bars.raw_score - bars.penalty_applied).clip(0, 100).mask(veto, 0)
        full, half = score.ge(config.full_score), score.ge(config.half_score)
        bars["setup_grade"] = np.select([veto, full, half], ["VETO", "A+", "B"], "C")
        bars["recommended_risk"] = np.select([full, half], [1.0, 0.5], 0.0)
        bars["action"] = np.select([full, half], ["EXECUTE_FULL", "EXECUTE_HALF_OR_PULLBACK"], "NO_TRADE")
        bars["initial_stop_loss"] = stop.where(active)
        bars["stop_distance_atr"] = _ratio(distance.where(active), bars.atr)
        bars["active_stop"] = stop
        # A close exactly on the stop closes either side. Callers choose the held side.
        for position, reversal, touched in (
            ("long", crossed_down, close.le(stop)), ("short", crossed_up, close.ge(stop)),
        ):
            bars["exit_" + position] = reversal | touched
            bars["exit_" + position + "_reason"] = [
                _veto_codes((cross, "REVERSE_CROSS"), (touch, "STOP_TOUCH"))
                for cross, touch in zip(reversal, touched)]
        long_exit, short_exit = bars.exit_long, bars.exit_short
        bars["exit_signal"] = np.select(
            [long_exit & short_exit, long_exit, short_exit], ["EXIT_LONG_AND_SHORT", "EXIT_LONG", "EXIT_SHORT"], "NONE")
        bars["exit_reason"] = [{"long": long, "short": short} for long, short in zip(bars.exit_long_reason, bars.exit_short_reason)]

    def evaluate_dataframe(self, df_ltf: pd.DataFrame, df_htf: pd.DataFrame | None = None, *,
                           as_of: str | pd.Timestamp | None = None) -> pd.DataFrame:
        """Evaluate closed OHLCV rows, optionally with one-bar-delayed HTF confirmation."""
        self._latest = None
        cutoff = pd.Timestamp.now(tz="UTC") if as_of is None else pd.to_datetime(as_of, utc=True)
        if pd.isna(cutoff):
            raise ValueError("as_of must be a valid timestamp")
        config = self.config
        bars = _closed_bars(df_ltf, cutoff, config.ltf_interval)
        volumeless = config.volumeless or "volume" not in df_ltf
        self._indicators(bars, volumeless)
        if df_htf is None:
            bars["htf_trend"] = np.nan
        else:
            bars = self._match_higher(bars, df_htf, cutoff, volumeless)
        difference = bars.alpha_trend - bars.alpha_trend_signal
        previous = difference.shift()
        contiguous = bars.alpha_trend.rolling(4).count().eq(4)
        up = contiguous & difference.gt(0) & previous.le(0)
        down = contiguous & difference.lt(0) & previous.ge(0)
        required = ["atr", "mom", "adx", "macd_hist", "ema_200", *([] if volumeless else ["rvol"])]
        bars["ready"] = (contiguous & np.isfinite(bars[required]).all(axis=1)
                         & bars.atr.gt(0) & bars.adx.shift().notna() & bars.macd_hist.shift().notna())
        if not volumeless:
            bars["ready"] &= bars["volume"].rolling(config.ap).sum().gt(0)
        buy, sell = up & bars.ready, down & bars.ready
        bars["signal_direction"] = np.select([buy, sell], ["BUY", "SELL"], "NONE")
        confirmed = (buy & bars.close.gt(bars.alpha_trend)) | (sell & bars.close.lt(bars.alpha_trend))
        self._components(bars, buy, sell, volumeless, df_htf is not None, confirmed)
        self._risk(bars, up, down, difference, buy, sell, confirmed)
        if not bars.empty:
            self._latest = {name: self._json(value) for name, value in bars.iloc[-1].items()}
        return bars

    @classmethod
    def _json(cls, value: object) -> object:
        if isinstance(value, dict):
            return {name: cls._json(item) for name, item in value.items()}
        if pd.isna(value):
            return None
        if isinstance(value, pd.Timestamp):
            return value.isoformat()
        if isinstance(value, np.generic):
            value = value.item()
        return None if isinstance(value, float) and not np.isfinite(value) else value

    def get_latest_signal(self) -> dict[str, object]:
        """Return the latest closed-candle decision as a JSON-safe dictionary."""
        if self._latest is not None:
            return {"status": "OK", **self._latest}
        return {"status": "NO_CLOSED_BAR", "signal_direction": "NONE", "score_breakdown": dict.fromkeys(COMPONENTS, 0),
                "raw_score": 0, "penalty_applied": 0, "final_score": 0, "setup_grade": "C", "recommended_risk": 0,
                "veto_status": False, "veto_reason": "", "action": "NO_TRADE", "initial_stop_loss": None,
                "exit_signal": "NONE", "exit_reason": {"long": "", "short": ""}}


def _serve_batch() -> None:
    request = json.load(sys.stdin)
    engine = AlphaTrendScoringEngine(StrategyConfig.for_profile(request["profile"]),
                                    higher_config=StrategyConfig.for_profile(request["higherProfile"]))
    columns = ["timestamp", *PRICES, "volume"]
    summaries = {}
    for symbol, rows in request["series"].items():
        lower = pd.DataFrame(rows["main"], columns=columns)
        if lower["volume"].isna().all():
            lower = lower.drop(columns="volume")
        higher = pd.DataFrame(rows["higher"], columns=columns) if rows["higher"] else None
        engine.evaluate_dataframe(lower, higher, as_of=request["asOf"])
        summaries[symbol] = engine.get_latest_signal()
    json.dump({"status": "READY", "alphaV2": summaries}, sys.stdout, allow_nan=False)


if __name__ == "__main__":
    _serve_batch()

