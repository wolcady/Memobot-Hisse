import { useId, useState } from 'react'
import type { CSSProperties } from 'react'
import type { AnalysisCandidateChart, MarketAnalysis } from '../../shared/daily-analysis'
import type { MonitorCandidate } from '../../shared/monitor'
import { change, dayText, decimal, integer, number, timeText } from '../data/format'

const percentPoints = (value: number) => (value > 0 ? '+' : '') + decimal(value) + ' yp'
const price = (value: number) => number(value) + ' ₺'
const marketColor = (value: number | null) => value === null || value === 0 ? 'flat' : value > 0 ? 'up' : 'down'
const marketWidth = 630

export function MarketBreadth({ market }: { market: MarketAnalysis }) {
  const known = market.rising + market.falling + market.flat
  const parts = [
    { label: 'Yükselen', value: market.rising, tone: 'up' },
    { label: 'Düşen', value: market.falling, tone: 'down' },
    { label: 'Sabit', value: market.flat, tone: 'flat' },
  ]
  const points = market.index.slice(-20)
  const [cursor, setCursor] = useState<number | null>(null)
  const point = points[Math.min(cursor ?? points.length - 1, points.length - 1)]
  const max = Math.max(...points.map(row => row.close))
  const min = Math.min(...points.map(row => row.close))
  const scale = Math.max(max - min, 1)
  const x = (i: number) => 33 + i * (marketWidth - 57) / Math.max(points.length - 1, 1)
  const y = (close: number) => 17 + (max - close) / scale * 102
  return (
    <div className="analysis-market">
      <div className="analysis-index-caption">
        <span>BIST 100 · Son {points.length} seans</span>
        {point && <strong className="mono">{dayText(point.date)} · {number(point.close)}</strong>}
        {market.indexDay !== null && <strong className={'analysis-' + marketColor(market.indexDay)}>{change(market.indexDay)}</strong>}
      </div>
      {points.length >= 2 && <svg className="analysis-chart" viewBox={'0 0 ' + marketWidth + ' 153'} role="img"
        aria-label="BIST 100 kapanış çizgisi" tabIndex={0}
        onPointerMove={event => {
          const rect = event.currentTarget.getBoundingClientRect()
          const ratio = ((event.clientX - rect.left) / rect.width * marketWidth - 33) / (marketWidth - 57)
          setCursor(Math.round(Math.min(1, Math.max(0, ratio)) * (points.length - 1)))
        }} onPointerLeave={() => setCursor(null)}
        onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          setCursor(value => Math.min(points.length - 1, Math.max(0, (value ?? points.length - 1) + (event.key === 'ArrowLeft' ? -1 : 1))))
        }}>
        {[18, 69, 119].map(line => <line key={line} className="analysis-gridline" x1="33" x2={marketWidth - 24} y1={line} y2={line} />)}
        <polyline className="analysis-index-line" points={points.map((row, i) => x(i) + ',' + y(row.close)).join(' ')} />
        {point && <circle className="analysis-index-marker" r="4" cx={x(points.indexOf(point))} cy={y(point.close)} />}
        <text className="analysis-axis" x="33" y="143">{dayText(points[0].date)}</text>
        <text className="analysis-axis" x={marketWidth - 24} y="143" textAnchor="end">{dayText(points.at(-1)!.date)}</text>
      </svg>}
      <div className="analysis-breadth">
        {known > 0 && <div className="analysis-breadth-bar" aria-hidden="true">
          {parts.filter(part => part.value).map(part => <span key={part.tone} className={'analysis-fill-' + part.tone}
            style={{ flexGrow: part.value }} />)}
        </div>}
        <div className="analysis-breadth-labels">
          {parts.map(part => <span key={part.tone}>{part.label} <strong className={'analysis-' + part.tone}>{integer(part.value)}</strong></span>)}
          <span>Veri {integer(known)}/{integer(market.total)}</span>
        </div>
      </div>
    </div>
  )
}

export function SectorHeatmap({ market }: { market: MarketAnalysis }) {
  return (
    <div className="analysis-heatmap">
      {market.sectors.map(row => {
        const style = { '--heat': row.day === null ? 0.05 : Math.min(0.35, 0.08 + Math.abs(row.day) / 13) } as CSSProperties
        return <section className={'analysis-sector analysis-sector-' + marketColor(row.day)} key={row.sector} style={style}>
          <h3>{row.sector}</h3>
          <strong className={'mono analysis-' + marketColor(row.day)}>{row.day === null ? '—' : change(row.day)}</strong>
          <small>5 seans · {row.relativeWeek === null ? '—' : percentPoints(row.relativeWeek)} / BIST 100</small>
          <small>Kapsam {row.covered}/{row.total}</small>
        </section>
      })}
    </div>
  )
}

