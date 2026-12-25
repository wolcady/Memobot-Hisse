import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { UsPaperOrder, UsPaperPortfolio, UsPaperPreflight, UsStockFeed } from '../../shared/us-market.ts'
import type { alpacaPaperClient, AlpacaOrder, AlpacaOrderLeg } from './alpaca.ts'
import { AlpacaRequestError } from './alpaca.ts'

const entryLifetimeMs = 120_000
const terminal = new Set(['canceled', 'expired', 'rejected'])
const working = new Set(['new', 'accepted', 'partially_filled', 'pending_new', 'accepted_for_bidding', 'stopped', 'held'])
const closed = new Set<UsPaperOrder['state']>(['CLOSED', 'VOID'])
export const paperOrderSchema = [
  'CREATE TABLE IF NOT EXISTS us_paper_orders (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, active INTEGER NOT NULL CHECK (active IN (0, 1)), value TEXT NOT NULL)',
  'CREATE UNIQUE INDEX IF NOT EXISTS us_paper_single_active ON us_paper_orders(active) WHERE active = 1',
  'CREATE TABLE IF NOT EXISTS us_paper_lease (id INTEGER PRIMARY KEY CHECK (id = 1), owner TEXT NOT NULL, expires_at INTEGER NOT NULL)',
].join('; ')

export interface PaperRecord extends UsPaperOrder {
  accountRef: string
  feed: UsStockFeed
  protectionId?: string
  cancelRequestedAt?: string
  missingSince?: string
}

type Provider = ReturnType<typeof alpacaPaperClient>

function clientId(parts: string[]) {
  return 'mbp-' + createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 40)
}

function safeLegs(entry: AlpacaOrder, protection?: AlpacaOrder): AlpacaOrderLeg[] {
  const legs = [...entry.legs, ...(protection ? [protection, ...protection.legs] : [])]
  const unique = new Map(legs.filter(leg => leg.symbol === entry.symbol && leg.side === 'sell').map(leg => [leg.id, leg]))
  return [...unique.values()]
}

