import { adx, atr, bollinger, closedIndex, confirmedPivots, crossedDown, crossedUp, ema, isPivot, mean, mfi, rsi, sessionVwap } from './indicators.ts'
import type { Pivot } from './indicators.ts'
import { check, directional, evaluate, selectSide, stopBeyond, unavailable } from './rules.ts'
import type { Rule, Side } from './rules.ts'
import { legacyRuleSettings } from './settings.ts'
import type { Bar } from './data.ts'

type AlphaBar = Pick<Bar, 'high' | 'low' | 'close' | 'volume'>

export function alphaTrendSeries(bars: AlphaBar[], settings = legacyRuleSettings) {
  const { alphaPeriod, alphaMultiplier } = settings
  const ranges = atr(bars, alphaPeriod, true)
  const money = mfi(bars, alphaPeriod)
  let previous: number | null = null
  const line = bars.map((bar, i) => {
    const range = ranges[i]
    const flow = money[i]
    if (range === null || flow === null) {
      previous = null
      return null
    }
    const up = bar.low - alphaMultiplier * range
    const down = bar.high + alphaMultiplier * range
    previous = flow >= 50 ? Math.max(previous ?? up, up) : Math.min(previous ?? down, down)
    return previous
  })
  return { ranges, money, line }
}

export function alphaTrendCross(bars: AlphaBar[], line: (number | null)[], i: number, period: number) {
  if (i < 3 || line.slice(i - 3, i + 1).some(value => value === null)) return null
  if (bars.slice(Math.max(0, i - period), i + 1).every(bar => bar.volume === 0)) return null
  return { up: crossedUp(line[i - 1]!, line[i]!, line[i - 3]!, line[i - 2]!),
    down: crossedDown(line[i - 1]!, line[i]!, line[i - 3]!, line[i - 2]!) }
}

export const alphaTrend: Rule = ({ bars, settings = legacyRuleSettings }) => {
  const { alphaPeriod, alphaMultiplier } = settings
  const { ranges, money, line } = alphaTrendSeries(bars, settings)
  const i = bars.length - 1
  if (line.slice(-4).some(value => value === null)) return unavailable('AlphaTrend için son MFI penceresinde lot hacmi eksik.')
  const cross = alphaTrendCross(bars, line, i, alphaPeriod)
  if (!cross) return unavailable('MFI için işlem hacmi oluşmadı.')
  const { up, down } = cross
  const side = selectSide(up, down)
  return evaluate(
    { Kapanış: bars[i].close, AlphaTrend: line[i], 'AlphaTrend −2': line[i - 2], 'Önceki AlphaTrend': line[i - 1],
      'Önceki gecikmeli çizgi': line[i - 3], [`ATR SMA${alphaPeriod}`]: ranges[i], [`MFI${alphaPeriod}`]: money[i],
      AP: alphaPeriod, Katsayı: alphaMultiplier },
    [check('Kapanmış mumda iki mum gecikmeli çizgiyi yukarı kesti', up), check('Çizgiyi aşağı kesti', down)],
    up ? 'AlphaTrend, iki mum gecikmeli çizgisini yukarı kesti.'
      : down ? 'AlphaTrend aşağı kesişti. Mevcut long için çıkış veya alımdan kaçınma değerlendirmesi.'
        : 'AlphaTrend çizgileri bu kapanışta kesişmedi.',
    side, side ? { entry: up ? bars[i].close : undefined, invalidation: line[i] ?? undefined,
      stop: up && line[i]! < bars[i].close ? line[i]! : undefined } : undefined,
  )
}

