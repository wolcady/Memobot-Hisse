import { Activity, Play, SlidersHorizontal } from 'lucide-react'
import { monitorRules } from '../../shared/monitor'
import { modelDefinitions, modelStrategyId, strategyModels } from '../../shared/models'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { bistSwingStrategies, bistSwingStrategyParameters, frameLabels, strategyPath, structureNotice, supertrendId, isVersionedStrategy, versionedStrategies } from '../../shared/strategy'
import type {
  AnalysisFrame, StrategyDecision, StrategyDefinition, StrategyId, StrategyPageData, StrategyParameters, TechnicalRun,
} from '../../shared/strategy'
import { Badge, Field, PageHeader, PanelHeading, Select, Switch } from '../components/ui'
import { decimal, shortTime, universeLabels } from '../data/format'
import type { Tone, Universe } from '../data/types'
import { useWorkspace } from '../workspace'

const universeOptions = (Object.keys(universeLabels) as Universe[]).map((value) => ({ value, label: universeLabels[value] }))
const levelLabels = {
  entry: 'Giriş referansı', invalidation: 'Geçersizlik sınırı', stop: 'Stop', target: 'Hedef',
} as const
const decisionLabels: Record<StrategyDecision['status'], string> = {
  READY: 'Hesaplandı', DATA_UNAVAILABLE: 'Kaynak verisi eksik', INSUFFICIENT_HISTORY: 'Geçmiş kısa',
  NOT_APPLICABLE: 'BIST’e uygulanamaz', DISABLED: 'Kapalı',
}

function stamp(value?: string | null) { return shortTime(value ?? undefined) }

function DecisionDetails({ value, archived }: { value: StrategyDecision; archived: boolean }) {
  const levels = Object.entries(levelLabels).flatMap(([key, label]) => {
    const price = value.levels[key as keyof typeof levelLabels]
    return price === undefined ? [] : [[label, decimal(price)]]
  })
  return (
    <details className="strategy-details">
      <summary>{archived ? 'Karar kaydı' : 'Mumlar, göstergeler ve seviyeler'}</summary>
      {value.observations?.length ? <dl className="detail-metrics">{value.observations.map(row =>
        <div key={row.id + row.metric}><dt>{row.id} · {row.metric}</dt><dd>{typeof row.value === 'number' ? decimal(row.value) : row.value} · N={row.sample}</dd></div>
      )}</dl> : null}
      <dl className="detail-metrics">
        <div><dt>Karar zamanı</dt><dd title={value.decisionAt}>{stamp(value.decisionAt)}</dd></div>
        <div><dt>Karar mumu kapanışı</dt><dd title={value.candleClosedAt ?? ''}>{stamp(value.candleClosedAt)}</dd></div>
        <div><dt>Kaynak veri zamanı</dt><dd title={value.asOf ?? ''}>{stamp(value.asOf)}</dd></div>
        <div><dt>Kaynak</dt><dd>{value.provider ?? '—'}</dd></div>
        <div><dt>Kaynak kalitesi</dt><dd>{value.sourceQuality}</dd></div>
        <div><dt>Fiyat gecikmesi</dt><dd>{value.delaySeconds == null ? '—' :
          value.provider === 'borsapy' ? `Yaklaşık ${value.delaySeconds / 60} dk` : `${value.delaySeconds} sn`}</dd></div>
        {levels.map(([label, price]) => <div key={label}><dt>{label}</dt><dd>{price} ₺</dd></div>)}
        {value.levels.entryTiming === 'NEXT_OPEN' && <div><dt>Geçmiş test işlem referansı</dt><dd>Sonraki mumun açılışı</dd></div>}
      </dl>
      {value.inputs.length > 0 && <ul className="strategy-facts">
        {value.inputs.map(({ frame, count, from, through, receivedAt }) => <li key={frame}>
          {frameLabels[frame]} · {count} mum {count > 0 && `· ${stamp(from)} / ${stamp(through)}`}
          {receivedAt && ` · Son alım ${stamp(receivedAt)}`}
        </li>)}
      </ul>}
      {value.conditions.length > 0 && <ul className="strategy-facts">
        {value.conditions.map(({ label, passed }) => <li key={label}>
          <span className={passed ? 'positive' : 'muted'}>{passed ? 'Sağlandı' : 'Sağlanmadı'}</span> · {label}
        </li>)}
      </ul>}
      {Object.keys(value.indicators).length > 0 && <dl className="detail-metrics">
        {Object.entries(value.indicators).map(([label, observed]) => <div key={label}>
          <dt>{label}</dt><dd>{typeof observed === 'number' ? decimal(observed) : observed ?? '—'}</dd>
        </div>)}
      </dl>}
      {(Object.keys(value.parameters).length > 0 || value.sourceReasons.length > 0) && (
        <details className="strategy-details strategy-parameters-snapshot">
          <summary>Kullanılan parametreler ve veri durumu</summary>
          <dl className="detail-metrics">
            {Object.entries(value.parameters).map(([label, parameter]) => <div key={label}>
              <dt>{label}</dt><dd>{typeof parameter === 'number' ? decimal(parameter) : parameter}</dd>
            </div>)}
          </dl>
          {value.sourceReasons.length > 0 && <p>{value.sourceReasons.join(' · ')}</p>}
        </details>
      )}
    </details>
  )
}

