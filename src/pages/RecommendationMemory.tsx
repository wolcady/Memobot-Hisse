import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { memoryKindLabels, memoryResolved } from '../../shared/recommendation-memory'
import type { MemoryKind, RecommendationMemoryData, RecommendationMemoryRow } from '../../shared/recommendation-memory'
import { researchPath } from '../../shared/research'
import { signalStatusLabels } from '../../shared/signal-journal'
import { Badge, EmptyState, Field, PageHeader, PanelHeading, Select } from '../components/ui'
import { dateText, decimal, integer, shortTime } from '../data/format'
import './RecommendationMemory.css'
import { ComparisonV2 } from '../components/ComparisonV2'

const pageSize = 16
type Filter = 'ALL' | 'ACTIVE' | 'REPEAT' | 'RESOLVED' | MemoryKind
const filterOptions: { value: Filter; label: string }[] = [
  { value: 'ALL', label: 'Tüm öneriler' }, { value: 'ACTIVE', label: 'Devam edenler' },
  { value: 'REPEAT', label: 'Tekrar kayıtları' }, { value: 'NEW_SETUP', label: 'Yeni kurulumlar' },
  { value: 'RESOLVED', label: 'Sonucu ölçülenler' },
]
const continuing = (row: RecommendationMemoryRow) => row.listed || row.tracking
const repeated = (row: RecommendationMemoryRow) => row.previous !== null || row.events.some(event => event.type === 'RETURN')
const metricDate = (value: string) => value.length === 10 ? dateText(value) : shortTime(value)
function matches(row: RecommendationMemoryRow, filter: Filter) {
  switch (filter) {
    case 'ALL': return true
    case 'ACTIVE': return continuing(row)
    case 'REPEAT': return repeated(row)
    case 'RESOLVED': return memoryResolved(row.status)
    default: return row.kind === filter
  }
}

function MemoryCard({ row }: { row: RecommendationMemoryRow }) {
  const sameRecord = row.events.some(event => event.type === 'RETURN')
  return <article className="panel recommendation-card">
    <header className="recommendation-card-header">
      <div>
        <h2><Link className="text-link" to={'/hisse/' + row.symbol}>{row.symbol}</Link></h2>
        <p>{row.name}{row.sector && ` · ${row.sector}`}</p>
      </div>
      <div className="recommendation-badges">
        {continuing(row) && <Badge tone="blue">{row.listed ? 'Listede' : 'Takip açık'}</Badge>}
        <Badge tone={row.kind === 'NEW_SETUP' ? 'teal' : repeated(row) ? 'purple' : 'muted'}>
          {sameRecord ? 'Aynı kayda döndü' : memoryKindLabels[row.kind]}
        </Badge>
        <Badge tone={row.status === 'TARGET' ? 'green' : row.status === 'STOP' ? 'red' : 'muted'}>{signalStatusLabels[row.status]}</Badge>
      </div>
    </header>
    <dl className="detail-metrics recommendation-levels">
      <div><dt>İlk yayın</dt><dd>{shortTime(row.publishedAt)}</dd></div>
      <div><dt>Birleşik puan</dt><dd>{decimal(row.combinedScore)}</dd></div>
      <div><dt>Alım tetiği</dt><dd>{decimal(row.entry)} ₺</dd></div>
      <div><dt>Stop</dt><dd>{decimal(row.stop)} ₺</dd></div>
      <div><dt>Hedef</dt><dd>{decimal(row.target)} ₺</dd></div>
      {row.resultR != null && <div><dt>Sonuç</dt><dd>{decimal(row.resultR)} R</dd></div>}
    </dl>
    {row.comparisonV2 && <ComparisonV2 comparison={row.comparisonV2} />}
    {row.previous && <div className="recommendation-prior">
      <p><strong>Önceki öneri</strong> · {shortTime(row.previous.at)} · {signalStatusLabels[row.previous.status]}</p>
      {row.previous.exit && <p><strong>Listeden çıkış</strong> · {row.previous.exit.reason}</p>}
      <p><strong>Bu kez</strong> · {row.newEvidence.length ? row.newEvidence.join(' / ') : 'Arşivde yeni kapanış tetiği veya bağımsız strateji teyidi görünmüyor.'}</p>
    </div>}
    {(row.strategies.length > 0 || row.events.length > 0 || row.outcomeAt) && <details className="strategy-details">
      <summary>Stratejiler ve kayıt hareketleri</summary>
      {row.strategies.length > 0 && <ul className="strategy-facts">
        {row.strategies.map((strategy, index) => <li key={strategy.id + '/' + index}>
          {strategy.name}{strategy.version && ` · ${strategy.version}`}{strategy.closedAt && ` · ${shortTime(strategy.closedAt)} kapanışı`}
        </li>)}
      </ul>}
      {row.events.length > 0 && <ul className="strategy-facts">
        {row.events.map((event, index) => <li key={event.at + '/' + index}>
          {shortTime(event.at)} · {event.type === 'EXIT' ? 'Listeden çıktı' : 'Aynı öneri yeniden listeye girdi'}{event.reason && ` · ${event.reason}`}
        </li>)}
      </ul>}
      {row.outcomeAt && <p>Sonuç kaydı · {metricDate(row.outcomeAt)} · {signalStatusLabels[row.status]}</p>}
    </details>}
  </article>
}

