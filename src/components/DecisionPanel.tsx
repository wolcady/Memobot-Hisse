import { ArrowUpRight, Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { bulletinSources } from '../../shared/bulletins'
import type { DecisionBulletins } from '../../shared/bulletins'
import { decisionPath } from '../../shared/decision'
import type { DecisionLabel, DecisionNewsInput, DecisionPage, DecisionRun, DecisionTechnicalInput } from '../../shared/decision'
import { frameLabels } from '../../shared/strategy'
import { dateText, decimal, percent } from '../data/format'
import type { Period, Tone } from '../data/types'
import { Badge, Field, LoadingState, PanelHeading, PeriodToggle, Select } from './ui'

const dateTime = new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'medium' })
const stamp = (time: string | null | undefined) => time ? dateTime.format(new Date(time)) : '—'
const score = (value: number | null) => value === null ? '—' : decimal(value)
const tones: Record<DecisionLabel, Tone> = {
  AL: 'green', 'GÜÇLÜ AL': 'teal', 'SAT/ÇIKIŞ': 'orange', 'GÜÇLÜ SAT/YÜKSEK RİSK': 'red',
  NÖTR: 'muted', 'DEĞERLENDİRİLEMİYOR': 'orange',
}
const groups = {
  supporting: 'Alım sinyalleri', opposing: 'Karşıt ve çıkış sinyalleri',
  waiting: 'Bekleyen stratejiler', unavailable: 'Uygulanamayan veya verisi yetersiz stratejiler',
} as const
const positionOptions = [
  { value: 'unknown', label: 'Belirtilmedi' }, { value: 'held', label: 'Elde var' }, { value: 'flat', label: 'Elde yok' },
] as const
type Position = typeof positionOptions[number]['value']
const positionValue: Record<Position, boolean | null> = { unknown: null, held: true, flat: false }

function TechnicalSignals({ technical }: { technical: DecisionTechnicalInput }) {
  return (
    <details className="fundamental-details">
      <summary>Teknik strateji sonuçları · {technical.ruleVersion}</summary>
      <p>Kaydedilen yön {technical.direction ?? '—'} · değerlendirme {stamp(technical.decidedAt)}</p>
      {Object.entries(groups).map(([key, title]) => {
        const list = technical.signals[key as keyof typeof groups]
        if (!list.length) return null
        return (
          <div className="decision-signal-group" key={key}>
            <h3>{title} · {list.length}</h3>
            <ul>{list.map((item) => (
              <li key={item.id}>
                <div><strong>{item.name}</strong><span>{frameLabels[item.frame]} · {item.status === 'READY' && key !== 'unavailable'
                  ? item.recommendation : item.status === 'READY' ? 'Kanıt doğrulanamadı' : item.status}</span></div>
                <span>{item.explanation}</span>
              </li>
            ))}</ul>
          </div>
        )
      })}
    </details>
  )
}

function NewsEvidence({ news, evaluated }: { news: DecisionNewsInput; evaluated: boolean }) {
  const coverage = news.coverage === 'AVAILABLE' ? 'Kaynak kapsamı doğrulandı' :
    news.coverage === 'PARTIAL' ? 'Kapsam kısmi' : 'Veri alınamadı'
  return (
    <details className="fundamental-details">
      <summary>Haber/KAP · {evaluated ? news.affectedLabel ? 'Etiket değişti' : 'Etiketi değiştirmedi' : coverage}</summary>
      <p>{coverage}{news.truncated && ' · Arşiv sorgusu 250 olayla sınırlı.'}</p>
      {evaluated && news.affectedLabel && <p>Doğrulanmış olay kısıtı nihai etiketi değiştirdi.</p>}
      {news.sources.length > 0 && <p>{news.sources.map((source) => `${source.name} · ${source.quality}`).join(' / ')}</p>}
      {news.items.length > 0 ? (
        <ul className="decision-news-list">{news.items.map(({ event, effect, verified, reason }) => (
          <li key={JSON.stringify([event.source.id, event.id])}>
            <div>
              <strong>{event.title}</strong>
              <span>{stamp(event.publishedAt)} · {event.direction} · {event.importance} önem · {event.horizon} vade</span>
              <p>{event.summary}</p>
              <p>{verified ? 'Doğrulanmış kaynak olgusu. ' : ''}{reason}</p>
              <a href={event.url} target="_blank" rel="noreferrer" className="back-link">{event.source.name} <ArrowUpRight size={14} /></a>
            </div>
            {(effect === 'HIGH_RISK' || effect === 'BLOCK_BUY') && <Badge tone={effect === 'HIGH_RISK' ? 'red' : 'orange'}>
              {effect === 'HIGH_RISK' ? 'Yüksek risk kuralı' : 'Alım kısıtı'}
            </Badge>}
          </li>
        ))}</ul>
      ) : <p>Bu değerlendirmede olay kaydı yok.</p>}
    </details>
  )
}

