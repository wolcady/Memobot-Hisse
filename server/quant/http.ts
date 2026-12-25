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
import { buildMarketInputFromArchive } from './bist-market-input.ts'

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
