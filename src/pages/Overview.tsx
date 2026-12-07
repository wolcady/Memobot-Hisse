import {
  ArrowDownRight, ArrowRight, ArrowUpRight, CalendarClock, Clock3, Gauge, Layers, ListChecks, ShieldCheck, Target, TrendingDown, TrendingUp, Minus,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { bulletinMarketLabels } from '../../shared/bulletins'
import { modelPortfolioPath } from '../../shared/model-portfolio'
import type { ModelPortfolioView } from '../../shared/model-portfolio'
import { monitorRules } from '../../shared/monitor'
import type { MonitorCandidate, MonitorEvaluation, MonitorView } from '../../shared/monitor'
import { WatchdogPanel } from '../components/WatchdogPanel'
import { BulletinPanel } from '../components/BulletinPanel'
import { EvaluationTable, ReportList } from '../components/MonitorReports'
import { Badge, EmptyState, LoadingState, PanelHeading } from '../components/ui'
import { change, dateText, decimal, number, shortTime, timeText } from '../data/format'
import { monitorStatus } from '../data/monitor'
import type { Tone } from '../data/types'
import { useWorkspace } from '../workspace'
import { usTechnicalStrategyLabels } from '../../shared/us-market'
import type { UsOverviewView, UsScanReport } from '../../shared/us-market'
import { usMarketRequest } from '../data/us-market'
import { CandleChart } from '../components/Charts'
import './OverviewMarkets.css'

const quoteValue = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 4 })

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

function relative(at: string | null | undefined, now: number) {
  if (!at) return '—'
  const minutes = Math.round((Date.parse(at) - now) / 60_000)
  const abs = Math.abs(minutes)
  const text = abs < 1 ? 'şimdi' : abs < 60 ? abs + ' dk' : Math.floor(abs / 60) + ' sa ' + (abs % 60) + ' dk'
  if (abs < 1) return text
  return minutes > 0 ? text + ' sonra' : text + ' önce'
}

function Kpi({ icon: Icon, label, value, hint, tone = 'muted', meter, usValue, usHint }: {
  icon: LucideIcon; label: string; value: string; hint?: string; tone?: Tone; meter?: number; usValue?: string; usHint?: string
}) {
  return (
    <div className={`kpi tone-${tone}`}>
      <div className="kpi-top"><span className="kpi-icon"><Icon size={15} strokeWidth={1.9} aria-hidden="true" /></span><span>{label}</span></div>
      <div className="overview-kpi-markets"><div><small>Türkiye</small><strong className="kpi-value">{value}</strong>{hint && <small>{hint}</small>}</div><div><small>ABD</small><strong className="kpi-value">{usValue ?? "—"}</strong>{usHint && <small>{usHint}</small>}</div></div>
      {meter !== undefined && <span className="kpi-meter" aria-hidden="true"><span style={{ width: Math.max(0, Math.min(100, meter)) + '%' }} /></span>}
    </div>
  )
}

function ScoreRing({ value, label }: { value: number; label: string }) {
  const radius = 26
  const length = 2 * Math.PI * radius
  const ratio = Math.max(0, Math.min(1, value / 100))
  const tone = value >= monitorRules.combinedMin ? 'var(--green)' : value >= 50 ? 'var(--orange)' : 'var(--red)'
  return (
    <div className="score-ring" role="img" aria-label={label + ' ' + decimal(value) + ' / 100'}>
      <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
        <circle cx="32" cy="32" r={radius} className="ring-track" />
        <circle cx="32" cy="32" r={radius} className="ring-value" style={{ stroke: tone }}
          strokeDasharray={`${length * ratio} ${length}`} transform="rotate(-90 32 32)" />
      </svg>
      <span><strong className="mono">{Math.round(value)}</strong><small>{label}</small></span>
    </div>
  )
}

function ScoreBar({ label, value, min }: { label: string; value: number | null; min: number }) {
  const v = value ?? 0
  return (
    <div className={`score-bar ${value !== null && v >= min ? 'is-pass' : ''}`}>
      <div><span>{label}</span><strong className="mono">{value === null ? '—' : decimal(Math.round(v * 10) / 10)}</strong></div>
      <span className="score-track" aria-hidden="true">
        <span className="score-fill" style={{ width: Math.max(0, Math.min(100, v)) + '%' }} />
        <span className="score-threshold" style={{ left: min + '%' }} />
      </span>
    </div>
  )
}

function LevelBar({ candidate }: { candidate: MonitorCandidate }) {
  const low = Math.min(candidate.stop, candidate.price)
  const high = Math.max(candidate.target, candidate.price)
  const span = high - low || 1
  const pos = (value: number) => ((value - low) / span) * 100
  const risk = candidate.entry - candidate.stop
  const reward = candidate.target - candidate.entry
  const fromEntry = ((candidate.price - candidate.entry) / candidate.entry) * 100
  return (
    <div className="level-bar">
      <div className="level-track" aria-hidden="true">
        <span className="level-risk" style={{ left: pos(candidate.stop) + '%', width: pos(candidate.entry) - pos(candidate.stop) + '%' }} />
        <span className="level-reward" style={{ left: pos(candidate.entry) + '%', width: pos(candidate.target) - pos(candidate.entry) + '%' }} />
        <span className="level-tick entry" style={{ left: pos(candidate.entry) + '%' }} />
        <span className="level-price" style={{ left: pos(candidate.price) + '%' }} title={'Kaynak fiyatı ' + number(candidate.price) + ' ₺'} />
      </div>
      <dl className="level-legend">
        <div className="is-stop"><dt>Zarar kes</dt><dd className="mono">{number(candidate.stop)}</dd></div>
        <div className="is-entry"><dt>Alım tetiği</dt><dd className="mono">{number(candidate.entry)}</dd></div>
        <div className="is-target"><dt>Hedef</dt><dd className="mono">{number(candidate.target)}</dd></div>
      </dl>
      <p className="level-meta">
        <span>Risk/Getiri <strong className="mono">1 : {risk > 0 ? decimal(Math.round((reward / risk) * 10) / 10) : '—'}</strong></span>
        <span>Tetiğe göre <strong className={'mono ' + (fromEntry >= 0 ? 'positive' : 'negative')}>{change(fromEntry)}</strong></span>
      </p>
    </div>
  )
}