const versionDetails = {
  S01: 'İki mum gecikmeli AlphaTrend kesişimi, güven puanı, stop çizgisi ve risk vetoları.',
  S02: 'EMA kırılımı, beş bileşenli güven puanı, ATR stopu ve risk vetoları.',
}

function StrategyCard({ item, decision, available, archived }: {
  item: StrategyDefinition; decision?: StrategyDecision; available: AnalysisFrame[]; archived: boolean
}) {
  const { technicalSelection: selection, setTechnicalSelection, monitor } = useWorkspace()
  const id = item.id as StrategyId
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const automatic = id === supertrendId
  const versioned = isVersionedStrategy(id)
  const selectedVersion = versioned ? monitor.view?.strategyVersions?.[id] ?? 'V1' : undefined
  const scan = monitor.view?.supertrend
  const scanDecision = monitor.view?.evaluations?.find(row => row.decision)?.decision
  const observedVersion = isVersionedStrategy(id) ? scanDecision?.selectedVersions?.[id] : undefined
  const modelIds = strategyModels[modelStrategyId(id) as keyof typeof strategyModels] ?? []
  const models = modelDefinitions.filter(model => modelIds.includes(model.id))
  const enabled = automatic ? scan?.enabled ?? false : selection.enabled.includes(id)
  async function toggleAutomatic() {
    setSaving(true)
    setSaveError(false)
    try { await monitor.setSupertrendEnabled(!enabled) } catch { setSaveError(true) }
    finally { setSaving(false) }
  }
  async function changeVersion(value: string) {
    if (!isVersionedStrategy(id) || (value !== 'V1' && value !== 'V2')) return
    setSaving(true)
    setSaveError(false)
    try { await monitor.setStrategyVersion(id, value) } catch { setSaveError(true) }
    finally { setSaving(false) }
  }
  const frame = decision?.frame ?? selection.eodFrames[id] ?? item.frame
  const supported = frame !== '1m' && available.includes(frame) && (!item.higher || available.includes(item.higher))
  const conclusion = decision?.status === 'DISABLED' ? 'Kapalı' :
    decision?.recommendation ?? (item.unavailable ? 'UYGULANAMAZ' : !enabled ? 'Kapalı' : 'Sonuç bekleniyor')
  const status = decision ? decisionLabels[decision.status] : item.unavailable ? 'BIST’e uygulanamaz' : !enabled ? 'Kapalı' : 'Sonuç bekleniyor'
  const tone: Tone = conclusion === 'AL' ? 'green' : conclusion === 'SAT/ÇIKIŞ' ? 'red' : conclusion === 'VERİ YETERSİZ' ? 'orange' : 'muted'
  const number = id.split('_')[0]
  function changeFrame(value: string) {
    setTechnicalSelection((current) => {
      const eodFrames = { ...current.eodFrames }
      if (value === '1d' || value === '1w') eodFrames[id] = value
      else delete eodFrames[id]
      return { ...current, eodFrames }
    })
  }

  return (
    <article className="panel agent-card strategy-card" data-strategy={id}>
      <div className="agent-card-heading">
        <Badge tone={item.auxiliary ? 'muted' : item.structure ? 'purple' : 'teal'}>{item.auxiliary ? 'Seans içi' : number}</Badge>
        <Badge tone={tone}>{conclusion}</Badge>
      </div>
      <h2>{item.name}</h2>
      {!archived && <p>{selectedVersion === 'V2' && versioned ? versionDetails[id] : item.detail}</p>}
      <dl className="detail-metrics">
        <div><dt>Karar mumu aralığı</dt><dd>{frameLabels[frame]}</dd></div>
        {(decision?.inputs[1] || (!archived && item.higher)) && <div>
          <dt>Üst mum aralığı</dt><dd>{frameLabels[(decision?.inputs[1]?.frame ?? item.higher)!]}</dd>
        </div>}
        {!!decision?.inputs[0]?.count && <div><dt>Kullanılan mum</dt><dd>{decision.inputs[0].count}</dd></div>}
        <div><dt>Durum</dt><dd>{status}</dd></div>
      </dl>
      {!archived && automatic && <div>
        <Switch label="SuperTrend · BIST Tüm taraması" checked={enabled} disabled={saving || !scan}
          onToggle={() => void toggleAutomatic()} />
        {enabled && scan && <p>BIST Tüm · {scan.evaluated}/{scan.total} hisse hesaplandı.</p>}
        {saveError && <p className="form-error" role="alert">SuperTrend tarama ayarı kaydedilemedi.</p>}
      </div>}
      {!archived && !automatic && !item.unavailable && <Switch label={`${number} etkin`} checked={enabled} onToggle={() =>
        setTechnicalSelection((current) => ({
          ...current, enabled: enabled ? current.enabled.filter((value) => value !== id) : [...current.enabled, id],
        }))} />}
      {archived && versioned && <p>Sürüm {decision?.version ?? 'V1'}</p>}
      {!archived && versioned && <Field label={`${number} sürümü · Otomatik tarama`}>
        <Select value={selectedVersion ?? 'V1'} disabled={saving || !monitor.view?.strategyVersions}
          onChange={value => void changeVersion(value)}
          options={versionedStrategies[id].map(version => ({ value: version, label: version }))} />
      </Field>}
      {!archived && versioned && saveError && <p className="form-error" role="alert">Strateji sürümü kaydedilemedi.</p>}
      {!archived && item.eod && <Field label={`${number} mum aralığı`}>
        <Select value={selection.eodFrames[id] ?? ''} onChange={changeFrame}
          options={[{ value: '', label: `Varsayılan · ${frameLabels[item.frame]}` },
            { value: '1d', label: 'Günlük' }, { value: '1w', label: id === 'S02' && selectedVersion === 'V2'
              ? 'Haftalık · 200 kapanış gerekir' : 'Haftalık' }]} />
      </Field>}
      <div className={`agent-issue tone-${tone}`}>{item.unavailable ??
        (decision?.explanation ?? (!enabled ? 'Strateji kapalı.' : supported ? 'Hisse verisi değerlendirilecek.' : 'Kaynak kapsamı bekleniyor.'))}</div>
      {!archived && (models.length > 0 || observedVersion) && <details className="strategy-details">
        <summary>İstatistik bağlantıları ve son tarama</summary>
        {observedVersion && <p>Son otomatik taramada kullanılan seçim · {observedVersion} · {stamp(scanDecision?.decidedAt)}</p>}
        {models.length > 0 && <ul className="strategy-facts">{models.map(model => <li key={model.id}>{model.id} · {model.name}</li>)}</ul>}
      </details>}
      {decision && <DecisionDetails value={decision} archived={archived} />}
    </article>
  )
}