function DecisionRecord({ run }: { run: DecisionRun }) {
  const market = run.market
  const candle = market?.candle
  const report = run.fundamental?.report
  const explanation = run.explanation
    .replace(/Kararda (?:Osmanlı Yatırım ve İnfo Yatırım|İnfo Yatırım ve Osmanlı Yatırım) bültenleri incelendi\./u,
      'Karar gerekçesine Osmanlı Yatırım bülteni eklendi.')
    .replace(/Kararda İnfo Yatırım bültenleri incelendi\. ?/u, '')
    .replace('Her iki kurumun günlük bülteninde bu hisse için açık çıkış görüşü vardı. Alım değerlendirmesi incelemeye bırakıldı.',
      'Alım kararı önceki model kuralıyla incelemeye bırakıldı.')
  return (
    <>
      <div className="decision-result">
        <Badge tone={tones[run.label]} dot>{run.label}</Badge>
        <time dateTime={run.analysis_as_of}>{stamp(run.analysis_as_of)}</time>
      </div>
      <dl className="fundamental-scores decision-scores">
        <div><dt>Temel Puan (F)</dt><dd className="mono">{score(run.fundamental_score)}</dd></div>
        <div><dt>Teknik Puan (T)</dt><dd className="mono">{score(run.technical_score)}</dd></div>
        <div><dt>Birleşik Puan (S)</dt><dd className="mono">{score(run.combined_score)}</dd></div>
        <div><dt>Puan farkı</dt><dd className="mono">{score(run.disagreement)}</dd></div>
      </dl>
      {run.diverging && <p className="decision-warning">Temel ve teknik puanlar ayrışıyor.</p>}
      <div className="fundamental-decision">
        <h3>Kayıtlı karar gerekçesi</h3>
        <p>{explanation}</p>
        {run.issues.length > 1 && <ul className="decision-issues">{run.issues.slice(1).map((issue) => <li key={issue}>{issue}</li>)}</ul>}
        <time dateTime={run.recordedAt}>Kayıt {stamp(run.recordedAt)}</time>
        <span>{run.model.version} · {run.holding === null ? 'Pozisyon belirtilmedi' : run.holding ? 'Eldeki pozisyon' : 'Pozisyon yok'}</span>
      </div>
      <div className="fundamental-report">
        <h3>Kullanılan veri</h3>
        <dl>
          <div><dt>Piyasa kalitesi</dt><dd>{market?.quality ?? '—'}{market && market.quality !== market.status.quality && ` · ${market.status.quality}`}</dd></div>
          <div><dt>Piyasa kaynağı ve aralığı</dt><dd>{market?.status.provider ?? '—'} · {frameLabels[run.frame]}</dd></div>
          <div><dt>Son piyasa verisi</dt><dd>{stamp(candle?.sourceAt)}</dd></div>
          <div><dt>Son veri alımı</dt><dd>{stamp(candle?.receivedAt)}</dd></div>
          <div><dt>Gecikme</dt><dd>{candle ? `${candle.delaySeconds} sn` : '—'}</dd></div>
          <div><dt>Eksik / bozuk mum</dt><dd>{market?.missingCandles ?? '—'} / {market?.invalidCandles ?? '—'}</dd></div>
          <div><dt>Teknik fiyat kapanışı</dt><dd>{stamp(run.technical?.priceAt)}</dd></div>
          <div><dt>Finansal rapor dönemi</dt><dd>{report ? dateText(report.periodEnd) : '—'}</dd></div>
          <div><dt>KAP raporu yayını</dt><dd>{stamp(report?.publishedAt)}</dd></div>
          <div><dt>Temel veri kapsamı</dt><dd>{run.fundamental ? percent(run.fundamental.coverage) : '—'}</dd></div>
        </dl>
        {report && <a href={report.url} target="_blank" rel="noreferrer" className="back-link">KAP finansal raporu <ArrowUpRight size={14} /></a>}
      </div>
      {run.technical && <TechnicalSignals technical={run.technical} />}
      <NewsEvidence news={run.news} evaluated={run.status === 'READY'} />
      {run.bulletins?.items.some(({ source }) => source === 'osmanli') && <BulletinEvidence bulletins={run.bulletins} />}
      <p className="fundamental-muted">Puanlar model ölçütlerine uyumu gösterir. Etiket emir oluşturmaz.</p>
    </>
  )
}

