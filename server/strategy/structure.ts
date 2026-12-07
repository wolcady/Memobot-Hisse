import type { Bar } from './data.ts'
import { atr, closedIndex, confirmedPivots, ema, lastPivot } from './indicators.ts'
import type { Pivot } from './indicators.ts'
import { atExtreme, beyond, body, candidateLevels, check, crosses, directional, evaluate, gapAt,
  intersects, lastOpposite, midpoint, signed, sides, stopBeyond, trendMatches, unavailable, zoneFar, zoneNear } from './rules.ts'
import type { Rule, Side, Zone } from './rules.ts'
import { legacyRuleSettings } from './settings.ts'

function zoneFromBreak(bar: Bar, previous: Bar, pivot: Pivot | undefined, side: Side, minimumBody: number) {
  return pivot && crosses(previous.close, bar.close, pivot.value, side) && body(bar) >= minimumBody && directional(bar, side)
}

function invalidWick(bar: Bar, zone: Zone) {
  return zone.side === 'up' ? bar.low < zone.low : bar.high > zone.high
}

function firstTouch(bars: Bar[], zone: Zone, start: number, stop: number, invalid: (bar: Bar, zone: Zone) => boolean) {
  for (let i = start; i <= stop; i++) {
    if (invalid(bars[i], zone)) return -2
    if (intersects(bars[i], zone)) return i
  }
  return -1
}

const beyondFar = (bar: Bar, zone: Zone) =>
  zone.side === 'up' ? bar.close < zone.low : bar.close > zone.high

function zoneIndicators(zone?: Zone) {
  return { 'Bölge altı': zone?.low ?? null, 'Bölge üstü': zone?.high ?? null, 'Bölge ortası': zone ? midpoint(zone) : null }
}

export const fvgRetest: Rule = ({ bars, settings = legacyRuleSettings }) => {
  const { atr: atrPeriod, fvgWindow, fvgMinGap, fvgStopAtr } = settings
  const slow = settings.trend.slow
  const i = bars.length - 1
  const current = bars[i]
  const average = ema(bars, slow)
  const ranges = atr(bars, atrPeriod)
  const lastAverage = average.slice(i - 5, i + 1)
  const rising = lastAverage[0] != null && lastAverage.slice(1).every((value, index) => value! > lastAverage[index]!)
  const falling = lastAverage[0] != null && lastAverage.slice(1).every((value, index) => value! < lastAverage[index]!)
  const zoneList = []
  for (let j = Math.max(2, i - fvgWindow); j < i; j++) {
    const zone = gapAt(bars, j)
    const range = ranges[j]
    if (!zone || range === null || body(bars[j - 1]) < 0.5 * range || zone.high - zone.low < fvgMinGap * range) continue
    const touch = firstTouch(bars, zone, j + 1, i, invalidWick)
    if (touch !== i && touch !== -1) continue
    const direction = zone.side === 'up' ? rising : falling
    const trend = beyond(current.close, average[i]!, zone.side) && direction
    const entered = current.low < zone.high && current.high > zone.low
    const confirms = touch === i && entered && beyond(current.close, midpoint(zone), zone.side) && directional(current, zone.side)
    zoneList.push({ zone, touch, trend, confirms, size: body(bars[j - 1]), range })
  }
  const hit = zoneList.filter(({ trend, confirms }) => trend && confirms).at(-1)
  const candidate = hit ?? zoneList.at(-1)
  const zone = candidate?.zone
  const side = hit?.zone.side
  return evaluate(
    { ...zoneIndicators(zone), 'Bölge kapanışı': zone ? bars[zone.formed].end : null, 'Orta mum gövdesi': candidate?.size ?? null,
      [`Oluşum ATR${atrPeriod}`]: candidate?.range ?? null, [`Teyit ATR${atrPeriod}`]: ranges[i],
      [`EMA${slow}`]: average[i], [`EMA${slow} −5`]: average[i - 5],
      Kapanış: current.close },
    [check(`En çok ${fvgWindow} mum önce onaylı üç mumluk FVG`, Boolean(zone)),
      check(`EMA${slow} konumu ve son beş mum eğimi yönü teyit ediyor`, Boolean(candidate?.trend)),
      check('Karşı sınır geçilmeden ilk dönüş', candidate?.touch === i), check('İlk dönüşte orta noktanın ötesinde yönlü kapanış', Boolean(candidate?.confirms))],
    side === 'up' ? `FVG ilk dönüşünde orta nokta üzerinde kapanış ve EMA${slow} trend teyidi oluştu.`
      : side === 'down' ? 'Düşüş FVG’si ilk dönüşte reddedildi. Long için çıkış veya alımdan kaçınma uyarısı.'
        : `Geçerli ilk FVG dönüşü ile EMA${slow} ve kapanış koşulları birlikte oluşmadı.`,
    side, hit ? candidateLevels(current, hit.zone, stopBeyond(zoneFar(hit.zone), fvgStopAtr * ranges[i]!, hit.zone.side), 2) : undefined,
  )
}

