import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { canonicalStrategyId, modelDefinitions, modelLinkCatalog, modelsPath, modelVersion, strategyModelNames, strategyModels } from '../../shared/models'
import type { ModelDefinition, ModelLibraryView } from '../../shared/models'
import { Badge, LoadingState, PageHeader, PanelHeading, Select } from '../components/ui'
import { dateText, decimal } from '../data/format'

const labels: Record<ModelDefinition['state'], string> = {
  OBSERVATION: 'Gözlem', SHADOW: 'Gölge', VALIDATION: 'Ölçüm', RESEARCH: 'Araştırma', UNSUPPORTED: 'Veri uyumsuz',
}
const roleLabels = { TECHNICAL: 'Teknik puan adayı', RISK: 'Risk', VALIDATION: 'Doğrulama', RESEARCH: 'Araştırma' }
const blocked = new Set(['S08', 'S11'])
const strategies = Object.keys(strategyModelNames) as (keyof typeof strategyModels)[]

export function ModelLibrary() {
  const [days, setDays] = useState(30)
  const [filter, setFilter] = useState('')
  const [input, setInput] = useState('')
  const [symbol, setSymbol] = useState('')
  const [result, setResult] = useState<ModelLibraryView>()
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const abort = new AbortController()
    setLoading(true); setNotice('')
    fetch(modelsPath + (symbol ? '?' + new URLSearchParams({ symbol }) : ''), {
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(45_000)]), cache: 'no-store',
    }).then(response => { if (!response.ok) throw new Error(); return response.json() as Promise<ModelLibraryView> })
      .then(view => { if (!abort.signal.aborted) setResult(view) })
      .catch(() => { if (!abort.signal.aborted) setNotice('Model ölçümleri alınamadı.') })
      .finally(() => { if (!abort.signal.aborted) setLoading(false) })
    return () => abort.abort()
  }, [symbol])
  const active = filter && strategies.includes(filter as keyof typeof strategyModels) ?
    strategyModels[filter as keyof typeof strategyModels] : undefined
  const filtered = active ? modelDefinitions.filter(row => active.includes(row.id)) : modelDefinitions
  const activeKey = filter ? canonicalStrategyId(filter) : null
  const namesByKey = new Map(strategies.map(id => [canonicalStrategyId(id), strategyModelNames[id]]))
  const periods = result?.strategyPeriods?.filter(row => !filter || row.id === filter).flatMap(row =>
    row.periods.filter(period => period.days === days).map(period => ({ row, period }))) ?? []
  const measure = (value: number | null) => value === null ? '—' : decimal(value)
  function submit(e: FormEvent) {
    e.preventDefault()
    setSymbol(input.trim().toUpperCase())
  }

  return <div className="page-stack models-page">
    <PageHeader title="İstatistiksel Model Kütüphanesi"
      description="Stratejilere bağlı gözlemleri, veri gereksinimlerini ve kapanan örnekleri incele." />
    <section className="panel">
      <PanelHeading title="Hisse üzerinde ölç" description={modelVersion} actions={<Badge tone="teal">Gözlem ve gölge</Badge>} />
      <div className="analysis-body">
        <form className="analysis-composer" onSubmit={submit}>
          <input aria-label="Model için hisse kodu" value={input} maxLength={16} required pattern="[A-Za-z0-9]{1,16}"
            placeholder="Hisse kodu" onChange={e => setInput(e.target.value.toUpperCase())} />
          <button type="submit" className="button primary" disabled={!input.trim() || loading}><Search size={15} /> Ölç</button>
        </form>
        {loading && <LoadingState text="Kapanış ölçümleri alınıyor…" />}
        {notice && <p role="alert" className="notice tone-orange">{notice}</p>}
        {result?.symbol && !loading && <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label={result.symbol + ' ölçümleri'}>
          <table className="fundamental-table"><caption>{result.symbol} · {result.day ? dateText(result.day) : 'Kapanış tarihi yok'}</caption>
            <thead><tr><th scope="col">Model</th><th scope="col">Ölçüm</th><th scope="col">Değer</th><th scope="col">N</th></tr></thead>
            <tbody>{result.observed.map(row => <tr key={row.id + row.metric}><th scope="row">{row.id}</th><td>{row.metric}</td>
              <td>{typeof row.value === 'number' ? decimal(row.value) : row.value}</td><td>{row.sample}</td></tr>)}</tbody>
          </table>
          {!result.observed.length && <p>Bu hisse için doğrulanmış kapanış örneklemi eksik.</p>}
        </div>}
      </div>
    </section>
    <section className="panel">
      <PanelHeading title="Model kataloğu" actions={<Select label="Stratejiye göre modeller" value={filter} onChange={setFilter}
        options={[{value:'',label:'Tüm stratejiler'}, ...strategies.map(id => ({ value:id,label:id + ' · ' + strategyModelNames[id] }))]} />} />
      <div className="analysis-body">
        {blocked.has(filter) && <p className="notice tone-orange">Bu stratejinin Binance verileri spot BIST akışında bulunmuyor.</p>}
        {(filter === 'research.pairs_trading' || filter === 'S18') && <p className="muted-text">Strateji araştırma aşamasında. Hazır bileşenler ortak ölçüm ekranında görülebilir.</p>}
        <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Model kataloğu"><table className="fundamental-table">
          <thead><tr><th scope="col">Model</th><th scope="col">Durum</th><th scope="col">Girdi</th><th scope="col">Strateji bağlantısı</th><th scope="col">V2 rolü ve puan onayı</th></tr></thead>
          <tbody>{filtered.map(row => {
            const links = modelLinkCatalog.filter(link => link.model === row.id && (!activeKey || link.strategyKey === activeKey))
            const approved = result?.qualifiedLinks?.filter(link => link.model === row.id && (!activeKey || link.strategyKey === activeKey)) ?? []
            const readiness = result?.roleEvidence?.filter(link => link.model === row.id && (!activeKey || link.strategyKey === activeKey)) ?? []
            const strategyClosures = activeKey ? readiness.find(link => link.closedSamples !== null)?.closedSamples : null
            return <tr key={row.id}><th scope="row">{row.id} · {row.name}</th>
            <td><Badge tone={row.state === 'RESEARCH' || blocked.has(filter) ? 'muted' : 'teal'}>{blocked.has(filter) ? 'Veri uyumsuz' : labels[row.state]}</Badge></td>
            <td>{row.source}</td><td>{[...new Set(links.map(link => namesByKey.get(link.strategyKey) ?? ({
                'bist.market_observation': 'Hisse gözlemi', 'portfolio.risk': 'Portföy riski', 'research.prediction_quality': 'Tahmin ölçümü',
                'research.backtest_validation': 'Backtest doğrulaması', 'research.market_regime': 'Rejim araştırması',
                'research.input_quality': 'Veri kalitesi',
              } as Record<string, string>)[link.strategyKey] ?? link.strategyKey))].join(', ')}</td>
            <td>{[...new Set(links.map(link => roleLabels[link.role]))].join(' · ')}
              {links.some(link => link.role === 'TECHNICAL') && <div className="muted-text">{
                result?.qualifiedLinks === undefined ? 'Onay kaydı alınamadı' : approved.length === 0 ? 'Puan onayı yok' :
                  approved.map(link => (namesByKey.get(link.strategyKey) ?? link.strategyKey) + ' · ' +
                    link.strategyVersion + ' · N=' + link.validationCount).join(' / ')
              }</div>}
              {strategyClosures != null && <div className="muted-text">Sürümlü kapanmış strateji örneği · {strategyClosures}</div>}
              {readiness.some(link => link.status === 'RISK_MEASUREMENT') &&
                <div className="muted-text">Risk etkisi ayrı ölçülür.</div>}
            </td></tr>
          })}</tbody>
        </table></div>
      </div>
    </section>
    <section className="panel">
      <PanelHeading title="Strateji örneklemi" description="Takvim günü pencereleri · kapanan model örnekleri · %95 Wilson aralığı." actions={<Select label="İstatistik dönemi" value={String(days)} onChange={value => setDays(Number(value))} options={[7, 30, 90].map(value => ({ value: String(value), label: value + ' gün' }))} />} />
      <div className="analysis-body fundamental-table-wrap" role="region" tabIndex={0} aria-label="Strateji örneklemi"><table className="fundamental-table">
        <caption>{periods[0] ? dateText(periods[0].period.from) + ' – ' + dateText(periods[0].period.through) : 'Doğrulanmış dönem yok'}</caption>
        <thead><tr>{['Strateji','Aday','Tetik','Açık','Kapalı','Belirsiz / eksik','Başarı ve %95 aralık','Getiri % ort. / medyan','Beklenti R / PF','MFE / MAE (R)','Tutma (seans)'].map(text => <th scope="col" key={text}>{text}</th>)}</tr></thead>
        <tbody>{periods.map(({ row, period: p }) =>
          <tr key={row.id}><th scope="row">{row.id} · {row.name}</th>
            <td>{p.candidates}</td><td>{p.triggered}</td><td>{p.open}</td><td>{p.closed}</td><td>{p.ambiguous} / {p.dataMissing}</td>
            <td>{p.winRate === null ? 'Hesaplanamadı' : '%' + decimal(p.winRate * 100) + ' [' +
              decimal(p.winRateLow! * 100) + '–' + decimal(p.winRateHigh! * 100) + '] · N=' + p.samples.r}</td>
            <td>{measure(p.averageReturn)} / {measure(p.medianReturn)} · N={p.samples.return}</td>
            <td>{measure(p.expectancyR)} / {measure(p.profitFactor)} · N={p.samples.r}</td>
            <td>{measure(p.averageMfeR)} / {measure(p.averageMaeR)} · N={p.samples.mfe}/{p.samples.mae}</td>
            <td>{measure(p.averageSessions)} · N={p.samples.holding}</td></tr>)}</tbody>
      </table></div>
    </section>
  </div>
}
