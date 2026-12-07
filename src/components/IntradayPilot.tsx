import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { intradayBenchmark, intradayPilotPath, intradayReplayStrategies } from '../../shared/intraday-pilot'
import { isMarketCandleFrame, marketCandleFrames } from '../../shared/market-candles'
import type { PilotBacktestView } from '../../shared/intraday-pilot'
import { change, dateText, integer, number, shortTime } from '../data/format'
import { Badge, Field, PanelHeading } from './ui'

const statuses: Record<PilotBacktestView['status'], string> = {
  WAITING: 'BIST listesi bekleniyor', COLLECTING: 'Mumlar alınıyor', READY: 'Son mumlar kayıtlı',
  PARTIAL: 'Veri eksikleri var', UNAVAILABLE: 'Arşiv güncellenemedi',
}

const pageSize = 20

export function IntradayPilot() {
  const [loaded, setLoaded] = useState<{ query: string; data: PilotBacktestView }>()
  const [failed, setFailed] = useState(false)
  const [params, setParams] = useSearchParams()
  const symbol = params.get('hisse') ?? 'THYAO'
  const strategy = params.get('strateji') === 'S01' ? 'S01' : 'EMA'
  const period = params.get('periyot')
  const frame = isMarketCandleFrame(period) ? period : '15m'
  const from = params.get('ilk')
  const through = params.get('son')
  const search = new URLSearchParams({ symbol, strategy, frame })
  if (from) search.set('from', from)
  if (through) search.set('through', through)
  const query = search.toString()
  const data = loaded?.data
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  const stocks = data?.coverage.filter(row => row.symbol !== intradayBenchmark) ?? []
  const archived = stocks.filter(row => row.total > 0).length
  const current = stocks.filter(row => row.last && data?.latestExpected && row.last >= data.latestExpected).length
  const matched = data?.coverage.filter(row => row.symbol.includes(filter) ||
    row.symbol === intradayBenchmark && 'BIST 100'.includes(filter)) ?? []
  const pages = Math.max(1, Math.ceil(matched.length / pageSize))
  const shown = Math.min(page, pages - 1)
  const result = loaded?.query === query && data?.result?.symbol === symbol ? data.result : undefined

  function select(key: 'hisse' | 'strateji' | 'periyot', value: string) {
    setParams(current => {
      const next = new URLSearchParams(current)
      next.set(key, value)
      return next
    }, { replace: true })
  }

  useEffect(() => {
    const cancel = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const response = await fetch(intradayPilotPath + '?' + query, {
          signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(8_000)]), cache: 'no-store',
        })
        if (!response.ok) throw new Error()
        const next = await response.json() as PilotBacktestView
        if (!cancel.signal.aborted) {
          setLoaded({ query, data: next })
          setFailed(false)
        }
      } catch {
        if (!cancel.signal.aborted) setFailed(true)
      } finally {
        if (!cancel.signal.aborted) timer = setTimeout(load, 15_000)
      }
    }
    void load()
    return () => { cancel.abort(); clearTimeout(timer) }
  }, [query])

  return <section className="panel fundamental-panel" aria-label="BIST Tüm yerel backtest">
    <PanelHeading title="BIST Tüm · 15 dakikalık arşiv" description="borsapy · Yerel SQLite · BIST 100 kıyası"
      actions={data && <Badge tone={data.status === 'READY' ? 'teal' : 'orange'} dot>{statuses[data.status]}</Badge>} />
    <div className="fundamental-body">
      {failed && <p role="alert">Yerel mum arşivi okunamadı. Ekran tekrar kontrol edecek.</p>}
      {!data && !failed && <p role="status">Yerel arşiv okunuyor…</p>}
      {data && <>
        <dl className="fundamental-scores">
          <div><dt>Güncel BIST Tüm listesi</dt><dd>{integer(stocks.length)} hisse</dd></div>
          <div><dt>Arşivde fiyatı olan</dt><dd>{integer(archived)} / {integer(stocks.length)}</dd></div>
          <div><dt>Son mum kayıtlı</dt><dd>{integer(current)} / {integer(stocks.length)}</dd></div>
          <div><dt>Beklenen son mum</dt><dd>{shortTime(data.latestExpected ?? undefined)}</dd></div>
        </dl>
        {data.universeDate && <p>Evren güncellemesi {dateText(data.universeDate)}. Bot, açıkken yeni mumları gruplar halinde ekler.</p>}
        <div className="fundamental-controls">
          <Field label="Arşivde sembol ara"><input aria-label="Arşivde sembol ara" value={filter}
            onChange={event => { setFilter(event.target.value.toLocaleUpperCase('en-US').trim()); setPage(0) }} /></Field>
        </div>
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="BIST Tüm mum arşivi">
          <table className="fundamental-table">
            <thead><tr><th scope="col">Sembol</th><th scope="col">Kayıtlı mum</th><th scope="col">İlk mum</th>
              <th scope="col">Son mum</th><th scope="col">Son seans kapsamı</th></tr></thead>
            <tbody>{matched.slice(shown * pageSize, (shown + 1) * pageSize).map(row => <tr key={row.symbol}>
              <th scope="row">{row.symbol === intradayBenchmark ? 'BIST 100' : row.symbol}</th><td>{integer(row.total)}</td>
              <td>{shortTime(row.first ?? undefined)}</td><td>{shortTime(row.last ?? undefined)}</td>
              <td>{row.latestSession}/{data.expected}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {!matched.length && <p role="status">Arşiv listesinde eşleşen sembol yok.</p>}
        {pages > 1 && <div className="fundamental-controls">
          <button type="button" className="button secondary small" disabled={shown === 0} onClick={() => setPage(shown - 1)}>Önceki</button>
          <span>{shown + 1} / {pages}</span>
          <button type="button" className="button secondary small" disabled={shown + 1 >= pages} onClick={() => setPage(shown + 1)}>Sonraki</button>
        </div>}
        <h3 id="yerel-backtest" tabIndex={-1}>Yerel strateji testi</h3>
        <div className="fundamental-controls">
          <Field label="Yerel backtest stratejisi">
            <select aria-label="Yerel backtest stratejisi" value={strategy} onChange={event => select('strateji', event.target.value)}>
              {Object.entries(intradayReplayStrategies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
          <Field label="Yerel mum periyodu">
            <select aria-label="Yerel mum periyodu" value={frame} onChange={event => select('periyot', event.target.value)}>
              {Object.entries(marketCandleFrames).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="Backtest hissesi">
            <select aria-label="Backtest hissesi" disabled={!stocks.length} value={symbol}
              onChange={event => select('hisse', event.target.value)}>
              {!stocks.some(row => row.symbol === symbol) && <option value={symbol} disabled>{symbol}</option>}
              {stocks.map(row => <option key={row.symbol} value={row.symbol}>{row.symbol}</option>)}
            </select>
          </Field>
        </div>
        {from && through && <p>Seçili tarih aralığı {dateText(from)} – {dateText(through)}. <button type="button"
          className="button secondary small" onClick={() => setParams(current => {
            const next = new URLSearchParams(current)
            next.delete('ilk')
            next.delete('son')
            return next
          }, { replace: true })}>Tüm arşivi kullan</button></p>}
        <p>{strategy === 'S01' && 'AlphaTrend ATR-SMA 14, MFI 14 ve 1 katsayı kullanır. '}
          Yukarı kesişimden sonra 15 dakika veri gecikmesi varsayılır. Giriş, karar anından sonraki ilk mumun açılışıdır.
          {frame === '15m' ? ' Aynı seanstaki dördüncü mumun kapanışında ölçüm biter.' : ' Ölçüm dördüncü mumun kapanışına kadar sürer.'}
          {' '}Getiri komisyon ve kayma öncesidir.</p>
        {frame !== '15m' && <p>Üst periyotlar eksiksiz 15 dakikalık sürekli işlem mumlarından hesaplanır. Açılış ve kapanış müzayedeleri kapsam dışıdır.</p>}
        {result ? <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Yerel backtest sonuçları">
          <table className="fundamental-table">
            <thead><tr><th scope="col">Hisse</th><th scope="col">Arşiv mumu</th><th scope="col">Değerlendirilen</th><th scope="col">Ölçülen / sinyal</th>
              <th scope="col">Ortalama getiri</th><th scope="col">BIST 100 farkı</th><th scope="col">Endeks eşleşmesi</th></tr></thead>
            <tbody><tr>
              <th scope="row">{result.symbol}</th><td>{integer(result.bars)}</td><td>{integer(result.evaluated)}</td>
              <td>{result.measured}/{result.signals}</td>
              <td>{result.meanReturn === null ? '—' : change(result.meanReturn)}</td>
              <td>{result.meanExcess === null ? '—' : number(result.meanExcess) + ' yüzde puan'}</td>
              <td>{result.benchmarkMatched}/{result.measured}</td>
            </tr></tbody>
          </table>
        </div> : <p role="status">{!stocks.length ? 'BIST Tüm listesi bekleniyor.' :
          stocks.some(row => row.symbol === symbol) ? 'Seçili hissenin sonucu okunuyor…' :
            'Bu hisse güncel BIST Tüm listesinde bulunamadı.'}</p>}
        {result?.bars === 0 && <p role="status">Seçilen dönem için bu hissenin arşivde mumu yok.</p>}
        {result && result.bars > 0 && result.evaluated === 0 && <p role="status">Kurala uygun ardışık mum ve hacim kapsamı yetersiz.</p>}
        <p>Geçmiş mumlarda hesaplanan deneme sinyalleri. Kaynakta tam kurumsal işlem düzeltmesi doğrulanmadı.</p>
      </>}
    </div>
  </section>
}