export const emaBreakout: Rule = ({ bars, selection, settings = legacyRuleSettings }) => {
  const { entry: shortPeriod, fast: fastPeriod, slow: slowPeriod } = settings.trend
  const short = ema(bars, shortPeriod)
  const fast = ema(bars, fastPeriod)
  const slow = ema(bars, slowPeriod)
  let inSetup = false
  let protectedAt: number | undefined
  for (let i = slowPeriod; i < bars.length; i++) {
    const previous = bars[i - 1].close
    const price = bars[i].close
    const rising = fast[i]! > slow[i]!
    const up = crossedUp(previous, price, short[i - 1]!, short[i]!)
    const down = crossedDown(previous, price, short[i - 1]!, short[i]!)
    const reversal = crossedDown(fast[i - 1]!, fast[i]!, slow[i - 1]!, slow[i]!)
    const held = inSetup || (i === bars.length - 1 && selection.holding)
    const enter = up && rising && !held
    const exit = held && (down || reversal)
    const line = held ? Math.max(protectedAt ?? fast[i]!, fast[i]!) : fast[i]!
    if (i === bars.length - 1) return evaluate(
      { Kapanış: price, [`EMA${shortPeriod}`]: short[i], [`EMA${fastPeriod}`]: fast[i], [`EMA${slowPeriod}`]: slow[i],
        [`Koruyucu EMA${fastPeriod}`]: line },
      [check(`EMA${fastPeriod}, EMA${slowPeriod} üzerinde`, rising), check(`Kapanış EMA${shortPeriod} yukarı kesişimi`, up),
        check('Önceden izlenen long kurulumu yok', !held), check(`EMA${shortPeriod} aşağı kesişimi`, down),
        check(`EMA${fastPeriod}/EMA${slowPeriod} aşağı kesişimi`, reversal)],
      exit ? `Açık long değerlendirmesinde EMA${shortPeriod} aşağı kesişti veya ana trend aşağı döndü.`
        : enter ? `Kapanış EMA${shortPeriod} üzerine çıktı ve ana trend long yönünde.`
          : held && up ? 'Long kurulumu açık. Aynı yönde ek giriş değerlendirilmedi.'
            : 'Bu kapanış yeni EMA trend girişi veya açık long çıkışı koşullarını karşılamadı.',
      selectSide(enter, exit),
      enter ? { entry: price, invalidation: line, stop: line < price ? line : undefined } :
        held ? { invalidation: line, stop: !exit && line < price ? line : undefined } : undefined,
    )
    if (exit) {
      inSetup = false
      protectedAt = undefined
    } else if (enter || inSetup) {
      inSetup = true
      protectedAt = line
    }
  }
  throw new Error('EMA warmup')
}

export const donchian: Rule = ({ bars, selection, settings = legacyRuleSettings }) => {
  const { donchianPeriod, atr: atrPeriod } = settings
  const bar = bars[bars.length - 1]
  const prior = bars.slice(-donchianPeriod - 1, -1)
  const upper = Math.max(...prior.map(({ high }) => high))
  const lower = Math.min(...prior.map(({ low }) => low))
  const range = atr(bars, atrPeriod).at(-1)!
  const { donchianStopAtr, donchianTargetR } = selection.parameters
  const up = bar.close > upper
  const down = bar.close < lower
  const stop = upper - range * donchianStopAtr
  return evaluate(
    { Kapanış: bar.close, [`Önceki ${donchianPeriod} yüksek`]: upper, [`Önceki ${donchianPeriod} düşük`]: lower,
      [`ATR${atrPeriod}`]: range,
      'Tampon (ATR)': donchianStopAtr, 'Hedef (R)': donchianTargetR },
    [check('Kapanış önceki kanalın üzerinde', up), check('Kapanış önceki kanalın altında', down)],
    up ? 'Kapanış, sinyal mumu dışarıda tutularak hesaplanan kanalın üstünü kırdı.'
      : down ? 'Kapanış kanal desteğinin altında. Long için çıkış veya alımdan kaçınma uyarısı.'
        : `Kapanış önceki ${donchianPeriod} mumun kanalında.`,
    selectSide(up, down),
    up ? { entry: bar.close, stop, invalidation: upper,
      target: stop > 0 ? bar.close + (bar.close - stop) * donchianTargetR : undefined }
      : down ? { invalidation: lower + range * donchianStopAtr } : undefined,
  )
}

