using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using QuantConnect;
using QuantConnect.Data.Market;
using QuantConnect.Orders;
using QuantConnect.Orders.Fees;
using QuantConnect.Orders.Slippage;
using QuantConnect.Securities;

static class Program
{
    private static decimal D(JsonElement x, string name) => x.GetProperty(name).GetDecimal();
    private static long L(JsonElement x, string name) => x.GetProperty(name).GetInt64();
    private static void Require(bool condition, string label)
    {
        if (!condition) throw new InvalidOperationException(label);
    }
    private static void Near(decimal actual, decimal expected, string label)
    {
        Require(Math.Abs(actual - expected) <= 0.00000001m, label);
    }
    private static DateTime At(long millis) => DateTimeOffset.FromUnixTimeMilliseconds(millis).UtcDateTime;
    public static int Main(string[] args)
    {
        if (args.Length != 1) return 2;
        try
        {
            Run(args[0]);
            return 0;
        }
        catch (Exception e)
        {
            Console.WriteLine("VAL001_LEAN_COMPARATOR_FAIL " + e.GetType().Name + ": " + e.Message);
            return 1;
        }
    }
    private static void Run(string path)
    {
        using var document = JsonDocument.Parse(File.ReadAllText(path));
        var fixture = document.RootElement;
        Require(fixture.GetProperty("synthetic").GetBoolean() && L(fixture, "schema") == 1 && L(fixture, "seed") == 1729, "fixture identity");
        var cost = fixture.GetProperty("cost");
        decimal slipRate = D(cost, "slippageBps") / 10000m;
        decimal commission = D(cost, "commissionBps") / 10000m;
        Require(slipRate == 0.002m && commission == 0.001m, "cost identity");
        var rows = fixture.GetProperty("rows");
        Require(rows.GetArrayLength() == 12, "fixture length");
        // Avoid external map-file resolution. Currency conversion is actual LEAN CashBook, USD only.
        var symbol = new Symbol(SecurityIdentifier.GenerateEquity("SYNTH", Market.USA, false), "SYNTH");
        var time = new TimeKeeper(At(L(rows[0], "start")), TimeZones.Utc);
        var securities = new SecurityManager(time);
        var transactions = new SecurityTransactionManager(null, securities);
        var portfolio = new SecurityPortfolioManager(securities, transactions, new AlgorithmSettings());
        var initial = D(fixture, "initialCash");
        Require(initial == 1000m, "initial cash identity");
        portfolio.SetCash(initial);
        var security = new Security(symbol, SecurityExchangeHours.AlwaysOpen(TimeZones.Utc),
            portfolio.CashBook["USD"], SymbolProperties.GetDefault("USD"), portfolio.CashBook,
            RegisteredSecurityDataTypesProvider.Null, new SecurityCache());
        securities.Add(security);
        var slippage = new ConstantSlippageModel(slipRate);
        int fills = 0, points = 0;
        decimal expectedPosition = 0m, fees = 0m, maxEquityError = 0m, maxCashError = 0m;
        long previous = -1;
        foreach (var row in rows.EnumerateArray())
        {
            int i = points;
            long start = L(row, "start");
            Require(L(row, "index") == i && start > previous, "row order " + i);
            previous = start;
            var qty = D(row, "signedQty");
            var expected = row.GetProperty("expectedFill");
            if (qty != 0m)
            {
                bool buy = qty > 0m;
                Require(buy ? L(row, "slot") == 1 : L(row, "slot") == 2, "fill slot " + i);
                long millis = buy ? start : start + 900000;
                var utc = At(millis);
                var raw = D(row, buy ? "open" : "close");
                var priorCash = portfolio.Cash;
                time.SetUtcDateTime(utc);
                security.SetMarketPrice(new Tick(utc, symbol, "", "", 1m, raw));
                var order = new MarketOrder(symbol, qty, utc);
                decimal slip = slippage.GetSlippageApproximation(security, order);
                Near(slip, raw * slipRate, "slippage " + i);
                decimal px = raw + (buy ? slip : -slip);
                // Fixture commission is a percentage of slipped notional; constant fee model applies that per-fill amount.
                decimal feeAmount = Math.Abs(qty * px) * commission;
                var fee = new ConstantFeeModel(feeAmount, "USD").GetOrderFee(new OrderFeeParameters(security, order));
                var direction = buy ? OrderDirection.Buy : OrderDirection.Sell;
                var fill = new OrderEvent(++fills, symbol, utc, OrderStatus.Filled, direction, px, qty, fee);
                portfolio.ProcessFills(new List<OrderEvent> { fill });
                Require(expected.ValueKind == JsonValueKind.Object, "expected fill " + i);
                Require(expected.GetProperty("side").GetString() == (fill.Direction == OrderDirection.Buy ? "BUY" : "SELL"), "side " + i);
                Near(Math.Abs(fill.FillQuantity), D(expected, "qty"), "qty " + i);
                Near(raw, D(expected, "rawPrice"), "raw price " + i);
                Require(new DateTimeOffset(fill.UtcTime).ToUnixTimeMilliseconds() == L(expected, "at"), "timestamp " + i);
                Near(portfolio.Cash - priorCash, D(expected, "cashDelta"), "fill cash delta " + i);
                fees += feeAmount;
                expectedPosition += qty;
            }
            else Require(expected.ValueKind == JsonValueKind.Null, "unexpected fill " + i);
            var closeTime = At(start + 900000);
            time.SetUtcDateTime(closeTime);
            security.SetMarketPrice(new Tick(closeTime, symbol, "", "", 1m, D(row, "close")));
            portfolio.InvalidateTotalPortfolioValue();
            Near(security.Holdings.Quantity, expectedPosition, "position " + i);
            maxCashError = Math.Max(maxCashError, Math.Abs(portfolio.Cash - D(row, "expectedCash")));
            maxEquityError = Math.Max(maxEquityError, Math.Abs(portfolio.TotalPortfolioValue - D(row, "expectedEquity")));
            Near(portfolio.Cash, D(row, "expectedCash"), "cash " + i);
            Near(portfolio.TotalPortfolioValue, D(row, "expectedEquity"), "equity " + i);
            points++;
        }
        Require(fills == 6 && points == 12 && security.Holdings.Quantity == 0m, "final position/count");
        Near(portfolio.TotalFees, fees, "fees");
        Near(portfolio.TotalPortfolioValue, portfolio.Cash, "flat equity");
        Console.WriteLine("VAL001_LEAN_RESULT " + JsonSerializer.Serialize(new {
            status = "PASS", scope = "patched-source Common chronological portfolio fills; external order input",
            fills, points, finalCash = portfolio.Cash, finalEquity = portfolio.TotalPortfolioValue,
            totalFees = portfolio.TotalFees, maxCashError, maxEquityError
        }));
    }
}
