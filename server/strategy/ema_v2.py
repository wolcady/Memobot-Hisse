"""EMA Trend Kırılımı V2 on completed market bars."""

import json
import sys
from dataclasses import dataclass
from numbers import Integral, Real
from typing import Literal

import numpy as np
import pandas as pd

from technical_ohlcv import PRICES, _adx, _closed_bars, _ema, _ratio, _rma, _rsi, _true_range


PROFILES = {"intraday": (9, 21), "hourly": (20, 50), "daily": (50, 200), "weekly": (20, 50)}
SCORES = ["ema_score", "adx_score", "rsi_score", "rvol_score", "structure_score"]


@dataclass(frozen=True)
class StrategyConfig:
    """Defaults follow the selected frame profile. Timestamp defaults to bar end."""

    profile: str = "daily"
    higher_profile: str = "weekly"
    fast_ema_period: int | None = None
    slow_ema_period: int | None = None
    atr_period: int = 14
    adx_period: int = 14
    rsi_period: int = 14
    rvol_period: int = 20
    macro_ema_period: int = 200
    slope_lookback: int = 5
    div_lookback: int = 14
    divergence_penalty: int = 25
    sideways_mode: Literal["consecutive", "atr_buffer"] = "atr_buffer"
    sideways_adx: float = 18.0
    breakout_atr_buffer: float = 0.25
    stop_atr: float = 1.5
    wide_stop_atr: float = 2.5
    choppy_lookback: int = 20
    choppy_crosses: int = 4
    opposite_slope: float = 0.25
    full_score: int = 80
    half_score: int = 60
    volumeless: bool = False
    macro_by_slope: bool = False
    ltf_interval: str | None = None
    htf_interval: str | None = None

    def __post_init__(self) -> None:
        """Validate periods, score thresholds and optional start-time intervals."""
        if any(not isinstance(profile, str) or profile not in PROFILES for profile in (self.profile, self.higher_profile)):
            raise ValueError("Invalid EMA timeframe profile")
        fast, slow = PROFILES[self.profile]
        for name, default in (("fast_ema_period", fast), ("slow_ema_period", slow)):
            if getattr(self, name) is None:
                object.__setattr__(self, name, default)
        for name in ("fast_ema_period", "slow_ema_period", "atr_period", "adx_period", "rsi_period",
                     "rvol_period", "macro_ema_period", "slope_lookback", "div_lookback",
                     "choppy_lookback", "choppy_crosses", "full_score", "half_score"):
            value = getattr(self, name)
            if isinstance(value, bool) or not isinstance(value, Integral) or value < 1:
                raise ValueError(f"Invalid {name}: {value!r}")
        if not self.fast_ema_period < self.slow_ema_period:
            raise ValueError("fast_ema_period must be less than slow_ema_period")
        if not self.half_score < self.full_score <= 100 or self.choppy_crosses > self.choppy_lookback:
            raise ValueError("Invalid grade thresholds or crossover window")
        if (isinstance(self.divergence_penalty, bool) or not isinstance(self.divergence_penalty, Integral)
                or not 0 <= self.divergence_penalty <= 100):
            raise ValueError("divergence_penalty must be an integer from 0 to 100")
        for name in ("sideways_adx", "breakout_atr_buffer", "stop_atr", "wide_stop_atr", "opposite_slope"):
            value = getattr(self, name)
            if (isinstance(value, bool) or not isinstance(value, Real) or not np.isfinite(value)
                    or value <= 0 or (name == "sideways_adx" and value > 100)):
                raise ValueError(f"Invalid {name}: {value!r}")
        if self.sideways_mode not in ("consecutive", "atr_buffer"):
            raise ValueError("Invalid sideways_mode")
        if not isinstance(self.volumeless, bool) or not isinstance(self.macro_by_slope, bool):
            raise ValueError("volumeless and macro_by_slope must be boolean")
        for name in ("ltf_interval", "htf_interval"):
            value = getattr(self, name)
            if value is None:
                continue
            try:
                duration = pd.Timedelta(value)
            except (TypeError, ValueError, OverflowError) as error:
                raise ValueError(f"Invalid {name}: {value!r}") from error
            if not isinstance(value, str) or pd.isna(duration) or duration <= pd.Timedelta(0):
                raise ValueError(f"Invalid {name}: {value!r}")