function evolve(record: PaperRecord, entry: AlpacaOrder, portfolio: UsPaperPortfolio, now: string, protection?: AlpacaOrder): PaperRecord {
  const updated: PaperRecord = { ...record, updatedAt: now }
  if (entry.clientId !== record.id || entry.symbol !== record.symbol || entry.side !== 'buy' || entry.orderClass !== 'bracket' ||
    entry.filledQty > record.plan.qty || entry.filledQty < record.filledQty ||
    (entry.filledQty > 0 && entry.filledAvg === null) ||
    (protection && (protection.clientId !== record.protectionId || protection.symbol !== record.symbol ||
      protection.side !== 'sell' || protection.orderClass !== 'oco'))) {
    return { ...updated, state: 'ATTENTION', detail: 'Alpaca emir kimliği veya dolumu yerel planla eşleşmiyor.' }
  }
  const legs = safeLegs(entry, protection)
  const exitQty = legs.reduce((total, leg) => total + leg.filledQty, 0)
  if (exitQty < record.exitQty) return { ...updated, state: 'ATTENTION', detail: 'Alpaca çıkış dolumu önceki doğrulanmış kayıttan düşük.' }
  const exitAvg = exitQty > 0 && legs.every(leg => leg.filledQty === 0 || leg.filledAvg !== null)
    ? legs.reduce((total, leg) => total + leg.filledQty * (leg.filledAvg ?? 0), 0) / exitQty : null
  const filled = {
    ...updated, filledQty: entry.filledQty, entryAvg: entry.filledAvg, exitQty, exitAvg, brokerStatus: entry.status,
    realizedGrossUsd: exitQty <= entry.filledQty && exitAvg !== null && entry.filledAvg !== null ? (exitAvg - entry.filledAvg) * exitQty : null,
    fillObservedAt: entry.filledQty > record.filledQty ? now : record.fillObservedAt,
    exitObservedAt: exitQty > record.exitQty ? now : record.exitObservedAt,
  }
  if (exitQty > entry.filledQty) return { ...filled, state: 'ATTENTION', detail: 'Çıkış dolumları giriş adedini aştı.' }
  const position = portfolio.positions.find(row => row.symbol === record.symbol)
  if (entry.filledQty > 0 && exitQty === entry.filledQty && !position && exitAvg !== null && entry.filledAvg !== null) return { ...filled, state: 'CLOSED', detail: 'Giriş ve kapanış dolumları uzlaştırıldı.' }
  if (terminal.has(entry.status) && entry.filledQty === 0 && !position) {
    return { ...filled, state: 'VOID', detail: entry.status === 'rejected' ? 'Alpaca giriş emrini reddetti.' : 'Giriş emri dolumsuz kapandı.' }
  }
  if (entry.status === 'pending_cancel' || (record.cancelRequestedAt && entry.status !== 'filled' && !terminal.has(entry.status))) {
    return { ...filled, state: 'CANCEL_PENDING', detail: 'Giriş emrinin iptal sonucu bekleniyor.' }
  }
  if (entry.status !== 'filled' && !terminal.has(entry.status) && (working.has(entry.status) || entry.status === 'done_for_day')) {
    return { ...filled, state: entry.filledQty > 0 ? 'ENTRY_PARTIAL' : 'ENTRY_PENDING',
      detail: entry.filledQty > 0 ? 'Giriş kısmen doldu. Koruma bacakları tam dolumu bekliyor.' : 'Limit alış emri dolum bekliyor.' }
  }
  const openIds = new Set(portfolio.orders.filter(order => order.symbol === record.symbol && order.side === 'sell').map(order => order.id))
  const activeLegs = legs.filter(leg => openIds.has(leg.id) && (working.has(leg.status) || leg.status === 'pending_replace'))
  const remaining = entry.filledQty - exitQty
  if (remaining > 0 && position?.side === 'long' && position.quantity === remaining &&
    activeLegs.some(leg => leg.type === 'limit' && leg.status !== 'held') &&
    activeLegs.some(leg => (leg.type === 'stop' || leg.type === 'stop_limit') && leg.status !== 'held')) {
    return { ...filled, state: 'PROTECTED', detail: 'Kâr al ve zarar kes emirleri Alpaca’da açık.' }
  }
  return { ...filled, state: 'ATTENTION', detail: 'Pozisyon veya koruma emirleri henüz tam uzlaştırılamadı.' }
}

