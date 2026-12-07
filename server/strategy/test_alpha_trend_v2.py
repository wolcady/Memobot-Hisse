"""Synthetic regression checks for AlphaTrend V2."""

import json
import unittest
from dataclasses import replace

import numpy as np
import pandas as pd

from alpha_trend_v2 import COMPONENTS, AlphaTrendScoringEngine, StrategyConfig
from technical_ohlcv import _closed_bars
from test_ema_v2 import sample_bars


class AlphaTrendV2Test(unittest.TestCase):
    def test_crosses_and_vetoes_preserve_raw_direction(self) -> None:
        bars = sample_bars()
        engine = AlphaTrendScoringEngine(StrategyConfig(volumeless=True))
        result = engine.evaluate_dataframe(bars)
        raw = result[result.signal_direction.ne("NONE")]
        self.assertEqual(set(raw.signal_direction), {"BUY", "SELL"})
        self.assertTrue(raw.veto_reason.str.contains("VETO_WIDE_STOP").any())
        self.assertTrue(raw.veto_reason.str.contains("VETO_CHOPPY_MARKET").any())
        self.assertTrue(raw.loc[raw.veto_status, "final_score"].eq(0).all())
        self.assertTrue(raw.loc[raw.veto_status, "recommended_risk"].eq(0).all())
        self.assertTrue(raw.loc[raw.veto_status, "action"].eq("NO_TRADE").all())
        self.assertTrue(raw.initial_stop_loss.eq(raw.alpha_trend).all())
        self.assertTrue(raw.loc[raw.signal_direction.eq("SELL"), "exit_long"].all())
        self.assertTrue(raw.loc[raw.signal_direction.eq("BUY"), "exit_short"].all())

        close = np.r_[np.linspace(100, 115, 60), 102, 110, 106]
        mismatch = pd.DataFrame({
            "timestamp": pd.date_range("2025-01-01", periods=len(close), freq="15min", tz="UTC"),
            "open": close, "high": close + 0.1, "low": close - 0.1, "close": close,
            "volume": np.r_[np.full(60, 100), 2000, 6000, 10],
        })
        flip = AlphaTrendScoringEngine(StrategyConfig(ap=2, coeff=0.1)).evaluate_dataframe(mismatch).iloc[-1]
        self.assertEqual(flip.signal_direction, "BUY")
        self.assertEqual(flip.veto_reason, "VETO_CLOSE_LINE_MISMATCH")
        self.assertFalse(flip.close_line_confirmed)
        self.assertEqual(flip.exit_long_reason, "STOP_TOUCH")
        self.assertEqual(flip.setup_grade, "VETO")

    def test_volume_modes_and_full_score_weights(self) -> None:
        bars = sample_bars()
        for volumeless, caps in ((False, (25, 25, 20, 15, 15)), (True, (25, 35, 20, 0, 20))):
            engine = AlphaTrendScoringEngine(StrategyConfig(volumeless=volumeless))
            derived = engine.evaluate_dataframe(bars.drop(columns="volume") if volumeless else bars)
            self.assertEqual(set(derived.momentum_mode), {"RSI" if volumeless else "MFI"})
            self.assertTrue(derived.mom.dropna().between(0, 100).all())
            proof = pd.DataFrame({
                "open": [100.0, 100.0], "close": [100.0, 107.0], "high": [102.0, 108.0], "low": [98.0, 99.0],
                "atr": [1.0, 1.0], "adx": [26.0, 30.0], "mom": [55.0, 60.0], "macd_hist": [1.0, 2.0],
                "alpha_trend": [100.0, 105.0], "alpha_trend_signal": [100.0, 104.0], "flat_bars": [5, 0],
                "rvol": [1.0, 1.8], "ema_200": [100.0, 101.0], "htf_trend": [1, 1],
            })
            buy = pd.Series([False, True])
            engine._components(proof, buy, pd.Series([False, False]), volumeless, True, buy)
            self.assertEqual(proof.score_breakdown.iloc[-1], dict(zip(COMPONENTS, caps)))
            self.assertEqual(proof.raw_score.iloc[-1], 100)

    def test_htf_lag_and_open_bar(self) -> None:
        bars = sample_bars()
        higher = bars.iloc[3::4].reset_index(drop=True)
        config = replace(StrategyConfig(), ltf_interval="15min")
        engine = AlphaTrendScoringEngine(config)
        result = engine.evaluate_dataframe(bars, higher)
        cutoff = higher.timestamp.iloc[70]
        prefix = engine.evaluate_dataframe(bars, higher, as_of=cutoff)
        pd.testing.assert_frame_equal(prefix, result[result.bar_close_time.le(cutoff)].reset_index(drop=True))
        closed = _closed_bars(higher, cutoff, None)
        engine._trend(closed, config, False)
        previous = closed.iloc[-2]
        expected = 1 if previous.alpha_trend > previous.alpha_trend_signal else -1
        self.assertEqual(prefix.htf_trend.iloc[-1], expected)
        self.assertEqual(prefix.bar_close_time.iloc[-1], cutoff)
        json.dumps(engine.get_latest_signal(), allow_nan=False)

    def test_seed_warmup_flat_and_invalid_data(self) -> None:
        bars = sample_bars().head(80)
        engine = AlphaTrendScoringEngine()
        initial = engine.evaluate_dataframe(bars)
        first = initial.loc[initial.alpha_trend.notna()].iloc[0]
        seed = first.low - first.atr if first.mom >= 50 else first.high + first.atr
        self.assertAlmostEqual(first.alpha_trend, seed)
        self.assertTrue(initial.signal_direction.iloc[:34].eq("NONE").all())
        nan_input = bars.copy()
        nan_input.loc[40, "volume"] = np.nan
        self.assertEqual(engine.evaluate_dataframe(nan_input).signal_direction.iloc[40], "NONE")
        flat = bars.assign(open=100, high=100, low=100, close=100, volume=100)
        result = engine.evaluate_dataframe(flat)
        self.assertTrue(result.signal_direction.eq("NONE").all())
        self.assertTrue(result.flat_bars.iloc[-1] > 5)
        self.assertEqual(result.exit_long_reason.iloc[-1], "STOP_TOUCH")
        self.assertEqual(result.exit_short_reason.iloc[-1], "STOP_TOUCH")
        self.assertTrue(engine.evaluate_dataframe(bars.iloc[:0]).empty)
        self.assertTrue(engine.evaluate_dataframe(pd.DataFrame()).empty)
        self.assertEqual(engine.get_latest_signal()["status"], "NO_CLOSED_BAR")
        dirty = pd.concat([bars, bars.iloc[[0]], bars.iloc[[1]].assign(close=0)])
        self.assertEqual(len(engine.evaluate_dataframe(dirty)), len(bars) - 1)
        with self.assertRaises(ValueError):
            StrategyConfig(coeff=float("nan"))


if __name__ == "__main__":
    unittest.main()

