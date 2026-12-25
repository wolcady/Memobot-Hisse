"""BIST gecmis veri indirmesinden ONCE cevaplanmasi gereken tek soru: indirilen fiyatlar
neyi temsil ediyor?

server/bist/borsapy_reader.py:256 kendi yorumunda gunluk serinin "split-adjusted" oldugunu
soyluyor. Geri duzeltilmis bir seri, gecmis cubuklari bugun bilinen sermaye islemlerine gore
yeniden yazar: 2023 cubugunu bugun indirdiginizde icinde 2025 bolunmesi vardir. Boyle bir seriyi
"o gun bilinen fiyat" diye damgalamak, bilinmeyen bir sayiyi bilinmis gibi gostermek olur --
research_prices.observed sutununun tam olarak engellemek icin var oldugu sey.

Bu probe hicbir sey indirip arsivlemez. Yalniz olcer:
  1. borsapy'nin history() imzasi duzeltmesiz (unadjusted) veri istemeye izin veriyor mu,
  2. veriyor ise duzeltilmis ve duzeltilmemis seri gercekten farkli mi,
  3. seri ne kadar geriye gidiyor.

Arsiv write-once (INSERT OR IGNORE, anahtar symbol+day) oldugu icin yanlis damgalanmis bir
indirme kalicidir; bu yuzden olcum indirmeden once gelir.
"""
import inspect
import json
import sys


def signature_report():
    """history() hangi duzeltme secenegini kabul ediyor? Tahmin degil, imzadan okunur."""
    import borsapy as bp
    report = {}
    for name, factory in (('Ticker', bp.Ticker), ('Index', getattr(bp, 'Index', None))):
        if factory is None:
            report[name] = {'present': False}
            continue
        try:
            sig = inspect.signature(factory.history)
            params = list(sig.parameters)
        except (TypeError, ValueError) as err:
            report[name] = {'present': True, 'signatureError': str(err)}
            continue
        report[name] = {
            'present': True,
            'parameters': params,
            # Bu iki ad varsa duzeltmesiz indirme mumkun demektir.
            'acceptsAutoAdjust': 'auto_adjust' in params,
            'acceptsActions': 'actions' in params,
        }
    return report


def adjustment_report(symbol, start):
    """Duzeltilmis ve duzeltilmemis seri ayni mi? Ayniysa ya bolunme olmamistir ya da
    secenek yok sayilmistir; ikisi farkli sonuclardir ve ayri raporlanir."""
    import borsapy as bp
    out = {'symbol': symbol, 'start': start}
    ticker = bp.Ticker(symbol)
    try:
        adjusted = ticker.history(start=start, interval='1d')
    except Exception as err:
        return {**out, 'adjustedError': str(err)[:200]}
    out['adjustedRows'] = int(len(adjusted))
    if len(adjusted):
        out['adjustedFirstDay'] = str(adjusted.index[0])
        out['adjustedFirstClose'] = float(adjusted['Close'].iloc[0])
        out['adjustedLastDay'] = str(adjusted.index[-1])

    params = inspect.signature(bp.Ticker.history).parameters
    if 'auto_adjust' not in params:
        # Secenek yoksa duzeltmesiz indirme bu paketle mumkun degildir; uydurulmaz.
        out['unadjusted'] = 'PARAMETER_NOT_SUPPORTED'
        return out
    try:
        raw = ticker.history(start=start, interval='1d', auto_adjust=False)
    except Exception as err:
        return {**out, 'unadjustedError': str(err)[:200]}
    out['unadjustedRows'] = int(len(raw))
    if len(raw):
        out['unadjustedFirstClose'] = float(raw['Close'].iloc[0])
    if len(adjusted) and len(raw):
        first_adj = float(adjusted['Close'].iloc[0])
        first_raw = float(raw['Close'].iloc[0])
        out['firstCloseDiffers'] = first_adj != first_raw
        # Oran, kac kat duzeltme uygulandigini gosterir; 1.0 ise bu aralikta islem yok.
        out['adjustmentRatio'] = round(first_raw / first_adj, 6) if first_adj else None
    return out


def main():
    if len(sys.argv) < 3:
        print(json.dumps({'outcome': 'USAGE', 'usage': 'bist_history_probe.py <symbol> <start YYYY-MM-DD>'}))
        return 2
    symbol, start = sys.argv[1], sys.argv[2]
    try:
        result = {
            'outcome': 'PROBE_COMPLETE_NOT_AN_ARCHIVE_WRITE',
            'signature': signature_report(),
            'adjustment': adjustment_report(symbol, start),
        }
    except ImportError as err:
        result = {'outcome': 'BORSAPY_MISSING', 'detail': str(err)[:200]}
    except Exception as err:  # probe hicbir kosulda cagirani cokertmez
        result = {'outcome': 'PROBE_FAILED', 'detail': str(err)[:300]}
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
