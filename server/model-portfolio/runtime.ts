import { DatabaseSync } from 'node:sqlite'
import { resolve } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { modelPortfolioPath } from '../../shared/model-portfolio.ts'
import type { ModelPortfolioAccount, ModelPortfolioCandidate, ModelPortfolioLiquidity, ModelPortfolioRevision, ModelPortfolioView } from '../../shared/model-portfolio.ts'
import type { MonitorReport } from '../../shared/monitor.ts'
import { iso, localDay, monday, shiftDay } from '../bist/calendar.ts'
import { adjacentSession, sessionFor, weekEnd } from '../monitor/calendar.ts'
import type { BistGuardObservation } from '../../shared/model-portfolio.ts'
import { observeBistModel } from '../risk/observe.ts'
import type { GuardState } from '../risk/cycle.ts'
import { guardBlocksNewRisk } from '../../shared/risk-guard.ts'
import { shadowMinimumTurnover } from '../../shared/daily-analysis.ts'
import { sessionDates } from '../analysis/market.ts'
import { verifiedSessionMargins } from '../research/margin.ts'
import { uiRequest } from '../ui-request.ts'
import { modelPortfolioPlan } from './plan.ts'
import { initialModelAccount, settleModelPortfolio } from './account.ts'
import type { SessionPrice } from './account.ts'

const previewRules = { size: 8, positionLimit: 0.15, sectorLimit: 0.30, replacementGain: 5 }

export function modelPortfolioPreview(reports: readonly MonitorReport[]): ModelPortfolioView {
  const closes = reports.filter(row => row.kind === 'CLOSE')
    .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate) || b.publishedAt.localeCompare(a.publishedAt))
  const close = closes.find(row => weekEnd(row.sessionDate)) ?? closes[0]
  if (!close) return { state: 'POLICY_PENDING', preview: null }
  const candidates = new Map(close.candidates.filter(row => row.publishedAt <= close.publishedAt && row.sector)
    .map(row => [row.symbol, {
      symbol: row.symbol, sector: row.sector!, score: row.combinedScore,
      decision: 'BUY' as const, reason: row.reasons.at(-1) ?? 'Kapanış raporundaki aday.',
    }]))
  const plan = modelPortfolioPlan([], [...candidates.values()], previewRules)
  return {
    state: 'POLICY_PENDING',
    preview: { day: close.sessionDate, priceAt: close.dataAt, rules: previewRules,
      candidateCount: candidates.size, ...plan },
  }
}

export function archivedModelPrice(db: DatabaseSync, symbol: string, day: string, cutoff: string): SessionPrice | null {
  const row = db.prepare('SELECT value FROM research_prices WHERE symbol=? AND day=? AND observed<=?').get(symbol, day, cutoff)
  if (!row) return null
  const bar = JSON.parse(String(row.value)) as SessionPrice
  if (symbol === 'XU100') return bar
  const limit = verifiedSessionMargins(db, day, cutoff)[symbol]
  return { ...bar, ...(limit && { upper: limit.upper, lower: limit.lower }) }
}

export function archivedModelLiquidity(db: DatabaseSync, symbol: string, day: string, cutoff: string): ModelPortfolioLiquidity {
  const required = sessionDates(day, 20)
  const rows = db.prepare('SELECT day,value FROM research_prices WHERE symbol=? AND day>=? AND day<=? AND observed<=?')
    .all(symbol, required[0], day, cutoff)
  const byDay = new Map(rows.map(row => [String(row.day), JSON.parse(String(row.value)) as SessionPrice]))
  const turnovers = required.flatMap(session => {
    const row = byDay.get(session)
    if (!row || row.volume === null || row.volume < 0 || row.close <= 0) return []
    const turnover = row.close * row.volume
    return Number.isFinite(turnover) ? [turnover] : []
  }).sort((a, b) => a - b)
  const middle = Math.floor(turnovers.length / 2)
  const medianTurnover = turnovers.length === 20 ? (turnovers[middle - 1] + turnovers[middle]) / 2 : null
  return { symbol, sample: turnovers.length, medianTurnover, status: medianTurnover === null ? 'MISSING_HISTORY' :
    medianTurnover < shadowMinimumTurnover ? 'BELOW_FLOOR' : 'PASSED' }
}

