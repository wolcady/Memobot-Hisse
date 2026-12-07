import { ExternalLink, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { bist100PilotSymbols } from '../../shared/bist100'
import { borsapyPath } from '../../shared/borsapy'
import type { BorsapyCatalog } from '../../shared/borsapy'
import { isMarketCandleFrame, marketCandleFrames } from '../../shared/market-candles'
import type { MarketCandleFrame } from '../../shared/market-candles'
import { BistMarketCandles } from '../components/BistMarketCandles'
import { BorsapyCompany } from '../components/BorsapyCompany'
import { BistMarketEod } from '../components/BistMarketEod'
import { Field, PageHeader, PanelHeading, Select } from '../components/ui'
import { useWorkspace } from '../workspace'

const validSymbol = (symbol: string) => /^[A-Z0-9]{1,16}$/.test(symbol)
const frameOptions = (Object.keys(marketCandleFrames) as MarketCandleFrame[]).map(value => ({
  value, label: marketCandleFrames[value].label,
}))
export function MarketPrices() {
  const { activeWatchlist } = useWorkspace()
  const [params, setParams] = useSearchParams()
  const selected = params.get('symbol')?.toUpperCase() ?? ''
  const symbol = validSymbol(selected) ? selected : activeWatchlist.symbols.find(validSymbol) ?? 'THYAO'
  const selectedFrame = params.get('frame')
  const frame = isMarketCandleFrame(selectedFrame) ? selectedFrame : '15m'
  const [entry, setEntry] = useState<{ symbol: string; value: string }>()
  const [catalog, setCatalog] = useState<BorsapyCatalog>()
  useEffect(() => {
    const cancel = new AbortController()
    fetch(borsapyPath + '?view=catalog', { signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(45_000)]) })
      .then(r => r.ok ? r.json() as Promise<BorsapyCatalog> : undefined)
      .then(data => { if (data && !cancel.signal.aborted) setCatalog(data) }).catch(() => {})
    return () => cancel.abort()
  }, [])
  const listed = [...new Set([...(catalog?.members ?? bist100PilotSymbols), ...(catalog?.all ?? [])])]
  const address = 'https://www.tradingview.com/chart/?' + new URLSearchParams({
    symbol: 'BIST:' + symbol, interval: marketCandleFrames[frame].resolution,
  }).toString()

  return (
    <div className="page-stack market-prices-page">
      <PageHeader title="Piyasa Fiyatları" description="BIST 100 için kapanmış mumları sorgula ve hisse grafiğini aç."
        actions={<Link className="button secondary" to="/kapanis-listeleri">Kayıtlı kapanış listeleri</Link>} />
      <section className="panel fundamental-panel" aria-label="Hisse ve mum periyodu">
        <PanelHeading title={`${symbol} · ${marketCandleFrames[frame].label}`} actions={
          <a className="button secondary small" href={address} target="_blank" rel="noreferrer">TradingView'de grafiği aç <ExternalLink size={14} /></a>
        } />
        <div className="fundamental-body">
          <form className="fundamental-controls prices-controls" onSubmit={(event) => {
            event.preventDefault()
            const value = (entry?.symbol === symbol ? entry.value : symbol).trim().toUpperCase()
            if (validSymbol(value)) setParams({ symbol: value, frame })
          }}>
            <Field label="BIST sembolü">
              <input aria-label="BIST sembolü" list="bist100-symbols" value={entry?.symbol === symbol ? entry.value : symbol} maxLength={16}
                pattern="[A-Za-z0-9]{1,16}" required onChange={(event) => setEntry({ symbol, value: event.target.value })} />
              <datalist id="bist100-symbols">
                {listed.map(item => <option key={item} value={item} />)}
              </datalist>
            </Field>
            <Field label="Mum periyodu">
              <Select value={frame} onChange={value => setParams({ symbol, frame: value })} options={frameOptions} />
            </Field>
            <button type="submit" className="button secondary"><Search size={16} /> Hisseyi seç</button>
          </form>
          {catalog?.status === 'READY' && <p>BIST 100 listesinde {catalog.members.length} hisse{catalog.all.length > 0 && ' · BIST Tüm listesinde ' + catalog.all.length + ' hisse'}.</p>}
        </div>
      </section>
      <BistMarketCandles frame={frame} />
      <BorsapyCompany symbol={symbol} frame={frame} />
      <BistMarketEod />
    </div>
  )
}
