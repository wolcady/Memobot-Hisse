import {
  ArrowDown, ArrowDownUp, ArrowRight, ArrowUp, Bell, BellOff, ChevronLeft, ChevronRight,
  LayoutGrid, List, Search, Trash2, TrendingDown, TrendingUp,
} from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { candidateLabels, change, confidenceLabels, number, shortTime } from '../data/format'
import type { CandidateStatus, Confidence, Period, ScanResult, Stock, Tone } from '../data/types'
import { Badge, EmptyState, PanelHeading, Select, signalNote } from './ui'
import type { Option } from './ui'

const confidenceTone: Record<Confidence, Tone> = { high: 'teal', medium: 'orange', low: 'red' }
const statusTone: Record<CandidateStatus, Tone> = { buy: 'green', watch: 'orange', excluded: 'muted' }

export function ConfidenceLabel({ value }: { value: Confidence }) {
  return <span className={`confidence-label tone-${confidenceTone[value]}`} title={signalNote}><span className="status-dot" />{confidenceLabels[value]}</span>
}

export function CandidateBadge({ status }: { status: CandidateStatus }) {
  return <Badge tone={statusTone[status]} dot>{candidateLabels[status]}</Badge>
}

export function PriceChange({ value, withIcon = false }: { value: number; withIcon?: boolean }) {
  const Icon = value < 0 ? TrendingDown : TrendingUp
  return (
    <span className={`price-change mono ${value > 0 ? 'positive' : value < 0 ? 'negative' : ''}`}>
      {withIcon && value !== 0 && <Icon size={14} aria-hidden="true" />}{change(value)}
    </span>
  )
}

export function TickerMark({ symbol, tone }: Pick<Stock, 'symbol' | 'tone'>) {
  return <span className={`ticker-mark tone-${tone}`} aria-hidden="true">{symbol.slice(0, 2)}</span>
}

export function TickerLink({ stock, result, asOf }: {
  stock: Pick<Stock, 'symbol' | 'name' | 'tone'>; result?: ScanResult; asOf?: string
}) {
  const { pathname } = useLocation()
  return (
    <Link className="ticker-link" to={`/hisse/${stock.symbol}`} state={{ result, asOf, from: pathname }}>
      <TickerMark {...stock} />
      <span><strong>{stock.symbol}</strong><small title={stock.name}>{stock.name}</small></span>
    </Link>
  )
}

export function ScoreLabel({ score }: { score: number }) {
  return <span className={`score-label mono tone-${score >= 80 ? 'green' : score >= 65 ? 'orange' : 'muted'}`} aria-label={`100 üzerinden ${score}`}>{score}</span>
}

function Zones({ result }: { result: ScanResult }) {
  const { support, resistance } = result.stock.technical[result.technicalPeriod]
  return (
    <span className="price-zones mono">
      <span className="zone-support" title="Destek"><span className="zone-key">D</span>{number(support.low)}–{number(support.high)}</span>
      <span className="zone-resistance" title="Direnç"><span className="zone-key">R</span>{number(resistance.low)}–{number(resistance.high)}</span>
    </span>
  )
}

const columns = [
  { key: 'symbol', title: 'Hisse' }, { key: 'price', title: 'Son fiyat' },
  { key: 'daily', title: 'Günlük' }, { key: 'weekly', title: 'Haftalık' },
  { key: 'technical', title: 'Teknik' }, { key: 'fundamental', title: 'Temel' },
  { key: 'score', title: 'Genel puan' }, { key: 'confidence', title: 'Veri güveni' },
] as const

type SortKey = typeof columns[number]['key']
type StatusFilter = 'all' | 'eligible' | CandidateStatus
const dataRank: Record<Confidence, number> = { high: 2, medium: 1, low: 0 }
const sortOptions = columns.map(({ key, title }) => ({ value: key, label: title }))
const statusOptions: Option<StatusFilter>[] = [
  { value: 'all', label: 'Tüm durumlar' }, { value: 'eligible', label: 'Yalnızca adaylar' },
  { value: 'buy', label: 'Alım adayı' }, { value: 'watch', label: 'İzle' }, { value: 'excluded', label: 'Filtre dışı' },
]

interface WatchActions {
  alerts: string[]
  toggleAlert: (symbol: string) => void
  remove: (symbol: string) => void
}

function sortValue(result: ScanResult, key: SortKey) {
  switch (key) {
    case 'symbol': return result.stock.symbol
    case 'price': return result.stock.price
    case 'daily': return result.stock.changes.daily
    case 'weekly': return result.stock.changes.weekly
    case 'technical': return result.technicalScore
    case 'fundamental': return result.fundamentalScore
    case 'score': return result.score
    case 'confidence': return dataRank[result.stock.confidence]
  }
}