interface PortfolioSources {
  dates: () => string[]
  reports: (day: string) => MonitorReport[]
  price: (symbol: string, day: string, cutoff: string) => SessionPrice | null
  liquidity?: (symbol: string, day: string, cutoff: string) => ModelPortfolioLiquidity
  clock?: () => number
  file?: string
  auto?: boolean
  /** V6-RSK-006 guard durumu. Verilmezse gozlem hic calismaz; tur aynen eskisi gibi isler. */
  guard?: GuardState
}

export function startModelPortfolio({ dates, reports, price, liquidity, clock = Date.now,
  file = resolve('runtime', 'bist-model-portfolio.sqlite'), auto = true, guard }: PortfolioSources) {
  let db: DatabaseSync | undefined
  function open() {
    if (db) return db
    const created = new DatabaseSync(file)
    try {
      created.exec(`
        PRAGMA busy_timeout=3000;
        CREATE TABLE IF NOT EXISTS model_account(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS model_revisions(week TEXT PRIMARY KEY, day TEXT NOT NULL, value TEXT NOT NULL);
      `)
      return db = created
    } catch (error) {
      created.close()
      throw error
    }
  }
  let lastGuardObservation: BistGuardObservation | null = null
  /**
   * Gozlem kaydini gorunume uygun sade bir sekle indirger. Yazilip okunmayan kayit dogrulanamaz.
   * `enforced: true` (26.12.2026, V6-XPH-0041, sahip onayi "2 sonra 1 yapalim"): guard artik
   * cagiranda (asagida) yeni BUY kararlarini gercekten durdurur, yalniz hukmunu kaydetmez.
   */
  function summarize(observation: ReturnType<typeof observeBistModel>): BistGuardObservation {
    const pool = observation.outcome?.result.pools[0]
    return {
      at: iso(clock()), enforced: true,
      mode: observation.outcome?.modes.BIST ?? null,
      skipped: observation.skipped ?? null,
      reasons: pool?.reasons ?? [],
      lossFraction: pool?.lossFraction ?? null,
    }
  }

  function account(): ModelPortfolioAccount {
    const row = open().prepare('SELECT value FROM model_account WHERE id=1').get()
    return row ? JSON.parse(String(row.value)) : initialModelAccount()
  }
  function revisions(limit = 52): ModelPortfolioRevision[] {
    return open().prepare('SELECT value FROM model_revisions ORDER BY week DESC LIMIT ?').all(limit)
      .map(row => JSON.parse(String(row.value)))
  }
  function tick() {
    const now = clock()
    const cutoff = iso(now)
    const today = localDay(now)
    const recent = dates().filter(day => day <= today && day >= shiftDay(today, -7) && weekEnd(day))
    const close = recent.flatMap(reports).filter(report => report.kind === 'CLOSE' && report.publishedAt <= cutoff &&
      report.dataAt && report.dataAt <= report.publishedAt && localDay(Date.parse(report.dataAt)) === report.sessionDate)
      .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate))[0]
    const sql = open()
    sql.exec('BEGIN IMMEDIATE')
    try {
      let balance = account()
      const last = revisions(1)[0]
      if (last && !last.settledAt) {
        const execution = sessionFor(last.executeDay)
        if (execution && execution.closeAt <= cutoff) {
          const symbols = new Set([...balance.positions, ...last.decisions].map(row => row.symbol))
          const prices = new Map([...symbols].flatMap(symbol => {
            const row = price(symbol, last.executeDay, cutoff)
            return row ? [[symbol, row] as const] : []
          }))
          const ready = last.decisions.filter(row => row.action !== 'TUT').every(row => {
            const bar = prices.get(row.symbol)
            return bar && Number.isFinite(bar.upper) && Number.isFinite(bar.lower)
          })
          const deadline = adjacentSession(last.executeDay, 1)?.closeAt
          if (ready || (deadline && deadline <= cutoff)) {
            const settled = settleModelPortfolio(balance, last, prices, cutoff)
            balance = settled.account
            sql.prepare('INSERT OR REPLACE INTO model_account VALUES (1,?)').run(JSON.stringify(balance))
            const settlement = { ...settled.revision, settledBenchmark: price('XU100', last.executeDay, cutoff)?.close ?? null }
            sql.prepare('UPDATE model_revisions SET value=? WHERE week=?').run(JSON.stringify(settlement), last.week)
          } else { sql.exec('COMMIT'); return }
        } else { sql.exec('COMMIT'); return }
      }
      const nextSession = close && adjacentSession(close.sessionDate, 1)
      if (close && nextSession && close.publishedAt < nextSession.openAt &&
        (last ? monday(close.sessionDate) > last.week : cutoff < nextSession.openAt)) {
        const decisionCutoff = iso(Math.min(now, Date.parse(nextSession.openAt) - 1))
        const marks = new Map(balance.positions.flatMap(position => {
          const bar = price(position.symbol, close.sessionDate, decisionCutoff)
          return bar && Number.isFinite(bar.close) && bar.close > 0 ? [[position.symbol, bar.close] as const] : []
        }))
        for (const row of balance.positions) {
          const mark = marks.get(row.symbol)
          if (mark !== undefined) { row.mark = mark; row.markDay = close.sessionDate }
        }
        balance.value = balance.cash + balance.positions.reduce((sum, row) => sum + row.units * row.mark, 0)
        // V6-RSK-006 guard entegrasyonu: artik gozlem modunda degil, zorlar (sahip karari
        // 26.12.2026, "2 sonra 1 yapalim" onayi; V6-XPH-0041). Marklar zaten yukarida hesaplandi,
        // bu yuzden ek fiyat okumasi yok. Fail-closed: guard yapilandirilmamissa davranis degismez;
        // hukum alinamiyorsa (outcome null/skipped) veya degerlendirme patlarsa da blok uygulanir.
        // Yalniz yeni BUY kararlarini durdurur; mevcut pozisyon/EXIT/HOLD/WAIT_DATA etkilenmez.
        let blockedByGuard = false
        if (guard) {
          try {
            const complete = marks.size === balance.positions.length
            const previous = adjacentSession(close.sessionDate, -1)
            const priorClose = previous ? dailyMark(previous.date) : null
            const observation = observeBistModel(guard, {
              now, tradingDay: close.sessionDate, cashMajor: balance.cash,
              positions: balance.positions.map(row => ({ symbol: row.symbol, quantity: row.units })),
              // Eksik mark varsa hicbir mark gecilmez: kismi bir degerleme ozkaynak degildir.
              marks: complete ? Object.fromEntries([...marks].map(([symbol, value]) =>
                [symbol, { priceMinor: Math.round(value * 100), observedAt: decisionCutoff, source: 'bist-model-archive' }])) : {},
              observedAt: decisionCutoff,
              startOfDayMajor: priorClose?.complete ? priorClose.value : null,
            })
            lastGuardObservation = summarize(observation)
            blockedByGuard = guardBlocksNewRisk(observation.outcome?.modes.BIST ?? null)
          } catch {
            lastGuardObservation = { at: iso(clock()), enforced: true, mode: null, skipped: 'OBSERVATION_ERROR', reasons: [], lossFraction: null }
            blockedByGuard = true
          }
        }
        const holdings = balance.positions.map(row => ({ ...row, weight: row.units * row.mark / balance.value }))
        const candidates = new Map<string, ModelPortfolioCandidate>(close.candidates.filter(row =>
          row.sector && row.publishedAt <= close.publishedAt &&
          !close.outcomes.some(outcome => outcome.symbol === row.symbol && outcome.status === 'STOP_SEEN'))
          .map(row => [row.symbol, { symbol: row.symbol, sector: row.sector!, score: row.combinedScore,
            decision: 'BUY', reason: row.reasons.at(-1) ?? 'Kapanış raporundaki geçerli aday.' }]))
        const held = new Set(balance.positions.map(position => position.symbol))
        const liquidityChecks = liquidity ? [...candidates.keys()].filter(symbol => !held.has(symbol))
          .map(symbol => liquidity(symbol, close.sessionDate, decisionCutoff)) : []
        const needBars = liquidityChecks.some(row => row.status === 'MISSING_HISTORY')
        if (needBars && !liquidityChecks.some(row => row.status === 'PASSED') && cutoff < nextSession.preOpenAt) {
          sql.exec('COMMIT')
          return
        }
        for (const check of liquidityChecks) if (check.status !== 'PASSED') candidates.delete(check.symbol)
        for (const position of balance.positions) {
          const mark = marks.get(position.symbol)
          const stopped = mark !== undefined && position.stop !== null && mark <= position.stop
          const current = candidates.get(position.symbol)
          candidates.set(position.symbol, { symbol: position.symbol, sector: position.sector, score: current?.score ?? null,
            decision: stopped ? 'EXIT' : mark === undefined ? 'WAIT_DATA' : 'HOLD',
            reason: stopped ? 'Haftalık revizyonda kapanış stop seviyesinin altında veya eşitinde.' :
              mark === undefined ? 'Doğrulanmış kapanış yok; pozisyon korunuyor.' :
                current?.reason ?? 'Kesin çıkış koşulu oluşmadı; pozisyon korunuyor.' })
        }
        // A stale mark may change budget calculations. Keep existing holdings and allow verified exits.
        // Risk guard blocks only new BUY decisions (XPH-0041); existing holdings/exits are unaffected.
        const eligible = [...candidates.values()].filter(row =>
          (marks.size === holdings.length || row.decision !== 'BUY') && (!blockedByGuard || row.decision !== 'BUY'))
        const plan = modelPortfolioPlan(holdings, eligible, previewRules)
        const stops = Object.fromEntries(close.candidates.filter(row => Number.isFinite(row.stop) && row.stop > 0)
          .map(row => [row.symbol, row.stop]))
        const revision: ModelPortfolioRevision = { week: monday(close.sessionDate), day: close.sessionDate,
          executeDay: nextSession.date, recordedAt: cutoff, sourceReport: close.id, sourcePolicy: 'monitor-legacy-1',
          decisions: plan.decisions, liquidityChecks, settledAt: null, fills: [], value: null, cash: null,
          benchmark: price('XU100', close.sessionDate, decisionCutoff)?.close ?? null, stops }
        sql.prepare('INSERT OR IGNORE INTO model_revisions VALUES (?,?,?)').run(revision.week, revision.day, JSON.stringify(revision))
        sql.prepare('INSERT OR REPLACE INTO model_account VALUES (1,?)').run(JSON.stringify(balance))
      }
      sql.exec('COMMIT')
    } catch (error) { sql.exec('ROLLBACK'); throw error }
  }
  function dailyMark(day: string) {
    const balance = account()
    const cutoff = iso(clock())
    const session = sessionFor(day)
    if (!session || session.closeAt > cutoff || balance.positions.some(row => row.entryDay > day)) return null
    const bars = balance.positions.map(row => price(row.symbol, day, cutoff))
    const benchmark = price('XU100', day, cutoff)?.close ?? null
    const complete = bars.every(bar => bar && Number.isFinite(bar.close) && bar.close > 0)
    const value = balance.cash + balance.positions.reduce((sum, row, index) => sum + row.units * (bars[index]?.close ?? row.mark), 0)
    return { day, value, benchmark, complete }
  }
  const timer = auto ? setInterval(() => {
    try { tick() } catch (error) { console.error('Model portföy haftalık görevi başarısız:', error) }
  }, 60_000) : undefined
  timer?.unref()
  return {
    tick,
    dailyMark,
    view(): ModelPortfolioView {
      const now = clock()
      const today = localDay(now)
      const history = revisions()
      const latest = history[0]
      let session = sessionFor(today) ?? adjacentSession(today, 1)
      while (session && (!weekEnd(session.date) || (latest && session.date <= latest.day))) {
        session = adjacentSession(session.date, 1)
      }
      return { ...modelPortfolioPreview(dates().slice(0, 10).flatMap(reports)), state: 'RUNNING', account: account(),
        revisions: history, riskGuard: lastGuardObservation,
        nextReview: session ? { sessionDate: session.date, closeAt: session.closeAt } : null }
    },
    stop() { clearInterval(timer); db?.close(); db = undefined },
  }
}

export function serveModelPortfolio(request: IncomingMessage, response: ServerResponse,
  view: () => ModelPortfolioView) {
  if (request.url?.split('?')[0] !== modelPortfolioPath) return false
  response.setHeader('Cache-Control', 'no-store')
  if (!uiRequest(request)) response.writeHead(403).end()
  else if (request.method !== 'GET') response.writeHead(405, { Allow: 'GET' }).end()
  else {
    try {
      const body = JSON.stringify(view())
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(body)
    } catch {
      response.writeHead(503).end()
    }
  }
  return true
}
