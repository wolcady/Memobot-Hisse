import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { dayText, integer, number, timeText } from '../data/format'
import type { Candle, IndexSnapshot, Indicator, Period, TechnicalData } from '../data/types'

function useChartSize() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 640, height: 160 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const read = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    const observer = new ResizeObserver(read)
    observer.observe(element)
    read()
    return () => observer.disconnect()
  }, [])
  return { ref, ...size }
}

const linePath = (points: [number, number][]) => points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

function useChartCursor(count: number, start: number, plot: number) {
  const [position, setPosition] = useState<number | null>(null)
  const active = position === null ? null : Math.min(position, count - 1)
  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left
    setPosition(Math.max(0, Math.min(count - 1, Math.round((x - start) / plot * (count - 1)))))
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') setPosition(null)
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    setPosition((previous) => {
      if (event.key === 'Home') return 0
      if (event.key === 'End') return count - 1
      return Math.min(count - 1, Math.max(0, (previous ?? count - 1) + (event.key === 'ArrowRight' ? 1 : -1)))
    })
  }
  return { active, onPointerMove, onKeyDown, clear: () => setPosition(null) }
}

function businessDay(asOf: string, offset: number) {
  const date = new Date(asOf)
  while (offset > 0) {
    date.setUTCDate(date.getUTCDate() - 1)
    if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) offset--
  }
  return date.toISOString()
}

function indexTime(asOf: string, fraction: number, period: Period) {
  if (period === 'weekly') return dayText(businessDay(asOf, Math.round(4 * (1 - fraction))))
  const open = Date.parse(`${asOf.slice(0, 10)}T10:00:00+03:00`)
  return timeText(new Date(open + (Date.parse(asOf) - open) * fraction).toISOString())
}

function indexAxisTimes(asOf: string, period: Period, wide: boolean) {
  if (period === 'weekly') return wide ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1]
  const open = Date.parse(`${asOf.slice(0, 10)}T10:00:00+03:00`)
  const hours = (Date.parse(asOf) - open) / 3600000
  const intermediate = (wide ? [2, 4, 6] : [4]).filter((tick) => tick < hours - 0.6)
  return [0, ...intermediate.map((tick) => tick / hours), 1]
}

export function IndexChart({ index, period, asOf }: { index: IndexSnapshot; period: Period; asOf: string }) {
  const id = useId()
  const { ref, width, height } = useChartSize()
  const values = index.series[period]
  const left = 4
  const right = width - 56
  const top = 10
  const bottom = height - 22
  const plot = Math.max(1, right - left)
  const max = Math.max(...values)
  const min = Math.min(...values)
  const step = Math.max(10, Math.round((max - min) / 30) * 10)
  const high = Math.ceil((max + step * 0.14) / step) * step
  const low = Math.floor((min - step * 0.14) / step) * step
  const y = (price: number) => top + (high - price) / (high - low) * (bottom - top)
  const x = (item: number) => left + item / (values.length - 1) * plot
  const points = values.map((value, item): [number, number] => [x(item), y(value)])
  const path = linePath(points)
  const cursor = useChartCursor(values.length, left, plot)
  const active = cursor.active ?? values.length - 1
  const ticks = Array.from({ length: 1 + Math.round((high - low) / step) }, (_, item) => high - item * step)
  const times = indexAxisTimes(asOf, period, width > 450)

  return (
    <div className="index-chart" ref={ref} tabIndex={0} role="group" aria-label={`${index.label} endeks grafiği. İncelemek için ok tuşlarını kullanın.`}
      onKeyDown={cursor.onKeyDown} onBlur={cursor.clear}>
      <svg width={width} height={height} role="img" aria-label={`${index.label} demo endeks hareketi`}
        onPointerMove={cursor.onPointerMove} onPointerLeave={cursor.clear}>
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#35d3b5" stopOpacity=".18" />
            <stop offset="1" stopColor="#35d3b5" stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((value) => (
          <g key={value}>
            <line className="chart-grid" x1={left} x2={right} y1={y(value)} y2={y(value)} />
            <text className="axis-label" x={width - 1} y={y(value)} textAnchor="end" dominantBaseline="middle">{integer(value)}</text>
          </g>
        ))}
        {times.map((fraction) => (
          <text className="axis-label" key={fraction} x={left + plot * fraction} y={height - 3}
            textAnchor={fraction === 0 ? 'start' : fraction === 1 ? 'end' : 'middle'}>
            {indexTime(asOf, fraction, period)}
          </text>
        ))}
        <path d={`${path} L${right},${bottom} L${left},${bottom} Z`} fill={`url(#${id})`} />
        <path d={path} fill="none" className="index-line" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {cursor.active !== null && <line className="chart-crosshair" x1={x(active)} x2={x(active)} y1={top} y2={bottom} />}
        <circle cx={x(active)} cy={y(values[active])} r="6.5" className="chart-marker-halo" />
        <circle cx={x(active)} cy={y(values[active])} r="3.3" className="chart-marker" />
      </svg>
      {cursor.active !== null && (
        <div className="chart-tooltip" style={{ left: Math.max(0, Math.min(x(active) - 51, width - 112)) }}>
          <span>{indexTime(asOf, active / (values.length - 1), period)}</span>
          <strong className="mono">{number(values[active])}</strong>
        </div>
      )}
    </div>
  )
}