interface FibZone extends Zone {
  anchor: Pivot
  swing: Pivot
}

function fibSetup(pivots: Pivot[], now: number, side: Side): FibZone | undefined {
  const swing = lastPivot(pivots, side === 'up' ? 'high' : 'low', now + 1)
  if (!swing) return undefined
  const anchor = pivots.filter(({ index, kind, confirmed }) => index < swing.index && confirmed < swing.confirmed &&
    kind === (side === 'up' ? 'low' : 'high')).at(-1)
  if (!anchor) return undefined
  const move = signed(swing.value - anchor.value, side)
  if (move <= 0) return undefined
  const bounds = [swing.value - signed(move * 0.382, side), swing.value - signed(move * 0.618, side)]
  return { low: Math.min(...bounds), high: Math.max(...bounds), formed: swing.confirmed, side, anchor, swing }
}

export const fibonacci: Rule = ({ bars, settings = legacyRuleSettings }) => {
  const { fast: fastPeriod, slow: slowPeriod } = settings.trend
  const i = bars.length - 1
  const fast = ema(bars, fastPeriod)
  const slow = ema(bars, slowPeriod)
  const pivots = confirmedPivots(bars)
  const candidates = sides.flatMap((side) => {
    const zone = fibSetup(pivots, i, side)
    if (!zone) return []
    const mid = (zone.anchor.value + zone.swing.value) / 2
    const beyondOrigin = (bar: Bar) => side === 'up' ? bar.low < zone.anchor.value : bar.high > zone.anchor.value
    let invalid = bars.slice(zone.anchor.index + 1, zone.formed + 1).some(beyondOrigin)
    let touched = false
    let confirmed = false
    for (let j = zone.formed + 1; j <= i && !invalid; j++) {
      if (beyondOrigin(bars[j])) { invalid = true; break }
      if (intersects(bars[j], zone)) touched = true
      if (touched && trendMatches(fast[j], slow[j], side) && crosses(bars[j - 1].close, bars[j].close, mid, side)) {
        confirmed = j === i
        if (j < i) invalid = true // This swing already gave its closing confirmation.
      }
    }
    return [{ zone, mid, valid: !invalid, touched, confirmed, trend: trendMatches(fast[i], slow[i], side) }]
  })
  const signal = candidates.filter(({ confirmed }) => confirmed).at(-1)
  const candidate = signal ?? candidates.sort((a, b) => a.zone.formed - b.zone.formed).at(-1)
  const side = signal?.zone.side
  const origin = candidate?.zone.anchor.value
  const tick = bars[i].tickSize
  const buffer = settings.swing && side === 'up'
    ? Math.max(tick ?? 0, settings.structureStop * atr(bars, settings.atr)[i]!)
    : tick
  return evaluate(
    { [`EMA${fastPeriod}`]: fast[i], [`EMA${slowPeriod}`]: slow[i], 'Swing başlangıcı': origin ?? null,
      'Swing ucu': candidate?.zone.swing.value ?? null,
      'Swing onayı': candidate ? bars[candidate.zone.formed].end : null,
      'Geri çekilme altı': candidate?.zone.low ?? null, 'Geri çekilme üstü': candidate?.zone.high ?? null,
      '%50 seviyesi': candidate?.mid ?? null, Kapanış: bars[i].close },
    [check('3/3 onaylı swing başlangıcı korunuyor', candidate?.valid === true),
      check(`EMA${fastPeriod}/EMA${slowPeriod} trendi ile uyumlu`, candidate?.trend === true),
      check('%38,2–%61,8 alanı test edildi', candidate?.touched === true), check('%50 seviyesi trend yönünde kesildi', Boolean(signal))],
    side === 'up' ? 'Onaylı swing geri çekilmesinde %50 seviyesi trend yönünde geri kazanıldı.'
      : side === 'down' ? 'Düşüş trendinde %50 seviyesi aşağı geçildi. Long çıkışı değerlendirildi.'
        : 'Onaylı swing, geri çekilme ve %50 kapanış teyidi birlikte oluşmadı.',
    side, signal ? {
      entry: side === 'up' ? bars[i].close : undefined, invalidation: origin,
      stop: side === 'up' && buffer && origin ? origin - buffer : undefined,
    } : undefined,
  )
}