class EMATrendBreakoutEngine:
    """Score both breakout directions and expose separate existing-position exits."""

    def __init__(self, config: StrategyConfig | None = None) -> None:
        self.config = config or StrategyConfig()
        self._latest: dict[str, object] | None = None

    def _indicators(self, bars: pd.DataFrame) -> pd.DataFrame:
        config = self.config
        close = bars["close"]
        tr = _true_range(bars)
        bars["atr"] = atr = _rma(tr, config.atr_period)
        bars["ema_fast"] = fast = _ema(close, config.fast_ema_period)
        bars["ema_slow"] = slow = _ema(close, config.slow_ema_period)
        bars["ema_slow_slope"] = _ratio(slow - slow.shift(config.slope_lookback), atr)
        bars["ema_spread"] = spread = _ratio((fast - slow).abs(), atr)
        bars["ema_spread_expanding"] = spread.gt(spread.shift())
        bars["rsi"] = _rsi(close, config.rsi_period)
        bars["adx"] = _adx(bars, tr, config.adx_period)
        volume = bars["volume"].mask(pd.Series(config.volumeless, index=bars.index))
        denominator = volume.rolling(config.rvol_period).mean()
        bars["rvol"] = _ratio(volume, denominator)
        bars["volume_mode"] = volume.notna() & denominator.notna() & denominator.gt(0)
        bars["ema_200"] = close.ewm(span=config.macro_ema_period, adjust=False, min_periods=config.macro_ema_period).mean()
        return bars

    def _htf(self, bars: pd.DataFrame, higher: pd.DataFrame) -> pd.DataFrame:
        fast_period, slow_period = PROFILES[self.config.higher_profile]
        fast, slow = (_ema(higher["close"], period) for period in (fast_period, slow_period))
        trend = pd.Series(np.where(higher["close"].gt(slow) & fast.gt(slow), 1, -1), index=higher.index)
        available = trend.where(slow.notna()).shift(1)
        delayed = higher[["bar_close_time"]].assign(htf_trend=available)
        return pd.merge_asof(bars, delayed, on="bar_close_time", direction="backward")

    def _signals(self, bars: pd.DataFrame) -> tuple[pd.Series, pd.Series, pd.Series]:
        config = self.config
        close, fast, slow, atr = (bars[name] for name in ("close", "ema_fast", "ema_slow", "atr"))
        position, spread = close - slow, fast - slow
        price_up = position.shift().le(0) & position.gt(0)
        price_down = position.shift().ge(0) & position.lt(0)
        ema_up = spread.shift().le(0) & spread.gt(0)
        ema_down = spread.shift().ge(0) & spread.lt(0)
        bars["exit_long"] = price_down | ema_down
        bars["exit_short"] = price_up | ema_up
        # Equality is neutral and carries the last known side for crossover counts.
        sign = np.sign(position).replace(0, np.nan).ffill()
        crosses = sign.shift().notna() & sign.notna() & sign.ne(sign.shift())
        up_shape = spread.gt(0) & close.gt(fast)
        down_shape = spread.lt(0) & close.lt(fast)
        up = (price_up | (ema_up & position.gt(0))) & up_shape
        down = (price_down | (ema_down & position.lt(0))) & down_shape
        sideways = bars["adx"].lt(config.sideways_adx)
        if config.sideways_mode == "consecutive":
            # A trigger in a sideways market can confirm on the next close.
            up = (up & ~sideways) | (up.shift(fill_value=False) & sideways.shift(fill_value=False) & up_shape)
            down = (down & ~sideways) | (down.shift(fill_value=False) & sideways.shift(fill_value=False) & down_shape)
        else:
            up &= ~sideways | position.gt(config.breakout_atr_buffer * atr)
            down &= ~sideways | position.lt(-config.breakout_atr_buffer * atr)
        bars["ready"] = (np.isfinite(bars[["ema_slow_slope", "ema_spread", "adx", "rsi", "ema_200"]]).all(axis=1)
                         & atr.gt(0) & bars["adx"].shift().notna())
        if config.macro_by_slope:
            bars["ready"] &= bars["ema_200"].shift(config.slope_lookback).notna()
        return up & bars["ready"], down & bars["ready"], crosses

    def _score(self, bars: pd.DataFrame, buy: pd.Series, sell: pd.Series, has_htf: bool) -> None:
        config = self.config
        active = buy | sell
        close, high, low, adx, rsi = (bars[column] for column in ("close", "high", "low", "adx", "rsi"))
        size = high - low
        shape = _ratio((close - bars["open"]).abs(), size).ge(0.6)
        extreme = (buy & _ratio(close - low, size).ge(0.75)) | (sell & _ratio(high - close, size).ge(0.75))
        slope = bars["ema_slow_slope"]
        increasing = ((buy & slope.gt(0.05)) | (sell & slope.lt(-0.05))) & bars["ema_spread_expanding"]
        bars["ema_score"] = 15 + 5 * (shape & extreme).astype(int) + 5 * increasing.astype(int)
        rising = adx.gt(adx.shift())
        volume = bars["volume_mode"]
        bars["adx_score"] = np.select([adx.gt(25) & rising, adx.gt(25) | (adx.between(20, 25) & rising)],
                                      [np.where(volume, 25, 35), np.where(volume, 15, 20)], 0)
        bars["rsi_score"] = np.select(
            [(buy & rsi.between(52, 68)) | (sell & rsi.between(32, 48)),
             (buy & rsi.between(68, 75, inclusive="right")) | (sell & rsi.between(25, 32, inclusive="left"))],
            [20, 10], 0)
        bars["rvol_score"] = np.select([bars["rvol"].ge(1.5), bars["rvol"].ge(1)], [15, 8], 0)
        macro_value = (bars["ema_200"] - bars["ema_200"].shift(config.slope_lookback)
                       if config.macro_by_slope else close - bars["ema_200"])
        macro = (buy & macro_value.gt(0)) | (sell & macro_value.lt(0))
        htf = bars["htf_trend"]
        aligned = (buy & htf.eq(1)) | (sell & htf.eq(-1))
        full_structure = macro & aligned if has_htf else macro
        partial_structure = (macro | aligned) if has_htf else pd.Series(False, index=bars.index)
        bars["structure_score"] = np.select(
            [full_structure, partial_structure], [np.where(volume, 15, 20), np.where(volume, 8, 10)], 0)
        bars.loc[~active, SCORES] = 0
        bars["raw_score"] = bars[SCORES].sum(axis=1)
        previous_rsi = rsi.shift().rolling(config.div_lookback)
        divergence = ((buy & high.gt(high.shift().rolling(config.div_lookback).max()) & rsi.lt(previous_rsi.max()))
                      | (sell & low.lt(low.shift().rolling(config.div_lookback).min()) & rsi.gt(previous_rsi.min())))
        bars["penalty"] = np.where(divergence, -config.divergence_penalty, 0)

    def _risk(self, bars: pd.DataFrame, buy: pd.Series, sell: pd.Series, crosses: pd.Series) -> None:
        config = self.config
        close, slow, atr = (bars[name] for name in ("close", "ema_slow", "atr"))
        active = buy | sell
        wide = active & (close - slow).abs().gt(config.wide_stop_atr * atr)
        chop = (active & bars["adx"].lt(config.sideways_adx)
                & crosses.rolling(config.choppy_lookback, min_periods=1).sum().ge(config.choppy_crosses))
        slope = bars["ema_slow_slope"]
        opposite = (buy & slope.lt(-config.opposite_slope)) | (sell & slope.gt(config.opposite_slope))
        bars["vetoed"] = veto = wide | chop | opposite
        bars["veto_reason"] = [",".join(code for flag, code in zip(
            flags, ("VETO_WIDE_STOP", "VETO_CHOPPY_MARKET", "VETO_OPPOSITE_SLOW_EMA_SLOPE")) if flag)
            for flags in zip(wide, chop, opposite)]
        bars["final_score"] = (bars["raw_score"] + bars["penalty"]).clip(0, 100).mask(veto, 0)
        full, half = bars["final_score"].ge(config.full_score), bars["final_score"].ge(config.half_score)
        bars["grade"] = np.select([veto, full, half], ["VETOED", "A+", "B"], "C")
        bars["action"] = np.select([full, half], ["EXECUTE_FULL", "EXECUTE_HALF_OR_PULLBACK"], "NO_TRADE")
        bars["risk_multiplier"] = np.select([full, half], [1.0, 0.5], 0.0)
        risk = config.stop_atr * atr
        bars["stop_loss_price"] = np.select([buy, sell], [np.minimum(slow, close - risk), np.maximum(slow, close + risk)], np.nan)
        bars["stop_distance_atr"] = _ratio((close - bars["stop_loss_price"]).abs(), atr)

    def evaluate_dataframe(self, df_ltf: pd.DataFrame, df_htf: pd.DataFrame | None = None,
                           *, as_of: str | pd.Timestamp | None = None) -> pd.DataFrame:
        """Return indicators and decisions for closed candles. Matching uses a delayed HTF close."""
        self._latest = None
        cutoff = pd.Timestamp.now(tz="UTC") if as_of is None else pd.to_datetime(as_of, utc=True)
        if pd.isna(cutoff):
            raise ValueError("as_of must be a valid timestamp")
        bars = self._indicators(_closed_bars(df_ltf, cutoff, self.config.ltf_interval))
        if df_htf is not None:
            bars = self._htf(bars, _closed_bars(df_htf, cutoff, self.config.htf_interval))
        else:
            bars["htf_trend"] = np.nan
        buy, sell, crosses = self._signals(bars)
        bars["signal"] = np.select([buy, sell], ["BUY", "SELL"], "NONE")
        self._score(bars, buy, sell, df_htf is not None)
        self._risk(bars, buy, sell, crosses)
        if not bars.empty:
            self._latest = {name: self._json(value) for name, value in bars.iloc[-1].items()}
        return bars

    @staticmethod
    def _json(value: object) -> object:
        if pd.isna(value):
            return None
        if isinstance(value, pd.Timestamp):
            return value.isoformat()
        if isinstance(value, np.generic):
            return value.item()
        return value

    def get_latest_signal(self) -> dict[str, object]:
        """Return a JSON-safe summary of the last evaluated closed candle."""
        if self._latest is None:
            return {"status": "NO_CLOSED_BAR", "signal": "NONE", "final_score": 0, "action": "NO_TRADE"}
        return {"status": "OK", **self._latest}


def _serve_batch() -> None:
    """Serve the local Node worker protocol without external data access."""
    request = json.load(sys.stdin)
    engine = EMATrendBreakoutEngine(StrategyConfig(profile=request["profile"], higher_profile=request["higherProfile"]))
    summaries = {}
    columns = ("timestamp", *PRICES, "volume")
    for symbol, candles in request["series"].items():
        ltf = pd.DataFrame(candles["main"], columns=columns)
        higher = pd.DataFrame(candles["higher"], columns=columns) if candles["higher"] else None
        engine.evaluate_dataframe(ltf, higher, as_of=request["asOf"])
        summaries[symbol] = engine.get_latest_signal()
    json.dump({"status": "READY", "emaV2": summaries}, sys.stdout, allow_nan=False)


if __name__ == "__main__":
    _serve_batch()