export const meanReversion: Rule = ({ bars, higher, selection, settings = legacyRuleSettings }) => {
  const { atr: atrPeriod, reversionRsi, swing } = settings
  const upperFrame = swing ? 'haftalık' : '1 saatlik'
  const i = bars.length - 1
  const bar = bars[i]
  const prev = bars[i - 1]
  const index = closedIndex(higher, bar.end)
  const regime = adx(higher, 14)[index]
  if (regime == null) return unavailable(`Karar kapanışına kadar yeterli ${upperFrame} ADX geçmişi yok.`)
  const bands = bollinger(bars)
  const latest = bands[i]!
  const before = bands[i - 1]!
  const relative = rsi(bars, reversionRsi)
  const range = atr(bars, atrPeriod)[i]!
  const { reversionLowRsi, reversionHighRsi, reversionStopAtr } = selection.parameters
  const sideways = regime < 20
  const inside = bar.close >= latest.lower && bar.close <= latest.upper
  const below = prev.low < before.lower
  const above = prev.high > before.upper
  const rsiUp = crossedUp(relative[i - 1]!, relative[i]!, reversionLowRsi, reversionLowRsi)
  const rsiDown = crossedDown(relative[i - 1]!, relative[i]!, reversionHighRsi, reversionHighRsi)
  const up = sideways && inside && below && rsiUp
  const down = sideways && inside && above && rsiDown
  return evaluate(
    { Kapanış: bar.close, 'Önceki alt bant': before.lower, 'Önceki üst bant': before.upper, 'Önceki düşük': prev.low,
      'Önceki yüksek': prev.high, 'Alt bant': latest.lower, 'Orta bant': latest.mid, 'Üst bant': latest.upper,
      [`RSI${reversionRsi}`]: relative[i], [`Önceki RSI${reversionRsi}`]: relative[i - 1],
      [swing ? 'ADX14 · Haftalık' : 'ADX14 · 1s']: regime, 'ADX mumu': higher[index].end, [`ATR${atrPeriod}`]: range },
    [check(swing ? 'Haftalık ADX < 20' : '1 saatlik ADX < 20', sideways), check('Kapanış bant içine döndü', inside),
      check('Önceki mum alt banda taştı', below), check('RSI düşük eşiğin üzerine döndü', rsiUp),
      check('Önceki mum üst banda taştı', above), check('RSI yüksek eşiğin altına döndü', rsiDown)],
    up ? 'Yatay rejimde alt bant taşması sonrası bant içine dönüşü RSI teyit etti.'
      : down ? 'Yatay rejimde üst bant taşması sonrası RSI geri döndü. Long çıkışı değerlendirildi.'
        : sideways ? 'Bant dönüşü ve RSI birlikte teyit vermedi.'
          : swing ? 'Haftalık ADX yatay rejim koşulunu sağlamadı.' : '1 saatlik ADX yatay rejim koşulunu sağlamadı.',
    selectSide(up, down),
    up ? { entry: bar.close, stop: bar.close - reversionStopAtr * range, target: latest.mid > bar.close ? latest.mid : undefined } : undefined,
  )
}

export const vwapReclaim: Rule = ({ bars }) => {
  const values = sessionVwap(bars)
  const i = bars.length - 1
  const current = bars[i]
  const previous = bars[i - 1]
  const level = values[i]
  const priorLevel = values[i - 1]
  if (level === null) return unavailable('VWAP için seans başından itibaren doğrulanmış hacim yok.')
  const sameSession = current.session === previous.session
  const tradedAbove = bars.slice(0, i).some((bar, j) =>
    bar.session === current.session && values[j] !== null && bar.high > values[j]!)
  const up = sameSession && priorLevel !== null && tradedAbove && previous.close < priorLevel && current.close > level
  const down = sameSession && priorLevel !== null && crossedDown(previous.close, current.close, priorLevel, level)
  return evaluate(
    { VWAP: level, 'Önceki VWAP': sameSession ? priorLevel : null, 'Seans başlangıcı': current.session,
      Kapanış: current.close, 'Önceki kapanış': previous.close },
    [check('Karşılaştırma aynı BIST seansında', sameSession), check('Seans içinde fiyat VWAP üzerinde işlem gördü', tradedAbove),
      check('VWAP seans içinde geri kazanıldı', up), check('Kapanış VWAP aşağı kırılımı', down)],
    up ? 'Fiyat seans içi geri çekilmeden sonra VWAP üzerine kapandı.'
      : down ? 'Fiyat seans VWAP altında kapandı. Long için çıkış veya alımdan kaçınma uyarısı.'
        : 'Bu kapanışta aynı seansa ait VWAP geçişi teyit edilmedi.',
    selectSide(up, down), up ? { entry: current.close, invalidation: level } : undefined,
  )
}