const emaColors: Record<Indicator, string> = { 20: '#46d5c1', 50: '#a997f6', 200: '#f6b56b' }

type ChartCandle = Omit<Candle, 'ema'> & { ema?: Candle['ema'] }
export function CandleChart({ candles, tech, indicators, price, label, levels = [], formatTime = dayText }: {
  candles: ChartCandle[]; tech?: TechnicalData; indicators: Indicator[]; price: number
  label?: string
  levels?: { label: string; value: number }[]
  formatTime?: (at: string) => string
}) {
  const { ref, width, height } = useChartSize()
  const left = 4
  const right = width - 63
  const plot = Math.max(1, right - left)
  const top = 16
  const bottom = height - 83
  const volumeTop = height - 63
  const volumeBottom = height - 25
  const plottedIndicators = indicators.filter(indicator => candles.every(candle => Number.isFinite(candle.ema?.[indicator])))
  const visibleEma = candles.flatMap(candle => plottedIndicators.map(indicator => candle.ema![indicator]))
  const max = Math.max(tech?.resistance.high ?? price, ...candles.map(candle => candle.high), ...visibleEma)
  const min = Math.min(tech?.support.low ?? price, ...candles.map(candle => candle.low), ...visibleEma)
  const pad = Math.max((max - min) * 0.08, 0.01)
  const high = max + pad
  const low = min - pad
  const maxVolume = Math.max(1, ...candles.map(candle => candle.volume))
  const spacing = plot / candles.length
  const barWidth = Math.max(2, Math.min(12, spacing * 0.57))
  const x = (index: number) => left + spacing * (index + 0.5)
  const y = (value: number) => top + (high - value) / (high - low) * (bottom - top)
  const cursor = useChartCursor(candles.length, left + spacing * 0.5, plot - spacing)
  const active = cursor.active ?? candles.length - 1
  const current = candles[active]
  const times = width > 570 ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [0, 0.34, 0.67, 1]

  return (
    <>
      <div className="candle-readings mono" aria-live="polite">
        <time dateTime={current.at}>{formatTime(current.at)}</time>
        <span><abbr title="Açılış">A</abbr> {number(current.open)}</span>
        <span><abbr title="Yüksek">Y</abbr> {number(current.high)}</span>
        <span><abbr title="Düşük">D</abbr> {number(current.low)}</span>
        <span><abbr title="Kapanış">K</abbr> {number(current.close)}</span>
        <span>Hacim {integer(current.volume)}</span>
      </div>
      <div className="candle-chart" ref={ref} tabIndex={0} role="group" aria-label={(label ?? 'Mum ve hacim grafiği') + '. Tarihler arasında ok tuşlarıyla gezin.'}
        onKeyDown={cursor.onKeyDown} onBlur={cursor.clear}>
        <svg width={width} height={height} role="img" aria-label="Mum grafiği, hacim ve fiyat bölgeleri"
          onPointerMove={cursor.onPointerMove} onPointerLeave={cursor.clear}>
          {Array.from({ length: 5 }, (_, item) => high - (high - low) * item / 4).map((value) => (
            <g key={value}>
              <line className="chart-grid" x1={left} x2={right} y1={y(value)} y2={y(value)} />
              <text className="axis-label" x={width - 1} y={y(value)} textAnchor="end" dominantBaseline="middle">{number(value)}</text>
            </g>
          ))}
          {times.map((fraction) => {
            const index = Math.round(fraction * (candles.length - 1))
            return <text className="axis-label" key={fraction} x={x(index)} y={height - 5}
              textAnchor={fraction === 0 ? 'start' : fraction === 1 ? 'end' : 'middle'}>{formatTime(candles[index].at)}</text>
          })}
          {tech && <>
            <rect className="support-band" x={left} y={y(tech.support.high)} width={plot} height={y(tech.support.low) - y(tech.support.high)} />
            <rect className="resistance-band" x={left} y={y(tech.resistance.high)} width={plot} height={y(tech.resistance.low) - y(tech.resistance.high)} />
          </>}
          {levels.filter(level => level.value >= min && level.value <= max).map(level => <g key={level.label}>
            <line className="chart-grid" x1={left} x2={right} y1={y(level.value)} y2={y(level.value)} />
            <text className="axis-label" x={left + 6} y={y(level.value) - 4}>{level.label}</text>
          </g>)}
          <line className="chart-grid" x1={left} x2={right} y1={volumeTop - 4} y2={volumeTop - 4} />
          <text className="axis-label volume-label" x={width - 1} y={volumeTop + 11} textAnchor="end">Hacim</text>
          {candles.map((candle, index) => {
            const direction = candle.close >= candle.open ? 'candle-up' : 'candle-down'
            const barHeight = candle.volume / maxVolume * (volumeBottom - volumeTop)
            return (
              <g key={candle.at} className={direction}>
                <line x1={x(index)} x2={x(index)} y1={y(candle.high)} y2={y(candle.low)} />
                <rect x={x(index) - barWidth / 2} y={y(Math.max(candle.open, candle.close))} width={barWidth}
                  height={Math.max(1.5, Math.abs(y(candle.open) - y(candle.close)))} rx="1" />
                <rect className="volume-bar" x={x(index) - barWidth / 2} y={volumeBottom - barHeight} width={barWidth} height={barHeight} rx="1" />
              </g>
            )
          })}
          {plottedIndicators.map((indicator) => (
            <path key={indicator} d={linePath(candles.map((candle, index) => [x(index), y(candle.ema![indicator])]))}
              fill="none" stroke={emaColors[indicator]} strokeWidth="1.55" opacity=".85" strokeLinejoin="round" />
          ))}
          <line className="price-line" x1={left} x2={right} y1={y(price)} y2={y(price)} />
          <rect className="price-flag" x={right + 3} y={y(price) - 9} width={width - right - 3} height={18} rx="4" />
          <text className="axis-label flag-text" x={width - 4} y={y(price)} textAnchor="end" dominantBaseline="middle">{number(price)}</text>
          {cursor.active !== null && (
            <>
              <line className="chart-crosshair" x1={x(active)} x2={x(active)} y1={top} y2={volumeBottom} />
              <circle className="chart-marker" cx={x(active)} cy={y(current.close)} r="3.5" />
            </>
          )}
        </svg>
      </div>
    </>
  )
}
