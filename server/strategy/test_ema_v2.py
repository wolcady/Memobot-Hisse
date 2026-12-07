"""Synthetic regression checks for EMA Trend Kırılımı V2."""

import json
import unittest
from dataclasses import replace

import numpy as np
import pandas as pd

from ema_v2 import EMATrendBreakoutEngine, StrategyConfig, _ema, _rma


def sample_bars() -> pd.DataFrame:
    rng = np.random.default_rng(42)
    close = 100 + rng.normal(0, 0.45, 1200).cumsum()
    opening = np.r_[close[0], close[:-1]]
    wicks = rng.uniform(0.02, 0.14, len(close))
    return pd.DataFrame({
        "timestamp": pd.date_range("2025-01-01", periods=len(close), freq="15min", tz="UTC"),
        "close": close, "open": opening, "high": np.maximum(opening, close) + wicks,
        "low": np.minimum(opening, close) - wicks, "volume": rng.integers(200, 1800, len(close)),
    })


class EmaV2Test(unittest.TestCase):
    def setUp(self) -> None:
        self.bars = sample_bars()
        self.config = StrategyConfig(profile="intraday", macro_ema_period=35)

    def test_breakouts_grades_stops_and_vetoes(self) -> None:
        engine = EMATrendBreakoutEngine(self.config)
        result = engine.evaluate_dataframe(self.bars)
        buy, sell = (result[result["signal"].eq(side)] for side in ("BUY", "SELL"))
        self.assertFalse(buy.empty)
        self.assertFalse(sell.empty)
        self.assertTrue(buy["stop_loss_price"].le(buy["close"] - 1.5 * buy["atr"]).all())
        self.assertTrue(sell["stop_loss_price"].ge(sell["close"] + 1.5 * sell["atr"]).all())
        self.assertTrue({"A+", "B", "C"}.issubset(set(result.loc[result.signal.ne("NONE"), "grade"])))
        self.assertTrue(result["exit_long"].any() and result["exit_short"].any())
        strict = EMATrendBreakoutEngine(replace(self.config, opposite_slope=0.1, wide_stop_atr=0.5))
        vetoes = strict.evaluate_dataframe(self.bars).query("vetoed")
        reasons = {reason for row in vetoes["veto_reason"] for reason in row.split(",")}
        self.assertEqual(reasons, {"VETO_WIDE_STOP", "VETO_CHOPPY_MARKET", "VETO_OPPOSITE_SLOW_EMA_SLOPE"})
        self.assertTrue(vetoes["final_score"].eq(0).all() and vetoes["risk_multiplier"].eq(0).all())
        self.assertTrue(vetoes["action"].eq("NO_TRADE").all())

    def test_volumeless_scale(self) -> None:
        implicit = EMATrendBreakoutEngine(self.config).evaluate_dataframe(self.bars.drop(columns="volume"))
        explicit = EMATrendBreakoutEngine(replace(self.config, volumeless=True)).evaluate_dataframe(self.bars)
        for result in (implicit, explicit):
            self.assertFalse(result["volume_mode"].any())
            self.assertEqual(result["rvol_score"].max(), 0)
            self.assertEqual(result["adx_score"].max(), 35)
            self.assertEqual(result["structure_score"].max(), 20)
            self.assertEqual(result["raw_score"].max(), 100)
        pd.testing.assert_series_equal(implicit["final_score"], explicit["final_score"])

    def test_htf_shift_closed_candles_and_json(self) -> None:
        htf = self.bars.iloc[3::4].reset_index(drop=True)
        config = replace(self.config, higher_profile="intraday", ltf_interval="15min")
        engine = EMATrendBreakoutEngine(config)
        output = engine.evaluate_dataframe(self.bars, htf)
        cutoff = htf.timestamp.iloc[70]
        prefix = engine.evaluate_dataframe(self.bars, htf, as_of=cutoff)
        pd.testing.assert_frame_equal(prefix, output[output.bar_close_time.le(cutoff)].reset_index(drop=True))
        fast, slow = _ema(htf.close, 9), _ema(htf.close, 21)
        expected = 1 if htf.close.iloc[69] > slow.iloc[69] and fast.iloc[69] > slow.iloc[69] else -1
        self.assertEqual(prefix["htf_trend"].iloc[-1], expected)
        self.assertEqual(prefix["bar_close_time"].iloc[-1], cutoff)
        json.dumps(engine.get_latest_signal(), allow_nan=False)

    def test_warmup_invalid_data_and_zero_ranges(self) -> None:
        engine = EMATrendBreakoutEngine(self.config)
        empty = engine.evaluate_dataframe(self.bars.iloc[:0])
        self.assertTrue(empty.empty)
        self.assertEqual(engine.get_latest_signal()["status"], "NO_CLOSED_BAR")
        flat = self.bars.head(60).assign(open=100, high=100, low=100, close=100, volume=0)
        result = engine.evaluate_dataframe(flat)
        self.assertTrue(result.signal.eq("NONE").all())
        self.assertTrue(result.stop_loss_price.isna().all())
        self.assertTrue(result["ema_200"].iloc[:34].isna().all())
        self.assertEqual(result.rsi.iloc[-1], 50)
        dirty = pd.concat([flat, flat.iloc[[0]], flat.iloc[[1]].assign(close=75)])
        self.assertEqual(len(engine.evaluate_dataframe(dirty)), len(flat) - 1)
        self.assertAlmostEqual(_ema(pd.Series([2, 4, 6, 8]), 3).iloc[-1], 6)
        self.assertAlmostEqual(_rma(pd.Series([2, 4, 6, 8]), 3).iloc[-1], 16 / 3)
        with self.assertRaises(ValueError):
            StrategyConfig(fast_ema_period=50, slow_ema_period=21)


if __name__ == "__main__":
    unittest.main()

