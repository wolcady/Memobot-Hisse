import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { usDecisionSignals, usExchanges, usMarketPath, usResearchMetrics } from '../../shared/us-market.ts'
import type {
  UsAsset, UsDailyBar, UsExchange, UsFundamental, UsFundamentalBatch, UsFundamentalPolicy, UsFundamentalResearch, UsFundamentalScreen, UsMarketView, UsPriceHistory,
  UsScanReport, UsScanSettings, UsScanView, UsScanPerformance, UsOverviewView, UsOptionScanProgress, UsOptionEventGate, UsOptionChainAudit,
  UsPaperLimits, UsPaperPortfolio, UsPaperPreflight, UsPaperSettingsView, UsRiskGuardObservation,
} from '../../shared/us-market.ts'
import type { BorsapyWorker } from '../bist/borsapy.ts'
import type { ReplayBar } from '../backtest/strategy-replay.ts'
import { localBulletinRequest } from '../bulletins/runtime.ts'
import type { MonitorTelegram } from '../monitor/telegram.ts'
import { uiRequest } from '../ui-request.ts'
import { riskDay } from './option-risk.ts'
import { observeUsEquity, GUARD_LIMITS } from '../risk/observe.ts'
import type { GuardState } from '../risk/cycle.ts'
import { guardBlocksNewRisk } from '../../shared/risk-guard.ts'
import { optionAccess } from './option-access.ts'
import { alpacaPaperClient, alpacaPaperCredentials, AlpacaRequestError, closedDailyBars } from './alpaca.ts'
import { trackUsDecision, type UsDecisionMemory } from './decision-v2.ts'
import { startUsDisclosures, usDisclosureSchema } from './disclosures.ts'
import { defaultUsFundamentalPolicy, excludedUsFundamentalAsset, needsExpandedUsFundamental, evaluateUsFundamental, parseUsFundamentalPolicy, UsPolicyError } from './fundamental-filter.ts'
import { startUsForward, usForwardSchema } from './forward.ts'
import { startUsForwardModels, UsForwardModelError, usForwardModelSchema } from './forward-models.ts'
import { researchAvailable, runFundamentalResearch, UsResearchError } from './fundamental-research.ts'
import type { ResearchCredentials } from './fundamental-research.ts'
import { startUsOptions, usOptionSchema } from './options-ledger.ts'
import { startOptionPaperOrders,optionPaperSchema } from './option-paper.ts'
import { brokerFlatForUpdate,optionPaperFlatForUpdate,optionStorageReady } from './option-update-safety.ts'
import { UsOptionInputError, optionDay } from './options-strategy.ts'
import { buildOptionMarket } from './option-market.ts'
import { fetchOptionCalendar, optionCalendarView, parseOptionNews, evaluateOptionEvents, eventGateFresh, calendarCurrent, type OptionEventCalendar, type OptionNews } from './option-events.ts'
import { parseOptionUniverse, freshOptionUniverse, optionUniverseView, optionUnderlying, optionScanAsset, optionEtfs, type OptionUniverseSnapshot } from './option-universe.ts'
import { newOptionScan, endOptionScan, recordOptionScan, optionScanFresh, optionScanBatchSize, shouldEnqueueOptionScan } from './option-scan.ts'
import { paperOrderSchema, startPaperOrders } from './paper-orders.ts'
import { parseUsPaperLimits, usPaperPreflight, UsPaperRiskInputError } from './paper-risk.ts'
import { startUsRangeArchive, usRangeArchiveSchema } from './range-archive.ts'
import { usPriceArchiveSchema } from './price-archive.ts'
import { SecRequestError, startSec } from './sec.ts'
import { startUsNotices, usNoticeSchema } from './telegram.ts'
import { createUsTechnicalHistoryCache, initialUsScanSettings, parseUsScanSettings, runUsTechnicalScan, UsScanInputError } from './technical.ts'

import { initialUsModel, markUsModel, planUsModel, settleUsModel, type UsModelState } from './model-portfolio.ts'
import { fetchVixClose, type VixClose } from './vix.ts'
import { overviewScanMetrics } from './overview-metrics.ts'
import { buildUsClosingReport, type UsClosingReport } from './closing-report.ts'
import { buildOptionClosingReport,type OptionClosingReport } from './option-closing-report.ts'
import { buildUsUniverseRanking, usUniverseRankVersion } from './universe-ranking.ts'

type UniverseRanking = Awaited<ReturnType<typeof buildUsUniverseRanking>>
type UniverseSnapshot = UniverseRanking & { phase: 'open' | 'close'; tradingDay: string; policyVersion: string; scope: string; top: string[] }

interface AssetSnapshot {
  at: string
  assets: UsAsset[]
}

class MarketInputError extends Error {}
const marketDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })
const marketTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const slotMs = 15 * 60_000

function selectedExchanges(value: unknown): UsExchange[] {
  if (!Array.isArray(value) || !value.length || value.length > usExchanges.length ||
    value.some(exchange => !usExchanges.some(valid => valid === exchange)) || new Set(value).size !== value.length) {
    throw new MarketInputError('En az bir geçerli borsa seç.')
  }
  return usExchanges.filter(exchange => value.includes(exchange))
}

async function readBody(request: IncomingMessage): Promise<{
  action?: unknown; exchanges?: unknown; symbol?: unknown; feed?: unknown; expiration?: unknown; policy?: unknown; settings?: unknown; reportId?: unknown; enabled?: unknown
  cohortId?: unknown
}> {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new MarketInputError('JSON gerekli.')
  let body = ''
  request.setEncoding('utf8')
  for await (const part of request) {
    body += part
    if (Buffer.byteLength(body) > 16_384) throw new MarketInputError('İstek çok büyük.')
  }
  try {
    const input = JSON.parse(body) as unknown
    if (typeof input !== 'object' || !input || Array.isArray(input)) throw new Error()
    return input
  } catch {
    throw new MarketInputError('Geçersiz istek.')
  }
}

