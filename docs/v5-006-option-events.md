# V5-006: option event risk
- SEC EDGAR disclosure cache, Alpaca Market Data news (/v1beta1/news), FMP earnings-calendar and economic-calendar.
- Configure locally via MEMOBOT_FMP_API_KEY (or FMP_API_KEY); never commit or display keys. Entitlement and live access are not verified by CI. Calendar calls are cached for two hours with 15 minute retry on failure.
- Unknown/unavailable coverage blocks new virtual recommendations. Existing virtual position follow remains independent. ETF SEC exception only for the fixed ETF universe.
- Earnings date-only blackout: prior day through two upcoming days. US high-impact macro: 60 min before through 30 min after. Material SEC filings and deterministic severe headline patterns are risk filters, not sentiment forecasts.
- All times are checked at observation; news pagination is bounded and incomplete coverage blocks. Calendar snapshots are provider-reported schedules, not a guarantee of completeness or confirmation. Long-dated earnings exposure, full news sentiment, exchange-specific event calendars and backtesting are not included.
- References: https://docs.alpaca.markets/us/reference/news-3 ; https://site.financialmodelingprep.com/developer/docs/stable/earnings-calendar ; https://site.financialmodelingprep.com/developer/docs/stable/economics-calendar