function compare(a: ScanResult, b: ScanResult, key: SortKey) {
  const first = sortValue(a, key)
  const second = sortValue(b, key)
  return typeof first === 'number' && typeof second === 'number'
    ? first - second : String(first).localeCompare(String(second), 'tr')
}

function DetailLink({ result, asOf }: { result: ScanResult; asOf?: string }) {
  const { pathname } = useLocation()
  return (
    <Link to={`/hisse/${result.stock.symbol}`} state={{ result, asOf, from: pathname }} className="icon-button row-detail"
      aria-label={`${result.stock.symbol} detayını aç`} title="Hisse detayını aç">
      <ArrowRight size={16} aria-hidden="true" />
    </Link>
  )
}

function AlertButton({ symbol, watch }: { symbol: string; watch: WatchActions }) {
  const enabled = watch.alerts.includes(symbol)
  const Icon = enabled ? Bell : BellOff
  const label = enabled ? 'Açık' : 'Kapalı'
  return (
    <button type="button" className={`inline-control ${enabled ? 'active' : ''}`} aria-label={`${symbol} bildirimi ${label.toLocaleLowerCase('tr-TR')}`}
      aria-pressed={enabled} onClick={() => watch.toggleAlert(symbol)}>
      <Icon size={14} aria-hidden="true" />{label}
    </button>
  )
}

function ResultCards({ results, asOf, period }: { results: ScanResult[]; asOf?: string; period: Period }) {
  return (
    <div className="result-cards">
      {results.map((result) => {
        const { stock } = result
        return (
          <article className="result-card" key={stock.symbol}>
            <div className="result-card-header"><TickerLink stock={stock} result={result} asOf={asOf} /><CandidateBadge status={result.status} /></div>
            <div className="result-card-price">
              <strong className="mono">{number(stock.price)} <small>₺</small></strong>
              <PriceChange value={stock.changes[period]} withIcon />
            </div>
            <dl className="mini-metrics">
              <div><dt>Teknik</dt><dd className="mono">{result.technicalScore}</dd></div>
              <div><dt>Temel</dt><dd className="mono">{result.fundamentalScore}</dd></div>
              <div><dt>Genel puan</dt><dd><ScoreLabel score={result.score} /></dd></div>
            </dl>
            <div className="result-card-footer"><Zones result={result} /><ConfidenceLabel value={stock.confidence} /><DetailLink result={result} asOf={asOf} /></div>
          </article>
        )
      })}
    </div>
  )
}

