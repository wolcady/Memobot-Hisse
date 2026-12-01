import { ArrowUpRight, Play, ShieldAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { fundamentalCategories, fundamentalPath, fundamentalProfiles } from '../../shared/fundamental'
import type { CombinedLabel, FinancialRisk, FundamentalIndicator, FundamentalPageData, FundamentalRun, FundamentalSource, FundamentalStatus } from '../../shared/fundamental'
import { dateText, decimal, percent } from '../data/format'
import type { Tone } from '../data/types'
import { Badge, Field, LoadingState, PanelHeading, Select, Switch } from './ui'

const stampFormat = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'medium' })
const stamp = (at: string) => stampFormat.format(new Date(at))
const score = (value: number | null | undefined) => value == null ? '—' : decimal(value)
const raw = (item: FundamentalIndicator, value: number | null) => value === null ? '—' :
  item.unit === 'PERCENT' ? percent(value * 100) : `${decimal(value)}×`

const quality: Record<FundamentalStatus | Exclude<FundamentalSource, 'CONFIGURED'>, { label: string; tone: Tone }> = {
  READY: { label: 'Kapsam yeterli', tone: 'teal' },
  INSUFFICIENT_DATA: { label: 'Veri yetersiz', tone: 'orange' },
  SECTOR_PROFILE_REQUIRED: { label: 'Sektör profili gerekli', tone: 'orange' },
  SOURCE_NOT_CONFIGURED: { label: 'KAP rapor kaynağı bekleniyor', tone: 'muted' },
  LICENSE_UNVERIFIED: { label: 'Kaynak kullanım referansı eksik', tone: 'orange' },
  SOURCE_UNAVAILABLE: { label: 'Kaynağa erişilemedi', tone: 'red' },
  SCHEMA_ERROR: { label: 'Veri doğrulanamadı', tone: 'red' },
}
const labelTone: Record<CombinedLabel, Tone> = {
  'GÜÇLÜ AL': 'teal', AL: 'green', NÖTR: 'muted', 'SAT/ÇIKIŞ': 'orange', 'GÜÇLÜ SAT/YÜKSEK RİSK': 'red',
}
const direction = { HIGH: 'Yüksek', LOW: 'Düşük', TARGET: 'Uygun aralık' }
const comparison = { SUBSECTOR: 'Alt sektör', SECTOR: 'Geniş sektör', BIST_GROUP: 'BIST grubu' }
const riskEffect: Record<FinancialRisk['effect'], string> = {
  CONTEXT: 'Karar açıklamasına eklenir',
  COVERAGE: 'Temel puan kapsamını etkiler',
  DIVIDEND_CAP: 'Temettü gösterge puanını sınırlar',
  LABEL: 'Alım etiketlerini engeller',
}
const sourceUnits = { TRY: 'TL', THOUSAND_TRY: 'Bin TL', MILLION_TRY: 'Milyon TL' }
const indicatorState = { SCORED: 'Puanlandı', 'N/A': 'N/A', MISSING: 'Eksik veri', INSUFFICIENT_BENCHMARK: 'Emsal veya geçmiş yetersiz' }

