import unittest
from datetime import date, datetime
from unittest.mock import patch

import pandas as pd

import borsapy_reader as reader


class BorsapyReaderTest(unittest.TestCase):
    def test_monitor_catalog_uses_all_shares_and_prefers_specific_sectors(self):
        bist100 = [{"symbol": f"PAY{i}", "name": f"Pay {i}"} for i in range(100)]
        all_shares = bist100 + [{"symbol": "BANKA", "name": " Banka örneği "}]

        def index(code):
            from types import SimpleNamespace
            components = {"XU100": bist100, "XUTUM": all_shares}.get(code, [])
            symbols = {"XBANK": ["BANKA"], "XUMAL": ["BANKA"], "XUSIN": ["PAY0"]}.get(code, [])
            return SimpleNamespace(components=components, component_symbols=symbols)

        with patch.object(reader.bp, "Index", side_effect=index):
            result = reader.catalog(monitor=True)

        self.assertEqual(len(result["members"]), 101)
        self.assertEqual(len(result["bist100"]), 100)
        self.assertEqual(result["names"]["BANKA"], "Banka örneği")
        self.assertEqual(result["sectors"], {"BANKA": "Banka", "PAY0": "Sanayi"})
        self.assertEqual(result["sectorIndexes"]["BANKA"], ["XBANK", "XUMAL"])

    def test_closing_auction_and_incomplete_week(self):
        def stamp(day, hour, minute=0):
            return datetime(2026, 11, day, hour, minute, tzinfo=reader.IST)

        self.assertIsNone(reader.completed_start(stamp(27, 17), "4h", stamp(27, 18, 14)))
        self.assertEqual(reader.completed_start(stamp(27, 17), "4h", stamp(27, 18, 15)), "2026-11-27T14:00:00.000Z")
        self.assertIsNone(reader.completed_start(stamp(23, 9), "1w", stamp(26, 19)))
        self.assertEqual(reader.completed_start(stamp(23, 9), "1w", stamp(27, 18, 15)), "2026-11-23")
        self.assertIsNone(reader.completed_start(stamp(27, 9), "1d", stamp(27, 18, 14)))
        self.assertEqual(reader.completed_start(stamp(27, 9), "1d", stamp(27, 18, 15)), "2026-11-27")

    def test_native_frame_excludes_duplicates_open_bars_and_invalid_prices(self):
        data = pd.DataFrame(
            [[10, 12, 8, 11, 230], [10, 12, 8, 11, 1], [10, 12, 8, 11, 1],
             [10, 12, 8, 19, 1], [10, 12, 8, 11, 1]],
            columns=["Open", "High", "Low", "Close", "Volume"],
            index=pd.DatetimeIndex(["2026-11-27 09:00", "2026-11-27 10:00", "2026-11-27 10:00",
                                    "2026-11-27 11:00", "2026-11-27 17:00"], tz=reader.IST))
        cutoff = datetime(2026, 11, 27, 17, 10, tzinfo=reader.IST)
        with patch.object(reader.bp, "Ticker") as ticker:
            ticker.return_value.history.return_value = data
            status, bars = reader.history("ARCLK", "4h", cutoff, 5)
            ticker.return_value.history.assert_called_once_with(period="6mo", interval="4h")
        self.assertEqual(status, "READY")
        self.assertEqual([r["start"] for r in bars], ["2026-11-27T06:00:00.000Z"])
        self.assertEqual(bars[0]["volume"], 230)

    def test_latest_completed_quarter_and_missing_financial_values(self):
        periods = reader.completed_quarters(date(2026, 11, 29))
        self.assertEqual(periods, [(2026, 9), (2026, 6), (2026, 3), (2025, 12)])
        self.assertEqual(reader.completed_quarters(date(2026, 1, 1))[0], (2025, 12))
        tables = reader.tables_from([
            {"itemCode": "1A", "itemDescTr": " Kasa ", "value1": None, "value2": "0"},
            {"itemCode": "1B", "itemDescTr": "Alacaklar", "value1": "120", "value2": "73"},
            {"itemCode": "3A", "itemDescTr": "Gelir", "value2": "400"},
            {"itemCode": "4A", "itemDescTr": "Akış", "value1": None},
        ], periods)
        self.assertEqual(tables["balance"]["periods"], ["2026/09", "2026/06"])
        self.assertEqual(tables["balance"]["rows"][0], {"label": "Kasa", "values": [None, 0]})
        self.assertEqual(tables["income"]["periods"], ["2026/06"])
        self.assertNotIn("cash", tables)

    def test_monitor_fundamentals_keep_the_same_reported_period(self):
        periods = [(2026, 9), (2026, 6)]
        observed_at = "2026-11-29T08:01:03.000Z"
        rows = [{"itemCode": code, "itemDescTr": label, "value1": first, "value2": second}
                for code, label, first, second in [
                    ("1BL", "Toplam Varlıklar", 500, 400),
                    ("2N", "Özkaynaklar", 100, 90),
                    ("3L", "Dönem Kârı (Zararı)", 15, 10),
                    ("4C", "İşletme Faaliyetlerinden Kaynaklanan Net Nakit", None, 30),
                ]]
        snapshot = reader.fundamental_summary(rows, periods, "XI_29", observed_at)
        self.assertEqual(snapshot["periodEnd"], "2026-09-30")
        self.assertEqual(snapshot["observedAt"], observed_at)
        self.assertIsNone(snapshot["operatingCash"])
        self.assertEqual(snapshot["roe"], 20)
        self.assertEqual(snapshot["equityRatio"], 20)
        self.assertIsNone(reader.fundamental_summary(rows, periods, "UFRS", observed_at))
        rows[2]["value1"] = None
        self.assertIsNone(reader.fundamental_summary(rows, periods, "XI_29", observed_at))

    def test_monitor_financial_ratios_use_current_columns_and_consolidated_income(self):
        periods = [(2026, 9), (2026, 6)]
        rows = [{"itemCode": code, "itemDescTr": label, "value1": value, "value2": 1000}
                for code, label, value in [
                    ("1BL", "Toplam Varlıklar", 500),
                    ("2N", "Özkaynaklar", 100),
                    ("3L", "Dönem Kârı (Zararı)", 15),
                    ("1A", "Dönen Varlıklar", 150),
                    ("2A", "Kısa Vadeli Yükümlülükler", 100),
                    ("1AA", "Nakit ve Nakit Benzerleri", 5),
                    ("2AA", "Finansal Borçlar", 30),
                    ("2BA", "Finansal Borçlar", 20),
                    ("3C", "Satış Gelirleri", 50),
                    ("3CAC", "Faiz, Ücret, Prim, Komisyon ve Diğer Gelirler", 10),
                ]]
        cutoff = "2026-11-29T08:01:03.000Z"
        snapshot = reader.fundamental_summary(rows, periods, "XI_29", cutoff)
        self.assertEqual(snapshot["currentRatio"], 1.5)
        self.assertEqual(snapshot["netDebtToEquity"], 45)
        self.assertEqual(snapshot["netProfitMargin"], 25)
        self.assertIsNone(snapshot["operatingCash"])
        rows[5]["value1"] = None
        self.assertIsNone(reader.fundamental_summary(rows, periods, "XI_29", cutoff)["netDebtToEquity"])

    def test_monitor_periods_compare_cumulative_quarters_year_on_year(self):
        self.assertEqual(reader.monitor_periods(date(2026, 11, 29)), [(2026, 9), (2026, 6), (2025, 9), (2025, 6)])
        periods = reader.monitor_periods(date(2026, 11, 29))
        rows = [{"itemCode": code, "itemDescTr": label, "value1": a, "value2": b, "value3": c, "value4": d}
                for code, label, a, b, c, d in [
                    ("1BL", "Toplam Varlıklar", 500, 450, 400, 380),
                    ("2N", "Özkaynaklar", 100, 95, 80, 78),
                    ("3L", "Dönem Kârı (Zararı)", 15, 9, 10, 7),
                    ("3C", "Satış Gelirleri", 120, 80, 100, 60),
                    ("3CAC", "Faiz, Ücret, Prim, Komisyon ve Diğer Gelirler", 0, 0, 0, 0),
                ]]
        snapshot = reader.fundamental_summary(rows, periods, "XI_29", "2026-11-29T08:01:03.000Z", 1,
                                              reader.MONITOR_COMPARISONS)
        self.assertEqual(snapshot["periodEnd"], "2026-09-30")
        self.assertEqual(snapshot["priorProfit"], 10)
        self.assertEqual(snapshot["profitGrowth"], 50)
        self.assertAlmostEqual(snapshot["revenueGrowth"], 20)
        for row in rows:
            row["value1"] = None
        snapshot = reader.fundamental_summary(rows, periods, "XI_29", "2026-11-29T08:01:03.000Z", 1,
                                              reader.MONITOR_COMPARISONS)
        self.assertEqual(snapshot["periodEnd"], "2026-06-30")
        self.assertAlmostEqual(snapshot["profitGrowth"], 9 / 7 * 100 - 100)

    def test_fiscal_quarter_uses_the_issuers_calendar(self):
        self.assertEqual(reader.completed_quarters(date(2026, 11, 29), 6),
                         [(2026, 3), (2025, 12), (2025, 9), (2025, 6)])
        self.assertEqual(reader.period_end(2026, 3, 6), date(2026, 8, 31))
        self.assertEqual(reader.period_end(2025, 12, 6), date(2026, 5, 31))
        self.assertEqual(reader.completed_quarters(date(2026, 11, 29), 2)[0], (2026, 9))
        self.assertEqual(reader.period_end(2026, 6, 2), date(2026, 7, 31))

    def test_monitor_daily_uses_the_explicitly_finalized_session(self):
        data = self.daily_frame()
        cutoff = datetime(2026, 11, 27, 18, 10, tzinfo=reader.IST)
        with patch.object(reader.bp, "Ticker") as ticker:
            ticker.return_value.history.return_value = data
            status, bars = reader.history("ARCLK", "1d", cutoff, 1, daily_through=date(2026, 11, 27))
        self.assertEqual(status, "READY")
        self.assertEqual(bars[0]["start"], "2026-11-27")
        self.assertEqual(bars[0]["close"], 20)

    def test_intraday_batch_passes_individual_dates_and_fetches_index_as_index(self):
        cutoff = datetime(2026, 11, 27, 18, 30, tzinfo=reader.IST)
        since = {"THYAO": "2026-11-26", "XU100": None}
        with patch.object(reader, "history") as history:
            history.side_effect = lambda symbol, *_args, **_options: ("READY", [{"symbol": symbol}])
            status, checked, series = reader.scan_histories(list(since), "15m", cutoff, 1100, since_by_symbol=since)
        self.assertEqual((status, checked), ("READY", 2))
        self.assertEqual(set(series), set(since))
        history.assert_any_call("THYAO", "15m", cutoff, 1100, index=False, since="2026-11-26")
        history.assert_any_call("XU100", "15m", cutoff, 1100, index=True, since=None)

    @staticmethod
    def daily_frame():
        sessions = pd.bdate_range(end="2026-11-27", periods=125, tz=reader.IST) + pd.Timedelta(hours=9)
        # A four-session final week in this fixture. Reference and stock share
        # the same exchange holiday. The current bar's high must be excluded.
        sessions = sessions[sessions.strftime("%Y-%m-%d") != "2026-11-24"]
        data = pd.DataFrame([[10, 12, 8, 10, 100]] * len(sessions),
                            columns=["Open", "High", "Low", "Close", "Volume"], index=sessions)
        data.loc["2026-11-20"] = [10, 16, 8, 14, 100]
        data.loc["2026-11-26"] = [10, 15, 8, 13, 100]
        data.loc["2026-11-27"] = [13, 99, 11, 20, 1000]
        data.loc["2026-08-12", "High"] = 25
        return data

    def test_daily_and_weekly_share_one_stock_read_and_use_all_prior_20_periods(self):
        data = self.daily_frame()
        cutoff = datetime(2026, 11, 27, 18, 15, tzinfo=reader.IST)
        with patch.object(reader.bp, "Index") as index, patch.object(reader.bp, "Ticker") as ticker:
            index.return_value.history.return_value = data
            ticker.return_value.history.return_value = data
            report = reader.opportunities(["ARCLK"], cutoff)
            index.assert_called_once_with("XU100")
            ticker.return_value.history.assert_called_once_with(period="2y", interval="1d")
        self.assertEqual((report["status"], report["checked"]), ("READY", 1))
        daily, weekly = (report["periods"][key] for key in ("daily", "weekly"))
        self.assertEqual(daily["date"], "2026-11-27")
        self.assertEqual(weekly["date"], daily["date"])
        self.assertEqual(daily["metrics"], [{"symbol": "ARCLK", "close": 20, "previousClose": 13,
                                             "priorHigh": 16, "volumeRatio": 10}])
        self.assertEqual(weekly["metrics"], [{"symbol": "ARCLK", "close": 20, "previousClose": 14,
                                              "priorHigh": 25, "volumeRatio": 2.6}])

    def test_incomplete_week_excludes_even_its_available_sessions(self):
        data = self.daily_frame()
        # At 18:29 Istanbul actual time the 15-minute delay puts the source
        # cutoff at 18:14, one minute before a final bar can be used.
        cutoff = datetime(2026, 11, 27, 18, 14, tzinfo=reader.IST)
        with patch.object(reader.bp, "Index") as index, patch.object(reader.bp, "Ticker") as ticker:
            index.return_value.history.return_value = data
            ticker.return_value.history.return_value = data
            periods = reader.opportunities(["ARCLK"], cutoff)["periods"]
        self.assertEqual(periods["daily"]["date"], "2026-11-26")
        self.assertEqual(periods["weekly"]["date"], "2026-11-20")
        self.assertEqual(periods["daily"]["metrics"][0]["close"], 13)
        self.assertEqual(periods["weekly"]["metrics"][0]["close"], 14)

    def test_week_with_friday_holiday_uses_last_observed_session_date(self):
        data = self.daily_frame().iloc[:-1]
        cutoff = datetime(2026, 11, 29, 12, tzinfo=reader.IST)
        with patch.object(reader.bp, "Index") as index, patch.object(reader.bp, "Ticker") as ticker:
            index.return_value.history.return_value = data
            ticker.return_value.history.return_value = data
            weekly = reader.opportunities(["ARCLK"], cutoff)["periods"]["weekly"]
        self.assertEqual(weekly["date"], "2026-11-26")
        self.assertEqual(weekly["metrics"][0]["close"], 13)
        self.assertEqual(weekly["metrics"][0]["volumeRatio"], 0.6)

    def test_duplicate_or_absent_session_and_unreported_lots_only_exclude_affected_window(self):
        data = self.daily_frame()
        cutoff = datetime(2026, 11, 29, 12, tzinfo=reader.IST)
        old_day = data.index.strftime("%F") == "2026-08-12"
        short = data.loc[~old_day]
        duplicate = data.loc[old_day].copy()
        duplicate.index += pd.Timedelta(hours=1)
        without_lots = data.copy()
        without_lots.loc[old_day, "Volume"] = 0
        with patch.object(reader.bp, "Index") as index, patch.object(reader.bp, "Ticker") as ticker:
            index.return_value.history.return_value = data
            for prices in (short, pd.concat([data, duplicate]), without_lots, data.tail(21)):
                ticker.return_value.history.return_value = prices
                report = reader.opportunities(["ARCLK"], cutoff)
                self.assertEqual(len(report["periods"]["daily"]["metrics"]), 1)
                self.assertEqual(report["periods"]["weekly"]["metrics"], [])
            ticker.return_value.history.return_value = data.tail(20)
            self.assertEqual(reader.opportunities(["ARCLK"], cutoff)["status"], "NO_DATA")
            index.return_value.history.return_value = pd.concat([data, duplicate])
            invalid = reader.opportunities(["ARCLK"], cutoff)
            self.assertEqual((invalid["status"], invalid["checked"]), ("SCHEMA_ERROR", 0))

    def test_rate_limit_stops_remaining_batch_visits_and_preserves_returned_metrics(self):
        data = self.daily_frame()
        cutoff = datetime(2026, 11, 29, 12, tzinfo=reader.IST)

        def stock(symbol):
            if symbol == "LIMIT":
                raise RuntimeError("HTTP 429")
            self.assertEqual(symbol, "OK")
            return index.return_value

        with patch.object(reader.bp, "Index") as index, patch.object(reader.bp, "Ticker", side_effect=stock) as ticker:
            index.return_value.history.return_value = data
            report = reader.opportunities(["OK", "LIMIT", "UNUSED"], cutoff)
        self.assertEqual(ticker.call_count, 2)
        self.assertEqual((report["status"], report["checked"]), ("RATE_LIMITED", 2))
        self.assertEqual([m["symbol"] for m in report["periods"]["weekly"]["metrics"]], ["OK"])


if __name__ == "__main__":
    unittest.main()