export function StockResults({
  title, description, results, asOf, period, pageSize = 5, initialStatus = 'all',
  allowCards, watch, empty, busy, footer,
}: {
  title: string; description?: string; results: ScanResult[]; asOf?: string; period: Period;
  pageSize?: number; initialStatus?: StatusFilter; allowCards?: boolean;
  watch?: WatchActions; empty?: ReactNode; busy?: ReactNode; footer?: ReactNode;
}) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>(initialStatus)
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'score', desc: true })
  const [page, setPage] = useState(1)
  const [view, setView] = useState<'table' | 'cards'>('table')
  const needle = query.trim()
  const matches = results
    .filter(({ stock, status: value }) => (
      (!needle || stock.symbol.includes(needle.toUpperCase()) ||
        stock.name.toLocaleLowerCase('tr-TR').includes(needle.toLocaleLowerCase('tr-TR'))) &&
      (watch || status === 'all' || (status === 'eligible' ? value !== 'excluded' : value === status))
    ))
    .sort((a, b) => compare(a, b, sort.key) * (sort.desc ? -1 : 1) || a.stock.symbol.localeCompare(b.stock.symbol, 'tr'))
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize))
  const current = Math.min(page, pageCount)
  const visible = matches.slice((current - 1) * pageSize, current * pageSize)

  function changeSort(key: SortKey) {
    setSort({ key, desc: sort.key === key ? !sort.desc : key !== 'symbol' })
    setPage(1)
  }

  return (
    <section className="panel results-panel">
      <PanelHeading title={title} description={description} actions={
        <>
          <label className="search">
            <Search size={16} aria-hidden="true" />
            <input type="search" value={query} aria-label="Sembol veya şirket ara" placeholder="Sembol veya şirket ara"
              onChange={(event) => { setQuery(event.target.value); setPage(1) }} />
          </label>
          {!watch && <Select value={status} options={statusOptions} label="Aday durumu" onChange={(value) => { setStatus(value); setPage(1) }} />}
          {allowCards && (
            <div className="segments icon-segments" role="group" aria-label="Sonuç görünümü">
              <button type="button" aria-label="Tablo görünümü" aria-pressed={view === 'table'} onClick={() => setView('table')}><List size={17} /></button>
              <button type="button" aria-label="Kart görünümü" aria-pressed={view === 'cards'} onClick={() => setView('cards')}><LayoutGrid size={16} /></button>
            </div>
          )}
        </>
      } />
      {!busy && !empty && (
        <div className={`results-sort ${view === 'cards' ? 'is-visible' : ''}`}>
          <span>Sıralama</span>
          <Select label="Sıralama ölçütü" value={sort.key} options={sortOptions} onChange={changeSort} />
          <button type="button" className="icon-button" aria-label={sort.desc ? 'Artan sırala' : 'Azalan sırala'} onClick={() => changeSort(sort.key)}>
            {sort.desc ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
          </button>
        </div>
      )}
      {busy ?? empty ?? (!visible.length ? (
        <EmptyState title="Sonuç bulunamadı" description="Arama terimini veya etkin filtreleri değiştirin." icon={Search} />
      ) : view === 'cards' ? <ResultCards results={visible} asOf={asOf} period={period} /> : (
        <table className={`results-table ${watch ? 'watch-table' : ''}`}>
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              {columns.map(({ key, title }) => {
                const Icon = sort.key !== key ? ArrowDownUp : sort.desc ? ArrowDown : ArrowUp
                return (
                  <th className={`${key === 'symbol' ? 'symbol-col' : ''} ${key === period ? 'active-period' : ''}`}
                    key={key} scope="col" aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                    <button type="button" onClick={() => changeSort(key)}>{title}<Icon size={11} className={sort.key === key ? 'sorted' : 'sort-hint'} aria-hidden="true" /></button>
                    <span className="compact-col-label">{title}</span>
                  </th>
                )
              })}
              <th scope="col">Destek / direnç</th>
              {watch ? <><th scope="col">Son veri</th><th scope="col">Uyarı</th></> : <th scope="col">Durum</th>}
              <th scope="col"><span className="sr-only">İşlemler</span></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((result) => {
              const { stock } = result
              return (
                <tr key={stock.symbol}>
                  <td className="symbol-cell"><TickerLink stock={stock} result={result} asOf={asOf} /></td>
                  <td className="table-price mono" data-label="Son fiyat">{number(stock.price)} <span className="currency">₺</span></td>
                  <td data-label="Günlük"><PriceChange value={stock.changes.daily} /></td>
                  <td data-label="Haftalık"><PriceChange value={stock.changes.weekly} /></td>
                  <td data-label="Teknik" className="mono small-number">{result.technicalScore}</td>
                  <td data-label="Temel" className="mono small-number">{result.fundamentalScore}</td>
                  <td data-label="Genel puan"><ScoreLabel score={result.score} /></td>
                  <td data-label="Veri güveni"><ConfidenceLabel value={stock.confidence} /></td>
                  <td data-label="Destek / direnç" className="zone-cell"><Zones result={result} /></td>
                  {watch ? (
                    <>
                      <td data-label="Son veri" className="table-date mono">{shortTime(asOf)}</td>
                      <td data-label="Uyarı"><AlertButton symbol={stock.symbol} watch={watch} /></td>
                    </>
                  ) : <td data-label="Durum" className="status-cell"><CandidateBadge status={result.status} /></td>}
                  <td className="row-actions">
                    <DetailLink result={result} asOf={asOf} />
                    {watch && <button type="button" className="icon-button danger-button" title="Listeden çıkar"
                      aria-label={`${stock.symbol} listeden çıkar`} onClick={() => watch.remove(stock.symbol)}><Trash2 size={15} /></button>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ))}
      <footer className="table-footer">
        <div>{footer ?? (matches.length > 0 && !busy && !empty
          ? `Toplam ${matches.length} hisse · ${(current - 1) * pageSize + 1}–${Math.min(current * pageSize, matches.length)} gösteriliyor`
          : '0 sonuç')}</div>
        {!busy && !empty && matches.length > 0 && (
          <div className="pagination" aria-label="Sayfalama">
            <button type="button" className="icon-button" aria-label="Önceki sayfa" disabled={current <= 1} onClick={() => setPage(current - 1)}><ChevronLeft size={16} /></button>
            <span className="mono" aria-live="polite">{current} / {pageCount}</span>
            <button type="button" className="icon-button" aria-label="Sonraki sayfa" disabled={current >= pageCount} onClick={() => setPage(current + 1)}><ChevronRight size={16} /></button>
          </div>
        )}
      </footer>
    </section>
  )
}
