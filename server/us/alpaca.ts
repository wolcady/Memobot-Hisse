import { createHash } from 'node:crypto'
import { usExchanges } from '../../shared/us-market.ts'
import type {
  UsAsset, UsDailyBar, UsExchange, UsOptionBrokerSnapshot, UsOptionChain, UsOptionFeed, UsPaperOrder, UsPaperPortfolio, UsPaperStatus, UsPriceHistory, UsStockFeed,
} from '../../shared/us-market.ts'
import type { ConnectionEnvironment } from '../connections/store.ts'
import type { UsPriceAdjustment } from './price-archive.ts'
import { collectOptionChain, optionIdentity } from './option-chain.ts'
import { optionPaperPayload,parseOptionPaperFill,type OptionPaperPlan } from './option-paper.ts'
import { parseOptionGreeks } from './option-greeks.ts'
import { parseOptionIv } from './option-volatility.ts'
import { nonnegativeInteger,parseContractMetadata,parsePreviousOptionVolume,type ContractMetadata,type OptionVolume } from './option-liquidity.ts'

const paperOrigin = 'https://paper-api.alpaca.markets'
const dataOrigin = 'https://data.alpaca.markets'
const listedExchanges = new Set<string>(usExchanges)
export const usSymbol = /^[A-Z][A-Z0-9./-]{0,19}$/
const newYorkDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })
const dayMs = 86_400_000

export interface AlpacaBar { t: string; o: number; h: number; l: number; c: number; v: number }
export interface UsSession { date: string; core_start: string; core_end: string }
interface OptionSnapshot {
  impliedVolatility?: number
  latestQuote?: { bp?: number; ap?: number; bs?: number; as?: number; t?: string }
  greeks?: { delta?: number; gamma?:number; theta?:number; vega?:number; rho?:number }
}

function stockQuote(value?: { bp?: number; ap?: number; t?: string }) {
  const { bp, ap, t } = value ?? {}
  return typeof bp === 'number' && typeof ap === 'number' && Number.isFinite(bp) && Number.isFinite(ap) &&
    bp > 0 && ap >= bp && typeof t === 'string' && Number.isFinite(Date.parse(t)) ? { bid: bp, ask: ap, at: t } : null
}

function optionContract(symbol: string, snapshot: OptionSnapshot, now: number): UsOptionChain['contracts'][number] | null {
  const identity=optionIdentity(symbol)
  if(!identity)return null
  const {strike,expiration,side}=identity
  const quote = snapshot?.latestQuote
  const at = typeof quote?.t === 'string' ? Date.parse(quote.t) : NaN
  const bid = quote?.bp
  const ask = quote?.ap
  const quoted = Number.isFinite(at) && at <= now && typeof bid === 'number' && typeof ask === 'number' &&
    Number.isFinite(bid) && Number.isFinite(ask) && bid >= 0 && ask > 0 && ask >= bid
  const greeks=parseOptionGreeks(snapshot?.greeks,now)
  const delta = greeks.delta
  return {
    symbol, side, expiration, strike, bidSize:quoted?nonnegativeInteger(quote?.bs):null,askSize:quoted?nonnegativeInteger(quote?.as):null, bid: quoted ? bid : null,
    ask: quoted ? ask : null, quoteAt: quoted ? new Date(at).toISOString() : null,
    delta: typeof delta === 'number' && Number.isFinite(delta) && Math.abs(delta) <= 1 ? delta : null, greeks, impliedVolatility:parseOptionIv(snapshot?.impliedVolatility),
  }
}

export function validStockBar(row: AlpacaBar) {
  return [row.o, row.h, row.l, row.c, row.v].every(Number.isFinite) && row.v >= 0 && row.l > 0 &&
    row.l <= Math.min(row.o, row.c) && row.h >= Math.max(row.o, row.c)
}

export function closedDailyBars(input: readonly AlpacaBar[], sessions: readonly UsSession[], cutoff: number) {
  const expected = new Set(sessions.filter(session => Date.parse(session.core_end) <= cutoff).map(session => session.date))
  const found = new Map<string, UsDailyBar>()
  const rejected = new Set<string>()
  for (const row of input) {
    if (!row || typeof row.t !== 'string') continue
    const at = Date.parse(row.t)
    if (!Number.isFinite(at)) continue
    const date = newYorkDate.format(at)
    if (!expected.has(date) || rejected.has(date)) continue
    if (!validStockBar(row) || found.has(date)) {
      rejected.add(date)
      found.delete(date)
      continue
    }
    found.set(date, { at: new Date(at).toISOString(), open: row.o, high: row.h, low: row.l, close: row.c, volume: row.v })
  }
  return {
    bars: [...found.values()].sort((left, right) => left.at.localeCompare(right.at)),
    missingSessions: expected.size - found.size,
  }
}

