import type { Bar } from './data.ts'
import { atr, closedIndex, confirmedPivots, lastPivot } from './indicators.ts'
import type { Pivot } from './indicators.ts'
import { atExtreme, beyond, body, candidateLevels, check, crosses, directional, evaluate, gapAt, intersects,
  lastOpposite, stopBeyond, unavailable, zoneNear } from './rules.ts'
import type { Rule, Side, Zone } from './rules.ts'
import { legacyRuleSettings } from './settings.ts'

interface Cluster extends Zone {
  previous: Pivot
  current: Pivot
  upperAtr: number
}

function clustersAt(pivots: Pivot[], higher: Bar[], ranges: ReturnType<typeof atr>, requireTick: boolean) {
  const zones: Cluster[] = []
  const seen: Record<Pivot['kind'], Pivot[]> = { high: [], low: [] }
  for (const pivot of pivots) {
    const range = ranges[pivot.confirmed]
    const tick = higher[pivot.confirmed].tickSize
    if (range != null && range > 0 && (!requireTick || tick)) {
      const padding = Math.max(tick ?? 0, range * 0.05)
      const match = seen[pivot.kind].filter((earlier) =>
        pivot.index - earlier.index >= 3 && Math.abs(pivot.value - earlier.value) <= 0.25 * range &&
        Math.abs(pivot.value - earlier.value) + 2 * padding <= 0.6 * range)
        .sort((a, b) => Math.abs(a.value - pivot.value) - Math.abs(b.value - pivot.value) || b.index - a.index)[0]
      if (match) zones.push({
        low: Math.min(pivot.value, match.value) - padding, high: Math.max(pivot.value, match.value) + padding,
        side: pivot.kind === 'high' ? 'up' : 'down', formed: pivot.confirmed, previous: match, current: pivot, upperAtr: range,
      })
    }
    seen[pivot.kind].push(pivot)
  }
  return zones
}

interface ClusterEvaluation {
  zone: Cluster
  broken?: number
  touch?: number
  confirmed: boolean
  enoughSpace: boolean
  nearest?: number
  stop?: number
  breakPadding?: number
  bodyRatio?: number
}

