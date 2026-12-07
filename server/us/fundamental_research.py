import asyncio
import json
import math
import sys
from contextlib import redirect_stdout
from importlib.metadata import version


async def openbb(request):
    from openbb_sec.models.balance_sheet import SecBalanceSheetFetcher
    from openbb_sec.models.cash_flow import SecCashFlowStatementFetcher
    from openbb_sec.models.income_statement import SecIncomeStatementFetcher
    from openbb_sec.utils.definitions import HEADERS, SEC_HEADERS

    for headers in (HEADERS, SEC_HEADERS):
        headers["User-Agent"] = "MemoBot Hisse " + request["contact"]

    fields = (
        (SecIncomeStatementFetcher, {"revenue": "total_revenue", "netIncome": "net_income"}),
        (SecCashFlowStatementFetcher, {"operatingCashFlow": "net_cash_from_operating_activities"}),
        (SecBalanceSheetFetcher, {
            "cashAndEquivalents": "cash_and_equivalents", "assets": "total_assets",
            "liabilities": "total_liabilities",
        }),
    )
    metrics = {}
    for fetch, mapping in fields:
        results = await fetch.fetch_data({
            "symbol": request["symbol"], "period": "annual", "limit": 3,
            "pit_mode": True, "include_preliminary": False,
        })
        rows = [item.model_dump(mode="json") for item in results]
        matches = [row for row in rows if row.get("period_ending") == request["fiscalEnd"]
                   and row.get("reported_currency") == "USD"]
        for name, field in mapping.items():
            value = matches[0].get(field) if len(matches) == 1 else None
            metrics[name] = value if type(value) in (float, int) and math.isfinite(value) else None
    return {"version": version("openbb-sec"), "metrics": metrics}


def tradingagents(request):
    from langchain_core.messages import HumanMessage
    from langchain_openai import ChatOpenAI
    from tradingagents.agents.analysts.fundamentals_analyst import create_fundamentals_analyst
    from tradingagents.agents.analysts.turn import WRAP_UP

    model = ChatOpenAI(model=request["model"], api_key=request["key"],
                       base_url="https://api.openai.com/v1", timeout=45, max_retries=0, max_tokens=1600)
    evidence = json.dumps({"annual": request["evidence"], "filing_metadata_at_scan": request["filings"]},
                          ensure_ascii=False, allow_nan=False)
    note = (
        "Write in Turkish. Use only the attached MemoBot SEC readings as evidence. "
        "Explain trends, strengths, risks and missing data. Cite filing dates where supported. "
        "The recent filings contain form metadata only. Do not infer a filing's content from its category. "
        "Do not generate an order, price target or trading recommendation. Evidence follows:\n" + evidence
    )
    analyst = create_fundamentals_analyst(model)
    result = analyst({
        "trade_date": request["day"],
        "instrument_context": "US listed stock ticker: " + request["evidence"]["symbol"],
        "messages": [HumanMessage(content=note), HumanMessage(content=WRAP_UP)],
    })
    report = result["fundamentals_report"]
    if isinstance(report, list):
        report = "\n".join(block["text"] for block in report if isinstance(block, dict) and isinstance(block.get("text"), str))
    if not isinstance(report, str) or not report.strip():
        raise ValueError("Empty report")
    return {"version": version("tradingagents"), "text": report.strip()[:12000]}


if __name__ == "__main__":
    try:
        request = json.load(sys.stdin)
        with redirect_stdout(sys.stderr):
            if request["action"] == "openbb":
                result = asyncio.run(openbb(request))
            else:
                result = tradingagents(request)
        print(json.dumps(result, ensure_ascii=True, allow_nan=False))
    except ImportError:
        print('{"error":"dependency"}')
    except Exception:
        print('{"error":"provider"}')
