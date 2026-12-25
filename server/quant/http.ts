/**
 * V6 quant kütüphanesinin çalıştırılabilir ucu.
 *
 * Kırk quant modülü yazılıydı ama hiçbiri runtime'dan çağrılmıyordu. Bu uç o zinciri açar: gerçek
 * arşivden point-in-time girdi kurar ve `buildBistMarketSnapshot`'ı çalıştırır. Hiçbir metriği
 * kendisi hesaplamaz; yalnız kütüphaneyi besler ve çıktısını verir.
 *
 * Yalnız okuma yapar, hiçbir şeyi saklamaz ve hiçbir kararı etkilemez. Pahalı olabileceği için
 * (yüzlerce sembolün arşivi) istek üzerine çalışır, bir zamanlayıcıya bağlanmaz.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { buildBistMarketSnapshot } from '../backtest/v6-bqt001-bist-market.ts'
import { createHash } from 'node:crypto'
import { factors } from '../backtest/v6-fac001-factors.ts'
import { buildFactorSeriesFromArchive, buildMarketInputFromArchive } from './bist-market-input.ts'

export const quantMarketPath = '/api/quant/bist-market'

export interface QuantSources {
  db: () => DatabaseSync
  /** Evren ve endeks üyeliği. */
  catalog: () => Promise<{ members: string[]; all: string[]; bist30?: string[] }>
  /** Sembol → sektör; bilinmeyen sembol için undefined. */
  sectors: () => Readonly<Record<string, string | undefined>>
  /** İstenen gün sayısı kadar seans günü, eskiden yeniye. */
  sessionDays: (count: number) => string[]
}

const clamp = (value: string | null, fallback: number, min: number, max: number) => {
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : fallback
}

export async function serveQuantMarket(
  request: IncomingMessage, response: ServerResponse, sources: QuantSources, clock = Date.now,
): Promise<boolean> {
  if (request.url?.split('?')[0] !== quantMarketPath) return false
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD')
    response.writeHead(405).end()
    return true
  }
  const query = new URL(request.url, 'http://localhost').searchParams
  const horizon = clamp(query.get('horizon'), 5, 1, 252)
  const lookback = clamp(query.get('days'), 90, horizon + 1, 500)
  const universe = query.get('universe') === 'all' ? 'all' : 'bist100'

  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  try {
    const catalog = await sources.catalog()
    const members = universe === 'all' ? catalog.all : catalog.members
    const days = sources.sessionDays(lookback)
    const { input, coverage } = buildMarketInputFromArchive(sources.db(), {
      asOf: new Date(clock()), days, horizon, members,
      bist100: catalog.members, bist30: catalog.bist30 ?? [], sectors: sources.sectors(),
    })
    // Kutuphanenin kendi dogrulamalari burada calisir; gecersiz girdi sessizce gecmez.
    const snapshot = buildBistMarketSnapshot(input)
    const body = JSON.stringify({
      universe, horizon, lookbackDays: days.length,
      asOf: new Date(clock()).toISOString(), sourceHash: input.sourceHash,
      coverage, snapshot,
    })
    response.writeHead(200).end(request.method === 'HEAD' ? undefined : body)
  } catch (error) {
    // Kutuphanenin reddi gizlenmez: kismi ya da bozuk bir anlik goruntu dondurmektense neden
    // uretilemedigi soylenir.
    response.writeHead(422).end(JSON.stringify({
      error: error instanceof Error ? error.message : 'Piyasa anlık görüntüsü üretilemedi.',
    }))
  }
  return true
}

export const quantFactorsPath = '/api/quant/factors'

/**
 * FAC-001 faktörlerini gerçek arşivden hesaplar.
 *
 * Bilanço verisi **bilerek geçilmiyor**. FAC-001 ham kalem istiyor (özkaynak, aktif, borç, net kâr,
 * hasılat, pay sayısı); arşivdeki `memobot_bist_fundamental_runs` ise hesaplanmış **oranlar** tutuyor
 * (ROA, defter/fiyat) — farklı veri. Kayıtlı bir oranı ham kalem alanlarına doldurmak uydurma olurdu,
 * o yüzden yapılmıyor. Modül eksik temeli zaten `MISSING` olarak raporluyor ve yanıt bunu açıkça
 * söylüyor; sessizce boş görünmesin diye.
 */
export async function serveQuantFactors(
  request: IncomingMessage, response: ServerResponse, sources: QuantSources, clock = Date.now,
): Promise<boolean> {
  if (request.url?.split('?')[0] !== quantFactorsPath) return false
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD')
    response.writeHead(405).end()
    return true
  }
  const query = new URL(request.url, 'http://localhost').searchParams
  const lookback = clamp(query.get('days'), 90, 25, 500)
  const limit = clamp(query.get('limit'), 25, 1, 200)
  const asked = (query.get('symbols') ?? '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)

  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  try {
    const catalog = await sources.catalog()
    const symbols = (asked.length ? asked : catalog.members).slice(0, limit)
    const days = sources.sessionDays(lookback)
    const asOf = new Date(clock())
    const db = sources.db()
    const rows: unknown[] = []
    const failures: { symbol: string; reason: string }[] = []
    for (const symbol of symbols) {
      const { series, expectedSeq, coverage } = buildFactorSeriesFromArchive(db, { symbol, days, asOf, feed: 'borsapy' })
      if (!series.bars.length) { failures.push({ symbol, reason: 'NO_BARS_IN_ARCHIVE' }); continue }
      try {
        // financials gecilmiyor: gerekcesi yukarida.
        const out = factors({ series, asOf: asOf.getTime(), expectedSeq, sourceHash: createHash('sha256')
          .update(symbol + ':' + series.bars.map(b => b.seq + ':' + b.close).join(',')).digest('hex') })
        rows.push({ symbol, bars: series.bars.length, skipped: coverage.barsSkipped, factors: out })
      } catch (error) {
        failures.push({ symbol, reason: error instanceof Error ? error.message : 'FACTOR_ERROR' })
      }
    }
    const body = JSON.stringify({
      asOf: asOf.toISOString(), lookbackDays: days.length, requested: symbols.length,
      computed: rows.length, failures,
      fundamentalFactors: {
        status: 'MISSING',
        reason: 'Ham bilanço kalemleri (özkaynak, aktif, borç, net kâr, hasılat, pay) vintage olarak arşivlenmiyor. '
          + 'Mevcut temel kayıtları hesaplanmış oranlar tutuyor; onları ham kalem yerine koymak uydurma olurdu.',
        affected: ['qualityEquityAssets', 'valueBookPrice', 'profitabilityROA', 'growthRevenue'],
      },
      rows,
    })
    response.writeHead(200).end(request.method === 'HEAD' ? undefined : body)
  } catch (error) {
    response.writeHead(422).end(JSON.stringify({
      error: error instanceof Error ? error.message : 'Faktörler hesaplanamadı.',
    }))
  }
  return true
}