export const pivotBreakRetest: Rule = ({ bars, higher, settings = legacyRuleSettings }) => {
  const { atr: atrPeriod, upperAtr, pivotWindow, pivotRetest, structureStop, swing } = settings
  if (!swing && settings.requireHistoricalTick && (bars.some((bar) => !bar.tickSize) || higher.some((bar) => !bar.tickSize))) {
    return unavailable('Pivot bölgesi ve kırılım tamponları için doğrulanmış fiyat adımı geçmişi gerekli.')
  }
  const i = bars.length - 1
  const now = bars[i]
  const hi = closedIndex(higher, now.end)
  const ranges = atr(bars, atrPeriod)
  const pivots = confirmedPivots(higher)
  const clusters = clustersAt(pivots, higher, atr(higher, upperAtr), !swing && settings.requireHistoricalTick)
  const candidates: ClusterEvaluation[] = []
  for (const zone of clusters) {
    const formedAt = higher[zone.formed].end
    if (hi - zone.formed > pivotWindow || formedAt >= now.end || formedAt < bars[0].end) continue
    const start = Math.max(1, closedIndex(bars, formedAt) + 1)
    const record: ClusterEvaluation = { zone, confirmed: false, enoughSpace: false }
    for (let j = start; j <= i; j++) {
      const bar = bars[j]
      const range = ranges[j]
      if (range == null || range <= 0) continue
      if (record.broken !== undefined) {
        if (j - record.broken > pivotRetest || bar.close < zone.low) break
        if (!intersects(bar, zone)) continue
        record.touch = j
        if (j !== i) break
        record.confirmed = directional(bar, 'up') && bar.close > zone.high && atExtreme(bar, 'up')
        record.stop = zone.low - Math.max(bar.tickSize ?? 0, structureStop * range)
        const overhead = pivots.filter((pivot) => pivot.kind === 'high' && pivot.confirmed <= hi && pivot.value > bar.close)
          .map(({ value }) => value)
        record.nearest = overhead.length ? Math.min(...overhead) : undefined
        const stopDistance = bar.close - record.stop
        record.enoughSpace = stopDistance > 0 && (record.nearest === undefined || record.nearest - record.stop >= 1.5 * stopDistance)
        break
      }
      const padding = Math.max(bar.tickSize ?? 0, 0.05 * range)
      const limit = zoneNear(zone) + (zone.side === 'up' ? padding : -padding)
      if (!crosses(bars[j - 1].close, bar.close, limit, zone.side) || body(bar) < 0.60 * range || !atExtreme(bar, zone.side)) continue
      record.broken = j
      record.breakPadding = padding
      record.bodyRatio = body(bar) / range
      if (zone.side === 'down') {
        record.confirmed = j === i
        record.enoughSpace = j === i
        break
      }
    }
    candidates.push(record)
  }
  const signal = candidates.filter((item) => item.confirmed && item.enoughSpace).at(-1)
  const lastTest = candidates.filter((item) => item.touch === i || item.broken === i).at(-1)
  const record = signal ?? lastTest ?? candidates.at(-1)
  const zone = record?.zone
  const side = signal?.zone.side
  return evaluate(
    { 'Küme altı': zone?.low ?? null, 'Küme üstü': zone?.high ?? null,
      'İlk pivot': zone?.previous.value ?? null, 'İkinci pivot': zone?.current.value ?? null,
      'Küme onayı': zone ? higher[zone.formed].end : null, [`ATR${upperAtr} · ${swing ? 'Haftalık' : '4s'}`]: zone?.upperAtr ?? null,
      'Kırılım mumu': record?.broken === undefined ? null : bars[record.broken].end,
      'Kırılım tamponu': record?.breakPadding ?? null, 'Kırılım gövdesi / ATR': record?.bodyRatio ?? null,
      'En yakın üst seviye': record?.nearest ?? null, 'Stop mesafesi': record?.stop === undefined ? null : now.close - record.stop,
      'Üst seviye ve stop arası': record?.nearest === undefined || record.stop === undefined ? null : record.nearest - record.stop,
      'Fiyat adımı': now.tickSize ?? null, [`ATR${atrPeriod} · ${swing ? 'Günlük' : '15dk'}`]: ranges[i], Kapanış: now.close },
    [check('Süresi geçmemiş iki onaylı pivot kümesi', Boolean(zone)), check('ATR, tampon ve yönlü uç koşullu kapanışla kırılım', record?.broken !== undefined),
      check(`${pivotRetest} mum içinde ilk direnç retesti`, record?.touch === i), check('Retestte yönlü kapanış', Boolean(record?.confirmed)),
      check('En yakın karşı seviye yapısal stop mesafesini karşılıyor', record?.touch === i && Boolean(record.enoughSpace))],
    side === 'up' ? 'Direnç kırılımından sonraki ilk retest ve yapısal mesafe koşulu teyit edildi.'
      : side === 'down' ? 'Onaylı destek kümesi aşağı kırıldı. Long için çıkış veya alımdan kaçınma uyarısı.'
        : record?.touch === i && record.confirmed && !record.enoughSpace ? 'En yakın karşı seviye ile stop arası yapısal mesafe koşulunu karşılamıyor.'
          : 'Geçerli küme, gövdeli kırılım ve süresi içinde ilk retest koşulları birlikte oluşmadı.',
    side, signal ? candidateLevels(now, signal.zone, signal.stop ?? signal.zone.high) : undefined,
  )
}

interface StructureDirection {
  side: Side
  pivot: Pivot
  time: string
}

function structureDirection(bars: Bar[]) {
  const pivots = confirmedPivots(bars)
  let direction: StructureDirection | undefined
  return bars.map((bar, i) => {
    if (i === 0) return undefined
    for (const side of ['up', 'down'] as const) {
      const pivot = lastPivot(pivots, side === 'up' ? 'high' : 'low', i)
      if (pivot && crosses(bars[i - 1].close, bar.close, pivot.value, side)) direction = { pivot, side, time: bar.end }
    }
    return direction
  })
}

interface Sweep {
  side: Side
  at: number
  point: Pivot
  internal: Pivot
  extreme: number
}

interface SmartSetup {
  sweep: Sweep
  mss: number
  displacement: number
  block?: Zone
  gap?: Zone
}