export function CandidateChart({ candidate, data }: { candidate: MonitorCandidate; data: AnalysisCandidateChart }) {
  const id = useId()
  const bars = data.bars
  if (bars.length < 2) return <p className="muted-text">Grafik için yeterli doğrulanmış kapanmış mum yok.</p>
  const W = 690
  const x = (i: number) => 30 + i * (W - 110) / Math.max(1, bars.length - 1)
  const high = Math.max(candidate.entry, candidate.stop, candidate.target, ...bars.map(row => row.high))
  const low = Math.min(candidate.entry, candidate.stop, candidate.target, ...bars.map(row => row.low))
  const y = (value: number) => 15 + (high - value) / Math.max(high - low, high * 0.005, 0.01) * 161
  const volumeMax = Math.max(1, ...bars.map(row => row.volume ?? 0))
  const levels = [{ label: 'Hedef', value: candidate.target, tone: 'up' }, { label: 'Tetik', value: candidate.entry, tone: 'flat' },
    { label: 'Stop', value: candidate.stop, tone: 'down' }]
  const signalDay = candidate.publishedAt.slice(0, 10)
  const signalIndex = bars.findIndex(row => row.date === signalDay)
  return (
    <>
      <svg className="analysis-chart analysis-candle-chart" viewBox={'0 0 ' + W + ' 238'} role="img" aria-labelledby={id}>
        <title id={id}>{candidate.symbol} günlük mumları, hacim, tetik, stop ve hedef</title>
        {[15, 70, 123, 177].map(line => <line className="analysis-gridline" key={line} x1="17" x2={W - 61} y1={line} y2={line} />)}
        {signalIndex >= 0 && <line className="analysis-signal-line" x1={x(signalIndex)} x2={x(signalIndex)} y1="11" y2="216">
          <title>Aday yayın saati {timeText(candidate.publishedAt)}</title>
        </line>}
        {bars.map((row, i) => {
          const top = Math.min(y(row.open), y(row.close))
          const kind = row.close >= row.open ? 'up' : 'down'
          const width = Math.min(9, Math.max(3, 430 / bars.length))
          const volume = (row.volume ?? 0) / volumeMax * 30
          return <g className={'analysis-candle-' + kind} key={row.date}>
            <title>{dayText(row.date)} · Açılış {price(row.open)} · Kapanış {price(row.close)} · Hacim {row.volume === null ? '—' : integer(row.volume)}</title>
            <line x1={x(i)} x2={x(i)} y1={y(row.high)} y2={y(row.low)} />
            <rect x={x(i) - width / 2} y={top} width={width} height={Math.max(1, Math.abs(y(row.open) - y(row.close)))} />
            <rect x={x(i) - width / 2} y={214 - volume} width={width} height={volume} opacity=".45" />
          </g>
        })}
        {levels.map(level => <g className={'analysis-level analysis-' + level.tone} key={level.label}>
          <line x1="17" x2={W - 72} y1={y(level.value)} y2={y(level.value)} />
        </g>)}
        {data.kap.length > 0 && signalIndex >= 0 && <circle className="analysis-index-marker" cx={x(signalIndex)} cy="181" r="4">
          <title>Karar anına kadar görülen KAP</title>
        </circle>}
        <text className="analysis-axis" x="27" y="233">{dayText(bars[0].date)}</text>
        <text className="analysis-axis" x={W - 67} y="233" textAnchor="end">{dayText(bars.at(-1)!.date)}</text>
      </svg>
      <div className="analysis-breadth-labels">{levels.map(level => <span key={level.label}>{level.label} <strong className={'mono analysis-' + level.tone}>{price(level.value)}</strong></span>)}</div>
      {data.kap.length ? <ul className="analysis-kap">{data.kap.map(event => <li key={event.url + event.at}>
        <time dateTime={event.at}>{timeText(event.at)}</time><a className="text-link" href={event.url} target="_blank" rel="noreferrer">{event.title}</a>
      </li>)}</ul> : <p className="muted-text">{data.kapAvailable ? 'Karar saatine kadar eşleşen KAP kaydı görülmedi.' : 'Karar saati için doğrulanmış KAP kapsamı bulunamadı.'}</p>}
    </>
  )
}