import { ResearchStock } from './Research'
import { ComparisonV2 } from '../components/ComparisonV2'
function CandidateCard({ candidate }: { candidate: MonitorCandidate }) {
  const [showAll, setShowAll] = useState(false)
  const reasons = showAll ? candidate.reasons : candidate.reasons.slice(0, 4)
  return (
    <article className="candidate-card">
      <header>
        <div className="candidate-id">
          <Link to={'/hisse/' + candidate.symbol} className="candidate-symbol">{candidate.symbol}<ArrowUpRight size={14} aria-hidden="true" /></Link>
          <span>{candidate.name}</span>
        </div>
        <ScoreRing value={candidate.combinedScore} label="Birleşik" />
      </header>
      <div className="candidate-price">
        <strong className="mono">{number(candidate.price)} <small>₺</small></strong>
        <span>{shortTime(candidate.priceAt)} · kaynak fiyatı</span>
      </div>
      <div className="candidate-scores">
        <ScoreBar label="Temel" value={candidate.fundamentalScore} min={monitorRules.fundamentalMin} />
        <ScoreBar label="Teknik" value={candidate.technicalScore} min={monitorRules.technicalMin} />
      </div>
      {candidate.comparisonV2 && <ComparisonV2 comparison={candidate.comparisonV2} />}
      <LevelBar candidate={candidate} />
      <ResearchStock compact symbol={candidate.symbol} candidate={candidate} />
      <div className="candidate-tags">
        {candidate.sector && <Badge tone="muted">{candidate.sector}</Badge>}
        {candidate.bulletin && <Badge tone={candidate.bulletin.points > 0 ? 'green' : candidate.bulletin.points < 0 ? 'red' : 'muted'}>
          Osmanlı {candidate.bulletin.opinion} · {candidate.bulletin.points > 0 ? '+' : ''}{decimal(candidate.bulletin.points)}</Badge>}
        <Badge tone="blue">Mali dönem {candidate.fundamentalQuarter}</Badge>
      </div>
      {candidate.reasons.length > 0 && (
        <ul className="reason-chips" aria-label="Gerekçeler">
          {reasons.map((reason, index) => <li key={index}>{reason}</li>)}
          {candidate.reasons.length > 4 && <li><button type="button" className="chip-more" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Daha az' : '+' + (candidate.reasons.length - 4) + ' gerekçe'}</button></li>}
        </ul>
      )}
      <footer>
        <span title={candidate.decision_id}>Yayın {shortTime(candidate.publishedAt)}</span>
        <Link to={'/hisse/' + candidate.symbol} className="text-link">Hisse detayı <ArrowRight size={13} /></Link>
      </footer>
    </article>
  )
}

function MarketMood({ view }: { view?: MonitorView }) {
  const context = view?.marketContext
  const market = context?.market
  const tone: Tone = market?.direction === 'BUY' ? 'green' : market?.direction === 'SELL' ? 'red' : 'muted'
  const Icon = market?.direction === 'BUY' ? TrendingUp : market?.direction === 'SELL' ? TrendingDown : Minus
  return (
    <section className="panel mood-panel">
      <PanelHeading title="Piyasa görünümü" description="Osmanlı Yatırım günlük bülteni" />
      <div className="mood-body">
        {market ? <>
          <div className={`mood-verdict tone-${tone}`}>
            <span className="mood-icon"><Icon size={20} /></span>
            <div><small>BIST 100 teknik yorum</small><strong>{bulletinMarketLabels[market.direction]}</strong></div>
          </div>
          <ul className="mood-reasons">{market.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
        </> : <p className="muted-text">Bugünün doğrulanmış teknik yorumu bekleniyor.</p>}
        {Boolean(context?.quotes.length) && (
          <dl className="quote-grid">
            {context?.quotes.map((quote) => (
              <div key={quote.label}>
                <dt>{quote.label}</dt>
                <dd className="mono">{quoteValue.format(quote.value)}</dd>
                <dd className={'mono quote-change ' + (quote.change > 0 ? 'positive' : quote.change < 0 ? 'negative' : '')}>
                  {quote.change > 0 ? <ArrowUpRight size={12} /> : quote.change < 0 ? <ArrowDownRight size={12} /> : null}{change(quote.change)}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  )
}

function SessionTimeline({ view, now }: { view?: MonitorView; now: number }) {
  const session = view?.session
  if (!session) return null
  const steps = [
    { at: session.preOpenAt, label: 'Açılış öncesi' },
    { at: session.openAt, label: 'Sürekli işlem' },
    { at: session.continuousEndAt, label: 'Kapanış seansı' },
    { at: session.closeAt, label: 'Seans sonu' },
  ]
  const start = Date.parse(session.preOpenAt)
  const end = Date.parse(session.closeAt)
  const progress = Math.max(0, Math.min(100, ((now - start) / (end - start)) * 100))
  return (
    <section className="panel session-panel">
      <PanelHeading title="Seans akışı" description={dateText(session.date) + (session.halfDay ? ' · Yarım seans' : '')}
        actions={<CalendarClock size={16} className="muted-icon" aria-hidden="true" />} />
      <div className="session-body">
        <div className="session-track" aria-hidden="true"><span style={{ width: progress + '%' }} /></div>
        <ol className="session-steps">
          {steps.map((step) => (
            <li key={step.label} className={Date.parse(step.at) <= now ? 'is-done' : ''}>
              <strong className="mono">{timeText(step.at)}</strong><span>{step.label}</span>
            </li>
          ))}
        </ol>
        <p className="session-note">Tarama seans içinde {monitorRules.scanMinutes} dakikada bir çalışır. Fiyatlar
          {view?.delayMinutes !== null && view?.delayMinutes !== undefined ? ' yaklaşık ' + view.delayMinutes + ' dk' : ''} gecikmelidir.</p>
      </div>
    </section>
  )
}

function NearMisses({ evaluations }: { evaluations: MonitorEvaluation[] }) {
  const rows = evaluations
    .filter((row) => row.result !== 'MATCH' && row.combinedScore !== null)
    .sort((a, b) => (b.combinedScore ?? 0) - (a.combinedScore ?? 0))
    .slice(0, 8)
  if (!rows.length) return <EmptyState compact title="Eşiğe yakın BIST hissesi yok veya veri bekleniyor"/>
  return (
    <>
      <p className="overview-market-note muted-text">Birleşik puan eşiği {monitorRules.combinedMin}. Aday olmayan en yüksek puanlılar.</p>
      <ol className="leaderboard">
        {rows.map((row, index) => {
          const fundamental = (row.fundamentalScore ?? 0) * monitorRules.fundamentalWeight
          const technical = (row.technicalScore ?? 0) * monitorRules.technicalWeight
          return (
            <li key={row.symbol}>
              <span className="rank mono">{index + 1}</span>
              <Link to={'/hisse/' + row.symbol} className="leader-id"><strong>{row.symbol}</strong><span>{row.name}</span></Link>
              <span className="stack-bar" aria-hidden="true">
                <span className="stack-fundamental" style={{ width: fundamental + '%' }} />
                <span className="stack-technical" style={{ width: technical + '%' }} />
                <span className="stack-threshold" style={{ left: monitorRules.combinedMin + '%' }} />
              </span>
              <strong className="mono leader-score">{decimal(Math.round((row.combinedScore ?? 0) * 10) / 10)}</strong>
            </li>
          )
        })}
      </ol>
      <p className="leader-legend"><span className="dot-fundamental" /> Temel katkı (%{monitorRules.fundamentalWeight * 100})
        <span className="dot-technical" /> Teknik katkı (%{monitorRules.technicalWeight * 100})</p>
    </>
  )
}

const usUsd = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD' })
const usMoney = (n: number | null | undefined) => n == null ? '—' : usUsd.format(n)
const usStrategyLabels = usTechnicalStrategyLabels

function UsCandidateCard({ row, report }: { row: UsScanReport['results'][number]; report: UsScanReport }) {
  const decision = row.decision!
  const plan = decision.plan!
  const price = row.chart?.at(-1)?.close
  const range = row.range52 ?? row.rangeArchive
  const [expanded, setExpanded] = useState(false)
  const levels = [{ label: 'Giriş', value: plan.entry }, { label: 'Zarar kes', value: plan.stop },
    { label: 'Hedef', value: plan.target }, { label: 'Destek', value: row.support }, { label: 'Direnç', value: row.resistance },
    { label: '52 hafta zirve', value: range?.high }, { label: '52 hafta dip', value: range?.low }]
    .filter((item): item is { label: string; value: number } => typeof item.value === 'number')
  return <article className="candidate-card">
    <header><div className="candidate-id"><Link to={'/abd-teknik-tarama?symbol=' + encodeURIComponent(row.symbol)} className="candidate-symbol">{row.symbol}<ArrowUpRight size={14} /></Link>
      <span>{row.exchange} · USD · {row.sectorContext?.proxy ?? 'Sektör verisi yok'}</span></div>
      {decision.combinedPreview ? <ScoreRing value={decision.combinedPreview.score} label="Gölge" /> : <Badge tone="muted">Birleşik yok</Badge>}</header>
    <div className="candidate-price"><strong className="mono">{usMoney(price)}</strong><span>{row.barEnd ? shortTime(row.barEnd) : '—'} · kaynak kapanışı</span></div>
    <div className="candidate-scores"><ScoreBar label="Temel /100" value={decision.fundamentalScore} min={50} />
      <ScoreBar label="Teknik (normalize)" value={decision.score === null ? null : decision.score / 85 * 100} min={(decision.threshold ?? 85) / 85 * 100} /></div>
    <dl className="level-legend"><div className="is-stop"><dt>Zarar kes</dt><dd>{usMoney(plan.stop)}</dd></div>
      <div className="is-entry"><dt>Alım tetiği</dt><dd>{usMoney(plan.entry)}</dd></div><div className="is-target"><dt>Hedef</dt><dd>{usMoney(plan.target)}</dd></div></dl>
    <p className="level-meta">Risk/Getiri 1 : {decimal(plan.rewardRisk)} · {plan.entry && plan.target ? 'Hedef %' + decimal((plan.target / plan.entry - 1) * 100) : '—'}</p>
    <p>52 hafta zirve / dip: {usMoney(range?.high)} / {usMoney(range?.low)}</p>
    <p>Destek / direnç: {usMoney(row.support)} / {usMoney(row.resistance)}</p>
    <div className="candidate-tags"><Badge tone="green">AL</Badge><Badge tone="blue">{usStrategyLabels[plan.strategy]}</Badge><Badge tone="muted">{row.regime}</Badge>
      {decision.fundamentals?.fiscalEnd && <Badge tone="blue">Mali dönem {decision.fundamentals.fiscalEnd}</Badge>}</div>
    <ul className="reason-chips"><li>{decision.reason}</li><li>{plan.reason}</li><li>Teknik {decision.score ?? '—'}/85 · hedef süresi doğrulanmadı</li>
      {decision.disclosures && <li>SEC: {decision.disclosures.filings.filter(item => item.important).length} önemli bildirim</li>}</ul>
    {!!row.chart?.length && <button type="button" className="button secondary small" onClick={() => setExpanded(!expanded)}>{expanded ? 'Grafiği gizle' : 'İşlem grafiği'}</button>}
    {expanded && row.chart?.length && <CandleChart candles={row.chart} indicators={[]} price={row.chart.at(-1)!.close} label={row.symbol + ' · USD'} levels={levels} />}
    <footer><span>Yayın {shortTime(report.publishedAt ?? report.at)} · {report.settings.feed.toUpperCase()} · PAPER</span><Link to={'/abd-teknik-tarama?symbol=' + encodeURIComponent(row.symbol)} className="text-link">Tarama detayı <ArrowRight size={13} /></Link></footer>
  </article>
}
function useUsOverview() {
  const [data, setData] = useState<UsOverviewView>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try { const result = await usMarketRequest<UsOverviewView>(undefined, undefined, 'overview'); if (active) { setData(result); setFailed(false) } }
      catch { if (active) setFailed(true) }
      finally { if (active) timer = setTimeout(refresh, 30_000) }
    }
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [])
  return { data, failed }
}
function MarketTabs({ market, onChange }: { market: 'TR' | 'US'; onChange: (value: 'TR' | 'US') => void }) {
  return <div className="overview-market-tabs" role="group" aria-label="Piyasa seçimi">
    <button type="button" aria-pressed={market === 'TR'} onClick={() => onChange('TR')}>Türkiye</button>
    <button type="button" aria-pressed={market === 'US'} onClick={() => onChange('US')}>ABD</button>
  </div>
}
function UsCandidates({ data }: { data?: UsOverviewView }) {
  const report = data?.scan.report
  const candidates = data?.candidates ?? []
  return <>
    {report && <p className="overview-market-note muted-text">Son tarama {shortTime(report.publishedAt ?? report.at)} · {report.settings.feed.toUpperCase()} · USD · Gölge puan emir ölçütü değildir.</p>}
    {report && candidates.length ? <div className="candidate-grid">{candidates.map(row => <UsCandidateCard key={row.symbol} row={row} report={report} />)}</div> :
      <EmptyState compact title={data?.technical ? 'ABD alım adayı yok' : 'ABD tarama verisi bekleniyor'} description="Otomatik Top 100 strateji taraması sonucunda seçilen hisseler burada görünür." />}
  </>
}
function UsSessionTimeline({ data, now }: { data?: UsOverviewView; now: number }) {
  const session = data?.session
  const start = session ? Date.parse(session.open) : 0
  const end = session ? Date.parse(session.close) : 0
  const progress = session ? Math.max(0, Math.min(100, (now-start)/(end-start)*100)) : 0
  const phase = !session ? data?.sessionState === 'HOLIDAY' ? 'Tatil' : 'Takvim bekleniyor' : now < start ? 'Açılış bekleniyor' : now < end ? 'Açık' : 'Kapalı'
  const delay = data?.scan.settings.feed === 'sip' ? 15 : 0
  const steps = session ? [{ at:session.open,label:'Normal seans açılışı' },
    { at:new Date(start+900000).toISOString(),label:'İlk 15 dk mum kapanışı' },
    { at:session.close,label:'Normal seans kapanışı' },
    { at:new Date(end+17*60000).toISOString(),label:'Kapanış raporu en erken' }] : []
  return <section className="panel session-panel">
    <PanelHeading title="ABD seans akışı" description={session ? dateText(session.day) + ' · TSİ' + (session.halfDay ? ' · Erken kapanış' : '') : 'NYSE / Nasdaq'} actions={<Badge tone={phase==='Açık'?'green':'muted'}>{phase}</Badge>}/>
    <div className="session-body">
      {session ? <><div className="session-track" aria-hidden="true"><span style={{width:progress+'%'}}/></div><ol className="session-steps">{steps.map(step=><li key={step.label} className={Date.parse(step.at)<=now?'is-done':''}><strong className="mono">{timeText(step.at)}</strong><span>{step.label}</span></li>)}</ol>
        <p className="session-note">15 dk kapanmış mum · {data?.scan.settings.feed.toUpperCase()} · {delay ? 'SIP erişiminde gecikme tamponu 15 dk' : 'IEX sınırlı piyasa kapsamı'} · {now<start?'Açılış '+relative(session.open,now):now<end?'Kapanış '+relative(session.close,now):'Seans tamamlandı'}</p></> : <p className="muted-text">{phase}</p>}
    </div>
  </section>
}
function UsNearMisses({data}:{data?:UsOverviewView}) {
  const report = data?.scan.report
  const top = new Set(data?.scan.ranking?.latest?.top.map(row=>row.symbol)??[])
  const rows = (data?.evaluatedRows??[]).filter(row=>top.has(row.symbol)&&!row.reason&&row.barEnd===report?.marketBarEnd&&row.decision?.direction==='BEKLE'&&row.decision.score!=null&&row.decision.threshold!=null)
    .sort((a,b)=>Math.abs(a.decision!.threshold!-a.decision!.score!)-Math.abs(b.decision!.threshold!-b.decision!.score!)).slice(0,8)
  return <><p className="overview-market-note muted-text">ABD Karar V2 · Karar eşiğine uzaklık · Gölge birleşik puan kullanılmaz.</p>
    {rows.length?<ol className="leaderboard">{rows.map((row,i)=><li key={row.symbol}><span className="rank mono">{i+1}</span><Link className="leader-id" to={'/abd-teknik-tarama?symbol='+encodeURIComponent(row.symbol)}><strong>{row.symbol}</strong><span>{row.decision!.reason}</span></Link><strong className="mono leader-score">{decimal(row.decision!.score!)} / {row.decision!.threshold}</strong></li>)}</ol>:<EmptyState compact title="Eşiğe yakın ABD hissesi yok veya veri bekleniyor"/>}</>
}

function UsMarketSummary({data}:{data?:UsOverviewView}) {
  const report=data?.scan.report
  const pulse=report?.marketPulse
  return <section className="panel mood-panel">
    <PanelHeading title="ABD piyasa görünümü" description={report?.marketBarEnd?'Son doğrulanmış mum · '+shortTime(report.marketBarEnd):'ETF göstergeleri · USD'}/>
    <div className="overview-market-panel-body">
      <p>{report?.results[0]?.regime?.replaceAll('_',' ')??'Piyasa rejimi bekleniyor'}</p>
      <div className="overview-market-grid">
        {(report?.benchmarks??[]).map(row=><div key={row.symbol}><small>{row.symbol==='SPY'?'S&P 500 · SPY':row.symbol==='QQQ'?'Nasdaq 100 · QQQ':row.symbol}</small><strong>{usMoney(row.price)}</strong><span>{row.sessionChangePercent==null?'—':change(row.sessionChangePercent)} · Açılışa göre</span><span>Hacim {row.sessionVolume==null?'—':number(row.sessionVolume)}</span><span>ATR %{row.volatilityPercent==null?'—':decimal(row.volatilityPercent)}</span><span>EMA50/200 {row.fast==null||row.slow==null?'—':row.fast>row.slow?'Yukarı':'Aşağı'}</span></div>)}
        <div><small>Russell 2000 · IWM</small><strong>{pulse?.smallCapsPercent==null?'—':change(pulse.smallCapsPercent)}</strong><span>Açılışa göre</span></div>
        <VixIndicator vix={data?.vix}/>
        <div><small>Sektör ETF katılımı</small><strong>{pulse?pulse.rising+'↑ / '+pulse.falling+'↓':'—'}</strong><span>{pulse?pulse.missing+' eksik':'Veri bekleniyor'}</span></div>
      </div>
      {!!pulse?.sectors.length&&<details><summary>Sektörler</summary><div className="overview-market-grid">{pulse.sectors.map(row=><div key={row.symbol}><small>{row.symbol}</small><strong>{row.changePercent==null?'—':change(row.changePercent)}</strong><span>Hacim {row.volume==null?'—':number(row.volume)}</span></div>)}</div></details>}
      <p className="muted-text">ETF göstergeleri endeksin kendisi değildir. VIX Cboe günlük kapanışıdır, canlı veri değildir.</p>
    </div>
  </section>
}
function VixIndicator({vix}:{vix?:UsOverviewView['vix']}) { return <div><small>VIX · Cboe kapanış</small><strong>{vix?decimal(vix.close):'—'}</strong><span>{vix?dateText(vix.day)+' · '+(vix.changePercent==null?'—':change(vix.changePercent)):'Kayıt bekleniyor'}</span></div> }
function ArchivedUsIndicators({benchmarks,pulse,vix}:{benchmarks?:UsScanReport['benchmarks'];pulse?:UsScanReport['marketPulse']|null;vix?:UsOverviewView['vix']}) {
  return <div className="overview-market-grid">
    {['SPY','QQQ'].map(symbol=>{
      const row=benchmarks?.find(item=>item.symbol===symbol)
      return <div key={symbol}><small>{symbol==='SPY'?'S&P 500 · SPY':'Nasdaq 100 · QQQ'}</small><strong>{usMoney(row?.price)}</strong><span>{row?.sessionChangePercent==null?'—':change(row.sessionChangePercent)} · Açılışa göre</span>{row?.observedAt&&<span>{shortTime(row.observedAt)}</span>}</div>
    })}
    <div><small>Russell 2000 · IWM</small><strong>{pulse?.smallCapsPercent==null?'—':change(pulse.smallCapsPercent)}</strong><span>Açılışa göre</span></div>
    <VixIndicator vix={vix}/>
  </div>
}
function UsSessionReports({data}:{data?:UsOverviewView}) {
  if(!data||(!data.closing.length&&!data.recent.length))return <EmptyState compact title="ABD seans raporu bekleniyor"/>
  return <div className="monitor-feed">
    {data.closing.map((row,i)=><details className="monitor-report" key={row.day} open={i===0?true:undefined}><summary className="monitor-report-summary"><Badge tone="green">ABD kapanış</Badge><span>{row.buys} AL · {row.sells} SAT · {row.scans} tarama</span><time>{dateText(row.day)}</time></summary><div className="monitor-report-body"><p>Yayın {shortTime(row.generatedAt)} · Sıralama kapsamı %{decimal(row.rankingCoverage*100)} · {row.missingRows} eksik satır</p><ArchivedUsIndicators benchmarks={row.benchmarks} pulse={row.market} vix={row.vix}/>{row.market&&<p>Sektör ETF: {row.market.rising} yükselen, {row.market.falling} düşen, {row.market.missing} eksik.</p>}</div></details>)}
    {data.recent.map(row=><details key={row.id} className="monitor-report"><summary className="monitor-report-summary"><Badge tone="teal">ABD 15 dk</Badge><span>{row.evaluated} değerlendirildi · {row.buys} AL · {row.sells} SAT</span><time>{shortTime(row.at)}</time></summary><div className="monitor-report-body"><p>Mum kapanışı {row.barEnd?shortTime(row.barEnd):'—'} · {row.missing} eksik kayıt.</p><ArchivedUsIndicators benchmarks={row.benchmarks} pulse={row.pulse} vix={row.vix}/><Link to="/abd-teknik-tarama" className="text-link">ABD tarama arşivi</Link></div></details>)}
  </div>
}
function UsRules({data}:{data?:UsOverviewView}) {
  const rows=data?.evaluatedRows??[]
  return <>
    <div className="rule-grid"><div><small>Temel filtre</small><strong>SEC</strong><span>SIC sektör profili · 20 ölçüt</span></div><div><small>Karar eşiği</small><strong>60 / 65</strong><span>Rejim uyumuna göre · azami 85</span></div><div><small>Gölge birleşik</small><strong>30 / 70</strong><span>Temel / normalize teknik · emir ölçütü değil</span></div><div><small>Hacim teyidi</small><strong>≥ 1×</strong><span>Önceki 20 mum</span></div><div><small>Risk/getiri</small><strong>≥ 1,5R</strong><span>Strateji ve kritik seviyeler</span></div></div>
    <p><Link className="text-link" to="/abd-temel-filtre">Tüm temel değerlendirmeler</Link> · <Link className="text-link" to="/abd-teknik-tarama">Strateji ve karar arşivi</Link></p>
    <details className="fundamental-details"><summary>Son doğrulanmış teknik değerlendirmeler ({rows.length})</summary><div className="overview-market-table"><table className="fundamental-table"><thead><tr><th>Hisse</th><th>Temel</th><th>Karar / eşik</th><th>Sonuç</th><th>Gerekçe</th></tr></thead><tbody>{rows.map(row=><tr key={row.symbol}><th>{row.symbol}</th><td>{row.decision?.fundamentalScore??'—'}</td><td>{row.decision?.score??'—'} / {row.decision?.threshold??'—'}</td><td>{row.decision?.direction??'—'}</td><td>{row.decision?.reason??row.reason??'—'}</td></tr>)}</tbody></table></div></details>
  </>
}
function UsRankingPanel({data}:{data?:UsOverviewView}) {
  const ranking=data?.scan.ranking, latest=ranking?.latest, changes=data?.rankingChanges
  return <section className="panel"><PanelHeading title="ABD Top 100 takibi" description="Geniş evren sıralaması ve strateji taraması" actions={<Link to="/abd-teknik-tarama" className="text-link">Ayrıntılar</Link>}/><div className="overview-market-panel-body">
    {ranking?.running&&<p role="status">Sıralama: {ranking.progress?.processed??'—'} / {ranking.progress?.total??'—'}</p>}
    {ranking?.error&&<p className="notice tone-orange">{ranking.error}</p>}{data?.scan.error&&<p className="notice tone-orange">{data.scan.error}</p>}
    {latest?<><p>{dateText(latest.tradingDay)} · {latest.phase==='open'?'Açılış':'Kapanış'} · {shortTime(latest.observedAt)}</p><div className="overview-market-grid"><div><small>Geniş evren</small><strong>{latest.rankedCount}/{latest.eligible}</strong></div><div><small>Eksik</small><strong>{latest.unavailableCount}</strong></div><div><small>Top liste</small><strong>{latest.top.length}</strong></div><div><small>Teknik tarama</small><strong>{data?.scan.running?'Sürüyor':data?.technical?data.technical.evaluated+'/'+data.technical.total:'—'}</strong></div></div>
    {changes?<><p>Girenler: {changes.added.join(', ')||'—'}</p><p>Çıkanlar: {changes.removed.join(', ')||'—'}</p><details><summary>Sırası değişenler ({changes.moved.length})</summary><ul>{changes.moved.map(row=><li key={row.symbol}>{row.symbol}: {row.previous} → {row.current}</li>)}</ul></details></>:<p>Önceki karşılaştırılabilir liste bekleniyor.</p>}
    <details><summary>Top {latest.top.length} sıralaması</summary><ol>{latest.top.map(row=><li key={row.symbol}>{row.symbol} · {decimal(row.score)}</li>)}</ol></details></>:<EmptyState compact title="İlk geniş evren sıralaması bekleniyor"/>}
    {data?.scan.report?.performance&&<p>Son tarama {decimal(data.scan.report.performance.totalMs/1000)} sn · {data.scan.report.performance.intradayBatches} paket · {data.scan.report.performance.cacheHits} önbellek isabeti</p>}
  </div></section>
}
function UsActivity({data,bistCandidates}:{data?:UsOverviewView;bistCandidates:number}) {
  return <section className="panel"><PanelHeading title="İşlem ve öneri özeti" description="BIST önerileri, PAPER ve sanal opsiyon kayıtları ayrıdır."/><div className="overview-market-panel-body overview-market-grid">
    <div><small>BIST alım adayları</small><strong>{bistCandidates}</strong><span>Sinyal · gerçek emir yok</span></div>
    <div><small>ABD PAPER</small><strong>{data?.configured?data.paper.active:'—'}</strong><span>{data?.configured?(data.paper.automatic?'Otomatik açık':'Otomatik kapalı')+' · '+data.paper.attention+' inceleme':'Bağlantı bekleniyor'}</span><Link to="/abd-paper-risk" className="text-link">Emir kayıtları</Link></div>
    <div><small>Son yerel PAPER kapanışları</small><strong>{data?.configured&&data.paper.closed?usMoney(data.paper.realizedGrossUsd):'—'}</strong><span>Brüt gerçekleşen · hesap net PnL değil</span></div>
    <div><small>Sanal opsiyonlar</small><strong>{data?data.options.open:'—'}</strong><span>{data?data.options.closed+' kapanmış':'Veri bekleniyor'}</span><Link to="/abd-opsiyon" className="text-link">Öneriler</Link></div>
  </div></section>
}
function UsDisclosuresSummary({data}:{data?:UsOverviewView}) {
  return <section className="panel"><PanelHeading title="ABD şirket bildirimleri" description="Son taramada kayıtlı SEC bildirimleri"/><div className="overview-market-panel-body">{data?.disclosures.length?<ul className="overview-market-list">{data.disclosures.map((row,i)=><li key={row.symbol+'/'+i}><strong>{row.symbol}</strong> · {row.filed} {row.important&&<Badge tone="orange">Önemli</Badge>}<p><a href={row.url} target="_blank" rel="noreferrer">{row.headline}</a></p></li>)}</ul>:<EmptyState compact title="Kayıtlı SEC bildirimi bekleniyor"/>}</div></section>
}

function ModelPortfolioSummary({data}:{data?:UsOverviewView}) {
  const [bist,setBist]=useState<ModelPortfolioView>()
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    const abort=new AbortController()
    let timer:ReturnType<typeof setTimeout>
    async function refresh(){
      try {
        const response=await fetch(modelPortfolioPath,{cache:'no-store',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(15000)])})
        if(!response.ok)throw Error('Model portföy okunamadı')
        const result=await response.json() as ModelPortfolioView
        if(!abort.signal.aborted){setBist(result);setFailed(false)}
      }catch{if(!abort.signal.aborted)setFailed(true)}
      finally{if(!abort.signal.aborted)timer=setTimeout(refresh,60000)}
    }
    void refresh()
    return()=>{abort.abort();clearTimeout(timer)}
  },[])
  const account=bist?.account
  const us=data?.model
  const revisions=(bist?.revisions??[]).filter(row=>row.settledAt&&row.value!==null&&row.settledBenchmark!=null&&row.settledBenchmark>0).sort((a,b)=>a.executeDay.localeCompare(b.executeDay))
  const first=revisions[0],last=revisions.at(-1)
  const ratio=(a:number|null|undefined,b:number|null|undefined)=>typeof a==='number'&&typeof b==='number'&&Number.isFinite(a)&&Number.isFinite(b)&&b>0?change((a/b-1)*100):'—'
  return <section className="panel"><PanelHeading title="Model portföy özeti" description="Bağımsız sanal portföyler · gerçek emir göndermez"/>
    <div className="overview-market-panel-body overview-market-grid">
      <div><small>Türkiye · TRY</small><strong>{account?number(account.value)+' ₺':'—'}</strong><span>Başlangıçtan beri {ratio(account?.value,account?.startingCash)}</span><span>Nakit {account?number(account.cash)+' ₺':'—'}</span><span>{account?account.positions.length+' hisse':'Veri bekleniyor'}</span><span>BIST 100 ortak revizyon dönemi {revisions.length>1?ratio(last?.settledBenchmark,first?.settledBenchmark):'—'}</span><span>Portföy aynı dönem {revisions.length>1?ratio(last?.value,first?.value):'—'}</span>{last&&<span>Son ölçüm {dateText(last.executeDay)}</span>}<Link className="text-link" to="/model-portfoy">BIST Model Portföy</Link>{failed&&<span role="status">Son kayıt · bağlantı hatası</span>}</div>
      <div><small>ABD · USD</small><strong>{us?.mark?usMoney(us.mark.value):'—'}</strong><span>Başlangıçtan beri {ratio(us?.mark?.value,us?.startingCash)}</span><span>Nakit {us?usMoney(us.cash):'—'}</span><span>{us?us.holdings+' hisse':'Veri bekleniyor'}</span><span>Son iki doğrulanmış değerleme arası {ratio(us?.mark?.value,us?.previousMark?.value)}</span><span>SPY aynı dönem {ratio(us?.mark?.benchmark,us?.previousMark?.benchmark)}</span><span>{us?.mark?dateText(us.mark.day):'İlk kapanış değerlemesi bekleniyor'}</span><Link className="text-link" to="/abd-model-portfoy">ABD Model Portföy</Link></div>
    </div>
  </section>
}
export function Overview() {
  const { monitor } = useWorkspace()
  const { view, unavailable } = monitor
  const { data: us, failed: usFailed } = useUsOverview()
  const [candidateMarket, setCandidateMarket] = useState<'TR' | 'US'>('TR')
  const [nearMarket, setNearMarket] = useState<'TR' | 'US'>('TR')
  const [reportMarket, setReportMarket] = useState<'TR' | 'US'>('TR')
  const [rulesMarket, setRulesMarket] = useState<'TR' | 'US'>('TR')
  const now = useNow(30_000)
  const status = view && monitorStatus[view.status]
  const coverage = view?.coverage
  const prepared = view?.preparedCoverage
  const changes = view?.reports.find((report) => report.entries.length > 0 || report.exits.length > 0)
  const total = prepared?.total || view?.universe?.length || coverage?.total || 0
  const currentCoverage = coverage?.total === total ? coverage : null
  const passed = currentCoverage?.fundamentalPassed ?? prepared?.fundamentalPassed

  return (
    <div className="page-stack monitor-page overview">
      <header className="overview-hero">
        <div>
          <p className="eyebrow">BIST Tüm · NYSE · Nasdaq · Otomatik tarama</p>
          <h1>Bugünün alım adayları</h1>
          <p className="hero-sub">{status?.detail ?? 'Seans içinde ' + monitorRules.scanMinutes + ' dakikada bir teknik ve temel tarama.'}</p>
        </div>
        <div className="hero-status">
          {unavailable ? <Badge tone="red" dot>Yerel bağlantı kesildi</Badge> : status ? <Badge tone={status.tone} dot>{status.label}</Badge> : null}
          {view && <span className="hero-next"><Clock3 size={14} aria-hidden="true" /> Sonraki tarama <strong>{relative(view.nextScanAt ?? view.retryAt, now)}</strong></span>}
        </div>
      </header>

      <WatchdogPanel />
      {usFailed && <p className="notice tone-orange" role="status">ABD pano verisi okunamadı; varsa son kayıt gösteriliyor.</p>}
      {unavailable && <p className="notice tone-orange" role="status">Tarama durumuna ulaşılamadı.{view && ' Son alınan kayıtlar gösteriliyor.'}</p>}
      {!view && !unavailable && <section className="panel"><LoadingState text="Tarama durumu yükleniyor…" /></section>}

      {view && <>
        <div className="kpi-grid">
          <Kpi icon={Target} label="Alım adayı" value={String(view.candidates.length)} tone="green" usValue={us?.technical ? String(us.candidates.length) : "—"} usHint="Onaylı AL planları"
            hint={changes ? 'Son değişiklik ' + shortTime(changes.publishedAt) : 'Liste değişikliği yok'} />
          <Kpi icon={Layers} label="Değerlendirilen" value={currentCoverage && total ? currentCoverage.evaluated + '/' + total : '—'} tone="blue" usValue={us?.fundamental ? us.fundamental.stored+"/"+us.fundamental.eligible : "—"} usHint={us?.scan.ranking?.latest ? "Geniş sıralama "+us.scan.ranking.latest.rankedCount+"/"+us.scan.ranking.latest.eligible : "SEC finansal kapsamı"}
            meter={currentCoverage && total ? (currentCoverage.evaluated / total) * 100 : undefined} hint={view.source + ' fiyatları'} />
          <Kpi icon={ShieldCheck} label="Temeli geçen" value={passed !== undefined && total ? passed + '/' + total : '—'} tone="purple" usValue={us?.fundamental?.policyVersion ? us.fundamental.passed+"/"+us.fundamental.eligible : "—"} usHint="SEC sektör filtresi"
            meter={passed !== undefined && total ? (passed / total) * 100 : undefined} hint={'Mali tablolar: ' + view.fundamentalSource} />
          <Kpi icon={Gauge} label="Teknik aşama" value={currentCoverage ? currentCoverage.technical + '/' + (currentCoverage.fundamentalPassed ?? total) : '—'} tone="teal" usValue={us?.technical ? us.technical.evaluated+"/"+us.technical.total : "—"} usHint={us?.technical ? us.technical.passed+" teknik AL tetiği" : "Top 100 veri bekliyor"}
            meter={currentCoverage && (currentCoverage.fundamentalPassed ?? total) > 0 ?
              (currentCoverage.technical / (currentCoverage.fundamentalPassed ?? total)) * 100 : undefined} hint="Temeli geçenler içinde" />
          <Kpi icon={Clock3} label="Son tarama" value={view.lastScanAt ? timeText(view.lastScanAt) : '—'} tone="orange" usValue={us?.scan.report ? timeText(us.scan.report.publishedAt??us.scan.report.at) : "—"} usHint={us?.scan.running?"Tarama sürüyor":us?.scan.report?relative(us.scan.report.publishedAt??us.scan.report.at,now):undefined}
            hint={view.lastScanAt ? relative(view.lastScanAt, now) : undefined} />
        </div>

        <div className="overview-grid">
          <section className="panel candidates-panel">
            <PanelHeading title={view.status === 'CLOSED' ? 'Son seansın alım adayları' : 'Alım adayları'}
              description="Alım tetiği, zarar kes ve satım hedefi izleme seviyeleridir."
              actions={<Badge tone="green">{candidateMarket==="TR"?view.candidates.length:us?.technical?us.candidates.length:"—"} aday</Badge>} />
            <MarketTabs market={candidateMarket} onChange={setCandidateMarket}/>
            {candidateMarket === "TR" ? <>
            {changes && (
              <div className="change-strip">
                <span className="change-time"><Clock3 size={13} aria-hidden="true" /> {shortTime(changes.publishedAt)}</span>
                {changes.entries.length > 0 && <span className="change-in"><ArrowUpRight size={13} aria-hidden="true" /> Girenler
                  {changes.entries.map(({ symbol }) => <Link key={symbol} to={'/hisse/' + symbol}>{symbol}</Link>)}</span>}
                {changes.exits.length > 0 && <span className="change-out"><ArrowDownRight size={13} aria-hidden="true" /> Çıkanlar
                  {changes.exits.map(({ symbol }) => <Link key={symbol} to={'/hisse/' + symbol}>{symbol}</Link>)}</span>}
              </div>
            )}
            {view.candidates.length ? (
              <div className="candidate-grid">{view.candidates.map((candidate) => <CandidateCard key={candidate.symbol} candidate={candidate} />)}</div>
            ) : <EmptyState compact icon={ListChecks}
              title={coverage?.evaluated ? 'Filtreleri geçen aday yok' : 'İlk değerlendirme bekleniyor'}
              description={coverage?.evaluated ? 'Liste sonraki taramada yeniden değerlendirilecek.' : 'Değerlendirilebilen ilk hisseler tarama başlayınca görünür.'} />}
            </> : <UsCandidates data={us}/>}
          </section>
          <div className="side-stack">
            <MarketMood view={view} />
            <UsMarketSummary data={us}/>
            <SessionTimeline view={view} now={now} />
            <UsSessionTimeline data={us} now={now}/>
          </div>
        </div>

        <div className="overview-grid">
          <section className="panel"><PanelHeading title="Eşiğe en yakın hisseler"/><MarketTabs market={nearMarket} onChange={setNearMarket}/>{nearMarket==="TR"?<NearMisses evaluations={view.evaluations}/>:<UsNearMisses data={us}/>}</section>
          <section className="panel fundamental-panel">
            <PanelHeading title="Seans raporları" actions={<Link to="/bildirimler" className="text-link">Tüm raporlar <ArrowRight size={13} /></Link>} />
            <div className="fundamental-body">
              <MarketTabs market={reportMarket} onChange={setReportMarket}/>
              {reportMarket==="US"&&!!view.marketContext?.quotes.length&&<details className="fundamental-details"><summary>Genel göstergeler · son Osmanlı bülteni (ABD raporundan bağımsız)</summary><dl className="quote-grid">{view.marketContext.quotes.map(quote=><div key={quote.label}><dt>{quote.label}</dt><dd className="mono">{quoteValue.format(quote.value)}</dd><dd>{change(quote.change)}</dd></div>)}</dl></details>}
              {reportMarket==="TR"?<ReportList reports={view.reports.slice(0, 4)} preview />:<UsSessionReports data={us}/>}
            </div>
          </section>
        </div>

        <section className="panel fundamental-panel">
          <PanelHeading title="Puanlama ve tüm değerlendirmeler"
            description={prepared && view.preparedThrough ? dateText(view.preparedThrough) + ' kapanışıyla hazırlık · ' + prepared.evaluated + '/' + prepared.total + ' hisse hazır' : undefined} />
          <MarketTabs market={rulesMarket} onChange={setRulesMarket}/>
          <div className="fundamental-body">
            {rulesMarket==="US"?<UsRules data={us}/>:<>
            <div className="rule-grid">
              <div><small>Temel puan</small><strong className="mono">≥ {monitorRules.fundamentalMin}</strong><span>%{monitorRules.fundamentalWeight * 100} ağırlık</span></div>
              <div><small>Teknik puan</small><strong className="mono">≥ {monitorRules.technicalMin}</strong><span>%{monitorRules.technicalWeight * 100} ağırlık</span></div>
              <div><small>Birleşik puan</small><strong className="mono">≥ {monitorRules.combinedMin}</strong><span>Bülten ±5 puan</span></div>
              <div><small>Zarar kes</small><strong className="mono">{decimal(monitorRules.atrStop)} ATR</strong><span>Tetiğin altında</span></div>
              <div><small>Hedef</small><strong className="mono">{monitorRules.targetR}R</strong><span>Risk mesafesinin katı</span></div>
            </div>
            <details className="fundamental-details">
              <summary>Ölçütlerin ayrıntısı</summary>
              <p>Tarama, pozitif kâr ve öz kaynak ile <Link to="/temel-stratejiler" className="text-link">Temel Stratejiler</Link> puanını değerlendirir. Temel filtreyi geçen hisseler teknik aşamaya girer.</p>
              <p>Teknik puan EMA ve RSI koşullarını değerlendirir. Kapanmış günlük veya haftalık mumda en az bir <Link to="/teknik-stratejiler" className="text-link">Teknik Strateji</Link> alım koşulu 40 puan getirir ve adaylık için gereklidir.</p>
              <p>Alım tetiği taramadaki fiyattır. Zarar kes bu seviyenin {decimal(monitorRules.atrStop)} ATR14 altında, satım hedefi ilk risk mesafesinin {monitorRules.targetR} katı yukarıdadır. Puan ve güven, sistemin kayıtlı ölçütlere uyumunu gösterir; kâr etme olasılığı değildir.</p>
            </details>
            {coverage && coverage.missing.length > 0 && <details className="fundamental-details">
              <summary>Değerlendirme verisi eksik hisseler ({coverage.missing.length})</summary><p>{coverage.missing.join(', ')}</p>
            </details>}
            {(view.universe?.length || view.evaluations.length) > 0 && <details className="fundamental-details">
              <summary>Tüm hisse değerlendirmeleri ({view.universe?.length ?? view.evaluations.length})</summary>
              <EvaluationTable universe={view.universe} evaluations={view.evaluations} />
            </details>}
            </>}
          </div>
        </section>
        <UsRankingPanel data={us}/>
        <ModelPortfolioSummary data={us}/>
        <UsActivity data={us} bistCandidates={view.candidates.length}/>
      </>}

      <BulletinPanel />
      <UsDisclosuresSummary data={us}/>
    </div>
  )
}