function BulletinEvidence({ bulletins }: { bulletins: DecisionBulletins }) {
  const items = bulletins.items.filter(({ source }) => source === 'osmanli')
  return (
    <details className="fundamental-details" open={bulletins.affectedLabel || undefined}>
      <summary>Osmanlı Yatırım bülteni</summary>
      <ul className="decision-news-list">
        {items.map((item) => (
          <li key={item.id}>
            <div>
              <strong>{bulletinSources.osmanli}</strong>
              <span>{stamp(item.receivedAt)}{item.opinion && ' · Bülten görüşü ' + item.opinion}
                {item.opinion && !item.authenticated && ' · Gönderen doğrulaması bulunamadı'}</span>
              <p>{item.subject}</p>
              {item.points.map((point) => <p key={point.text}>{point.text} · {point.origin}</p>)}
            </div>
          </li>
        ))}
      </ul>
    </details>
  )
}

export function DecisionPanel({ symbol, initialPeriod }: { symbol: string; initialPeriod: Period }) {
  const [period, setPeriod] = useState(initialPeriod)
  const frame = period === 'daily' ? '1d' : '1w'
  const [id, setId] = useState('')
  const [position, setPosition] = useState<Position>('unknown')
  const [retry, setRetry] = useState(0)
  const [load, setLoad] = useState<{ key: string; page?: DecisionPage }>()
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const params = new URLSearchParams({ symbol, frame, ...(id ? { run: id } : {}) })
  const path = `${decisionPath}?${params}`
  const key = `${path}/${retry}`
  const current = load?.key === key ? load : undefined
  const page = current?.page

  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const response = await fetch(path, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) })
        if (!response.ok) throw new Error()
        const page = await response.json() as DecisionPage
        if (!controller.signal.aborted) setLoad({ key, page })
      } catch {
        if (!controller.signal.aborted) setLoad({ key })
      }
    }
    void read()
    return () => controller.abort()
  }, [key, path])

  async function evaluate() {
    if (!page?.canRecord || running) return
    setError('')
    setRunning(true)
    try {
      const response = await fetch(decisionPath, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, frame, holding: positionValue[position] }), signal: AbortSignal.timeout(40_000),
      })
      const saved = await response.json() as DecisionRun | { error: string }
      if (!response.ok || 'error' in saved) throw new Error('error' in saved ? saved.error : 'Karar kaydedilemedi.')
      setId(saved.id)
    } catch (error) {
      setError(error instanceof Error && error.name === 'Error' ? error.message : 'Karar değerlendirmesi tamamlanamadı.')
    } finally {
      setRunning(false)
    }
  }

  return (
    <section className="panel fundamental-panel" aria-label="Karar Ajanı">
      <PanelHeading title="Karar Ajanı" description="Piyasa, teknik, temel ve Haber/KAP kayıtlarından nihai değerlendirme"
        actions={<PeriodToggle value={period} disabled={running} onChange={(next) => {
          setPeriod(next)
          setId('')
          setError('')
        }} />} />
      {!current ? <LoadingState text="Karar arşivi okunuyor…" /> : !page ? (
        <div className="fundamental-body"><p role="alert">Karar arşivine ulaşılamadı.</p>
          <button className="button secondary" type="button" onClick={() => setRetry((value) => value + 1)}>Yeniden dene</button></div>
      ) : (
        <div className="fundamental-body">
          {page.canRecord && <div className="fundamental-controls">
            <Field label="Pozisyon bilgisi"><Select label="Pozisyon bilgisi" value={position} options={[...positionOptions]}
              onChange={setPosition} disabled={running} /></Field>
            <button type="button" className="button primary" onClick={() => void evaluate()} disabled={running}>
              <Play size={16} />{running ? 'Karar değerlendiriliyor…' : 'Kararı değerlendir ve kaydet'}
            </button>
            {page.history.length > 0 && <Field label="Arşivlenmiş kararlar"><Select label="Arşivlenmiş kararlar"
              value={id} disabled={running} options={[{ value: '', label: 'Son kaydedilen karar' },
                ...page.history.map((item) => ({ value: item.id, label: `${stamp(item.analysis_as_of)} · ${item.label}` }))]}
              onChange={(value) => { setId(value); setError('') }} /></Field>}
          </div>}
          {error && <p className="form-error" role="alert">{error}</p>}
          {!page.canRecord && <p>Karar kaydı için PostgreSQL bağlantısı gerekli.</p>}
          {page.run ? <DecisionRecord run={page.run} /> : (
            <div className="decision-empty">
              <p>Bu aralık için arşivlenmiş karar yok. Değerlendirme kayıtlı temel ve teknik ajan çıktılarını kullanır.</p>
              <Link to={`/teknik-stratejiler?symbol=${symbol}`} className="back-link">Teknik Stratejiler <ArrowUpRight size={14} /></Link>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