export const volatilitySqueeze: Rule = ({ bars, selection, settings = legacyRuleSettings }) => {
  const atrPeriod = settings.atr
  const { squeezePercentile, squeezeVolumeRatio, squeezeStopAtr } = selection.parameters
  const i = bars.length - 1
  const bar = bars[i]
  const bands = bollinger(bars)
  const last = bands[i]!
  const before = bands[i - 1]!
  const widths = bands.slice(i - 101, i - 1).map((value) => value!.width).sort((a, b) => a - b)
  const index = Math.ceil(squeezePercentile * widths.length) - 1
  const cutoff = widths[index]
  const lots = bars.slice(i - 20, i).map(({ volume }) => volume)
  if (bar.volume === null || !lots.every((value): value is number => value !== null)) {
    return unavailable('Hacim teyidi için sinyal mumu ve önceki 20 mumun lot hacmi gerekli.')
  }
  const priorVolume = mean(lots)
  const range = atr(bars, atrPeriod)[i]!
  if (priorVolume <= 0) return unavailable('Önceki 20 mum geçerli pozitif hacim ortalaması vermiyor.')
  const ratio = bar.volume / priorVolume
  const compressed = before.width <= cutoff
  const volume = ratio >= squeezeVolumeRatio
  const up = bar.close > last.upper
  const down = bar.close < last.lower
  const side = compressed && volume ? selectSide(up, down) : undefined
  return evaluate(
    { 'Önceki bant genişliği': before.width, '100 mum genişlik eşiği': cutoff, 'Yüzdelik oranı': squeezePercentile,
      'Üst bant': last.upper, 'Alt bant': last.lower, '20 mum hacim ortalaması': priorVolume, Hacim: bar.volume,
      'Hacim oranı': ratio, 'Gerekli hacim oranı': squeezeVolumeRatio, Kapanış: bar.close, [`ATR${atrPeriod}`]: range },
    [check('Önceki mumda sıkışma', compressed), check('Hacim genişlemeyi teyit ediyor', volume),
      check('Üst bant dışına kapanış', up), check('Alt bant dışına kapanış', down)],
    side === 'up' ? 'Sıkışma ardından üst bant kırılımına hacim artışı eşlik etti.'
      : side === 'down' ? 'Sıkışma aşağı çözüldü ve hacim arttı. Long çıkışı değerlendirildi.'
        : 'Sıkışma, kapanış ve hacim koşulları birlikte sağlanmadı.',
    side, side === 'up' ? { entry: bar.close, stop: bar.close - squeezeStopAtr * range } : undefined,
  )
}

export const priorSessionSweep: Rule = ({ bars, selection }) => {
  const i = bars.length - 1
  const current = bars[i]
  const past = bars.filter((bar) => bar.session !== current.session)
  const last = past.at(-1)
  const previous = last ? past.filter((bar) => bar.session === last.session) : []
  if (!last || previous.length !== last.sessionSize || previous[0].sessionIndex !== 0 ||
    previous.some((bar, j) => bar.sessionIndex !== j)) return unavailable('Önceki BIST seansının doğrulanmış tam mum dizisi yok.')
  const low = Math.min(...previous.map((bar) => bar.low))
  const high = Math.max(...previous.map((bar) => bar.high))
  const { sweepStopAtr, sweepConfirmBars } = selection.parameters
  const range = atr(bars)[i]!
  let sweep: number | undefined
  let confirmed = false
  for (let j = Math.max(0, i - sweepConfirmBars); j <= i; j++) {
    const bar = bars[j]
    if (bar.session !== current.session) continue
    if (sweep !== undefined) {
      const origin = bars[sweep]
      if (bar.low < origin.low) sweep = undefined
      else if (directional(bar, 'up') && bar.close > origin.close) {
        if (j === i) confirmed = true
        else sweep = undefined
      }
    }
    if (!confirmed && bar.low < low && bar.close > low) sweep = j
  }
  const bearish = current.high > high && current.close < high
  const side = selectSide(confirmed, bearish)
  const origin = sweep === undefined ? undefined : bars[sweep]
  const stop = side === 'up' && origin ? stopBeyond(origin.low, range * sweepStopAtr, 'up') : undefined
  return evaluate(
    { 'Önceki BIST seansı': last.session, 'Seans yüksek': high, 'Seans düşük': low, 'Süpürme düşük': origin?.low ?? null,
      'Süpürme kapanışı': origin?.close ?? null, Kapanış: current.close, ATR14: range },
    [check('Önceki seans düşük seviyesi süpürüldü ve geri kazanıldı', origin !== undefined),
      check('Sonraki yönlü kapanış süpürmeyi teyit etti', confirmed), check('Önceki seans yükseği geri reddedildi', bearish)],
    side === 'up' ? 'Önceki seans dibinin süpürülmesini sonraki yönlü kapanış teyit etti.'
      : side === 'down' ? 'Önceki seans zirvesi aşıldı ve altında kapanıldı. Long için çıkış uyarısı.'
        : 'Seans seviyesi süpürmesi ve yönlü teyit birlikte oluşmadı.',
    side, side === 'up' && origin ? { entry: current.close, invalidation: origin.low, stop } :
      side === 'down' ? { invalidation: current.high + range * sweepStopAtr } : undefined,
  )
}