export function alpacaPaperCredentials(env: ConnectionEnvironment) {
  const key = env.ALPACA_PAPER_KEY_ID
  const secret = env.ALPACA_PAPER_SECRET_KEY
  return key && secret ? { key, secret } : undefined
}

export class AlpacaRequestError extends Error {
  readonly status: number | undefined
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
}

export interface AlpacaOrderLeg {
  id: string
  symbol: string
  side: string
  type: string
  status: string
  filledQty: number
  filledAvg: number | null
}

export interface AlpacaOrder extends AlpacaOrderLeg {
  clientId: string
  orderClass: string
  legs: AlpacaOrderLeg[]
}

const orderUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function providerMessage(status: number) {
  if (status === 401 || status === 403) return 'Alpaca erişimi reddetti. PAPER anahtarlarını ve veri yetkisini kontrol et.'
  if (status === 429) return 'Alpaca istek sınırına ulaşıldı. Bir süre sonra yeniden dene.'
  return 'Alpaca isteği tamamlanamadı.'
}

type Credentials = NonNullable<ReturnType<typeof alpacaPaperCredentials>>
export function alpacaPaperClient(access: Credentials, request: typeof fetch = fetch) {
  async function exchange<T>(origin: string, path: string, query?: URLSearchParams,
    method: 'GET' | 'POST' | 'DELETE' = 'GET', body?: object): Promise<T> {
    const url = new URL(path, origin)
    if (query) url.search = query.toString()
    try {
      const response = await request(url, {
        method, body: body ? JSON.stringify(body) : undefined,
        headers: { 'APCA-API-KEY-ID': access.key, 'APCA-API-SECRET-KEY': access.secret, Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}) },
        redirect: 'error',
        signal: AbortSignal.timeout(12_000),
      })
      if (!response.ok) throw new AlpacaRequestError(providerMessage(response.status), response.status)
      if (response.status === 204) return undefined as T
      return await response.json() as T
    } catch (error) {
      if (error instanceof AlpacaRequestError) throw error
      throw new AlpacaRequestError('Alpaca yanıtı alınamadı. Bağlantıyı kontrol edip yeniden dene.')
    }
  }
  const get = <T>(origin: string, path: string, query?: URLSearchParams) => exchange<T>(origin, path, query)

  function cash(value: unknown) {
    if ((typeof value !== 'string' && typeof value !== 'number') || value === '') return null
    const amount = Number(value)
    return Number.isFinite(amount) ? amount : null
  }

  function parseLeg(value: unknown): AlpacaOrderLeg {
    const row = value as Record<string, unknown> | null
    const quantity = cash(row?.filled_qty)
    if (!row || typeof row.id !== 'string' || !orderUuid.test(row.id) || typeof row.symbol !== 'string' ||
      !usSymbol.test(row.symbol) || (row.side !== 'buy' && row.side !== 'sell') || typeof row.status !== 'string' ||
      typeof row.type !== 'string' || quantity === null || quantity < 0) {
      throw new AlpacaRequestError('Alpaca hisse emri yanıtında gerekli alanlar eksik.')
    }
    const price = cash(row.filled_avg_price)
    return { id: row.id, symbol: row.symbol, side: row.side, status: row.status, type: row.type,
      filledQty: quantity, filledAvg: price !== null && price > 0 ? price : null }
  }

  function parseOrder(value: unknown): AlpacaOrder {
    const parent = parseLeg(value)
    const row = value as Record<string, unknown>
    if (row.asset_class !== 'us_equity' || typeof row.client_order_id !== 'string' || typeof row.order_class !== 'string') {
      throw new AlpacaRequestError('Alpaca emir kimliği veya varlık sınıfı doğrulanamadı.')
    }
    const legs = Array.isArray(row.legs) ? row.legs.map(parseLeg) : []
    return { ...parent, clientId: row.client_order_id, orderClass: row.order_class, legs }
  }

  async function calendar(exchange: UsExchange, start: string, end: string) {
    const response = await get<{ calendar: UsSession[] }>(paperOrigin, '/v3/calendar/' + exchange,
      new URLSearchParams({ start, end, timezone: 'UTC' }))
    if (!Array.isArray(response?.calendar)) throw new AlpacaRequestError('İşlem takvimi doğrulanamadı.')
    const dates = new Set<string>()
    for (const session of response.calendar) {
      const open = Date.parse(session?.core_start)
      const close = Date.parse(session?.core_end)
      if (!session || typeof session.date !== 'string' || session.date < start || session.date > end ||
        !Number.isFinite(open) || !Number.isFinite(close) || close <= open ||
        newYorkDate.format(open) !== session.date || newYorkDate.format(close) !== session.date || dates.has(session.date)) {
        throw new AlpacaRequestError('İşlem takvimi doğrulanamadı.')
      }
      dates.add(session.date)
    }
    return [...response.calendar].sort((left, right) => left.date.localeCompare(right.date))
  }

  async function optionContracts(underlying:string,scope:{from:string;through:string;side?:'CALL'|'PUT';low?:number;high?:number},feed:UsOptionFeed) {
    return collectOptionChain(underlying,scope,feed,
      query=>get<{snapshots?:unknown;next_page_token?:unknown}>(dataOrigin,'/v1beta1/options/snapshots/'+encodeURIComponent(underlying),query),
      (symbol,snapshot,now)=>optionContract(symbol,snapshot as OptionSnapshot,now))
  }

  async function account(): Promise<UsPaperStatus> {
      const [account, clock] = await Promise.all([
        get<{ id?: string; status?: unknown; trading_blocked?: boolean; account_blocked?: boolean; cash?: unknown; buying_power?: unknown;
          equity?: unknown; last_equity?: unknown }>(paperOrigin, '/v2/account'),
        get<{ is_open?: boolean; timestamp?: string; next_open?: string; next_close?: string }>(paperOrigin, '/v2/clock'),
      ])
      if (typeof account?.status !== 'string' || typeof clock?.is_open !== 'boolean' ||
        !clock.timestamp || !clock.next_open || !clock.next_close ||
        ![clock.timestamp, clock.next_open, clock.next_close].every(value => Number.isFinite(Date.parse(value)))) {
        throw new AlpacaRequestError('Alpaca hesap veya seans yanıtı eksik.')
      }
      return {
        accountRef: typeof account.id === 'string' && orderUuid.test(account.id) ? createHash('sha256').update(account.id).digest('hex') : undefined,
        accountStatus: account.status, blocked: account.status !== 'ACTIVE' || account.trading_blocked === true || account.account_blocked === true,
        cashUsd: cash(account.cash), buyingPowerUsd: cash(account.buying_power),
        equityUsd: cash(account.equity), priorEquityUsd: cash(account.last_equity),
        session: { open: clock.is_open, at: clock.timestamp, nextOpen: clock.next_open, nextClose: clock.next_close },
      }
  }

  return {
    account,
    calendar,
    async submitOptionPaperLimit(plan:OptionPaperPlan){
      return parseOptionPaperFill(await exchange<unknown>(paperOrigin,'/v2/orders',undefined,'POST',optionPaperPayload(plan)),plan.id)
    },
    async optionPaperOrder(id:string){
      if(!/^mbo-[0-9a-f]{40}$/.test(id))throw new AlpacaRequestError('Opsiyon PAPER emir kimliği geçersiz.')
      try{return parseOptionPaperFill(await get<unknown>(paperOrigin,'/v2/orders:by_client_order_id',new URLSearchParams({client_order_id:id})),id)}
      catch(error){if(error instanceof AlpacaRequestError&&error.status===404)return null;throw error}
    },
    async cancelOptionPaperOrder(id:string){
      if(!orderUuid.test(id))throw new AlpacaRequestError('Opsiyon PAPER broker kimliği geçersiz.')
      await exchange<void>(paperOrigin,'/v2/orders/'+id,undefined,'DELETE')
    },
    async submitPaperBracket(order: Pick<UsPaperOrder, 'id' | 'symbol' | 'plan'>) {
      const { id, symbol, plan } = order
      if (!/^mbp-[0-9a-f]{40}$/.test(id) || !usSymbol.test(symbol) || !Number.isSafeInteger(plan.qty) || plan.qty <= 0 ||
        ![plan.limit, plan.stop, plan.target].every(Number.isFinite) || !(plan.stop > 0 && plan.stop < plan.limit && plan.limit < plan.target)) {
        throw new AlpacaRequestError('PAPER alış emri alanları geçersiz.')
      }
      const price = (value: number) => value.toFixed(value >= 1 ? 2 : 4)
      const result = await exchange<unknown>(paperOrigin, '/v2/orders', undefined, 'POST', {
        client_order_id: id, symbol, qty: String(plan.qty), side: 'buy', type: 'limit', limit_price: price(plan.limit),
        order_class: 'bracket', time_in_force: 'gtc', extended_hours: false,
        take_profit: { limit_price: price(plan.target) }, stop_loss: { stop_price: price(plan.stop) },
      })
      return parseOrder(result)
    },
    async paperOrder(clientId: string) {
      let order: AlpacaOrder
      try {
        order = parseOrder(await get<unknown>(paperOrigin, '/v2/orders:by_client_order_id',
          new URLSearchParams({ client_order_id: clientId })))
      } catch (error) {
        if (error instanceof AlpacaRequestError && error.status === 404) return null
        throw error
      }
      if (order.clientId !== clientId) throw new AlpacaRequestError('Aranan PAPER emir kimliği eşleşmedi.')
      const full = parseOrder(await get<unknown>(paperOrigin, '/v2/orders/' + order.id, new URLSearchParams({ nested: 'true' })))
      if (full.id !== order.id || full.clientId !== clientId) throw new AlpacaRequestError('PAPER emir detayı doğrulanamadı.')
      return full
    },
    async submitPaperProtection(id: string, symbol: string, qty: number, stop: number, target: number) {
      if (!/^mbp-[0-9a-f]{40}$/.test(id) || !usSymbol.test(symbol) || !Number.isSafeInteger(qty) ||
        qty <= 0 || !Number.isFinite(stop) || !Number.isFinite(target) || !(stop > 0 && stop < target)) {
        throw new AlpacaRequestError('PAPER koruma emri alanları geçersiz.')
      }
      const price = (value: number) => value.toFixed(value >= 1 ? 2 : 4)
      const result = await exchange<unknown>(paperOrigin, '/v2/orders', undefined, 'POST', {
        client_order_id: id, symbol, qty: String(qty), side: 'sell', type: 'limit', order_class: 'oco',
        time_in_force: 'gtc', extended_hours: false,
        take_profit: { limit_price: price(target) }, stop_loss: { stop_price: price(stop) },
      })
      return parseOrder(result)
    },
    async cancelPaperEntry(brokerId: string) {
      if (!orderUuid.test(brokerId)) throw new AlpacaRequestError('Alpaca emir kimliği geçersiz.')
      await exchange<void>(paperOrigin, '/v2/orders/' + brokerId, undefined, 'DELETE')
    },
    async portfolio(): Promise<UsPaperPortfolio> {
      const [status, positions, orders] = await Promise.all([
        account(),
        get<unknown>(paperOrigin, '/v2/positions'),
        get<unknown>(paperOrigin, '/v2/orders', new URLSearchParams({ status: 'open', limit: '500' })),
      ])
      if (!Array.isArray(positions) || !Array.isArray(orders)) {
        throw new AlpacaRequestError('Alpaca açık emir veya pozisyon listesi doğrulanamadı.')
      }
      const equityPositions = positions.filter(row => row?.asset_class === 'us_equity')
      const equityOrders = orders.filter(row => row?.asset_class === 'us_equity')
      if (equityPositions.some(row => typeof row.symbol !== 'string' || typeof row.side !== 'string') ||
        equityOrders.some(row => typeof row.id !== 'string' || typeof row.symbol !== 'string' ||
          typeof row.side !== 'string' || typeof row.status !== 'string')) {
        throw new AlpacaRequestError('Alpaca açık emir veya pozisyon alanları eksik.')
      }
      return {
        account: status,
        positions: equityPositions.map(row => ({
          symbol: row.symbol, side: row.side, quantity: cash(row.qty), marketValueUsd: cash(row.market_value),
          unrealizedUsd: cash(row.unrealized_pl),
        })),
        orders: equityOrders.map(row => ({
          id: row.id, symbol: row.symbol, side: row.side, status: row.status, quantity: cash(row.qty), filledQuantity: cash(row.filled_qty),
        })),
        orderLimitReached: orders.length === 500,
        hasOtherAssets: equityPositions.length !== positions.length || equityOrders.length !== orders.length,
      }
    },
    /**
     * Opsiyon pozisyon ve açık emirleri. `portfolio()` bilerek yalnız `us_equity` süzer ve bu yüzden
     * opsiyon tarafını hiç göstermez; V6 risk guard'ı ise ABD havuzları için gerçek bir broker
     * anlık görüntüsü ister, yoksa mutabakat yapılamadığı için havuzu NO_NEW_RISK'te tutar.
     *
     * Aynı uçtan ikinci bir okumadır; `portfolio()` değiştirilmedi, böylece mevcut hisse yolu ve
     * onun `hasOtherAssets` bayrağı aynen kalır. Eksik veya bozuk alan sessizce atlanmaz: anlık
     * görüntünün tamamı reddedilir, çünkü yarısı okunabilen bir pozisyon listesi mutabakat için
     * okunabilir sayılamaz.
     */
    async optionPositions(): Promise<UsOptionBrokerSnapshot> {
      const [positions, orders] = await Promise.all([
        get<unknown>(paperOrigin, '/v2/positions'),
        get<unknown>(paperOrigin, '/v2/orders', new URLSearchParams({ status: 'open', limit: '500' })),
      ])
      if (!Array.isArray(positions) || !Array.isArray(orders)) {
        throw new AlpacaRequestError('Alpaca opsiyon pozisyon veya emir listesi doğrulanamadı.')
      }
      const optionPositions = positions.filter(row => row?.asset_class === 'us_option')
      const optionOrders = orders.filter(row => row?.asset_class === 'us_option')
      if (optionPositions.some(row => typeof row.symbol !== 'string' || typeof row.side !== 'string' || cash(row.qty) === null) ||
        optionOrders.some(row => typeof row.id !== 'string' || typeof row.symbol !== 'string' ||
          typeof row.side !== 'string' || typeof row.status !== 'string' || cash(row.qty) === null)) {
        throw new AlpacaRequestError('Alpaca opsiyon pozisyon veya emir alanları eksik.')
      }
      return {
        observedAt: new Date().toISOString(),
        positions: optionPositions.map(row => ({
          symbol: row.symbol, side: row.side, quantity: cash(row.qty), marketValueUsd: cash(row.market_value),
        })),
        orders: optionOrders.map(row => ({
          id: row.id, symbol: row.symbol, side: row.side, status: row.status, quantity: cash(row.qty),
        })),
        orderLimitReached: orders.length === 500,
      }
    },
    async quote(symbol: string, feed: UsStockFeed) {
      const result = await get<{ quote?: { bp?: number; ap?: number; t?: string } }>(dataOrigin,
        '/v2/stocks/' + encodeURIComponent(symbol) + '/quotes/latest', new URLSearchParams({ feed }))
      const quote = stockQuote(result?.quote)
      if (!quote) {
        throw new AlpacaRequestError('Güncel hisse kotasyonu doğrulanamadı.')
      }
      return quote
    },
    async quotes(symbols: readonly string[], feed: UsStockFeed) {
      if (!symbols.length || symbols.length > 100) throw new AlpacaRequestError('Hisse kotasyon paketi geçersiz.')
      const data = await get<{ quotes?: Record<string, { bp?: number; ap?: number; t?: string }> }>(dataOrigin, '/v2/stocks/quotes/latest',
        new URLSearchParams({ symbols: symbols.join(','), feed }))
      if (!data?.quotes || typeof data.quotes !== 'object' || Array.isArray(data.quotes)) throw new AlpacaRequestError('Hisse kotasyon paketi doğrulanamadı.')
      return new Map(symbols.flatMap(symbol => {
        const quote = stockQuote(data.quotes?.[symbol])
        return quote ? [[symbol, quote] as const] : []
      }))
    },
    async optionNews(symbol:string,now=Date.now()) {
      const query=new URLSearchParams({symbols:symbol,start:new Date(now-86400000).toISOString(),end:new Date(now).toISOString(),limit:'50',sort:'DESC',include_content:'false'})
      const articles:unknown[]=[]
      const tokens=new Set<string>()
      for(let page=0;page<3;page++){
        const data=await get<{news?:unknown[];next_page_token?:string|null}>(dataOrigin,'/v1beta1/news',query)
        if(!Array.isArray(data?.news))throw new AlpacaRequestError('Alpaca haber yanıtı doğrulanamadı.')
        articles.push(...data.news)
        const token=data.next_page_token
        if(!token)return {articles,complete:true}
        if(typeof token!=='string'||tokens.has(token))break
        tokens.add(token);query.set('page_token',token)
      }
      return {articles,complete:false}
    },
    async optionUniverseAssets(): Promise<unknown> {
      // No exchange filter: the separate ETF allowlist may include ARCA listings.
      return get<unknown>(paperOrigin, '/v2/assets', new URLSearchParams({status:'active',asset_class:'us_equity'}))
    },
    async assets(): Promise<UsAsset[]> {
      const query = new URLSearchParams({ status: 'active', asset_class: 'us_equity', exchange: usExchanges.join(',') })
      const rows = await get<unknown>(paperOrigin, '/v2/assets', query)
      if (!Array.isArray(rows)) throw new AlpacaRequestError('Alpaca varlık listesi alınamadı.')
      const assets = new Map<string, UsAsset>()
      for (const row of rows) {
        if (row?.status !== 'active' || row.class !== 'us_equity' || !listedExchanges.has(row.exchange) ||
          typeof row.symbol !== 'string' || !usSymbol.test(row.symbol) || typeof row.name !== 'string') continue
        const asset = { symbol: row.symbol, name: row.name, exchange: row.exchange as UsExchange, paperTradable: row.tradable === true }
        const existing = assets.get(asset.symbol)
        if (existing && existing.exchange !== asset.exchange) {
          throw new AlpacaRequestError('Varlık listesinde bir sembol birden fazla kotasyona bağlı.')
        }
        assets.set(asset.symbol, asset)
      }
      if (!assets.size) throw new AlpacaRequestError('NYSE ve Nasdaq için etkin varlık bulunamadı.')
      return [...assets.values()].sort((left, right) => left.symbol.localeCompare(right.symbol))
    },
    async history(symbol: string, exchange: UsExchange, feed: UsStockFeed, now = Date.now()): Promise<UsPriceHistory> {
      const end = newYorkDate.format(now)
      const start = newYorkDate.format(now - 364 * dayMs)
      const sessions = await calendar(exchange, start, end)
      const query = new URLSearchParams({ symbols: symbol, timeframe: '1Day', start, limit: '500', adjustment: 'split', feed })
      const input: AlpacaBar[] = []
      const tokens = new Set<string>()
      for (;;) {
        const page = await get<{ bars?: Record<string, AlpacaBar[]>; next_page_token?: string }>(dataOrigin, '/v2/stocks/bars', query)
        const rows = page?.bars?.[symbol]
        if (Array.isArray(rows)) input.push(...rows)
        const token = page?.next_page_token
        if (!token) break
        if (tokens.has(token) || tokens.size >= 4) throw new AlpacaRequestError('Fiyat arşivi sayfaları tamamlanamadı.')
        tokens.add(token)
        query.set('page_token', token)
      }
      // The most recent session may be absent while the daily bar is being finalized.
      const { bars, missingSessions } = closedDailyBars(input, sessions, now - 15 * 60_000)
      if (!bars.length) throw new AlpacaRequestError('Bu fiyat akışında tamamlanmış günlük mum bulunamadı.')
      const complete = missingSessions === 0 && bars.length >= 245
      return {
        symbol, feed, observedAt: new Date(now).toISOString(), bars, missingSessions,
        high52: complete ? Math.max(...bars.map(bar => bar.high)) : null,
        low52: complete ? Math.min(...bars.map(bar => bar.low)) : null,
      }
    },
    async dailyBatch(symbols: readonly string[], feed: UsStockFeed, start: string, end: string, adjustment: UsPriceAdjustment = 'split') {
      // Varsayilan 'split' mevcut canli tarama/siralama cagrilarinin davranisini degistirmez
      // (onlar her zaman split-adjusted istiyordu, parametre yoktu). Yalnizca ABD gecmis arsivi
      // (price-backfill.ts) kendi esasini acikca geciriyor -- bu dizi olmadan 'raw'/'dividend'/'all'
      // istegi sessizce split-adjusted veri getirip arsivde yanlis etiketle kaydedilirdi.
      if (!symbols.length || symbols.length > 32) throw new AlpacaRequestError('Günlük fiyat paketi geçersiz.')
      const query = new URLSearchParams({ symbols: symbols.join(','), timeframe: '1Day', start, end,
        limit: '10000', adjustment, feed })
      const result = new Map(symbols.map(symbol => [symbol, [] as AlpacaBar[]]))
      const tokens = new Set<string>()
      for (;;) {
        const page = await get<{ bars?: Record<string, AlpacaBar[]>; next_page_token?: string }>(dataOrigin, '/v2/stocks/bars', query)
        if (!page || !page.bars || typeof page.bars !== 'object' || Array.isArray(page.bars)) {
          throw new AlpacaRequestError('Günlük fiyat paketi doğrulanamadı.')
        }
        for (const [symbol, rows] of Object.entries(page.bars)) {
          if (Array.isArray(rows)) result.get(symbol)?.push(...rows)
        }
        const token = page.next_page_token
        if (!token) return result
        if (tokens.has(token) || tokens.size >= 6) throw new AlpacaRequestError('Günlük fiyat paketi sayfalaması tamamlanamadı.')
        tokens.add(token)
        query.set('page_token', token)
      }
    },
    async intraday(symbols: readonly string[], feed: UsStockFeed, start: string, end: string) {
      const query = new URLSearchParams({ symbols: symbols.join(','), timeframe: '15Min', start, end,
        limit: '10000', adjustment: 'split', feed })
      const bySymbol = new Map(symbols.map(symbol => [symbol, [] as AlpacaBar[]]))
      const tokens = new Set<string>()
      for (;;) {
        const page = await get<{ bars?: Record<string, AlpacaBar[]>; next_page_token?: string }>(dataOrigin, '/v2/stocks/bars', query)
        if (!page || typeof page !== 'object') throw new AlpacaRequestError('15 dakikalık fiyat yanıtı doğrulanamadı.')
        for (const [symbol, values] of Object.entries(page.bars ?? {})) {
          if (Array.isArray(values)) bySymbol.get(symbol)?.push(...values)
        }
        const token = page.next_page_token
        if (!token) return bySymbol
        if (tokens.has(token) || tokens.size >= 6) throw new AlpacaRequestError('15 dakikalık fiyat arşivi sayfaları tamamlanamadı.')
        tokens.add(token)
        query.set('page_token', token)
      }
    },
    async options(underlying: string, expiration: string, feed: UsOptionFeed): Promise<UsOptionChain> {
      const result = await optionContracts(underlying,{from:expiration,through:expiration},feed)
      return {
        underlying, feed, observedAt: new Date().toISOString(), expiration,
        truncated: result.truncated, contracts: result.contracts, fetchEvidence:result.fetchEvidence,
      }
    },
    optionWindow(underlying: string, side: 'CALL' | 'PUT', feed: UsOptionFeed, low: number, high: number, from: string, through: string) {
      return optionContracts(underlying,{from,through,side,low,high},feed)
    },
    async optionMetadata(underlying:string,side:'CALL'|'PUT',from:string,through:string,low:number,high:number){
      const query=new URLSearchParams({underlying_symbols:underlying,root_symbol:underlying,type:side.toLowerCase(),status:'active',show_deliverables:'true',
       expiration_date_gte:from,expiration_date_lte:through,strike_price_gte:String(low),strike_price_lte:String(high),limit:'10000'})
      const rows=new Map<string,ContractMetadata>(),tokens=new Set<string>()
      for(let i=0;i<3;i++){
        const page=await get<{option_contracts?:unknown[];next_page_token?:string|null}>(paperOrigin,'/v2/options/contracts',query)
        if(!Array.isArray(page?.option_contracts))throw new AlpacaRequestError('Sözleşme bilgisi doğrulanamadı.')
        for(const value of page.option_contracts){
          const item=parseContractMetadata(value,Date.now())
          if(!item||rows.has(item.symbol))throw new AlpacaRequestError('Sözleşme katalog kimliği çelişkili.')
          rows.set(item.symbol,item)
        }
        if(!page.next_page_token)return rows
        if(typeof page.next_page_token!=='string'||tokens.has(page.next_page_token))break
        tokens.add(page.next_page_token);query.set('page_token',page.next_page_token)
      }
      throw new AlpacaRequestError('Sözleşme kataloğu tamamlanamadı.')
    },
    async optionPreviousVolume(symbols:readonly string[],day:string){
      if(!symbols.length||symbols.length>100)throw new AlpacaRequestError('Opsiyon hacim paketi geçersiz.')
      const query=new URLSearchParams({symbols:symbols.join(','),timeframe:'1Day',start:day,end:new Date(Date.parse(day)+86400000).toISOString().slice(0,10),limit:'1000'})
      const bars=new Map<string,unknown[]>(),tokens=new Set<string>()
      for(let i=0;i<3;i++){
        const page=await get<{bars?:Record<string,unknown[]>;next_page_token?:string|null}>(dataOrigin,'/v1beta1/options/bars',query)
        if(!page?.bars||typeof page.bars!=='object'||Array.isArray(page.bars))throw new AlpacaRequestError('Opsiyon hacim verisi doğrulanamadı.')
        for(const symbol of symbols){const items=page.bars[symbol];if(Array.isArray(items))bars.set(symbol,[...(bars.get(symbol)??[]),...items])}
        if(!page.next_page_token){
          const result=new Map<string,OptionVolume>()
          for(const symbol of symbols){const item=parsePreviousOptionVolume(bars.get(symbol),day,Date.now());if(item)result.set(symbol,item)}
          return result
        }
        if(typeof page.next_page_token!=='string'||tokens.has(page.next_page_token))break
        tokens.add(page.next_page_token);query.set('page_token',page.next_page_token)
      }
      throw new AlpacaRequestError('Opsiyon hacim sayfaları tamamlanamadı.')
    },
    async optionSnapshots(symbols:readonly string[],feed:UsOptionFeed){
      if(!symbols.length||symbols.length>100)throw new AlpacaRequestError('Opsiyon snapshot paketi geçersiz.')
      const query=new URLSearchParams({symbols:[...new Set(symbols)].join(','),feed,limit:'100'})
      const result=new Map<string,UsOptionChain['contracts'][number]>(),tokens=new Set<string>()
      for(let i=0;i<3;i++){
        const page=await get<{snapshots?:Record<string,OptionSnapshot>;next_page_token?:string|null}>(dataOrigin,'/v1beta1/options/snapshots',query)
        if(!page?.snapshots||typeof page.snapshots!=='object'||Array.isArray(page.snapshots))throw new AlpacaRequestError('Opsiyon snapshot verisi doğrulanamadı.')
        const now=Date.now()
        for(const [symbol,snapshot] of Object.entries(page.snapshots)){
          if(!symbols.includes(symbol)||result.has(symbol)||!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))throw new AlpacaRequestError('Opsiyon snapshot kimliği çelişkili.')
          const item=optionContract(symbol,snapshot,now)
          if(item)result.set(symbol,item)
        }
        if(!page.next_page_token)return result
        if(typeof page.next_page_token!=='string'||tokens.has(page.next_page_token))break
        tokens.add(page.next_page_token);query.set('page_token',page.next_page_token)
      }
      throw new AlpacaRequestError('Opsiyon snapshot sayfaları tamamlanamadı.')
    },
    async optionQuotes(symbols: readonly string[], feed: UsOptionFeed) {
      if (symbols.length === 0 || symbols.length > 100) throw new AlpacaRequestError('Opsiyon kotasyon paketi geçersiz.')
      const data = await get<{ quotes?: Record<string, OptionSnapshot['latestQuote']> }>(dataOrigin, '/v1beta1/options/quotes/latest',
        new URLSearchParams({ symbols: symbols.join(','), feed }))
      if (!data?.quotes || typeof data.quotes !== 'object' || Array.isArray(data.quotes)) {
        throw new AlpacaRequestError('Opsiyon kotasyonları doğrulanamadı.')
      }
      const now = Date.now()
      return new Map(symbols.flatMap(symbol => {
        const quote = optionContract(symbol, { latestQuote: data.quotes?.[symbol] }, now)
        return quote && quote.bid !== null && quote.ask !== null && quote.quoteAt
          ? [[symbol, { at: quote.quoteAt, bid: quote.bid, ask: quote.ask }] as const] : []
      }))
    },
  }
}
