import { ArrowLeft, BookmarkCheck, BookmarkPlus, ChartCandlestick } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { isWatchSymbol } from '../data/watchlists'
import { StockNewsFeed } from '../components/BistNews'
import { ResearchStock } from './Research'
import { BorsapyCompany } from '../components/BorsapyCompany'
import { DecisionPanel } from '../components/DecisionPanel'
import { FundamentalAnalysis } from '../components/FundamentalAnalysis'
import { EmptyState, PageHeader, PanelHeading, PeriodToggle } from '../components/ui'
import { WatchCandidateTable } from '../components/MonitorReports'
import type { Period } from '../data/types'
import { useWorkspace } from '../workspace'

function Detail({ symbol }: { symbol: string }) {
  const { activeWatchlist, toggleWatch, monitor } = useWorkspace()
  const [period, setPeriod] = useState<Period>('daily')
  const candidate = monitor.view?.candidates.find((item) => item.symbol === symbol)
  const instrument = monitor.view?.universe?.find((item) => item.symbol === symbol) ?? candidate ??
    monitor.view?.evaluations.find((item) => item.symbol === symbol)
  const inList = activeWatchlist.symbols.includes(symbol)
  const frame = period === 'daily' ? '1d' : '1w'

  return (
    <div className="page-stack detail-page">
      <Link to="/" className="back-link"><ArrowLeft size={16} /> Otomatik taramaya dön</Link>
      <PageHeader title={symbol} description={[instrument?.name, instrument?.sector].filter(Boolean).join(' · ') || undefined} actions={<>
        <Link className="button secondary" to={'/fiyatlar?' + new URLSearchParams({ symbol, frame }).toString()}>
          <ChartCandlestick size={16} /> Piyasa fiyatları
        </Link>
        <button type="button" className="button secondary" aria-pressed={inList} onClick={() => toggleWatch(symbol)} title={activeWatchlist.name}>
          {inList ? <BookmarkCheck size={17} /> : <BookmarkPlus size={17} />}
          {inList ? 'Listeden çıkar' : 'İzleme listesine ekle'}
        </button>
      </>} />
      {candidate && (
        <section className="panel fundamental-panel">
          <PanelHeading title="Otomatik tarama adayı" />
          <div className="fundamental-body"><WatchCandidateTable candidates={[candidate]} /></div>
        </section>
      )}
      <section className="panel fundamental-panel">
        <PanelHeading title="Mum aralığı" actions={<PeriodToggle value={period} onChange={setPeriod} />} />
      </section>
      <ResearchStock key={symbol+"-research"} symbol={symbol} />
      <BorsapyCompany key={symbol} symbol={symbol} frame={frame} />
      <DecisionPanel symbol={symbol} initialPeriod={period} />
      <FundamentalAnalysis symbol={symbol} />
      <StockNewsFeed symbol={symbol} />
    </div>
  )
}

export function StockDetail() {
  const { symbol } = useParams()
  const normalized = symbol?.toUpperCase()
  return isWatchSymbol(normalized) ? <Detail key={normalized} symbol={normalized} /> : (
    <section className="panel"><EmptyState title="Geçersiz hisse kodu"
      action={<Link to="/" className="button primary">Otomatik taramaya dön</Link>} /></section>
  )
}