export function startUsMarket(credentials: () => ReturnType<typeof alpacaPaperCredentials>,
  secContact: () => string | undefined, worker: BorsapyWorker, {
    file = resolve('runtime', 'us-market.sqlite'), client = alpacaPaperClient, automate = true, telegram, researchCredentials, guard,
  }: { file?: string; client?: typeof alpacaPaperClient; automate?: boolean; telegram?: MonitorTelegram; researchCredentials?: () => ResearchCredentials | undefined; guard?: GuardState } = {}) {
  let db: DatabaseSync | undefined
  let refreshing: Promise<void> | undefined
  const sec = startSec(secContact)
  const disclosures = startUsDisclosures(database, sec)
  let disclosureTask: Promise<void> | undefined
  let nextDisclosureCycle = 0
  const fundamentalRequests = new Map<string, Promise<UsFundamental>>()
  const historyRequests = new Map<string, Promise<UsPriceHistory>>()
  let batchTask: Promise<void> | undefined
  let researchTask: Promise<void> | undefined
  let batch: UsFundamentalBatch | undefined
  const technicalHistoryCache = createUsTechnicalHistoryCache()
  let scanTask: Promise<void> | undefined
  let scanController: AbortController | undefined
  let scanError: string | null = null
  const forward = startUsForward(database)
  const forwardModels = startUsForwardModels(database)
  let forwardTask: Promise<void> | undefined
  let forwardError: string | null = null
  let nextForwardCycle = 0
  const ranges = startUsRangeArchive(database)
  let rangeTask: Promise<void> | undefined
  let nextRangeCycle = 0
  const paper = startPaperOrders(database)
  const notices = startUsNotices(database, telegram)
  const options = startUsOptions(database, guard)
  const optionPaper=startOptionPaperOrders(database)
  let optionsTask: Promise<void> | undefined
  let nextOptionCheck = 0
  let optionError: string | null = null
  let optionUniverseTask: Promise<void> | undefined
  let optionUniverseError: string | null = null
  let nextOptionUniverseAttempt = 0
  let optionCalendarTask: Promise<void> | undefined
  let optionCalendarError: string | null = null
  let nextOptionCalendarAttempt = 0
  const optionNewsCache=new Map<string,OptionNews>()
  const noticeController = new AbortController()
  let noticeTask: Promise<void> | undefined
  const paperOwner = randomUUID()
  let paperTask: Promise<void> | undefined
  let queuedPaperReport: UsScanReport | undefined
  let paperError: string | null = null
  let nextReconciliation = 0
  // V6-XPH-0032: Kontrol Merkezi icin dusuk maliyetli hesap anlik goruntusu. Sayfa yuklemesinden
  // tetiklenmez (broker cagri/kota/gecikme maliyeti); kendi periyodu vardir ve en kotu durumda
  // Kontrol Merkezi'nin 5 dakikalik tazelik esigi icinde kalir.
  let accountSnapshot: UsPaperPortfolio | null = null
  let accountSnapshotError: string | null = null
  let accountSnapshotRefresh: Promise<void> | undefined
  let nextAccountSnapshotRefresh = 0
  let rankingTask: Promise<void> | undefined
  let rankingController: AbortController | undefined
  let rankingError: string | null = null
  let rankingProgress: { processed: number; total: number } | null = null
  let nextRankingAttempt = 0
  let checkingRanking = false
  let attemptedSlot = ''
  let attemptedFilingsDay = ''
  let closing = false
  const hoursByDay = new Map<string, Awaited<ReturnType<ReturnType<typeof alpacaPaperClient>['calendar']>>>()

  function database() {
    if (db) return db
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
    const next = new DatabaseSync(file)
    next.exec(`
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS market_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS us_fundamental_versions (
        symbol TEXT NOT NULL,
        observed_at TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY(symbol, observed_at)
      );
      CREATE TABLE IF NOT EXISTS us_scan_reports (
        id TEXT PRIMARY KEY,
        at TEXT NOT NULL,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS us_scan_cursor (
        symbol TEXT PRIMARY KEY,
        scanned_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS us_replay_sessions (
        exchange TEXT NOT NULL, day TEXT NOT NULL, open INTEGER NOT NULL, close INTEGER NOT NULL,
        PRIMARY KEY(exchange, day)
      );
      CREATE TABLE IF NOT EXISTS us_replay_bars (
        symbol TEXT NOT NULL, day TEXT NOT NULL, feed TEXT NOT NULL, start TEXT NOT NULL, value TEXT NOT NULL,
        PRIMARY KEY(symbol, day, feed, start)
      );
    `)
    next.exec(paperOrderSchema)
    next.exec(usNoticeSchema)
    next.exec(usOptionSchema)
    next.exec(optionPaperSchema)
    next.exec(usForwardSchema)
    next.exec(usForwardModelSchema)
    next.exec(usRangeArchiveSchema)
    next.exec(usPriceArchiveSchema)
    next.exec(usDisclosureSchema)
    return db = next
  }
  function read<T>(key: string): T | undefined {
    const row = database().prepare('SELECT value FROM market_state WHERE key = ?').get(key)
    return row ? JSON.parse(String(row.value)) as T : undefined
  }
  function save(key: string, value: unknown) {
    database().prepare('INSERT INTO market_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value))
  }
  function catalog() {
    const exchanges = read<UsExchange[]>('exchanges') ?? [...usExchanges]
    const snapshot = read<AssetSnapshot>('assets')
    const assets = snapshot?.assets.filter(asset => exchanges.includes(asset.exchange)) ?? []
    return { exchanges, snapshot, assets }
  }
  function fundamentalRows() {
    return new Map(database().prepare("SELECT substr(key, 5) AS symbol, value FROM market_state WHERE key LIKE 'sec/%'").all()
      .map(row => [String(row.symbol), JSON.parse(String(row.value)) as UsFundamental]))
  }
  function activePolicy() {
    const existing = read<UsFundamentalPolicy | null>('fundamental-policy')
    if (existing !== undefined) return existing
    savePolicy(defaultUsFundamentalPolicy())
    return read<UsFundamentalPolicy>('fundamental-policy') ?? null
  }
  function screen(now = Date.now()): UsFundamentalScreen {
    const policy = activePolicy()
    const saved = fundamentalRows()
    const assets = catalog().assets
    const eligible = assets.filter(asset => !excludedUsFundamentalAsset(asset))
    const decisions = assets.map(asset => {
      const excluded = excludedUsFundamentalAsset(asset)
      return excluded ? { symbol: asset.symbol, state: 'FAIL' as const, sic: null, score: null, reasons: [excluded] } :
        evaluateUsFundamental(asset.symbol, saved.get(asset.symbol), policy, now)
    })
    const counts: UsFundamentalScreen['counts'] = { PASS: 0, FAIL: 0, REVIEW: 0 }
    for (const decision of decisions) counts[decision.state]++
    const progress = view().fundamentals
    return { policy, counts, decisions, progress: { eligible: eligible.length, excluded: assets.length - eligible.length,
      stored: eligible.filter(asset => !needsExpandedUsFundamental(saved.get(asset.symbol))).length,
      secConfigured: Boolean(secContact()), autoUpdates: progress.autoUpdates, batch: progress.batch } }
  }
  function savePolicy(value: unknown) {
    const input = parseUsFundamentalPolicy(value)
    const version = 'us-sec-' + createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 16)
    const key = 'fundamental-policy/' + version
    const policy = read<UsFundamentalPolicy>(key) ?? { ...input, version, savedAt: new Date().toISOString() }
    save(key, policy)
    save('fundamental-policy', policy)
  }
  function scanSettings() {
    const saved = read<UsScanSettings>('scan-settings')
    if (!saved) return initialUsScanSettings
    if (!read<boolean>('full-strategy-catalog-v1')) {
      const next = { ...saved, strategies: [...initialUsScanSettings.strategies] }
      save('scan-settings', next)
      save('full-strategy-catalog-v1', true)
      return next
    }
    return saved
  }
  function readScan(id: string) {
    const row = database().prepare('SELECT value FROM us_scan_reports WHERE id = ?').get(id)
    return row ? ranges.observe(JSON.parse(String(row.value)) as UsScanReport) : undefined
  }
  function scanView(): UsScanView {
    const latest = database().prepare('SELECT value FROM us_scan_reports ORDER BY at DESC, id DESC LIMIT 1').get()
    const archive = database().prepare('SELECT id, at FROM us_scan_reports ORDER BY at DESC, id DESC LIMIT 30').all()
      .map(row => ({ id: String(row.id), at: String(row.at) }))
    const settings = scanSettings()
    const ranking = read<UniverseSnapshot>('universe-ranking/latest/' + settings.feed)
    const top = new Set(ranking?.top ?? [])
    return { settings, report: latest ? ranges.observe(JSON.parse(String(latest.value)) as UsScanReport) : null,
      running: Boolean(scanTask), error: scanError, archive,
      ranking: { running: Boolean(rankingTask), progress: rankingProgress, error: rankingError,
        latest: ranking ? { version: ranking.version, tradingDay: ranking.tradingDay, session: ranking.session,
          phase: ranking.phase, observedAt: ranking.observedAt, feed: ranking.feed, policyVersion: ranking.policyVersion,
          eligible: ranking.eligible, rankedCount: ranking.ranked.length, unavailableCount: ranking.unavailable.length,
          top: ranking.ranked.filter(row => top.has(row.symbol)) } : null } }
  }
  function researchView(symbol: string) {
    const report = scanView().report
    const saved = read<UsFundamental>('sec/' + symbol)
    const policy = activePolicy()
    const day = marketDate.format(Date.now())
    const quotaKey = 'agents-attempts/' + day
    const eligible = Boolean(report && policy && report.policyVersion === policy.version &&
      marketDate.format(Date.parse(report.at)) === day &&
      report.results.some(row => row.symbol === symbol && usDecisionSignals(row).some(signal => signal.direction !== 'BEKLE')) &&
      evaluateUsFundamental(symbol, saved, policy, Date.now()).state === 'PASS')
    const view: UsFundamentalResearch = {
      pythonAvailable: researchAvailable(), agentsConfigured: Boolean(researchCredentials?.()), eligible,
      usedToday: read<number>(quotaKey) ?? 0,
      openbb: read<UsFundamentalResearch['openbb']>('openbb/' + symbol),
      agents: read<UsFundamentalResearch['agents']>('agents/' + symbol),
    }
    return { view, report, saved, day, quotaKey }
  }
  async function runResearch(symbol: string, action: 'openbb' | 'agents') {
    const { view, report, saved, day, quotaKey } = researchView(symbol)
    if (closing || researchTask) throw new MarketInputError('Devam eden araştırmanın tamamlanmasını bekle.')
    if (!view.pythonAvailable) throw new UsResearchError('ABD araştırma Python ortamı henüz kurulmadı.')
    if (action === 'openbb') {
      const contact = secContact()
      if (!contact) throw new MarketInputError('Ayarlar → Bağlantılar bölümünden SEC iletişim adresini kaydet.')
      if (!saved?.fiscalEnd) throw new MarketInputError('Karşılaştırma için yıllık USD finansalları gerekli.')
      const fiscalEnd = saved.fiscalEnd
      if (view.openbb?.secObservedAt === saved.observedAt && Date.now() - Date.parse(view.openbb.at) < 3_600_000) return view
      researchTask = runFundamentalResearch({ action: 'openbb', symbol, fiscalEnd, contact }).then(result => {
        const metrics = result.metrics as Record<string, unknown> | undefined
        if (!metrics || typeof result.version !== 'string') throw new UsResearchError('OpenBB ölçümleri okunamadı.')
        const comparisons = (Object.keys(usResearchMetrics) as (keyof typeof usResearchMetrics)[]).map(metric => {
          const value = metrics[metric]
          return { metric, edgar: saved.annual[metric], openbb: typeof value === 'number' && Number.isFinite(value) ? value : null }
        })
        if (!comparisons.some(row => row.openbb !== null)) throw new UsResearchError('OpenBB aynı döneme ait USD ölçümü döndürmedi.')
        save('openbb/' + symbol, { at: new Date().toISOString(), fiscalEnd, version: result.version,
          secObservedAt: saved.observedAt, comparisons })
      })
    } else {
      const credentials = researchCredentials?.()
      if (!credentials) throw new MarketInputError('Ayarlar → Bağlantılar bölümünden TradingAgents bağlantısını kaydet.')
      if (!view.eligible || !report || !saved) throw new MarketInputError('Bugünkü teknik taramada sinyal üreten ve temel filtreden geçen bir hisse seç.')
      if (view.agents?.scanId === report.id) return view
      const attempt = database().prepare(`
        INSERT INTO market_state(key, value) VALUES (?, '1')
        ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1 WHERE CAST(value AS INTEGER) < 3
      `).run(quotaKey)
      if (!attempt.changes) throw new MarketInputError('Günlük üç TradingAgents araştırma denemesi kullanıldı.')
      const filings = report.results.find(row => row.symbol === symbol)?.decision?.disclosures?.filings ?? []
      researchTask = runFundamentalResearch({ action: 'tradingagents', evidence: saved, filings, day, ...credentials }).then(result => {
        if (typeof result.text !== 'string' || typeof result.version !== 'string') throw new UsResearchError('TradingAgents raporu okunamadı.')
        const sources = new Map(saved.sources.map(source => [source.accession, source]))
        for (const { accession, filed, url } of filings) sources.set(accession, { accession, filed, url })
        save('agents/' + symbol, { at: new Date().toISOString(), version: result.version, model: credentials.model,
          scanId: report.id, text: result.text, sources: [...sources.values()] })
      })
    }
    try { await researchTask } finally { researchTask = undefined }
    return researchView(symbol).view
  }
  function paperSettings(): UsPaperSettingsView {
    const report = scanView().report
    return {
      limits: read<UsPaperLimits>('paper-risk-limits') ?? null,
      scanId: report?.id ?? null,
      symbols: report?.results.filter(row => usDecisionSignals(row).some(strategy => strategy.direction === 'AL')).map(row => row.symbol) ?? [],
      last: read<UsPaperPreflight>('paper-last-check') ?? null,
      // V6-RSK-006 gozlem kaydi. Yazilip hicbir gorunumde okunmasaydi, hedef hostta dogrulanamazdi.
      riskGuard: read<UsRiskGuardObservation>('risk-guard-last-observation') ?? null,
      automatic: paperEnabled(),
      canAutomate: automate,
      orderError: paperError,
      reconciling: Boolean(paperTask),
      orders: paper.list(),
    }
  }
  async function paperPreflight(symbol: unknown, reportId: unknown) {
    const asset = selectedAsset(symbol)
    const report = scanView().report
    const row = report?.results.find(item => item.symbol === asset.symbol)
    if (!report || !row || reportId !== report.id) throw new MarketInputError('Önce son taramadaki bir hisseyi seç.')
    const limits = read<UsPaperLimits>('paper-risk-limits')
    if (!limits) throw new MarketInputError('Önce PAPER risk limitlerini kaydet.')
    const policy = activePolicy()
    const saved = fundamentalRows()
    const at = Date.now()
    if (excludedUsFundamentalAsset(asset)) throw new MarketInputError('Bu araç şirket hissesi kapsamı dışında.')
    const fundamental = evaluateUsFundamental(asset.symbol, saved.get(asset.symbol), policy, at)
    if (fundamental.state !== 'PASS' || !policy) throw new MarketInputError('Hisse artık etkin temel filtreyi geçmiyor.')
    const provider = broker()
    const [portfolio, quote] = await Promise.all([provider.portfolio(), provider.quote(asset.symbol, report.settings.feed)])
    const currentPolicyVersion = activePolicy()?.version ?? ''
    const check = usPaperPreflight({
      asset, scan: report, row, currentPolicyVersion, portfolio, quote, limits,
      now: Date.now(), sectorOf: key => saved.get(key)?.sic?.slice(0, 2),
    })
    save('paper-last-check', check)
    recordGuardObservation(portfolio)
    return check
  }

  /**
   * V6-RSK-006 guard entegrasyonu: artik gozlem modunda degil, zorlar (sahip karari 25.12.2026'da
   * gozlem+host dogrulamasi tamamlandiktan sonra, "2 sonra 1 yapalim" onayiyla 26.12.2026'da
   * etkinlestirildi; V6-XPH-0041, V6-ADR-0075/V6-ADR-00xx). Yetkili kapi hala usPaperPreflight'tir
   * (sozlesme ihlali/limit asimi orada reddedilir); guard bunun USTUNE ikinci, bagimsiz bir kapidir
   * ve yalnizca YENI pozisyon acilisini durdurur — mevcut pozisyon, bekleyen emir iptali veya koruma
   * hicbir sekilde etkilenmez (kill switch'in "yeni risk yok" semantigi).
   *
   * Iki karar noktasindan da cagrilir: elle preflight (salt okunur, emir gondermez — donus degeri
   * yalniz kayit icin kullanilir, bloklamaz) ve otomatik PAPER emir yolu (emri fiilen gonderen yol —
   * donus degeri orada submit'i bloke eder). Guard hic yapilandirilmamissa (guard undefined) davranis
   * tamamen oncekiyle aynidir (bloklamaz).
   *
   * Fail-closed: guard ALLOW disi bir mod dondururse (NO_NEW_RISK/HALT) VEYA hukmu hic veremiyorsa
   * (outcome null / skipped, ornegin tazelik penceresi kacti) VEYA degerlendirme beklenmedik sekilde
   * patlarsa, sonuc bloktur. "Veri yoksa yeni risk yok" kuralinin tersi (varsayilan izin) hicbir
   * kosulda uygulanmaz.
   */
  function recordGuardObservation(portfolio: UsPaperPortfolio): boolean {
    if (!guard) return false
    try {
      const observation = observeUsEquity(guard, {
        now: Date.now(), tradingDay: riskDay(Date.now()), portfolio,
        orders: paper.ledgerRows(), limits: GUARD_LIMITS,
      })
      const mode = observation.outcome?.modes.US_EQUITY ?? null
      save('risk-guard-last-observation', {
        at: new Date().toISOString(), enforced: true,
        mode,
        skipped: observation.skipped ?? null,
        reasons: observation.outcome?.result.pools[0]?.reasons ?? [],
        reconciliation: observation.outcome?.result.pools[0]?.reconciliation ?? null,
        lossFraction: observation.outcome?.result.pools[0]?.lossFraction ?? null,
      })
      return guardBlocksNewRisk(mode)
    } catch {
      save('risk-guard-last-observation', {
        at: new Date().toISOString(), enforced: true, mode: null, skipped: 'OBSERVATION_ERROR',
        reasons: [], reconciliation: null, lossFraction: null,
      })
      return true
    }
  }
  function paperEnabled() {
    return automate && read<boolean>('paper-auto') === true
  }
  function setPaperMode(enabled: unknown) {
    if (typeof enabled !== 'boolean') throw new MarketInputError('Geçerli bir PAPER çalışma modu seç.')
    if (enabled) {
      if (!automate || !credentials() || !scanSettings().automatic || !activePolicy()) {
        throw new MarketInputError('PAPER otomasyonu için yerel hizmet, PAPER bağlantısı, temel filtre ve otomatik teknik tarama gerekli.')
      }
      parseUsPaperLimits(read('paper-risk-limits'))
    }
    save('paper-auto', enabled)
    if (!enabled) queuedPaperReport = undefined
    startPaperWork(true)
  }
  function startPaperWork(force = false) {
    if (closing || paperTask || !automate || (file !== ':memory:' && !existsSync(file))) return
    const now = Date.now()
    const report = queuedPaperReport
    const active = paper.active()
    if ((!active && !report) || (!force && !report && now < nextReconciliation)) return
    const access = credentials()
    if (!access) {
      paperError = 'PAPER bağlantısı eksik. Bekleyen emirlerin uzlaştırılması durdu.'
      return
    }
    if (!paper.withLease(paperOwner, now)) return
    queuedPaperReport = undefined
    nextReconciliation = now + 60_000
    paperError = null
    const provider = client(access)
    paperTask = (async () => {
      const portfolio = await provider.portfolio()
      if (active) await paper.reconcile(provider, portfolio, paperEnabled())
      if (!report?.marketBarEnd || paper.active() || !paperEnabled() || !portfolio.account.accountRef || closing) return
      const limits = read<UsPaperLimits>('paper-risk-limits')
      const policy = activePolicy()
      if (!limits || !policy || policy.version !== report.policyVersion) return
      const stored = fundamentalRows()
      const assets = new Map(catalog().assets.map(asset => [asset.symbol, asset]))
      const candidates = report.results.filter(row => row.decision?.direction === 'AL' && row.decision.episode && row.decision.plan).slice(0, 4)
      for (const row of candidates) {
        const asset = assets.get(row.symbol)
        if (!asset || excludedUsFundamentalAsset(asset) || evaluateUsFundamental(row.symbol, stored.get(row.symbol), policy, Date.now()).state !== 'PASS') continue
        let quote
        try { quote = await provider.quote(asset.symbol, report.settings.feed) } catch (error) {
          paperError = error instanceof AlpacaRequestError ? error.message : 'PAPER kotasyon isteği tamamlanamadı.'
          continue
        }
        const currentAccess = credentials()
        if (closing || !paperEnabled() || !scanSettings().automatic || currentAccess?.key !== access.key || currentAccess?.secret !== access.secret ||
          JSON.stringify(read('paper-risk-limits')) !== JSON.stringify(limits) || !catalog().assets.some(value => value.symbol === asset.symbol)) return
        const currentVersion = activePolicy()?.version ?? ''
        const current = fundamentalRows()
        if (evaluateUsFundamental(row.symbol, current.get(row.symbol), policy, Date.now()).state !== 'PASS') continue
        const check = usPaperPreflight({
          asset, scan: report, row, currentPolicyVersion: currentVersion, portfolio, quote, limits, now: Date.now(),
          sectorOf: symbol => current.get(symbol)?.sic?.slice(0, 2),
        })
        save('paper-last-check', check)
        const blockedByGuard = recordGuardObservation(portfolio)
        if (check.status === 'READY' && !blockedByGuard && await paper.submit({
          provider, check, accountRef: portfolio.account.accountRef, marketBarEnd: report.marketBarEnd, feed: report.settings.feed,
        })) return
      }
    })().catch(error => {
      paperError = error instanceof AlpacaRequestError ? error.message : 'PAPER emir uzlaştırması tamamlanamadı.'
    }).finally(() => {
      try { paper.releaseLease(paperOwner) } catch { paperError = 'PAPER emir kilidi geçici olarak bırakılamadı.' }
      paperTask = undefined
      if (telegram?.target()) {
        try {
          const orders = paper.list()
          for (const order of orders.slice(0, 5)) {
            const report = readScan(order.scanId)
            if (report) notices.paper(order, report, orders)
          }
        } catch { /* Emir arşivi Telegram kaydından bağımsız ilerler. */ }
      }
    })
  }
  function startNoticeWork() {
    if (closing || noticeTask || !telegram?.target() || (file !== ':memory:' && !existsSync(file))) return
    noticeTask = notices.send(payload => broker().history(payload.symbol, payload.exchange, payload.feed, Date.parse(payload.at)),
      noticeController.signal).catch(() => {}).finally(() => { noticeTask = undefined })
  }
  // Reuse parsed catalog only when the persisted payload is byte-for-byte identical.
  let optionUniverseParsed:{raw:string;value:OptionUniverseSnapshot}|undefined
  function optionUniverse(){
    const row=database().prepare('SELECT value FROM market_state WHERE key=?').get('option-universe/v1')
    if(!row){optionUniverseParsed=undefined;return undefined}
    const raw=String(row.value)
    if(optionUniverseParsed?.raw===raw)return optionUniverseParsed.value
    const value=JSON.parse(raw) as OptionUniverseSnapshot
    optionUniverseParsed={raw,value}
    return value
  }
  function refreshOptionUniverse() {
    const now=Date.now()
    if (closing || optionUniverseTask || now<nextOptionUniverseAttempt || !credentials() || (file!==':memory:'&&!existsSync(file))) return
    const previous=optionUniverse()
    if (freshOptionUniverse(previous,now) && previous && marketDate.format(Date.parse(previous.observedAt))===marketDate.format(now)) return
    nextOptionUniverseAttempt=now+15*60_000
    optionUniverseTask=broker().optionUniverseAssets().then(input=>{
      const snapshot=parseOptionUniverse(input,Date.now())
      if(!closing){save('option-universe/v1',snapshot);optionUniverseError=null}
    }).catch(error=>{optionUniverseError=error instanceof AlpacaRequestError?error.message:'Opsiyon varlık kataloğu doğrulanamadı.'})
      .finally(()=>{optionUniverseTask=undefined})
  }
  function optionCatalogView() {
    const ranking=read<UniverseSnapshot>('universe-ranking/latest/'+scanSettings().feed)
    return optionUniverseView(optionUniverse(),ranking?.top??[],Date.now(),optionUniverseError)
  }
  function selectedOptionAsset(value:unknown) {
    const row=typeof value==='string'?optionUnderlying(optionUniverse(),value,Date.now()):undefined
    if(!row) throw new MarketInputError('Opsiyona uygunluğu doğrulanmış güncel dayanak seç.')
    if(row.kind==='ETF')return optionScanAsset(row)
    return selectedAsset(row.symbol)
  }
  function eventCalendar() { return read<OptionEventCalendar>('option-event-calendar/v1') }
  function calendarKey(){return process.env.MEMOBOT_FMP_API_KEY?.trim()||process.env.FMP_API_KEY?.trim()}
  function refreshEventCalendar(){
    const now=Date.now(),key=calendarKey()
    if(closing||optionCalendarTask||!key||now<nextOptionCalendarAttempt||(file!==':memory:'&&!existsSync(file)))return
    if(calendarCurrent(eventCalendar(),now))return
    nextOptionCalendarAttempt=now+15*60_000
    optionCalendarTask=fetchOptionCalendar(key,now).then(snapshot=>{
      if(!closing){save('option-event-calendar/v1',snapshot);optionCalendarError=null}
    }).catch(()=>{optionCalendarError='Bilanço/makro takvim kaynağı alınamadı; erişim veya aboneliği kontrol et.'})
      .finally(()=>{optionCalendarTask=undefined})
  }
  async function checkOptionEvents(provider:ReturnType<typeof alpacaPaperClient>,symbol:string):Promise<UsOptionEventGate>{
    const underlying=optionUnderlying(optionUniverse(),symbol,Date.now())
    const etf=underlying?.kind==='ETF'
    const cik=read<UsFundamental>('sec/'+symbol)?.cik
    // Do not spend news/SEC quota if the scheduled-event source is unavailable.
    if(!calendarKey()||!calendarCurrent(eventCalendar(),Date.now()))
      return evaluateOptionEvents({symbol,etf,now:Date.now()})
    const cached=optionNewsCache.get(symbol)
    const initial=Date.now()
    const [secView,news]=await Promise.all([
      !etf&&cik?disclosures.refresh(cik).catch(()=>undefined):Promise.resolve(undefined),
      cached&&initial-Date.parse(cached.observedAt)<10*60_000?Promise.resolve(cached):
        provider.optionNews(symbol,initial).then(result=>{
          const next={observedAt:new Date().toISOString(),complete:result.complete,articles:parseOptionNews(result.articles,symbol,Date.now())}
          if(optionNewsCache.size>=300)optionNewsCache.delete(optionNewsCache.keys().next().value!)
          optionNewsCache.set(symbol,next);return next
        }).catch(()=>undefined),
    ])
    return evaluateOptionEvents({symbol,etf,sec:secView,news,calendar:eventCalendar(),now:Date.now()})
  }
  function optionScan() { return read<UsOptionScanProgress>('option-scan/latest') }
  function saveOptionScan(job: UsOptionScanProgress) {
    save('option-scan/latest',job)
  }
  function optionsView() { return { ...options.view(optionError), paper:{mode:'DISABLED' as const,orders:optionPaper.list().map(({id,symbol,side,qty,limit,state,filled,average,status,updatedAt})=>({id,symbol,side,qty,limit,state,filled,average,status,updatedAt}))}, scan: optionScan() ?? null, universe:optionCatalogView(), eventCalendar:optionCalendarView(eventCalendar(),!!calendarKey(),Date.now(),optionCalendarError) } }
  function enqueueOptionScan(report: UsScanReport, top: ReadonlySet<string>) {
    const prior = optionScan()
    if (!shouldEnqueueOptionScan(prior,report,[...top])) return
    if (prior) save('option-scan/archive/'+prior.scanId,endOptionScan(prior,'SUPERSEDED',Date.now()))
    const now=Date.now(), snapshot=optionUniverse()
    const excluded=new Map<string,string>()
    for(const symbol of top) if(!optionUnderlying(snapshot,symbol,now))excluded.set(symbol,'Opsiyon uygunluğu veya güncel katalog doğrulanamadı.')
    const source={...report,optionMarket:buildOptionMarket(report,archivedVix(report.publishedAt??report.at))}
    save('option-scan/source/'+report.id,source)
    saveOptionScan(newOptionScan(source,[...top],now,excluded))
  }
  function startOptionWork(manual = false) {
    if (closing || optionsTask || (!manual && !automate) || (file !== ':memory:' && !existsSync(file))) return
    const now = Date.now()
    let job = optionScan()
    if (job?.state === 'RUNNING') {
      if (!options.settings().automatic) { job=endOptionScan(job,'CANCELLED',now); saveOptionScan(job) }
      else if (!optionScanFresh(job,now)) { job=endOptionScan(job,'EXPIRED',now); saveOptionScan(job) }
    }
    const open = options.hasOpen()
    const followDue = open && (manual || now >= nextOptionCheck)
    if (!followDue && job?.state !== 'RUNNING') return
    const access = credentials()
    if (!access) { optionError = 'Opsiyon kotasyonları için Alpaca PAPER veri bağlantısı bekleniyor.'; return }
    const provider = client(access)
    const scanId = job?.state === 'RUNNING' ? job.scanId : undefined
    const allowed = (symbol: string, report: UsScanReport) => {
      const current = optionScan()
      if (closing || !options.settings().automatic || !current || !scanId || current.scanId !== scanId || current.state !== 'RUNNING' ||
        !current.pending.includes(symbol) || !optionScanFresh(current,Date.now())) return false
      const policy = activePolicy()
      const ranking = read<UniverseSnapshot>('universe-ranking/latest/' + report.settings.feed)
      const underlying=optionUnderlying(optionUniverse(),symbol,Date.now())
      if(!underlying || !policy || policy.version!==report.policyVersion || scanSettings().feed!==report.settings.feed)return false
      if(underlying.kind==='ETF')return optionEtfs.some(item=>item===symbol)
      return ranking?.policyVersion === policy.version && ranking.version === usUniverseRankVersion && ranking.top.includes(symbol) &&
        evaluateUsFundamental(symbol, read<UsFundamental>('sec/' + symbol), policy, Date.now()).state === 'PASS'
    }
    optionError = null
    optionsTask = (async () => {
      if (followDue) {
        nextOptionCheck = now + 60_000
        try { await options.follow(provider, notices.option, now) }
        catch { optionError = 'Açık sanal opsiyon kotasyonları güncellenemedi.' }
      }
      if (!scanId || closing || !options.settings().automatic) return
      const source=read<UsScanReport>('option-scan/source/'+scanId)
      const raw = source?undefined:database().prepare('SELECT value FROM us_scan_reports WHERE id=?').get(scanId)
      const current = optionScan()
      if (!current || current.scanId !== scanId || current.state !== 'RUNNING') return
      if (!source&&!raw) { saveOptionScan(endOptionScan(current,'CANCELLED',Date.now())); optionError='Dayanak taraması arşivde yok.'; return }
      const report = source??JSON.parse(String(raw!.value)) as UsScanReport
      const assets = new Map(catalog().assets.map(asset => [asset.symbol, asset]))
      for(const symbol of optionEtfs){
        const row=optionUnderlying(optionUniverse(),symbol,Date.now())
        if(row?.kind==='ETF')assets.set(symbol,optionScanAsset(row))
      }
      const rows = new Map(report.results.map(row => [row.symbol,row]))
      for (const symbol of current.pending.slice(0,optionScanBatchSize)) {
        const before = optionScan()
        if (closing || !options.settings().automatic || !before || before.scanId !== scanId || before.state !== 'RUNNING') break
        if (!optionScanFresh(before,Date.now())) { saveOptionScan(endOptionScan(before,'EXPIRED',Date.now())); break }
        const asset = assets.get(symbol), row = rows.get(symbol)
        let outcome: UsOptionScanProgress['outcomes'][number]
        let events:UsOptionEventGate|undefined
        let chainAudit:UsOptionChainAudit|undefined
        if (!asset || !row || !allowed(symbol,report)) {
          outcome = {symbol,status:'SKIPPED',reason:'Güncel Top 100, temel filtre veya dayanak doğrulanamadı.'}
        } else try {
          events=await checkOptionEvents(provider,symbol)
          const gate=events
          if(gate.status==='BLOCKED')outcome={symbol,status:'WAIT',reason:gate.reasons.join(' ')}
          else {
            const result=await options.recommend(provider,asset,row,report,undefined,undefined,
              ()=>allowed(symbol,report)&&eventGateFresh(gate,symbol,Date.now())&&!!calendarKey()&&calendarCurrent(eventCalendar(),Date.now()),gate)
            chainAudit=result.chainAudit
            if(result.recommendation?.status==='OPEN')notices.option(result.recommendation)
            outcome={symbol,status:result.recommendation?.status==='OPEN'?'TRACKING':'WAIT',reason:result.reason}
          }
        } catch (error) {
          const reason = error instanceof AlpacaRequestError ? error.message : 'Opsiyon zinciri veya kayıt işlemi başarısız.'
          optionError = reason
          outcome = {symbol,status:'ERROR',reason}
        }
        const after = optionScan()
        if (!after || after.scanId !== scanId || after.state !== 'RUNNING') break
        const recorded=recordOptionScan(after,symbol,outcome.status,outcome.reason,Date.now())
        saveOptionScan({...recorded,...(events?{eventGates:{...recorded.eventGates,[symbol]:events}}:{}),...(chainAudit?{chainAudits:{...recorded.chainAudits,[symbol]:chainAudit}}:{})})
        if (outcome.status==='ERROR') break
      }
    })().catch(error => {
      optionError = error instanceof AlpacaRequestError ? error.message : 'Sanal opsiyon takibi güncellenemedi.'
    }).finally(() => { optionsTask = undefined })
  }
  function startScan(now: number, automatic = false) {
    if (scanTask || closing) throw new MarketInputError('Bir ABD taraması çalışıyor ya da uygulama kapanıyor.')
    const { policy, counts, decisions } = screen(now)
    if (!policy) throw new MarketInputError('Teknik tarama için önce bir sektör filtresi kaydet.')
    if (!counts.PASS) throw new MarketInputError('Temel filtreden geçen hisse bulunamadı.')
    const settings = scanSettings()
    const provider = broker()
    const fundamentals = fundamentalRows()
    const eligible = new Map(decisions.filter(row => row.state === 'PASS').map(row => [row.symbol, row.score]))
    const ranking = read<UniverseSnapshot>('universe-ranking/latest/' + settings.feed)
    const rankedAt = Date.parse(ranking?.observedAt ?? '')
    const validRanking = ranking?.version === usUniverseRankVersion && ranking.policyVersion === policy.version &&
      ranking.feed === settings.feed && Number.isFinite(rankedAt) && rankedAt <= now && now - rankedAt <= 7 * 86_400_000
    if (!validRanking || !ranking) throw new MarketInputError('Otomatik Top 100 listesi henüz hazır veya güncel değil.')
    const assets = catalog().assets
    const bySymbol = new Map(assets.map(asset => [asset.symbol, asset]))
    const top = ranking.top.filter(symbol => eligible.has(symbol))
    const protectedSymbols = new Set<string>()
    const activeSymbol = paper.active()?.symbol
    if (activeSymbol) protectedSymbols.add(activeSymbol)
    // Existing active episodes remain observable even after leaving the ranked list.
    for (const row of database().prepare("SELECT substr(key, 17) AS symbol, value FROM market_state WHERE key LIKE 'decision-memory/%'").all()) {
      const memory = JSON.parse(String(row.value)) as UsDecisionMemory
      if (memory.direction && memory.since && now - Date.parse(memory.barEnd) <= 24 * 60 * 60_000) protectedSymbols.add(String(row.symbol))
    }
    const candidates = [...new Set([...protectedSymbols, ...top])].flatMap(symbol => bySymbol.get(symbol) ?? [])
    if (!candidates.length) throw new MarketInputError('Güncel Top 100 aday havuzu boş.')
    const entrySymbols = new Set(top)
    const optionEnabled=automatic&&options.settings().automatic
    const optionSymbols=new Set([...top,...optionEtfs])
    const stockSymbols=new Set(candidates.map(asset=>asset.symbol))
    const extraOptionAssets=optionEnabled?optionEtfs.flatMap(symbol=>{
      const asset=optionUnderlying(optionUniverse(),symbol,now)
      return asset?.kind==='ETF'&&!stockSymbols.has(symbol)?[optionScanAsset(asset)]:[]
    }):[]
    const scanCandidates=[...candidates,...extraOptionAssets]
    const rankedBySymbol = new Map(ranking.ranked.map(row => [row.symbol, row]))
    const knownDisclosures = new Map(candidates.flatMap(asset => {
      const cik = fundamentals.get(asset.symbol)?.cik
      return cik ? [[asset.symbol, disclosures.view(cik, now)] as const] : []
    }))
    const abort = new AbortController()
    scanController = abort
    scanError = null
    const started = performance.now()
    let deepStarted = started
    const metrics: UsScanPerformance = { previewCandidates: candidates.length, deepCandidates: 0, previewMs: 0, deepMs: 0, totalMs: 0, previewFallback: false, intradayBatches: 0, calendarCalls: 0, cacheHits: 0, cacheMisses: 0, returnedBars: 0 }
    metrics.deepCandidates = candidates.length
    scanTask = runUsTechnicalScan({
      client: provider, worker, settings, candidates:scanCandidates, policyVersion: policy.version, fundamentalScores: eligible,
      fundamentalsSic: new Map(candidates.map(asset => [asset.symbol, fundamentals.get(asset.symbol)?.sic])),
      eligible: eligible.size, now, signal: abort.signal, historyCache: technicalHistoryCache, metrics,
      optionSymbols: optionEnabled ? optionSymbols : undefined,
    }).then(({ report, tape, sessions }) => {
      metrics.deepMs = Math.round(performance.now() - deepStarted)
      metrics.totalMs = Math.round(performance.now() - started)
      report.performance = metrics
      const optionResults=report.results
      report.results=report.results.filter(row=>stockSymbols.has(row.symbol)).map(row=>row.signals.some(signal=>signal.direction!=='BEKLE')?row:{...row,chart:undefined})
      abort.signal.throwIfAborted()
      const sql = database()
      sql.exec('BEGIN IMMEDIATE')
      try {
        for (const row of report.results) {
          const facts = fundamentals.get(row.symbol)
          if (row.decision && facts) row.decision.fundamentals = {
            fiscalEnd: facts.fiscalEnd, latestFiling: facts.sources.map(source => source.filed).sort().at(-1) ?? null,
            observedAt: facts.observedAt,
          }
          if (row.decision) row.decision.disclosures = knownDisclosures.get(row.symbol)
          if (row.decision?.plan && facts?.cik) disclosures.enroll(facts.cik, Date.parse(report.publishedAt ?? report.at))
          const ranked = rankedBySymbol.get(row.symbol)
          if (ranked?.high52 != null && ranked.low52 != null) row.range52 = { high: ranked.high52, low: ranked.low52, observedAt: ranking.observedAt }
          const prices = read<UsPriceHistory>(['history', row.exchange, row.symbol, settings.feed].join('/'))
          if (prices?.high52 != null && prices.low52 != null && prices.observedAt <= report.at &&
            marketDate.format(Date.parse(prices.observedAt)) === marketDate.format(now)) {
            row.range52 = { high: prices.high52, low: prices.low52, observedAt: prices.observedAt }
          }
          const key = 'decision-memory/' + row.symbol
          const next = trackUsDecision(row, report, read<UsDecisionMemory>(key))
          if (next) save(key, next)
        }
        sql.prepare('INSERT INTO us_scan_reports (id, at, value) VALUES (?, ?, ?)').run(report.id, report.at, JSON.stringify(report))
        const advance = sql.prepare('INSERT INTO us_scan_cursor (symbol, scanned_at) VALUES (?, ?) ON CONFLICT(symbol) DO UPDATE SET scanned_at=excluded.scanned_at')
        for (const row of report.results) advance.run(row.symbol, report.at)
        const session = sql.prepare('INSERT OR IGNORE INTO us_replay_sessions(exchange, day, open, close) VALUES (?, ?, ?, ?)')
        for (const day of sessions) session.run(day.exchange, day.day, day.open, day.close)
        const candle = sql.prepare('INSERT OR IGNORE INTO us_replay_bars(symbol, day, feed, start, value) VALUES (?, ?, ?, ?, ?)')
        for (const item of tape.filter(item=>stockSymbols.has(item.symbol)||item.symbol==='SPY'||item.symbol==='QQQ')) for (const bar of item.bars) {
          const { start, end, open, high, low, close, volume, session: day } = bar
          candle.run(item.symbol, day, settings.feed, start, JSON.stringify({
            start, end, observedAt: report.publishedAt ?? report.at, open, high, low, close, volume,
          } satisfies ReplayBar))
        }
        forward.enroll(report, sessions)
        ranges.enroll(report)
        if (optionEnabled && options.settings().automatic) enqueueOptionScan({...report,results:optionResults.filter(row=>optionSymbols.has(row.symbol))},optionSymbols)
        sql.exec('COMMIT')
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
      if (telegram?.target()) {
        try { notices.signals(report, paper.list()) } catch { /* Tarama arşivi Telegram kaydından bağımsız ilerler. */ }
      }
      if (automatic && options.settings().automatic) startOptionWork()
      if (automatic && paperEnabled()) {
        queuedPaperReport = { ...report, results: report.results.filter(row => entrySymbols.has(row.symbol)) }
        startPaperWork()
      }
    }).catch(error => {
      if (!abort.signal.aborted) scanError = error instanceof AlpacaRequestError ? error.message : 'Teknik tarama tamamlanamadı.'
    }).finally(() => { scanTask = undefined; scanController = undefined })
  }
  async function scheduledScan() {
    if (closing || scanTask || (file !== ':memory:' && !existsSync(file))) return
    const now = Date.now()
    const time = marketTime.format(now)
    if (time < '09:45' || time > '16:17' || !credentials()) return
    const settings = scanSettings()
    if (!settings.automatic || !activePolicy()) return
    const day = marketDate.format(now)
    const weekday = new Date(day + 'T12:00:00Z').getUTCDay()
    if (weekday === 0 || weekday === 6) return
    const delayed = settings.feed === 'sip' ? slotMs : 0
    const readyAt = now - delayed - 30_000
    const slot = Math.floor(readyAt / slotMs) * slotMs
    if (attemptedSlot === day + '/' + slot) return
    attemptedSlot = day + '/' + slot
    try {
      let sessions = hoursByDay.get(day)
      if (!sessions) {
        sessions = await broker().calendar('NYSE', day, day)
        hoursByDay.clear()
        hoursByDay.set(day, sessions)
        save('overview-calendar/' + day, sessions)
      }
      if (!closing && sessions.some(session => slot >= Date.parse(session.core_start) + slotMs && slot <= Date.parse(session.core_end))) {
        startScan(now, true)
      }
    } catch (error) {
      scanError = error instanceof AlpacaRequestError || error instanceof MarketInputError ? error.message : 'Otomatik ABD taraması başlatılamadı.'
    }
  }
  async function scheduledRanking() {
    if (closing || rankingTask || checkingRanking || Date.now() < nextRankingAttempt || !credentials() ||
      (file !== ':memory:' && !existsSync(file))) return
    const settings = scanSettings()
    if (!settings.automatic) return
    const now = Date.now()
    const day = marketDate.format(now)
    const weekday = new Date(day + 'T12:00:00Z').getUTCDay()
    if (weekday === 0 || weekday === 6 || marketTime.format(now) < '09:45') return
    checkingRanking = true
    nextRankingAttempt = now + 60_000
    try {
      let sessions = hoursByDay.get(day)
      if (!sessions) {
        sessions = await broker().calendar('NYSE', day, day)
        hoursByDay.set(day, sessions)
      }
      const session = sessions.find(row => row.date === day)
      if (!session || closing) return
      const close = Date.parse(session.core_end)
      const open = Date.parse(session.core_start)
      // Opening daily baseline uses the preceding completed session; closing uses today's completed daily bar.
      const phase = now >= close + slotMs + 30_000 ? 'close' :
        now >= open + slotMs + (settings.feed === 'sip' ? slotMs : 0) + 30_000 && now < close ? 'open' : null
      if (!phase) return
      const { policy, decisions } = screen(now)
      if (!policy) return
      const eligible = new Set(decisions.filter(row => row.state === 'PASS').map(row => row.symbol))
      const candidates = catalog().assets.filter(asset => eligible.has(asset.symbol))
      if (!candidates.length) return
      const scope = createHash('sha256').update(JSON.stringify([usUniverseRankVersion, settings.feed, policy.version, candidates.map(row => row.symbol).sort()])).digest('hex').slice(0, 20)
      const key = ['universe-ranking', day, phase, scope].join('/')
      if (read<UniverseRanking>(key)) return
      const abort = new AbortController()
      rankingController = abort
      rankingProgress = { processed: 0, total: candidates.length }
      rankingError = null
      rankingTask = buildUsUniverseRanking({ client: broker(), candidates, feed: settings.feed, now, phase, signal: abort.signal,
        onProgress: (processed, total) => { rankingProgress = { processed, total } },
      }).then(result => {
        abort.signal.throwIfAborted()
        if (phase === 'close' && result.session !== day) throw new Error('Kapanış günlük mumu henüz hazır değil.')
        // Insufficient coverage cannot replace the active list.
        if (result.ranked.length < Math.min(100, candidates.length) || result.ranked.length / candidates.length < 0.8) {
          throw new Error('Geniş evren kapsamı yetersiz; mevcut liste korundu.')
        }
        const snapshot = { ...result, phase, tradingDay: day, policyVersion: policy.version, scope,
          top: result.ranked.slice(0, 100).map(row => row.symbol) }
        const sql = database()
        sql.exec('BEGIN IMMEDIATE')
        try {
          save(key, snapshot)
          save('universe-ranking/latest/' + settings.feed, snapshot)
          sql.exec('COMMIT')
        } catch (error) { sql.exec('ROLLBACK'); throw error }
      }).catch(error => {
        if (!abort.signal.aborted) rankingError = error instanceof Error ? error.message : 'Geniş evren puanlaması tamamlanamadı.'
        nextRankingAttempt = Date.now() + 5 * 60_000
      }).finally(() => { rankingTask = undefined; rankingController = undefined; rankingProgress = null })
    } finally { checkingRanking = false }
  }

  let checkingFundamentalSession = false
  async function scheduledFundamentals() {
    if (closing || batchTask || checkingFundamentalSession || !secContact() || (file !== ':memory:' && !existsSync(file))) return
    const now = Date.now()
    if (!activePolicy() || read<boolean>('sec-auto-updates') === false || !catalog().assets.length) return
    const date = marketDate.format(now)
    const time = marketTime.format(now)
    const initial = read<boolean>('sec-initial-complete') !== true
    if (initial && read<string>('sec-initial-attempt-day') !== date) {
      const stored = fundamentalRows()
      const missing = catalog().assets.some(asset => !excludedUsFundamentalAsset(asset) && needsExpandedUsFundamental(stored.get(asset.symbol)) &&
        !read<number>('sec-unavailable/' + asset.symbol))
      if (missing) {
        save('sec-initial-attempt-day', date)
        startFundamentalBatch()
        return
      }
      save('sec-initial-complete', true)
    }
    if (read<boolean>('sec-initial-complete') !== true) return
    if (time < '09:30' || attemptedFilingsDay === date || read<string>('sec-auto-day') === date || !credentials()) return
    const weekday = new Date(date + 'T12:00:00Z').getUTCDay()
    if (weekday === 0 || weekday === 6) return
    checkingFundamentalSession = true
    attemptedFilingsDay = date
    try {
      const sessions = hoursByDay.get(date) ?? await broker().calendar('NYSE', date, date)
      if (!closing && !batchTask && read<boolean>('sec-auto-updates') !== false &&
        sessions.some(session => now >= Date.parse(session.core_start))) startFundamentalBatch(true, date)
    } catch { /* Avoid repeated provider requests; a manual refresh remains available. */ }
    finally { checkingFundamentalSession = false }
  }
  let vixRefresh: Promise<void> | undefined
  let nextVixRefresh = 0
  function refreshVix() {
    const now = Date.now()
    if (closing || vixRefresh || now < nextVixRefresh) return
    nextVixRefresh = now + 60 * 60_000
    // Cboe daily close, never claim today's close before the regular session ends.
    const day = marketDate.format(now)
    const through = marketTime.format(now) >= '16:30' ? day : new Date(Date.parse(day+'T12:00:00Z')-86400000).toISOString().slice(0,10)
    vixRefresh = fetchVixClose(through).then(value => {
      if (closing || !value) return
      if (!read<VixClose>('vix/close/'+value.day)) save('vix/close/'+value.day,value)
      save('vix/latest',value)
      overviewCache = undefined
    }).catch(()=>{}).finally(()=>{vixRefresh=undefined})
  }
  function archivedVix(at: string): VixClose | null {
    const row = database().prepare("SELECT value FROM market_state WHERE key LIKE 'vix/close/%' AND json_extract(value,'$.observedAt') <= ? ORDER BY key DESC LIMIT 1").get(at)
    return row ? JSON.parse(String(row.value)) as VixClose : null
  }
  /**
   * V6-XPH-0032: Kontrol Merkezi'nin dogru raporlayabilmesi icin Alpaca PAPER hesabinin dusuk
   * maliyetli, periyodik bir anlik goruntusu. Hic bir HTTP istegine bagli degildir; her 2 dakikada
   * bir dener (Kontrol Merkezi'nin 5 dakikalik tazelik esiginin icinde kalir). Basarisizlikta onceki
   * anlik goruntu korunur -- bir hata, elde bulunan son dogru veriyi silmez.
   */
  function refreshAccountSnapshot() {
    const now = Date.now()
    if (closing || accountSnapshotRefresh || now < nextAccountSnapshotRefresh) return
    const access = credentials()
    if (!access) { accountSnapshot = null; accountSnapshotError = null; return }
    nextAccountSnapshotRefresh = now + 2 * 60_000
    accountSnapshotRefresh = client(access).portfolio().then(portfolio => {
      if (closing) return
      accountSnapshot = portfolio
      accountSnapshotError = null
    }).catch(error => {
      accountSnapshotError = error instanceof AlpacaRequestError ? error.message : 'PAPER hesap anlık görüntüsü alınamadı.'
    }).finally(() => { accountSnapshotRefresh = undefined })
  }
  let calendarRefresh: Promise<void> | undefined
  let nextCalendarRefresh = 0
  function refreshOverviewCalendar() {
    const now = Date.now()
    if (closing || calendarRefresh || now < nextCalendarRefresh || !credentials()) return
    const day = marketDate.format(now)
    if (hoursByDay.has(day)) return
    nextCalendarRefresh = now + 5 * 60_000
    calendarRefresh = broker().calendar('NYSE', day, day).then(sessions => {
      if (closing) return
      hoursByDay.set(day, sessions)
      save('overview-calendar/' + day, sessions)
      overviewCache = undefined
    }).catch(() => {}).finally(() => { calendarRefresh = undefined })
  }
  const timer = automate ? setInterval(() => {
    refreshOverviewCalendar()
    refreshVix()
    refreshOptionUniverse()
    refreshEventCalendar()
    try { refreshAccountSnapshot() } catch { accountSnapshotError = 'PAPER hesap anlık görüntüsü döngüsü başarısız.' }
    scheduledModelPortfolio()
    void scheduledRanking().catch(() => { rankingError = 'Geniş evren zamanlaması başarısız.' })
    void scheduledScan().catch(() => { scanError = 'Otomatik tarama ayarları okunamadı.' })
    void scheduledFundamentals().catch(() => { /* A later UI request can report the local storage error. */ })
    try { startPaperWork() } catch { paperError = 'PAPER arşivinin durumu okunamadı.' }
    startNoticeWork()
    try { startOptionWork() } catch { optionError = 'Opsiyon arşivi okunamadı.' }
    const now = Date.now()
    if (!closing && !scanTask && !forwardTask && now >= nextForwardCycle && (file === ':memory:' || existsSync(file))) {
      nextForwardCycle = now + 60_000
      const access = credentials()
      forwardTask = forward.follow(access ? client(access) : undefined, now).then(() => { forwardError = null }).catch(() => {
        forwardError = access ? 'İleri izleme fiyat arşivi güncellenemedi.' : 'İleri izleme, Alpaca veri bağlantısını bekliyor.'
      }).finally(() => { forwardTask = undefined })
    }
    if (!closing && !scanTask && !rangeTask && now >= nextRangeCycle && (file === ':memory:' || existsSync(file))) {
      nextRangeCycle = now + 20_000
      const access = credentials()
      if (access) rangeTask = ranges.follow(client(access), now).catch(() => {}).finally(() => { rangeTask = undefined })
    }
    if (!closing && !disclosureTask && !batchTask && secContact() && now >= nextDisclosureCycle && (file === ':memory:' || existsSync(file))) {
      nextDisclosureCycle = now + 20_000
      disclosureTask = disclosures.follow(now).catch(() => {}).finally(() => { disclosureTask = undefined })
    }
  }, 10_000) : undefined
  timer?.unref()
  function view(): UsMarketView {
    const { exchanges, snapshot, assets } = catalog()
    const exchangeCounts: UsMarketView['exchangeCounts'] = snapshot ? { NYSE: 0, NASDAQ: 0 } : null
    if (snapshot && exchangeCounts) for (const asset of snapshot.assets) exchangeCounts[asset.exchange]++
    const saved = new Set(database().prepare("SELECT substr(key, 5) AS symbol FROM market_state WHERE key LIKE 'sec/%'").all()
      .map(row => row.symbol))
    const previous = read<UsFundamentalBatch>('sec-batch')
    return {
      exchanges,
      paperConfigured: Boolean(credentials()),
      secConfigured: Boolean(secContact()),
      exchangeCounts,
      refreshedAt: snapshot?.at ?? null,
      assets,
      fundamentals: {
        stored: assets.filter(asset => saved.has(asset.symbol)).length,
        autoUpdates: read<boolean>('sec-auto-updates') !== false,
        batch: batch ?? (previous && (previous.state === 'running' || previous.state === 'stopping') ? {
          ...previous, state: 'stopped', message: 'Uygulama kapatıldı. Kayıtlı sonuçlardan devam edebilirsin.',
        } : previous ?? null),
      },
    }
  }
  function broker() {
    const access = credentials()
    if (!access) throw new MarketInputError('Ayarlar → Bağlantılar bölümünden Alpaca PAPER anahtarlarını kaydet.')
    return client(access)
  }
  async function refresh() {
    if (!refreshing) {
      refreshing = broker().assets().then(assets => {
        save('assets', { at: new Date().toISOString(), assets } satisfies AssetSnapshot)
      }).finally(() => { refreshing = undefined })
    }
    await refreshing
  }
  function selectedAsset(value: unknown) {
    const asset = typeof value === 'string' ? catalog().assets.find(entry => entry.symbol === value) : undefined
    if (!asset) throw new MarketInputError('Seçili borsalardan bir varlık seç.')
    return asset
  }
  async function loadFundamental(symbol: string, mode: 'missing' | 'recent' | 'refresh') {
    const key = 'sec/' + symbol
    const cached = read<UsFundamental>(key)
    if (cached && !needsExpandedUsFundamental(cached) && (mode === 'missing' ||
      (mode === 'recent' && Date.now() - Date.parse(cached.observedAt) < 60 * 60_000))) return cached
    const existing = fundamentalRequests.get(symbol)
    if (existing) return existing
    if (fundamentalRequests.size >= 4) throw new MarketInputError('Önce açık SEC sorgularının tamamlanmasını bekle.')
    const pending = sec.fundamental(symbol).then(result => {
      const sql = database()
      sql.exec('BEGIN IMMEDIATE')
      try {
        save(key, result)
        const recent = sec.cachedDisclosures(result.cik)
        if (recent) disclosures.write(result.cik, recent, Date.now())
        if (cached?.sic !== result.sic || JSON.stringify(cached?.annual) !== JSON.stringify(result.annual) ||
          JSON.stringify(cached?.sources) !== JSON.stringify(result.sources)) {
          sql.prepare('INSERT OR IGNORE INTO us_fundamental_versions(symbol, observed_at, value) VALUES (?, ?, ?)')
            .run(symbol, result.observedAt, JSON.stringify(result))
        }
        sql.exec('COMMIT')
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
      return result
    }).finally(() => { fundamentalRequests.delete(symbol) })
    fundamentalRequests.set(symbol, pending)
    return pending
  }
  function startFundamentalBatch(incremental = false, autoDay?: string) {
    if (batchTask) throw new MarketInputError('Bir SEC yüklemesi zaten çalışıyor.')
    if (!secContact()) throw new MarketInputError('Ayarlar → Bağlantılar bölümünden SEC iletişim adresini kaydet.')
    const assets = catalog().assets
    if (!assets.length) throw new MarketInputError('Önce seçili borsaların varlık listesini güncelle.')
    const stored = fundamentalRows()
    const symbols = incremental ? [] : assets.filter(asset => !excludedUsFundamentalAsset(asset)).map(asset => asset.symbol).filter(symbol =>
      needsExpandedUsFundamental(stored.get(symbol)) && !read<number>('sec-unavailable/' + symbol))
    const job: UsFundamentalBatch = {
      startedAt: new Date().toISOString(), finishedAt: null, total: symbols.length, processed: 0, stored: 0,
      unavailable: 0, state: 'running', message: null,
    }
    batch = job
    save('sec-batch', job)
    let errors = 0
    let transientFailures = 0
    batchTask = (async () => {
      if (incremental) {
        job.message = 'SEC bildirim dizini okunuyor.'
        const now = Date.now()
        const previousDay = read<string>('sec-auto-day')
        const previous = previousDay ? Date.parse(previousDay) : NaN
        const today = Date.parse(marketDate.format(now))
        const from = new Date(Math.max(today - 31 * 86_400_000, Number.isFinite(previous) ? Math.min(previous, today - 86_400_000) : today - 14 * 86_400_000)).toISOString().slice(0, 10)
        const changed = await sec.changedIssuers(from, now)
        for (const asset of assets) {
          const row = stored.get(asset.symbol)
          const filed = row && changed.get(row.cik)
          if (excludedUsFundamentalAsset(asset)) continue
          const unavailableAt = read<number>('sec-unavailable/' + asset.symbol) ?? 0
          if ((!row || needsExpandedUsFundamental(row)) && unavailableAt < now - 30 * 86_400_000) symbols.push(asset.symbol)
          else if (row && filed && filed >= marketDate.format(Date.parse(row.observedAt))) symbols.push(asset.symbol)
        }
        job.total = symbols.length
        if (job.state === 'running') job.message = symbols.length ? null : 'Yeni finansal bildirim veya eksik şirket bulunamadı.'
      }
      for (const symbol of symbols) {
        if (job.state !== 'running') break
        try {
          await loadFundamental(symbol, incremental ? 'refresh' : 'missing')
          job.stored++
          job.message = null
          errors = 0
        } catch (error) {
          job.unavailable++
          if (error instanceof SecRequestError && error.unavailable) {
            save('sec-unavailable/' + symbol, Date.now())
            errors = 0
          } else {
            transientFailures++
            const detail = error instanceof SecRequestError || error instanceof MarketInputError ? error.message :
              'Finansal işleme veya yerel kayıt hatası (' + (error instanceof Error && error.name === 'TypeError' ? 'TypeError' : 'yerel işlem') + ').'
            job.message = symbol + ' · ' + detail
            if (++errors >= 3) {
              job.state = 'stopping'
              job.message = 'Arka arkaya üç sorgu sonuçlanmadı. Son hata: ' + job.message
            }
          }
        }
        job.processed++
        save('sec-batch', job)
      }
      job.state = job.state === 'running' ? 'completed' : 'stopped'
      if (job.state === 'completed' && transientFailures === 0) {
        if (!incremental) save('sec-initial-complete', true)
        if (autoDay) save('sec-auto-day', autoDay)
      }
    })().catch(error => {
      job.state = 'stopped'
      job.message = error instanceof SecRequestError ? error.message : 'Yükleme durdu. Yerel kayıt erişimini kontrol et.'
    }).finally(() => {
      job.finishedAt = new Date().toISOString()
      try { save('sec-batch', job) } catch { /* Final state remains visible in memory. */ }
      batchTask = undefined
    })
  }
  async function history(value: unknown, feed: unknown) {
    const asset = selectedAsset(value)
    if (feed !== 'iex' && feed !== 'sip') throw new MarketInputError('IEX veya SIP fiyat akışını seç.')
    const key = ['history', asset.exchange, asset.symbol, feed].join('/')
    const cached = read<UsPriceHistory>(key)
    if (cached && Date.now() - Date.parse(cached.observedAt) < 5 * 60_000) return cached
    const existing = historyRequests.get(key)
    if (existing) return existing
    if (historyRequests.size >= 4) throw new MarketInputError('Önce açık fiyat sorgularının tamamlanmasını bekle.')
    const pending = broker().history(asset.symbol, asset.exchange, feed).then(result => {
      save(key, result)
      return result
    }).finally(() => { historyRequests.delete(key) })
    historyRequests.set(key, pending)
    return pending
  }
  let modelTask: Promise<void> | undefined
  let modelError: string | null = null
  let nextModelAttempt = 0
  function modelView() {
    return { ...read<UsModelState>('model-portfolio') ?? initialUsModel(), running: Boolean(modelTask), error: modelError }
  }
  async function updateModelPortfolio(day: string, ranking: UniverseSnapshot) {
    const state = read<UsModelState>('model-portfolio') ?? initialUsModel()
    if (state.marks.some(row => row.day === day && row.complete)) return
    const provider = broker()
    const nextDay = new Date(Date.parse(day + 'T12:00:00Z') + 8 * 86_400_000).toISOString().slice(0, 10)
    const sessions = await provider.calendar('NYSE', day, nextDay)
    const current = sessions.find(row => row.date === day)
    const next = sessions.find(row => row.date > day)
    const now = Date.now()
    if (!current || !next || now < Date.parse(current.core_end) + 15 * 60_000) return
    const pending = state.revisions.find(row => !row.settledAt)
    const symbols = new Set(['SPY', ...state.account.positions.map(row => row.symbol),
      ...(pending?.executeDay === day ? pending.decisions.map(row => row.symbol) : [])])
    const bars = new Map<string, UsDailyBar>()
    for (let offset = 0; offset < symbols.size; offset += 32) {
      const group = [...symbols].slice(offset, offset + 32)
      const rows = await provider.dailyBatch(group, ranking.feed, day, new Date(now).toISOString())
      for (const symbol of group) {
        const bar = closedDailyBars(rows.get(symbol) ?? [], [current], now - 15 * 60_000).bars[0]
        if (bar) bars.set(symbol, bar)
      }
    }
    if (closing) return
    if (pending && pending.executeDay < day) {
      pending.settledAt = new Date(now).toISOString()
      pending.fills = pending.decisions.filter(row => row.action !== 'TUT').map(row => ({
        symbol: row.symbol, action: row.action === 'AL' ? 'AL' : 'ÇIKAR', state: 'SKIPPED', units: 0, price: null, fee: 0,
        reason: 'Planlanan seans kaçırıldı; geriye dönük sanal emir oluşturulmadı.' }))
    }
    if (pending?.executeDay === day) {
      const needed = [...state.account.positions.map(row => row.symbol), ...pending.decisions.filter(row => row.action !== 'TUT').map(row => row.symbol)]
      if (needed.some(symbol => !bars.has(symbol))) throw new Error('Model portföy açılış fiyatları eksik.')
      settleUsModel(state, pending, bars, new Date(now).toISOString())
    }
    const spy = bars.get('SPY')
    if (!spy) throw new Error('Model portföy SPY kapanışı eksik.')
    markUsModel(state, day, bars, spy.close)
    const monday = (value: string) => {
      const date = new Date(value + 'T12:00:00Z')
      date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7)
      return date.toISOString().slice(0, 10)
    }
    if (monday(next.date) !== monday(day) && !state.revisions.some(row => row.day === day || !row.settledAt) &&
      now < Date.parse(next.core_start) && state.marks.at(-1)?.complete) {
      const facts = new Map(screen(now).decisions.filter(row => row.state === 'PASS' && row.sic && row.score !== null)
        .map(row => [row.symbol, { score: row.score, sector: row.sic!.slice(0, 2) }]))
      state.revisions.push(planUsModel(state, ranking.ranked, facts, day, next.date, new Date(now).toISOString()))
    }
    save('model-portfolio', state)
  }
  function scheduledModelPortfolio() {
    if (closing || modelTask || !credentials() || Date.now() < nextModelAttempt || (file !== ':memory:' && !existsSync(file))) return
    nextModelAttempt = Date.now() + 60_000
    const day = marketDate.format(Date.now())
    const ranking = read<UniverseSnapshot>('universe-ranking/latest/' + scanSettings().feed)
    if (!ranking || ranking.phase !== 'close' || ranking.tradingDay !== day || ranking.session !== day) return
    modelTask = updateModelPortfolio(day, ranking).then(() => { modelError = null }).catch(error => {
      modelError = error instanceof Error ? error.message : 'Model portföy güncellenemedi.'
    }).finally(() => { modelTask = undefined })
  }

  async function closingReport(day: string): Promise<{ state: 'WAITING' | 'CLOSED' | 'HOLIDAY' | 'UNAVAILABLE'; report?: UsClosingReport }> {
    const existing = read<UsClosingReport>('closing-report/' + day)
    if (existing) return { state: 'CLOSED', report: existing }
    if (!credentials()) return { state: 'UNAVAILABLE' }
    const now = Date.now()
    const sessions = hoursByDay.get(day) ?? await broker().calendar('NYSE', day, day)
    const session = sessions.find(row => row.date === day)
    if (!session) return { state: 'HOLIDAY' }
    if (now < Date.parse(session.core_end) + 17 * 60_000 || rankingTask || scanTask) return { state: 'WAITING' }
    const ranking = database().prepare("SELECT value FROM market_state WHERE key LIKE ?").all('universe-ranking/' + day + '/close/%')
      .map(row => JSON.parse(String(row.value)) as UniverseSnapshot)
      .filter(row => row.tradingDay === day && row.session === day && row.phase === 'close')
      .sort((a, b) => b.observedAt.localeCompare(a.observedAt))[0]
    if (!ranking) return { state: 'WAITING' }
    if (modelTask || !modelView().marks.some(row => row.day === day)) {
      if (now < Date.parse(session.core_end) + 90 * 60_000) return { state: 'WAITING' }
    }
    const scans = database().prepare('SELECT value FROM us_scan_reports WHERE at BETWEEN ? AND ? ORDER BY at,id')
      .all(new Date(Date.parse(session.core_start)).toISOString(), new Date(Date.parse(session.core_end) + 17 * 60_000).toISOString())
      .map(row => JSON.parse(String(row.value)) as UsScanReport)
      .filter(row => row.marketBarEnd && marketDate.format(Date.parse(row.marketBarEnd)) === day && Date.parse(row.marketBarEnd) <= Date.parse(session.core_end))
    const top = new Set(ranking.top)
    let optionReport:OptionClosingReport|undefined
    try{
      const optionScans=database().prepare("SELECT value FROM market_state WHERE (key='option-scan/latest' OR key LIKE 'option-scan/archive/%') AND substr(json_extract(value,'$.barEnd'),1,10) BETWEEN ? AND ?")
        .all(new Date(Date.parse(day)-86400000).toISOString().slice(0,10),new Date(Date.parse(day)+86400000).toISOString().slice(0,10))
        .map(row=>JSON.parse(String(row.value)) as UsOptionScanProgress)
      const reportNow=Date.now()
      optionReport=buildOptionClosingReport(database(),day,reportNow,optionScans,optionDay(reportNow)===day?options.view(optionError):undefined)
    }catch{/* Missing option section must not block the existing combined report. */}
    const report = buildUsClosingReport(day, { ...ranking, rankedCount: ranking.ranked.length, unavailableCount: ranking.unavailable.length,
      top: ranking.ranked.filter(row => top.has(row.symbol)) }, scans, forward.view(now, forwardError), paper.list(), modelView(), new Date(now).toISOString(),optionReport)
    save('closing-report/' + day, report)
    return { state: 'CLOSED', report }
  }

  let overviewCache: { at: number; value: UsOverviewView } | undefined
  function overview(): UsOverviewView {
    const now = Date.now()
    if (overviewCache && now - overviewCache.at < 15_000) return overviewCache.value
    const scan = scanView()
    const fundamentals = screen(now)
    const catalogReady = Boolean(catalog().snapshot)
    const ranking = scan.ranking?.latest
    const report = scan.report
    const passed = new Set(fundamentals.decisions.filter(row => row.state === 'PASS').map(row => row.symbol))
    const metrics = overviewScanMetrics(report, ranking, fundamentals.policy?.version, passed)
    const day = marketDate.format(now)
    const hours = hoursByDay.get(day) ?? read<Awaited<ReturnType<ReturnType<typeof alpacaPaperClient>['calendar']>>>('overview-calendar/' + day)
    const session = hours?.find(row => row.date === day)
    const recent = database().prepare('SELECT value FROM us_scan_reports ORDER BY at DESC,id DESC LIMIT 4').all()
      .map(row => JSON.parse(String(row.value)) as UsScanReport).map(item => ({
        id: item.id, at: item.publishedAt ?? item.at, barEnd: item.marketBarEnd,
        benchmarks: item.benchmarks, pulse: item.marketPulse, vix: archivedVix(item.publishedAt ?? item.at),
        evaluated: item.results.filter(row => !row.reason && row.barEnd && row.barEnd === item.marketBarEnd).length,
        buys: item.results.filter(row => row.decision?.direction === 'AL' && row.decision.plan).length,
        sells: item.results.filter(row => row.decision?.direction === 'SAT').length,
        missing: item.results.filter(row => row.reason || !row.barEnd || row.barEnd !== item.marketBarEnd).length,
      }))
    const closing = database().prepare("SELECT value FROM market_state WHERE key LIKE 'closing-report/%' ORDER BY key DESC LIMIT 3").all()
      .map(row => JSON.parse(String(row.value)) as UsClosingReport).map(item => ({
        day: item.day, generatedAt: item.generatedAt, scans: item.summary.scans, buys: item.summary.buys,
        sells: item.summary.sells, missingRows: item.summary.missingRows, rankingCoverage: item.quality.rankingCoverage, market: item.market.pulse, benchmarks: item.market.benchmarks, vix: archivedVix(item.generatedAt),
      }))
    const previousRanking = ranking ? database().prepare("SELECT value FROM market_state WHERE key LIKE 'universe-ranking/%' AND key NOT LIKE 'universe-ranking/latest/%' ORDER BY key DESC LIMIT 12").all()
      .map(row => JSON.parse(String(row.value)) as UniverseSnapshot)
      .filter(row => row.feed === ranking.feed && row.policyVersion === ranking.policyVersion && row.observedAt < ranking.observedAt)
      .sort((a,b) => b.observedAt.localeCompare(a.observedAt))[0] : undefined
    const prior = new Map(previousRanking?.top.map((symbol,i) => [symbol,i+1]) ?? [])
    const current = new Map(ranking?.top.map((row,i) => [row.symbol,i+1]) ?? [])
    const orders = paper.list()
    const optionRecords = options.view(optionError).records
    const model = modelView()
    const marks = model.marks.filter(row => row.complete).sort((a,b) => a.day.localeCompare(b.day))
    const disclosureRows = new Map<string, UsOverviewView['disclosures'][number]>()
    for (const row of report?.results ?? []) for (const filing of row.decision?.disclosures?.filings ?? []) {
      disclosureRows.set(row.symbol + '/' + filing.accession, { symbol: row.symbol, headline: filing.headline, filed: filing.filed, seenAt: filing.seenAt, url: filing.url, important: filing.important })
    }
    const value: UsOverviewView = {
      observedAt: new Date(now).toISOString(), configured: Boolean(credentials()), scan, vix: read<VixClose>('vix/latest') ?? null,
      fundamental: catalogReady && fundamentals.progress ? { eligible: fundamentals.progress.eligible, stored: fundamentals.progress.stored,
        excluded: fundamentals.progress.excluded, passed: fundamentals.counts.PASS,
        failed: Math.max(0, fundamentals.counts.FAIL - fundamentals.progress.excluded), review: fundamentals.counts.REVIEW,
        policyVersion: fundamentals.policy?.version ?? null, batch: fundamentals.progress.batch } : null,
      session: session ? { day, open: session.core_start, close: session.core_end, halfDay: Date.parse(session.core_end) - Date.parse(session.core_start) < 6.5 * 3600000 } : null,
      sessionState: session ? 'KNOWN' : hours ? 'HOLIDAY' : 'UNKNOWN',
      ...metrics,
      recent, closing, rankingChanges: previousRanking ? { added: [...current.keys()].filter(symbol => !prior.has(symbol)),
        removed: [...prior.keys()].filter(symbol => !current.has(symbol)),
        moved: [...current].flatMap(([symbol,position]) => prior.has(symbol) && prior.get(symbol) !== position ? [{ symbol, previous: prior.get(symbol)!, current: position }] : []) } : null,
      paper: { automatic: paperEnabled(), active: orders.filter(row => !['CLOSED','VOID'].includes(row.state)).length,
        attention: orders.filter(row => ['UNKNOWN','ATTENTION'].includes(row.state)).length,
        realizedGrossUsd: orders.filter(row => row.state === 'CLOSED').reduce((sum,row) => sum + (row.realizedGrossUsd ?? 0),0),
        closed: orders.filter(row => row.state === 'CLOSED').length },
      options: { open: optionRecords.filter(row => row.status === 'OPEN').length, closed: optionRecords.filter(row => row.status !== 'OPEN').length },
      model: { value: model.account.value, cash: model.account.cash, holdings: model.account.positions.length, startingCash: model.account.startingCash,
        mark: marks.at(-1) ?? null, previousMark: marks.at(-2) ?? null },
      disclosures: [...disclosureRows.values()].sort((a,b) => b.seenAt.localeCompare(a.seenAt)).slice(0,8),
    }
    overviewCache = { at: now, value }
    return value
  }

  return {
    closingReport,
    modelView,
    /**
     * Kontrol Merkezi kaynaklari. Opsiyon defteri yerel SQLite'tan okunur ve ucuzdur.
     */
    optionPortfolio: () => options.portfolioSnapshot(),
    /**
     * V6-XPH-0032: Alpaca PAPER hesabinin son basarili anlik goruntusu (bkz. refreshAccountSnapshot).
     * Sayfa yuklemesinden tetiklenmez -- kendi 2 dakikalik arka plan dongusu vardir, bu yuzden ucuzdur.
     * Henuz hic basarili bir okuma olmadiysa (yapilandirilmamis, baslangicta, veya surekli hata) null
     * doner; Kontrol Merkezi bunu dogru sekilde UNKNOWN olarak raporlar -- uydurma AVAILABLE yok.
     */
    paperAccountSnapshot: () => accountSnapshot,
    paperAccountSnapshotError: () => accountSnapshotError,
    optionsReady() {
      try{return !closing&&optionStorageReady(database())}catch{return false}
    },
    async updateSafe() {
      const localSafe=()=>!closing&&!paperEnabled()&&!paperTask&&!paper.active()&&!optionsTask&&optionPaperFlatForUpdate(database())
      try{
        if(!localSafe())return false
        const access=credentials()
        if(!access)return true
        const account=await client(access).portfolio()
        const current=credentials()
        return current?.key===access.key&&current?.secret===access.secret&&brokerFlatForUpdate(account)&&localSafe()
      }catch{return false}
    },
    replay: {
      reports(from: string, through: string) {
        return database().prepare('SELECT value FROM us_scan_reports WHERE at BETWEEN ? AND ? ORDER BY at, id')
          .all(from + 'T00:00:00Z', through + 'T23:59:59.999Z').map(row => JSON.parse(String(row.value)) as UsScanReport)
      },
      day(at: string) { return marketDate.format(new Date(at)) },
      regular(exchange: UsExchange, day: string) {
        const row = database().prepare('SELECT open, close FROM us_replay_sessions WHERE exchange = ? AND day = ?').get(exchange, day)
        return row ? { open: Number(row.open), close: Number(row.close) } : null
      },
      bars(symbol: string, day: string, feed: UsScanSettings['feed']) {
        return database().prepare('SELECT value FROM us_replay_bars WHERE symbol = ? AND day = ? AND feed = ? ORDER BY start')
          .all(symbol, day, feed).map(row => JSON.parse(String(row.value)) as ReplayBar)
      },
    },
    async serve(request: IncomingMessage, response: ServerResponse) {
      if (request.url?.split('?')[0] !== usMarketPath) return false
      response.setHeader('Cache-Control', 'no-store')
      const reply = (status: number, body: unknown) =>
        response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body))
      const overviewRead = request.method === 'GET' && [usMarketPath + '?overview=1', usMarketPath + '?search=1', usMarketPath + '?options=1'].includes(request.url ?? '') && uiRequest(request)
      if ((!localBulletinRequest(request) && !overviewRead) || !uiRequest(request)) {
        reply(403, { error: 'ABD piyasasına yerel uygulamadan erişilebilir.' })
        return true
      }
      try {
        if (request.method === 'GET') {
          if (request.url === usMarketPath + '?search=1') { reply(200, catalog().assets.map(({symbol,name,exchange}) => ({symbol,name,exchange}))); return true }
          if (request.url === usMarketPath + '?overview=1') { reply(200, overview()); return true }
          if (request.url === usMarketPath + '?modelPortfolio=1') { reply(200, modelView()); return true }
          if (request.url === usMarketPath + '?screen=1') { reply(200, screen()); return true }
          if (request.url === usMarketPath + '?scan=1') { reply(200, scanView()); return true }
          if (request.url === usMarketPath + '?paper=1') { reply(200, paperSettings()); return true }
          if (request.url === usMarketPath + '?notices=1') { reply(200, notices.view()); return true }
          if (request.url === usMarketPath + '?options=1') {
            const access=optionAccess(request)
            if(!access){reply(403,{error:'Opsiyon erişimi doğrulanamadı.'});return true}
            reply(200,{...optionsView(),access,generatedAt:new Date().toISOString()});return true
          }
          if (request.url === usMarketPath + '?forward=1') { reply(200, forward.view(Date.now(), forwardError)); return true }
          if (request.url === usMarketPath + '?forwardModels=1') { reply(200, forwardModels.view(Date.now())); return true }
          const market = view()
          reply(200, request.url === usMarketPath + '?progress=1' ? market.fundamentals : market)
        } else if (request.method === 'POST') {
          const { action, exchanges, symbol, feed, expiration, policy, settings, reportId, enabled, cohortId } = await readBody(request)
          if (action === 'exchanges') save('exchanges', selectedExchanges(exchanges))
          else if (action === 'refresh') await refresh()
          else if (action === 'freezeForwardModel') {
            const now = Date.now()
            const cohort = typeof cohortId === 'string' && /^[0-9a-f]{64}$/.test(cohortId) ?
              forward.cohorts(now).find(item => item.id === cohortId) : undefined
            if (!cohort || closing) throw new MarketInputError('İleri izleme arşivinden bir strateji ve veri grubu seç.')
            const { strategy, strategyVersion, decisionVersion, policyVersion, ruleVersion, feed } = cohort
            forwardModels.freeze({ strategy, strategyVersion, decisionVersion, policyVersion, ruleVersion, feed }, now)
            reply(200, forwardModels.view(now))
            return true
          }
          else if (action === 'account') {
            reply(200, await broker().portfolio())
            return true
          } else if (action === 'fundamental') {
            reply(200, await loadFundamental(selectedAsset(symbol).symbol, 'recent'))
            return true
          } else if (action === 'disclosureView' || action === 'refreshDisclosures') {
            const selected = selectedAsset(symbol).symbol
            const funds = read<UsFundamental>('sec/' + selected)
            if (!funds?.cik) throw new MarketInputError('Önce hissenin SEC finansallarını yükle.')
            if (action === 'refreshDisclosures' && (!secContact() || closing)) {
              throw new MarketInputError('SEC iletişim e-postasını ve yerel hizmeti kontrol et.')
            }
            reply(200, action === 'refreshDisclosures' ? await disclosures.refresh(funds.cik) : disclosures.view(funds.cik, Date.now()))
            return true
          } else if (action === 'fundamentalResearch' || action === 'openbb' || action === 'agents') {
            const selected = selectedAsset(symbol).symbol
            reply(200, action === 'fundamentalResearch' ? researchView(selected).view : await runResearch(selected, action))
            return true
          } else if (action === 'fundamentalPolicy') {
            savePolicy(policy)
            reply(200, screen())
            return true
          } else if (action === 'resetFundamentalPolicy') {
            savePolicy(defaultUsFundamentalPolicy())
            save('sec-auto-updates', true)
            reply(200, screen())
            return true
          } else if (action === 'disableFundamentalPolicy') {
            save('fundamental-policy', null)
            save('sec-auto-updates', false)
            reply(200, screen())
            return true
          } else if (action === 'scanSettings') {
            save('scan-settings', parseUsScanSettings(settings))
            attemptedSlot = ''
            reply(200, scanView())
            return true
          } else if (action === 'scan') {
            startScan(Date.now())
            reply(200, scanView())
            return true
          } else if (action === 'scanReport') {
            if (typeof reportId !== 'string' || !/^[0-9a-f-]{36}$/.test(reportId)) throw new MarketInputError('Bir tarama kaydı seç.')
            const report = readScan(reportId)
            if (!report) throw new MarketInputError('Tarama kaydı bulunamadı.')
            reply(200, report)
            return true
          } else if (action === 'paperLimits') {
            save('paper-risk-limits', parseUsPaperLimits(settings))
            reply(200, paperSettings())
            return true
          } else if (action === 'paperPreflight') {
            reply(200, await paperPreflight(symbol, reportId))
            return true
          } else if (action === 'paperMode') {
            setPaperMode(enabled)
            reply(200, paperSettings())
            return true
          } else if (action === 'paperReconcile') {
            startPaperWork(true)
            reply(200, paperSettings())
            return true
          } else if (action === 'noticePreferences') {
            if (!notices.save(settings)) throw new MarketInputError('Geçerli bildirim tercihlerini kaydet.')
            reply(200, notices.view())
            return true
          } else if (action === 'optionSettings') {
            options.saveSettings(settings)
            const pending = optionScan()
            if (pending?.state === 'RUNNING' && !options.settings().automatic) saveOptionScan(endOptionScan(pending,'CANCELLED',Date.now()))
            reply(200,{...optionsView(),access:optionAccess(request),generatedAt:new Date().toISOString()})
            return true
          } else if (action === 'optionBacktest') {
            reply(200,options.backtest(settings))
            return true
          } else if (action === 'optionRecommend') {
            const asset = selectedOptionAsset(symbol)
            const underlying=optionUnderlying(optionUniverse(),asset.symbol,Date.now())
            const job=optionScan()
            const source = (job?read<UsScanReport>('option-scan/source/'+job.scanId):undefined)??scanView().report??undefined
            const report=source?{...source,optionMarket:source.optionMarket??buildOptionMarket(source,archivedVix(source.publishedAt??source.at))}:undefined
            const row = report?.results.find(item => item.symbol === asset.symbol)
            const policy = activePolicy()
            const allowed = policy && policy.version === report?.policyVersion &&
              (underlying?.kind==='ETF'||evaluateUsFundamental(asset.symbol, read<UsFundamental>('sec/' + asset.symbol), policy, Date.now()).state === 'PASS')
            const provider=broker()
            const gate=await checkOptionEvents(provider,asset.symbol)
            const result=gate.status==='BLOCKED'?{action:'BEKLE',reason:gate.reasons.join(' '),recommendation:null}:
              await options.recommend(provider,asset,allowed?row:undefined,report,feed,expiration,
                ()=>!closing&&eventGateFresh(gate,asset.symbol,Date.now())&&!!calendarKey()&&calendarCurrent(eventCalendar(),Date.now()),gate)
            if (result.recommendation?.status === 'OPEN') notices.option(result.recommendation)
            reply(200, result)
            return true
          } else if (action === 'optionFollow') {
            startOptionWork(true)
            await optionsTask
            reply(200,{...optionsView(),access:optionAccess(request),generatedAt:new Date().toISOString()})
            return true
          } else if (action === 'history') {
            reply(200, await history(symbol, feed))
            return true
          } else if (action === 'optionChain') {
            const underlying = selectedOptionAsset(symbol).symbol
            if (feed !== 'indicative' && feed !== 'opra') throw new MarketInputError('Gösterge veya OPRA opsiyon akışını seç.')
            const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' }).format(new Date())
            const at = typeof expiration === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(expiration) ? Date.parse(expiration) : NaN
            if (typeof expiration !== 'string' || !Number.isFinite(at) || new Date(at).toISOString().slice(0, 10) !== expiration ||
              expiration < today || at > Date.parse(today) + 366 * 86_400_000) {
              throw new MarketInputError('Bugünden sonraki bir yıl içinden geçerli bir vade seç.')
            }
            reply(200, await broker().options(underlying, expiration, feed))
            return true
          } else if (action === 'fundamentalBatch') startFundamentalBatch()
          else if (action === 'refreshFundamentals') startFundamentalBatch(true)
          else if (action === 'fundamentalAutoUpdates') {
            if (typeof enabled !== 'boolean') throw new MarketInputError('Geçerli bir finansal güncelleme ayarı seç.')
            save('sec-auto-updates', enabled)
          }
          else if (action === 'stopFundamentalBatch') {
            if (batch?.state === 'running') batch.state = 'stopping'
          } else throw new MarketInputError('Geçersiz işlem.')
          reply(200, view())
        } else {
          response.setHeader('Allow', 'GET, POST')
          reply(405, { error: 'Desteklenmeyen işlem.' })
        }
      } catch (error) {
        const inputError = error instanceof MarketInputError || error instanceof UsPolicyError || error instanceof UsScanInputError ||
          error instanceof UsPaperRiskInputError || error instanceof UsOptionInputError || error instanceof UsForwardModelError
        const brokerError = error instanceof AlpacaRequestError || error instanceof SecRequestError || error instanceof UsResearchError
        reply(inputError ? 400 : brokerError ? 502 : 500, {
          error: inputError || brokerError ? error.message : 'ABD piyasa kaydı okunamadı veya güncellenemedi.',
        })
      }
      return true
    },
    async close() {
      closing = true
      if (timer) clearInterval(timer)
      scanController?.abort()
      rankingController?.abort()
      noticeController.abort()
      if (batch?.state === 'running') batch.state = 'stopping'
      await Promise.all([modelTask, rankingTask, batchTask, scanTask, paperTask, noticeTask, optionsTask, optionUniverseTask, optionCalendarTask, forwardTask, rangeTask, disclosureTask,
        disclosures.close(), researchTask?.catch(() => {})])
      db?.close()
      db = undefined
    },
  }
}