interface Divergence {
  side: Side
  prior: Pivot
  recent: Pivot
}

export const cvdDivergence: Rule = ({ bars, selection }) => {
  const { cvdPivotBars, cvdStopAtr } = selection.parameters
  if (bars.some((bar) => !bar.aggressor)) return unavailable('Gerçek agresif alış/satış ayrımı bütün kullanılan mumlar için yok.')
  let cumulative = 0
  const cvd = bars.map(({ aggressor }) => cumulative += aggressor!.buyVolume - aggressor!.sellVolume)
  if (!cvd.every(Number.isSafeInteger)) return unavailable('CVD toplama sınırı aşıldı.')
  const pivots = confirmedPivots(bars, cvdPivotBars)
  const lastByKind: Partial<Record<Pivot['kind'], Pivot>> = {}
  const active: Partial<Record<Side, Divergence>> = {}
  const i = bars.length - 1
  let latest: Divergence | undefined
  let fired: Divergence | undefined
  for (let j = 1; j <= i; j++) {
    const bar = bars[j]
    for (const side of ['up', 'down'] as const) {
      const signal = active[side]
      if (!signal) continue
      const invalid = side === 'up' ? bar.low < signal.recent.value : bar.high > signal.recent.value
      const verified = side === 'up' ? bar.close > bars[j - 1].high : bar.close < bars[j - 1].low
      if (j === i && !invalid) latest = signal
      if (invalid || verified) delete active[side]
      if (j === i && verified && !invalid) fired = signal
    }
    for (const pivot of pivots.filter(({ confirmed }) => confirmed === j)) {
      const side = pivot.kind === 'low' ? 'up' : 'down'
      const prior = lastByKind[pivot.kind]
      delete active[side]
      lastByKind[pivot.kind] = pivot
      if (!prior || !isPivot(cvd, prior.index, cvdPivotBars, pivot.kind) ||
        !isPivot(cvd, pivot.index, cvdPivotBars, pivot.kind)) continue
      const diverges = side === 'up' ? pivot.value < prior.value && cvd[pivot.index] > cvd[prior.index] :
        pivot.value > prior.value && cvd[pivot.index] < cvd[prior.index]
      if (diverges) {
        active[side] = { recent: pivot, prior, side }
        if (j === i && !fired) latest = active[side]
      }
    }
  }
  const divergence = fired ?? latest
  const side = fired?.side
  const range = atr(bars)[i]!
  return evaluate(
    { CVD: cvd[i], 'Önceki fiyat pivotu': divergence?.prior.value ?? null, 'Son fiyat pivotu': divergence?.recent.value ?? null,
      'Önceki CVD pivotu': divergence ? cvd[divergence.prior.index] : null,
      'Son CVD pivotu': divergence ? cvd[divergence.recent.index] : null,
      'Pivot onayı': divergence ? bars[divergence.recent.confirmed].end : null, 'Önceki yüksek': bars[i - 1].high,
      'Önceki düşük': bars[i - 1].low, Kapanış: bars[i].close, ATR14: range },
    [check('İşlem yönünden hesaplanan onaylı CVD uyumsuzluğu', Boolean(divergence)),
      check('Pivot onayından sonra fiyat kırılımı teyidi', Boolean(fired))],
    side === 'up' ? 'CVD uyumsuzluğunu sonraki kapanış teyit etti. Geçmiş test giriş referansı sonraki mumun açılışıdır.'
      : side === 'down' ? 'Tepelerde CVD uyumsuzluğu ve fiyat kırılımı long çıkışını işaret ediyor.'
        : 'Onaylı CVD uyumsuzluğu ve ardından fiyat kırılımı aynı değerlendirmede teyit edilmedi.',
    side, fired ? {
      entryTiming: 'NEXT_OPEN',
      invalidation: fired.recent.value,
      stop: side === 'up' ? stopBeyond(fired.recent.value, cvdStopAtr * range, 'up') : undefined,
    } : undefined,
  )
}