export const smartMoney: Rule = ({ bars, higher, settings = legacyRuleSettings }) => {
  const { atr: atrPeriod, smartMss, smartRetest, structureStop, swing } = settings
  const directions = structureDirection(higher)
  const pivots = confirmedPivots(bars)
  const ranges = atr(bars, atrPeriod)
  const latest = bars.length - 1
  let sweep: Sweep | undefined
  let setup: SmartSetup | undefined
  let considered: SmartSetup | undefined
  let triggered: { setup: SmartSetup; zone: Zone; type: 'FVG' | 'Order Block' } | undefined
  let lastBias: StructureDirection | undefined

  for (let i = 1; i <= latest; i++) {
    const candle = bars[i]
    const direction = directions[closedIndex(higher, candle.end)]
    const range = ranges[i]
    if (i === latest) lastBias = direction
    if (!direction || range == null) {
      sweep = undefined
      setup = undefined
      continue
    }
    const side = direction.side
    if (sweep?.side !== side || (sweep && i - sweep.at > smartMss)) sweep = undefined
    if (setup && setup.sweep.side !== side) setup = undefined

    if (setup) {
      const zones = [
        { zone: setup.gap, type: 'FVG' as const },
        { zone: setup.block, type: 'Order Block' as const },
      ]
      const touch = zones.find(({ zone }) => zone && i > zone.formed && i - zone.formed <= smartRetest && intersects(candle, zone))
      if (i === latest) considered = setup
      if (touch?.zone) {
        if (i === latest && directional(candle, side)) triggered = { setup, zone: touch.zone, type: touch.type }
        setup = undefined
      } else {
        if (!setup.gap && setup.mss === i - 1) {
          const gap = gapAt(bars, i)
          if (gap?.side === side) setup.gap = gap
        }
        if (i - Math.max(setup.mss, setup.gap?.formed ?? setup.mss) >= smartRetest) setup = undefined
      }
    }

    if (!setup && sweep && i > sweep.at && crosses(bars[i - 1].close, candle.close, sweep.internal.value, side)) {
      if (directional(candle, side) && body(candle) >= range) {
        const gap = gapAt(bars, i)
        const opposite = lastOpposite(bars, i, 0, side)
        setup = {
          sweep, mss: i, displacement: body(candle), gap: gap?.side === side ? gap : undefined,
          block: opposite ? { side, formed: i, high: opposite.high, low: opposite.low } : undefined,
        }
        if (i === latest && !triggered) considered = setup
      }
      sweep = undefined
    }

    if (!setup) {
      const point = lastPivot(pivots, side === 'up' ? 'low' : 'high', i)
      const internal = lastPivot(pivots, side === 'up' ? 'high' : 'low', i)
      const wick = side === 'up' ? candle.low : candle.high
      if (point && internal && beyond(point.value, wick, side) && beyond(candle.close, point.value, side)) {
        sweep = { side, point, internal, at: i, extreme: wick }
      }
    }
  }

  const candidate = triggered?.setup ?? considered
  const liquidity = candidate?.sweep ?? sweep
  const zone = triggered?.zone ?? candidate?.gap ?? candidate?.block
  const side = triggered?.setup.sweep.side
  const now = bars[latest]
  const stop = liquidity && side === 'up' ? stopBeyond(liquidity.extreme, structureStop * ranges[latest]!, 'up') : undefined
  return evaluate(
    { [swing ? 'Haftalık yapı yönü' : '1 saat yapı yönü']: lastBias?.side === 'up' ? 'Yukarı' : lastBias?.side === 'down' ? 'Aşağı' : null,
      'Üst yapı kırılım seviyesi': lastBias?.pivot.value ?? null, 'Üst yapı kapanışı': lastBias?.time ?? null,
      'Süpürülen pivot': liquidity?.point.value ?? null, 'Süpürme ucu': liquidity?.extreme ?? null,
      'Süpürme kapanışı': liquidity ? bars[liquidity.at].end : null, 'Süpürme anındaki MSS seviyesi': liquidity?.internal.value ?? null,
      'MSS kapanışı': candidate ? bars[candidate.mss].end : null, 'MSS gövdesi': candidate?.displacement ?? null,
      [`MSS ATR${atrPeriod}`]: candidate ? ranges[candidate.mss] : null, 'Bölge altı': zone?.low ?? null, 'Bölge üstü': zone?.high ?? null,
      'Bölge kapanışı': zone ? bars[zone.formed].end : null, 'Retest türü': triggered?.type ?? null, [`ATR${atrPeriod}`]: ranges[latest], Kapanış: now.close },
    [check(swing ? 'Haftalık onaylı yapı yönü var' : '1 saatlik onaylı yapı yönü var', Boolean(lastBias)),
      check('Kapanışla geri kazanılan likidite süpürmesi', Boolean(liquidity)),
      check(`${smartMss} kapanmış mum içinde ATR gövdeli MSS`, Boolean(candidate)), check('MSS yönünde kapanışla oluşmuş bölge', Boolean(zone)),
      check(`${smartRetest} mum içinde ilk yönlü retest`, Boolean(triggered))],
    side === 'up' ? `Likidite süpürmesi ve MSS sonrasında ilk ${triggered!.type} retesti kapanışta teyit edildi.`
      : side === 'down' ? 'Düşüş yönlü süpürme, MSS ve ilk retest teyit edildi. Long çıkışı değerlendirildi.'
        : 'Likidite süpürmesi, MSS ve ilk bölge retesti bu kapanışta sırasıyla tamamlanmadı.',
    side, side === 'up' && liquidity ? { entry: now.close, invalidation: liquidity.extreme, stop }
      : side === 'down' && liquidity ? { invalidation: liquidity.extreme } : undefined,
  )
}