interface LoadedPage {
  key: string
  page?: StrategyPageData
  error?: string
}

interface PreviewRequest {
  key: string
  run?: TechnicalRun
  error?: string
}

export function TechnicalStrategies() {
  const { activeWatchlist, technicalSelection: selection, setTechnicalSelection, monitor } = useWorkspace()
  const [query] = useSearchParams()
  const [universe, setUniverse] = useState<Universe>('bist100')
  const [symbol, setSymbol] = useState(query.get('symbol') ?? 'THYAO')
  const [historyId, setHistoryId] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [fetched, setFetched] = useState<LoadedPage>()
  const [preview, setPreview] = useState<PreviewRequest>()
  const watchlist = universe === 'watchlist' ? activeWatchlist.symbols : []
  const scope = { universe, watchlist }
  const search = new URLSearchParams({ universe, preview: '1' })
  if (watchlist.length) search.set('watchlist', watchlist.join(','))
  if (symbol) search.set('symbol', symbol)
  if (historyId) search.set('run', historyId)
  const path = `${strategyPath}?${search}`
  const page = fetched?.key === path ? fetched.page : undefined
  const activeSymbol = page?.symbols.find(candidate => candidate.symbol === symbol)?.symbol ??
    (page?.symbols.find(candidate => candidate.symbol === 'THYAO') ?? page?.symbols[0])?.symbol ?? ''
  const activeSelection = monitor.view?.supertrend?.enabled
    ? { ...selection, enabled: [...selection.enabled, supertrendId] } : selection
  const request = activeSymbol && !historyId ? JSON.stringify({ scope, symbol: activeSymbol, selection: activeSelection, preview: true }) : ''
  const requestKey = `${refresh}/${monitor.view?.strategyVersions?.S01 ?? 'V1'}/${monitor.view?.strategyVersions?.S02 ?? 'V1'}/${request}`
  const current = preview?.key === requestKey ? preview : undefined
  const running = Boolean(request && !current?.run && !current?.error)
  const run = historyId ? page?.run : current?.run
  const fetchError = fetched?.key === path ? fetched.error : undefined
  const decisions = new Map(run?.decisions.map((item) => [item.id, item]))
  const counts = new Map<AnalysisFrame, number>()
  for (const { inputs } of decisions.values()) {
    for (const { frame, count } of inputs) if (count > (counts.get(frame) ?? 0)) counts.set(frame, count)
  }

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function read() {
      try {
        const response = await fetch(path, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) })
        if (!response.ok) throw new Error()
        const data = await response.json() as StrategyPageData
        if (!Array.isArray(data?.symbols) || !Array.isArray(data.history) || !Array.isArray(data.availableFrames)) throw new Error()
        if (!controller.signal.aborted) setFetched({ key: path, page: data })
      } catch {
        if (!controller.signal.aborted) setFetched({ key: path, error: 'Teknik Strateji API’sine ulaşılamıyor.' })
      }
      if (!controller.signal.aborted) timer = setTimeout(read, 30_000)
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path])

  useEffect(() => {
    if (!request) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(strategyPath, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: request,
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(48_000)]),
        })
        const result = await response.json() as TechnicalRun | { error: string }
        if (!response.ok || 'error' in result) throw new Error('error' in result ? result.error : 'Değerlendirme tamamlanamadı.')
        if (!controller.signal.aborted) setPreview({ key: requestKey, run: result })
      } catch (error) {
        if (!controller.signal.aborted) setPreview({ key: requestKey,
          error: error instanceof Error && error.name === 'Error' ? error.message : 'Değerlendirme isteği tamamlanamadı.' })
      }
    }, 250)
    return () => { clearTimeout(timer); controller.abort() }
  }, [request, requestKey])

  return (
    <div className="page-stack">
      <PageHeader title="Teknik Stratejiler" description="BIST hisselerinde günlük ve haftalık kapanışlarla teknik değerlendirme."
        actions={<Link className="button secondary" to="/">Otomatik taramayı aç</Link>} />
      <p>Otomatik BIST taraması seans içinde {monitorRules.scanMinutes} dakikada bir çalışır. Kartlardaki aralıklar stratejinin kullandığı mum süresini gösterir.</p>
      <section className="panel">
        <PanelHeading title="Değerlendirme" actions={<Badge tone="teal"><Activity size={14} /> BIST spot</Badge>} />
        <div className="technical-controls">
          <Field label="Hisse evreni">
            <Select value={universe} options={universeOptions} disabled={running} onChange={(value) => {
              setUniverse(value)
              setSymbol(value === 'watchlist' ? activeWatchlist.symbols[0] ?? '' : 'THYAO')
              setHistoryId('')
            }} />
          </Field>
          <Field label="Sembol">
            <Select value={activeSymbol} disabled={!page?.symbols.length || running} onChange={(value) => {
              setSymbol(value)
              setHistoryId('')
            }} options={[{ value: '', label: page?.symbols.length ? 'Sembol seçin' : 'Evren kataloğu bekleniyor' },
              ...(page?.symbols ?? []).map((item) => ({ value: item.symbol, label: item.companyName === item.symbol ? item.symbol : `${item.symbol} · ${item.companyName}` }))]} />
          </Field>
          <button type="button" className="button primary" onClick={() => {
            setHistoryId('')
            setRefresh(value => value + 1)
          }} disabled={running || !activeSymbol}>
            <Play size={16} /> {running ? 'Değerlendiriliyor…' : 'Değerlendir'}
          </button>
        </div>
        <div className="technical-status">
          <Switch label="Mevcut long (S02)" checked={selection.holding}
            onToggle={() => setTechnicalSelection((current) => ({ ...current, holding: !current.holding }))} />
          {page?.data.provider && <p>{page.data.provider}{page.data.provider === 'borsapy' && ' · Yaklaşık 15 dakika gecikmeli BIST fiyatları'}</p>}
          {!page && <p>{fetchError ?? 'BIST hisse listesi yükleniyor…'}</p>}
          {activeSymbol && <Link className="back-link" to={`/hisse/${activeSymbol}`} state={{ from: '/teknik-stratejiler' }}>
            {activeSymbol} hisse detayı
          </Link>}
          {current?.error && <p className="form-error" role="alert">{current.error}</p>}
          {run && <p role="status">{run.symbol} · {stamp(run.decidedAt)} · {run.decisions.filter(row => row.status === 'READY').length} strateji hesaplandı
            {counts.size > 0 && ' · ' + [...counts].map(([frame, count]) => `${frameLabels[frame]} ${count} mum`).join(' · ')}</p>}
          {!!page?.history.length && <Field label="Geçmiş karar kaydı">
            <Select value={historyId} onChange={setHistoryId}
              options={[{ value: '', label: 'Güncel değerlendirme' }, ...page.history.map((item) => ({ value: item.id, label: stamp(item.decidedAt) }))]} />
          </Field>}
        </div>
      </section>
      <details className="panel technical-parameters">
        <summary><SlidersHorizontal size={16} /> Başlangıç parametreleri</summary>
        <p>Bu değerler yapılandırılabilir başlangıç değerleridir.</p>
        <div className="fields-grid">
          {(Object.keys(bistSwingStrategyParameters) as (keyof StrategyParameters)[]).map((name) => {
            const spec = bistSwingStrategyParameters[name]
            return <Field key={name} label={spec.label}>
              <input type="number" min={spec.min} max={spec.max} step={spec.step} value={selection.parameters[name]} onChange={(event) => {
                const value = event.target.value === '' ? spec.value : event.target.valueAsNumber
                if (!Number.isFinite(value)) return
                setTechnicalSelection((current) => ({ ...current, parameters: { ...current.parameters, [name]: value } }))
              }} />
            </Field>
          })}
        </div>
      </details>
      <p className="technical-notice">{structureNotice}</p>
      <div className="agent-grid strategy-grid">
        {bistSwingStrategies.map((item) => <StrategyCard key={item.id} item={item} decision={decisions.get(item.id)}
          available={page?.availableFrames ?? []} archived={Boolean(historyId)} />)}
      </div>
    </div>
  )
}