export function startPaperOrders(database: () => DatabaseSync) {
  function withLease(owner: string, now: number) {
    return database().prepare('INSERT INTO us_paper_lease(id, owner, expires_at) VALUES (1, ?, ?) ' +
      'ON CONFLICT(id) DO UPDATE SET owner=excluded.owner, expires_at=excluded.expires_at WHERE us_paper_lease.expires_at < ?')
      .run(owner, now + 120_000, now).changes > 0
  }
  function releaseLease(owner: string) {
    database().prepare('DELETE FROM us_paper_lease WHERE id = 1 AND owner = ?').run(owner)
  }
  function publicRow(raw: unknown): UsPaperOrder {
    const { id, symbol, createdAt, updatedAt, marketBarEnd, scanId, state, plan, filledQty,
      entryAvg, exitQty, exitAvg, realizedGrossUsd, brokerStatus, detail, fillObservedAt, exitObservedAt } = JSON.parse(String(raw)) as PaperRecord
    return { id, symbol, createdAt, updatedAt, marketBarEnd, scanId, state, plan, filledQty,
      entryAvg, exitQty, exitAvg, realizedGrossUsd, brokerStatus, detail, fillObservedAt, exitObservedAt } satisfies UsPaperOrder
  }
  function list() {
    return database().prepare('SELECT value FROM us_paper_orders ORDER BY created_at DESC LIMIT 50').all()
      .map(row => publicRow(row.value))
  }
  /**
   * Defter türetmesi için **tam** geçmiş. `list()` bilerek son 50 kayıtla sınırlıdır çünkü o bir
   * arayüz görünümüdür; ondan pozisyon defteri türetmek 50'den eski bir açık pozisyonu sessizce
   * yok sayardı. Mutabakatın anlamı tam da bunu yakalamak olduğu için burada sınır yok.
   */
  function ledgerRows() {
    return database().prepare('SELECT value FROM us_paper_orders ORDER BY created_at').all()
      .map(row => publicRow(row.value))
  }
  function active() {
    const row = database().prepare('SELECT value FROM us_paper_orders WHERE active = 1 ORDER BY created_at LIMIT 1').get()
    return row ? JSON.parse(String(row.value)) as PaperRecord : null
  }
  function save(value: PaperRecord) {
    database().prepare('UPDATE us_paper_orders SET value = ?, active = ? WHERE id = ?')
      .run(JSON.stringify(value), closed.has(value.state) ? 0 : 1, value.id)
  }
  async function reconcile(provider: Provider, portfolio: UsPaperPortfolio, enabled: boolean, now = Date.now()) {
    const record = active()
    if (!record) return
    const updatedAt = new Date(now).toISOString()
    if (record.accountRef !== portfolio.account.accountRef) {
      throw new AlpacaRequestError('Açık MemoBot emri başka bir PAPER hesabına ait. Önce o hesabı yeniden bağla.')
    }
    const [entry, protection] = await Promise.all([
      provider.paperOrder(record.id), record.protectionId ? provider.paperOrder(record.protectionId) : Promise.resolve(null),
    ])
    if (!entry || (record.protectionId && !protection)) {
      const canConfirmAbsent = !entry && !record.protectionId && record.filledQty === 0 && !portfolio.orderLimitReached &&
        !portfolio.hasOtherAssets && !portfolio.orders.some(order => order.symbol === record.symbol) &&
        !portfolio.positions.some(position => position.symbol === record.symbol)
      const missingSince = canConfirmAbsent ? record.missingSince ?? updatedAt : undefined
      if (missingSince && now - Date.parse(missingSince) >= 5 * 60_000) {
        save({ ...record, updatedAt, missingSince, state: 'VOID', detail: 'Alpaca tekrar sorgularında emir, açık işlem ve pozisyon bulunamadı.' })
        return
      }
      save({ ...record, updatedAt, missingSince, state: 'UNKNOWN', detail: 'Alpaca emir sonucu doğrulanamadı. Yeni emirler bekletiliyor.' })
      return
    }
    const next = evolve({ ...record, missingSince: undefined }, entry, portfolio, updatedAt, protection ?? undefined)
    save(next)
    const cancelDue = !enabled || now - Date.parse(record.createdAt) >= entryLifetimeMs
    const cancelable = next.state === 'ENTRY_PENDING' || next.state === 'ENTRY_PARTIAL' ||
      (next.state === 'CANCEL_PENDING' && working.has(entry.status) && now - Date.parse(record.cancelRequestedAt ?? '') > 90_000)
    if (cancelDue && cancelable && working.has(entry.status)) {
      save({ ...next, state: 'CANCEL_PENDING', cancelRequestedAt: updatedAt, detail: 'Süresi dolan giriş için iptal istendi.' })
      await provider.cancelPaperEntry(entry.id)
      return
    }
    if (!next.protectionId && terminal.has(entry.status) && next.state === 'ATTENTION' && next.filledQty > next.exitQty &&
      entry.clientId === record.id && entry.orderClass === 'bracket' && entry.symbol === record.symbol && entry.side === 'buy' &&
      !portfolio.orderLimitReached && portfolio.account.session.open && !portfolio.account.blocked &&
      entry.legs.every(leg => terminal.has(leg.status) || leg.status === 'filled') &&
      !portfolio.orders.some(order => order.symbol === record.symbol)) {
      const remaining = next.filledQty - next.exitQty
      const owned = portfolio.positions.find(position => position.symbol === record.symbol)
      if (owned?.side !== 'long' || owned.quantity !== remaining || !Number.isSafeInteger(remaining)) return
      const quote = await provider.quote(record.symbol, record.feed)
      const quoteAge = Date.now() - Date.parse(quote.at)
      if (!Number.isFinite(quoteAge) || quoteAge < -5000 || quoteAge > 30_000 ||
        quote.bid <= record.plan.stop + 0.01 || quote.ask >= record.plan.target) {
        save({ ...next, detail: 'Kısmi giriş açık, güncel fiyat planın koruma aralığına uygun değil.' })
        return
      }
      const protectionId = clientId([record.id, 'protection'])
      save({ ...next, protectionId, state: 'UNKNOWN', detail: 'Kısmi dolum için OCO koruması Alpaca’ya iletiliyor.' })
      await provider.submitPaperProtection(protectionId, record.symbol, remaining, record.plan.stop, record.plan.target)
    }
  }
  async function submit(input: {
    provider: Provider
    check: UsPaperPreflight
    accountRef: string
    marketBarEnd: string
    feed: UsStockFeed
  }) {
    const { provider, check, accountRef, marketBarEnd, feed } = input
    if (!check.plan || check.status !== 'READY') return false
    const id = clientId([accountRef, check.symbol, check.decisionEpisodeId ?? marketBarEnd])
    const record: PaperRecord = {
      id, accountRef, symbol: check.symbol, createdAt: check.at, updatedAt: check.at, marketBarEnd, scanId: check.scanId,
      state: 'SUBMITTING', feed, plan: check.plan, filledQty: 0, entryAvg: null, exitQty: 0, exitAvg: null,
      realizedGrossUsd: null, brokerStatus: null, detail: 'Emir niyeti kalıcı kayda alındı.',
    }
    const claimed = database().prepare(`
      INSERT OR IGNORE INTO us_paper_orders(id, created_at, active, value)
      SELECT ?, ?, 1, ? WHERE NOT EXISTS (
        SELECT 1 FROM us_paper_orders WHERE active = 1 OR
          (json_extract(value, '$.accountRef') = ? AND json_extract(value, '$.symbol') = ?
            AND json_extract(value, '$.marketBarEnd') = ?)
      )
    `).run(id, record.createdAt, JSON.stringify(record), accountRef, check.symbol, marketBarEnd).changes
    if (!claimed) return false
    try {
      const result = await provider.submitPaperBracket(record)
      if (result.clientId !== id || result.symbol !== record.symbol || result.side !== 'buy' || result.orderClass !== 'bracket' ||
        result.filledQty > record.plan.qty || (result.filledQty > 0 && result.filledAvg === null)) {
        throw new AlpacaRequestError('Alpaca gönderim yanıtı yerel emirle eşleşmedi.')
      }
      const state = result.filledQty === record.plan.qty ? 'ENTRY_FILLED' : result.filledQty > 0 ? 'ENTRY_PARTIAL' : 'ENTRY_PENDING'
      save({ ...record, updatedAt: new Date().toISOString(), state,
        brokerStatus: result.status, filledQty: result.filledQty, entryAvg: result.filledAvg,
        fillObservedAt: result.filledQty > 0 ? new Date().toISOString() : undefined,
        detail: 'Alpaca emri aldı. Dolum ve koruma uzlaştırması bekleniyor.' })
    } catch (error) {
      const refused = error instanceof AlpacaRequestError && [400, 401, 403].includes(error.status ?? 0)
      save({ ...record, updatedAt: new Date().toISOString(), state: refused ? 'VOID' : 'UNKNOWN',
        brokerStatus: refused ? 'rejected' : null,
        detail: error instanceof AlpacaRequestError ? error.message : 'Emir yanıtı doğrulanamadı.' })
    }
    return true
  }
  return { list, ledgerRows, active, reconcile, submit, withLease, releaseLease }
}