interface BreakZone extends Zone {
  pivot: Pivot
  bosRange: number
  bosBody: number
}

export const orderBlock: Rule = ({ bars, higher, selection, settings = legacyRuleSettings }) => {
  const { atr: atrPeriod, blockWindow, swing } = settings
  const { fast: fastPeriod, slow: slowPeriod } = settings.upperTrend
  const upperFrame = swing ? 'haftalık' : '4 saatlik'
  const upperLabel = swing ? 'Haftalık' : '4s'
  const i = bars.length - 1
  const current = bars[i]
  const hi = closedIndex(higher, current.end)
  const fast = ema(higher, fastPeriod)[hi]
  const slow = ema(higher, slowPeriod)[hi]
  if (fast == null || slow == null) return unavailable(`Karar kapanışına kadar ${upperFrame} EMA${slowPeriod} hazır değil.`)
  const ranges = atr(bars, atrPeriod)
  const pivots = confirmedPivots(bars)
  const candidates: { zone: BreakZone; touch: number; confirms: boolean; trend: boolean }[] = []
  for (let j = Math.max(1, i - blockWindow); j < i; j++) {
    const bar = bars[j]
    const size = ranges[j]
    if (size == null) continue
    for (const side of sides) {
      const pivot = lastPivot(pivots, side === 'up' ? 'high' : 'low', j)
      if (!pivot || !zoneFromBreak(bar, bars[j - 1], pivot, side, size)) continue
      const block = lastOpposite(bars, j, j - 5, side)
      if (!block) continue
      const zone: BreakZone = {
        side, formed: j, pivot, bosBody: body(bar), bosRange: size,
        low: side === 'up' ? block.low : block.open, high: side === 'up' ? block.open : block.high,
      }
      const touch = firstTouch(bars, zone, j + 1, i, beyondFar)
      if (touch !== i && touch !== -1) continue
      candidates.push({ zone, touch, trend: trendMatches(fast, slow, side),
        confirms: touch === i && beyond(current.close, midpoint(zone), side) })
    }
  }
  const hit = candidates.filter(({ confirms, trend }) => confirms && trend).at(-1)
  const candidate = hit ?? candidates.at(-1)
  const zone = candidate?.zone
  const side = hit?.zone.side
  return evaluate(
    { ...zoneIndicators(zone), BOS: zone?.pivot.value ?? null, 'BOS gövdesi': zone?.bosBody ?? null,
      [`BOS ATR${atrPeriod}`]: zone?.bosRange ?? null, 'BOS kapanışı': zone ? bars[zone.formed].end : null,
      [`EMA${fastPeriod} · ${upperLabel}`]: fast, [`EMA${slowPeriod} · ${upperLabel}`]: slow,
      'Trend mumu': higher[hi].end, Kapanış: current.close, [`ATR${atrPeriod}`]: ranges[i] },
    [check('Onaylı pivot ve ATR gövdeli BOS sonrası karşıt mum bölgesi', Boolean(zone)),
      check(swing ? 'Haftalık trend uyumlu' : '4 saat trendi uyumlu', Boolean(candidate?.trend)),
      check(`${blockWindow} mum içinde ilk retest`, candidate?.touch === i),
      check('İlk retest bölge ortasının ötesinde kapandı', Boolean(candidate?.confirms))],
    side === 'up' ? 'Order Block ilk retestinde orta nokta üzerinde kapanış ve üst trend teyidi alındı.'
      : side === 'down' ? 'Düşüş Order Block’u ilk retestte reddedildi. Long için çıkış uyarısı.'
        : `Onaylı BOS, ilk retest ve ${upperFrame} trend birlikte teyit edilmedi.`,
    side, hit ? candidateLevels(current, hit.zone, stopBeyond(zoneFar(hit.zone), selection.parameters.blockStopAtr * ranges[i]!, hit.zone.side)) : undefined,
  )
}

interface SupplyZone extends BreakZone {
  baseCount: number
}

function supplyBase(higher: Bar[], i: number, side: Side, range: number, pivot: Pivot) {
  for (let length = Math.min(i, 4); length >= 1; length--) {
    const base = higher.slice(i - length, i)
    const low = Math.min(...base.map((bar) => bar.low))
    const high = Math.max(...base.map((bar) => bar.high))
    const proximal = side === 'up' ? Math.max(...base.flatMap(({ open, close }) => [open, close]))
      : Math.min(...base.flatMap(({ open, close }) => [open, close]))
    if (high - low > 1.25 * range || signed(pivot.value - proximal, side) < range) continue
    return { low: side === 'up' ? low : proximal, high: side === 'up' ? proximal : high, baseCount: length }
  }
}