function Indicators({ indicators, hasProfile }: { indicators: FundamentalIndicator[]; hasProfile: boolean }) {
  const valid = indicators.filter((item) => item.state === 'SCORED').length
  return (
    <details className="fundamental-details">
      <summary>{hasProfile ? 'Göstergeler' : 'Finans dışı modelin gösterge listesi'} · {valid}/{indicators.length} puanlandı</summary>
      <div className="fundamental-table-wrap" role="region" tabIndex={0} aria-label="Gösterge puanları ve formülleri">
        <table className="fundamental-table">
          <thead>
            <tr><th scope="col">Gösterge / formül</th><th scope="col">Ham değer</th><th scope="col">Puan / 100</th>
              <th scope="col">Emsal / geçmiş yüzdeliği</th><th scope="col">Yön ve kapsam</th></tr>
          </thead>
          <tbody>{indicators.map((item) => (
            <tr key={item.id}>
              <th scope="row"><strong>{item.name}</strong><span>{item.formula}</span></th>
              <td className="mono">{raw(item, item.raw)}</td>
              <td><strong className="mono">{score(item.indicator_score)}</strong>
                {item.state !== 'SCORED' && <span>{indicatorState[item.state]}</span>}</td>
              <td><strong className="mono">{score(item.peerPercentile)} / {score(item.historyPercentile)}</strong>
                {item.comparison && <span>{comparison[item.comparison.level]} · {item.comparison.name} · {item.comparison.count} emsal</span>}
                {item.historyCount > 0 && <span>{item.historyCount} geçmiş dönem</span>}</td>
              <td><strong>{direction[item.direction]} · {percent(item.weight)} nominal ağırlık</strong>
                {item.targetBand && <span>Hedef {raw(item, item.targetBand[0])} – {raw(item, item.targetBand[1])}</span>}
                {item.comparison && <span>Emsal %5–%95 · {raw(item, item.comparison.cutoffs[0])} – {raw(item, item.comparison.cutoffs[1])}</span>}
                {item.reason && <span>{item.reason}</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </details>
  )
}

export function FundamentalAnalysis({ symbol }: { symbol: string }) {
  const [id, setId] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [holding, setHolding] = useState(false)
  const [running, setRunning] = useState(false)
  const [runError, setRunError] = useState('')
  const [load, setLoad] = useState<{ key: string; page?: FundamentalPageData }>()
  const key = `${symbol}/${id}/${refresh}`
  const current = load?.key === key ? load : undefined
  const page = current?.page
  const run = page?.run
  const result = run?.fundamental ?? page?.preview
  const label = run?.combined.label
  const state = quality[result && result.source !== 'CONFIGURED' ? result.source : result?.status ?? 'INSUFFICIENT_DATA']

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ symbol })
    if (id) params.set('run', id)
    async function read() {
      try {
        const response = await fetch(`${fundamentalPath}?${params}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        })
        if (!response.ok) throw new Error()
        const page = await response.json() as FundamentalPageData
        if (!controller.signal.aborted) setLoad({ key, page })
      } catch {
        if (!controller.signal.aborted) setLoad({ key })
      }
    }
    void read()
    return () => controller.abort()
  }, [id, key, symbol])

  async function evaluate() {
    if (running || !page?.canRecord || page.source !== 'CONFIGURED') return
    setRunning(true)
    setRunError('')
    try {
      const response = await fetch(fundamentalPath, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, holding }), signal: AbortSignal.timeout(40_000),
      })
      if (!response.ok) {
        const failure = await response.json() as { error?: string }
        throw new Error(failure.error || 'Temel değerlendirme tamamlanamadı.')
      }
      const saved = await response.json() as FundamentalRun
      setId(saved.id)
    } catch (error) {
      setRunError(error instanceof Error ? error.message : 'Temel değerlendirme tamamlanamadı.')
    } finally {
      setRunning(false)
    }
  }

  const report = result?.report
  return (
    <section className="panel fundamental-panel" aria-label="Temel Analiz">
      <PanelHeading title="Temel Analiz"
        description={result?.profile ? `${fundamentalProfiles[result.profile]} · ${result.subsector}` : 'KAP finansal raporları ve kayıtlı teknik değerlendirme'}
        actions={result && <span title={result.source === 'CONFIGURED' ? result.status : `${result.status} · ${result.source}`}>
          <Badge tone={state.tone} dot>{state.label}</Badge>
        </span>} />
      {!current && <LoadingState text="Temel analiz kaydı yükleniyor…" />}
      {current && !page && <div className="fundamental-body"><p role="alert">Temel analiz kaydı okunamadı.</p>
        <button type="button" className="button secondary" onClick={() => setRefresh((value) => value + 1)}>Yeniden dene</button></div>}
      {page && result && (
        <div className="fundamental-body">
          <div className="fundamental-controls">
            {page.history.length > 0 && <Field label="Temel analiz geçmişi">
              <Select value={id} label="Temel analiz geçmişi" disabled={running} options={[{ value: '', label: 'Son kaydedilen temel analiz' },
                ...page.history.map((item) => ({ value: item.id, label: `${stamp(item.asOf)} · kayıt ${stamp(item.recordedAt)}` }))]}
                onChange={(value) => { setId(value); setRunError('') }} />
            </Field>}
            {page.source === 'CONFIGURED' && page.canRecord && <>
              <Switch label="Pozisyon elde" checked={holding} onToggle={() => setHolding(!holding)} />
              <button className="button primary" type="button" onClick={() => void evaluate()} disabled={running}>
                <Play size={16} /> {running ? 'Değerlendiriliyor…' : 'Temel analizi değerlendir ve kaydet'}
              </button>
            </>}
          </div>
          {runError && <p className="form-error" role="alert">{runError}</p>}
          {!page.canRecord && <p className="fundamental-muted">Yeni karar kaydı için PostgreSQL bağlantısı gerekli.</p>}
          <dl className="fundamental-scores">
            <div><dt>Temel Puan (F)</dt><dd className="mono">{score(result.fundamental_score)}</dd></div>
          </dl>
          {run && <details className="fundamental-details">
            <summary>Temel Ajanın kayıtlı ön değerlendirmesi</summary>
            <dl className="fundamental-scores">
              <div><dt>Teknik Puan (T)</dt><dd className="mono">{score(run.technical.technical_score)}</dd></div>
              <div><dt>Birleşik Puan (S)</dt><dd className="mono">{score(run.combined.combined_score)}</dd></div>
              <div><dt>Ön değerlendirme etiketi</dt><dd>{label ? <Badge tone={labelTone[label]}>{label}</Badge> : '—'}</dd></div>
            </dl>
            <p>{run.combined.explanation}</p>
            <time dateTime={run.asOf}>Analiz zamanı {stamp(run.asOf)}</time>
            <p>{run.combined.holding ? 'Eldeki pozisyon' : 'Pozisyon yok'} · {run.modelVersion}</p>
            <details className="fundamental-details">
              <summary>Birleşik karar koşulları</summary>
              <ul>{run.combined.conditions.map((item) => <li key={item.label}>
                <strong>{!item.available ? 'Veri yok' : item.passed ? 'Karşılandı' : 'Karşılanmadı'}</strong>
                <span>{item.label}</span>
              </li>)}</ul>
              {run.technical.decidedAt && <p>Teknik karar kaydı {stamp(run.technical.decidedAt)}</p>}
              {run.combined.holding && run.technical.exits.map((item) => <p key={item.id}>{item.name} · {item.explanation}</p>)}
            </details>
          </details>}
          <div className="fundamental-report">
            <h3>Rapor ve veri kapsamı</h3>
            <dl>
              <div><dt>Geçerli gösterge ağırlığı</dt><dd>{percent(result.coverage)} / en az {percent((run ?? page.model).weights.minCoverage)}</dd></div>
              <div><dt>Rapor dönemi</dt><dd>{report ? `${dateText(report.periodEnd)} · ${report.fiscalYear} / Ç${report.quarter}` : '—'}</dd></div>
              <div><dt>KAP yayını</dt><dd>{report ? stamp(report.publishedAt) : '—'}</dd></div>
              {report && <>
                <div><dt>Tablo türü ve birim</dt><dd>{report.statementType === 'CONSOLIDATED' ? 'Konsolide' : 'Bireysel'} · {sourceUnits[report.unit]}</dd></div>
                <div><dt>Satın alma gücü bazı</dt><dd>{report.basis.date ? `${report.basis.standard} · ${dateText(report.basis.date)}` : 'Nominal TL'}</dd></div>
                <div><dt>Kullanılan rapor sürümü</dt><dd>{stamp(report.updatedAt)}</dd></div>
              </>}
            </dl>
            {report && <a href={report.url} target="_blank" rel="noreferrer" className="back-link">KAP finansal raporu <ArrowUpRight size={14} /></a>}
          </div>
          <div>
            <h3>Kategori puanları</h3>
            <dl className="fundamental-categories">{result.categories.map((item) => (
              <div key={item.id}><dt>{item.id === 'cash' && (result.profile === 'bank' || result.profile === 'insurance')
                ? 'Varlık kalitesi' : fundamentalCategories[item.id]}</dt>
                <dd><strong className="mono">{score(item.score)}</strong><span>Ağırlık {percent(item.weight)}</span></dd>
              </div>
            ))}</dl>
          </div>
          {result.risks.length > 0 && <div className="fundamental-risks">
            <h3><ShieldAlert size={17} /> Finansal riskler ve veri uyarıları</h3>
            <ul>{result.risks.map((risk) => <li key={risk.id}>
              <Badge tone={risk.severity === 'CRITICAL' ? 'red' : 'orange'}>{risk.severity === 'CRITICAL' ? 'Kritik' : 'Uyarı'}</Badge>
              <div><strong>{risk.message}</strong><span>{riskEffect[risk.effect]}{risk.verifiedSerious && ' · Doğrulanmış ciddi risk'}</span></div>
            </li>)}</ul>
          </div>}
          {!!result.indicators.length && <Indicators indicators={result.indicators} hasProfile={result.profile !== null} />}
          <details className="fundamental-details">
            <summary>Puanlama yöntemi</summary>
            <p>Birleşik puan {percent((run ?? page.model).weights.fundamental * 100)} temel ve {percent((run ?? page.model).weights.technical * 100)} teknik puan kullanır. Etiket emir oluşturmaz.</p>
            {result.methodology.map((line) => <p key={line}>{line}</p>)}
          </details>
        </div>
      )}
    </section>
  )
}