export function RecommendationMemory() {
  const [data, setData] = useState<RecommendationMemoryData>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('ALL')
  const [page, setPage] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function load() {
      try {
        const response = await fetch(researchPath + '?memory=1', {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        })
        if (!response.ok) throw new Error()
        const payload = await response.json() as RecommendationMemoryData
        if (!Array.isArray(payload.rows) || typeof payload.asOf !== 'string') throw new Error()
        if (!controller.signal.aborted) {
          setData(payload)
          setError('')
        }
      } catch {
        if (!controller.signal.aborted) setError('Öneri hafızası şu anda okunamıyor.')
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 30_000)
      }
    }
    void load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [refresh])

  const rows = data?.rows ?? []
  const symbolQuery = query.trim().toUpperCase()
  const nameQuery = query.trim().toLocaleLowerCase('tr-TR')
  const filtered = rows.filter(row => matches(row, filter) &&
    (row.symbol.includes(symbolQuery) || row.name.toLocaleLowerCase('tr-TR').includes(nameQuery)))
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, pages - 1)
  const visible = filtered.slice(current * pageSize, (current + 1) * pageSize)
  const statistics = [
    ['Toplam öneri', rows.length], ['Devam eden', rows.filter(continuing).length],
    ['Tekrar kaydı', rows.filter(repeated).length], ['Sonucu ölçülen', rows.filter(row => memoryResolved(row.status)).length],
  ] as const

  return <div className="page-stack">
    <PageHeader title="Öneri Hafızası"
      description="Botun yayımladığı önerileri, yeniden giriş gerekçelerini ve önceki sonuçları izle."
      actions={<button type="button" className="button secondary" onClick={() => setRefresh(value => value + 1)}>
        <RefreshCw size={16} aria-hidden="true" /> Yenile
      </button>} />
    <section className="panel" aria-label="Öneri özeti">
      <PanelHeading title="Canlı öneri kayıtları" description={data ? 'Son okuma · ' + shortTime(data.asOf) : undefined} />
      <div className="fundamental-body">
        {data && <dl className="recommendation-summary">
          {statistics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{integer(value)}</dd></div>)}
        </dl>}
        <div className="recommendation-controls">
          <Field label="Hisse ara"><input value={query} placeholder="Örn. GARAN veya ENERY"
            onChange={event => { setQuery(event.target.value); setPage(0) }} /></Field>
          <Field label="Kayıt türü"><Select value={filter} options={filterOptions}
            onChange={value => { setFilter(value); setPage(0) }} /></Field>
        </div>
        {error && <p role="alert">{error}</p>}
        {data ? <p role="status">{integer(filtered.length)} öneri</p> : !error && <p role="status">Öneri kayıtları okunuyor…</p>}
      </div>
    </section>
    {data && !visible.length && <section className="panel"><EmptyState compact
      title={rows.length ? 'Bu filtreye uyan öneri yok' : 'Henüz öneri kaydı yok'} /></section>}
    {!!visible.length && <div className="recommendation-grid">{visible.map(row => <MemoryCard key={row.id} row={row} />)}</div>}
    {pages > 1 && <nav className="recommendation-pages" aria-label="Öneri sayfaları">
      <button type="button" className="button secondary" disabled={current === 0} onClick={() => setPage(current - 1)}>
        <ArrowLeft size={16} aria-hidden="true" /> Önceki
      </button>
      <span>{current + 1} / {pages}</span>
      <button type="button" className="button secondary" disabled={current + 1 === pages} onClick={() => setPage(current + 1)}>
        Sonraki <ArrowRight size={16} aria-hidden="true" />
      </button>
    </nav>}
  </div>
}