export const supplyDemand: Rule = ({ bars, higher, selection, settings = legacyRuleSettings }) => {
  const { atr: atrPeriod, upperAtr, supplyWindow, swing, structureStop } = settings
  const { fast: fastPeriod, slow: slowPeriod } = settings.upperTrend
  const upperFrame = swing ? 'haftalık' : '4 saatlik'
  const upperLabel = swing ? 'Haftalık' : '4s'
  const lowerFrame = swing ? 'günlük' : '15 dakikalık'
  const i = bars.length - 1
  const now = bars[i]
  const highIndex = closedIndex(higher, now.end)
  const pivots = confirmedPivots(higher, selection.parameters.supplyPivotBars)
  const fast = ema(higher, fastPeriod)
  const slow = ema(higher, slowPeriod)
  const higherAtr = atr(higher, upperAtr)
  const lowerAtr = atr(bars, atrPeriod)[i]!
  if (slow[highIndex] == null) return unavailable(`Sinyal kapanışından önce ${upperFrame} EMA${slowPeriod} hesaplanamıyor.`)
  const candidates: { zone: SupplyZone; touch: number; confirmed: boolean; trend: boolean }[] = []
  for (let j = Math.max(1, highIndex - supplyWindow); j <= highIndex; j++) {
    const bar = higher[j]
    if (bar.end >= now.end) continue
    const range = higherAtr[j]
    if (range === null) continue
    for (const side of sides) {
      if (!trendMatches(fast[j], slow[j], side) || !atExtreme(bar, side)) continue
      const pivot = lastPivot(pivots, side === 'up' ? 'high' : 'low', j)
      if (!pivot || !zoneFromBreak(bar, higher[j - 1], pivot, side, 0.8 * range)) continue
      const base = supplyBase(higher, j, side, range, pivot)
      if (!base || bars[0].end > bar.end) continue // Earlier retests cannot be recovered from a truncated lower series.
      const zone = { ...base, side, formed: j, pivot, bosRange: range, bosBody: body(bar) }
      const touch = firstTouch(bars, zone, closedIndex(bars, bar.end) + 1, i, beyondFar)
      if (touch !== i && touch !== -1) continue
      candidates.push({ zone, touch, trend: trendMatches(fast[highIndex], slow[highIndex], side),
        confirmed: touch === i && beyond(now.close, zoneNear(zone), side) && directional(now, side) })
    }
  }
  const hit = candidates.filter(({ confirmed, trend }) => confirmed && trend).at(-1)
  const candidate = hit ?? candidates.at(-1)
  const zone = candidate?.zone
  const side = hit?.zone.side
  if (side === 'up' && !now.tickSize && !swing && settings.requireHistoricalTick) return unavailable('Demand stop tamponu için sağlayıcının doğrulanmış fiyat adımı gerekli.')
  return evaluate(
    { ...zoneIndicators(zone), 'Base mum sayısı': zone?.baseCount ?? null, 'BOS seviyesi': zone?.pivot.value ?? null,
      [`BOS ATR${upperAtr}`]: zone?.bosRange ?? null, 'BOS gövdesi': zone?.bosBody ?? null,
      'BOS kapanışı': zone ? higher[zone.formed].end : null,
      [`EMA${fastPeriod} · ${upperLabel}`]: fast[highIndex], [`EMA${slowPeriod} · ${upperLabel}`]: slow[highIndex],
      [`ATR${atrPeriod} · ${swing ? 'Günlük' : '15dk'}`]: lowerAtr, 'Fiyat adımı': now.tickSize ?? null, Kapanış: now.close },
    [check(`ATR sınırında base ve yönlü ${upperFrame} BOS`, Boolean(zone)), check('Üst trend uyumlu', Boolean(candidate?.trend)),
      check(`${supplyWindow} üst mum içinde ilk ${lowerFrame} retest`, candidate?.touch === i),
      check('Proximal sınırın ötesinde yönlü kapanış', Boolean(candidate?.confirmed))],
    side === 'up' ? 'Demand bölgesi ilk retestte proximal sınırın üzerinde yönlü kapandı.'
      : side === 'down' ? 'Supply bölgesinde ilk retest kapanışı aşağı yönü teyit etti. Long çıkışı değerlendirildi.'
        : `${upperLabel === '4s' ? 'Dört saatlik' : upperLabel} yapı, ilk retest ve proximal kapanış birlikte şartları karşılamadı.`,
    side, hit ? candidateLevels(now, hit.zone,
      stopBeyond(zoneFar(hit.zone), Math.max(now.tickSize ?? 0, structureStop * lowerAtr), hit.zone.side)) : undefined,
  )
}
