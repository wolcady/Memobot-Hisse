import type { DatabaseSync } from 'node:sqlite'
import type { UsForwardRecord, UsForwardView, UsScanReport, UsStockFeed } from '../../shared/us-market.ts'
import { replayPlan, replayStep, validReplayLevels, type ReplayBar } from '../backtest/strategy-replay.ts'
import { validStockBar, type AlpacaBar, type alpacaPaperClient } from './alpaca.ts'
import { forwardModelExamples, usForwardCohortId } from './forward-models.ts'

export const usForwardSchema = `
  CREATE TABLE IF NOT EXISTS us_forward_records (
    id TEXT PRIMARY KEY, session TEXT NOT NULL, feed TEXT NOT NULL, published_at TEXT NOT NULL,
    next_check INTEGER, value TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS us_forward_due ON us_forward_records (next_check) WHERE next_check IS NOT NULL;
  CREATE INDEX IF NOT EXISTS us_forward_publication ON us_forward_records (published_at);
`
const rule = { version: 'us-forward-limit-v1', commissionBps: 2, slippageBps: 5, maxHoldBars: 12 }
const minute = 60_000
const day = 24 * 60 * minute
const feedWait = (feed: UsStockFeed) => (feed === 'sip' ? replayStep : 0) + 30_000
const iso = (at: number) => new Date(at).toISOString()

function collectBars(raw: readonly AlpacaBar[], cutoff: number, now: number): ReplayBar[] {
  const found = new Map<number, AlpacaBar>()
  const rejected = new Set<number>()
  for (const bar of raw) {
    const start = Date.parse(bar?.t ?? '')
    if (!Number.isFinite(start) || start % replayStep !== 0 || start + replayStep > cutoff || rejected.has(start)) continue
    if (!validStockBar(bar) || found.has(start)) {
      rejected.add(start)
      found.delete(start)
    } else found.set(start, bar)
  }
  return [...found].map(([start, bar]) => ({
    start: iso(start), end: iso(start + replayStep), observedAt: iso(now),
    open: bar.o, high: bar.h, low: bar.l, close: bar.c, volume: bar.v,
  }))
}

export function assessUsForward(record: UsForwardRecord, bars: readonly ReplayBar[], benchmark: readonly ReplayBar[], now: number) {
  const outcome = replayPlan({
    ...record, at: record.publishedAt, version: record.strategyVersion, order: 'LIMIT', bars, benchmark,
  }, record.rule, now)
  const available = new Map(bars.flatMap(bar => {
    const start = Date.parse(bar.start)
    const observed = Date.parse(bar.observedAt)
    return Date.parse(bar.end) === start + replayStep && observed >= start + replayStep && observed <= now ? [[start, observed] as const] : []
  }))
  const end = outcome.exitAt ? Date.parse(outcome.exitAt) : record.regular.close
  const wait = feedWait(record.feed)
  let latest = 0
  let late = false
  for (let start = record.firstBar; start < end; start += replayStep) {
    const stamp = available.get(start)
    if (stamp === undefined || stamp > now) {
      if (now < record.regular.close + day) {
        return { next: Math.max(now + 2 * minute, start + replayStep + wait), record }
      }
      return { next: null, record: { ...record, status: 'DATA_MISSING', coverage: 'INSUFFICIENT', resolvedAt: iso(now),
        outcome: { ...outcome, status: 'DATA_MISSING', detail: 'Beklenen seans mumu 24 saat içinde doğrulanamadı.' },
      } satisfies UsForwardRecord }
    }
    latest = Math.max(stamp, latest)
    late ||= stamp > start + replayStep + wait + 20 * minute
  }
  return { next: null, record: { ...record, outcome: { ...outcome, outcomeObservedAt: latest ? iso(latest) : null },
    status: outcome.status, coverage: outcome.status === 'DATA_MISSING' ? 'INSUFFICIENT' : late ? 'LATE' : 'TIMELY',
    resolvedAt: iso(now) } satisfies UsForwardRecord }
}

export function compareUsShadowScores(records: readonly UsForwardRecord[], now: number): NonNullable<UsForwardView['shadowComparison']> {
  const counts = new Map<string, number>()
  for (const row of records) counts.set(row.id, (counts.get(row.id) ?? 0) + 1)
  const groups = new Map<string, UsForwardRecord[]>()
  for (const row of records) {
    const preview = row.combinedPreview
    if (counts.get(row.id) !== 1 || preview?.version !== 'us-combined-shadow-1' || preview.status !== 'SHADOW' ||
      !Number.isFinite(preview.score) || preview.score < 0 || preview.score > 100 ||
      !forwardModelExamples([row], now).length) continue
    const key = JSON.stringify([row.strategy, row.strategyVersion, row.decisionVersion, row.policyVersion, row.rule.version, row.feed, preview.version])
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  const summarize = (rows: UsForwardRecord[]) => ({
    sample: rows.length,
    winPercent: rows.length ? 100 * rows.filter(row => row.outcome!.netR! > 0).length / rows.length : null,
    meanNetR: rows.length ? rows.reduce((sum, row) => sum + row.outcome!.netR!, 0) / rows.length : null,
  })
  return [...groups.values()].map(rows => {
    const first = rows[0]
    const market = (state: string) => rows.filter(row => row.marketContextPreview?.version === 'us-market-context-shadow-1' &&
      row.marketContextPreview.state === state)
    return {
      cohort: { strategy: first.strategy, strategyVersion: first.strategyVersion, decisionVersion: first.decisionVersion,
        policyVersion: first.policyVersion, ruleVersion: first.rule.version, feed: first.feed },
      combinedVersion: first.combinedPreview!.version,
      sample: rows.length, sessions: new Set(rows.map(row => row.session)).size,
      technicalHigh: summarize(rows.filter(row => row.score / 85 * 100 >= 80)),
      technicalLow: summarize(rows.filter(row => row.score / 85 * 100 < 80)),
      combinedHigh: summarize(rows.filter(row => row.combinedPreview!.score >= 80)),
      combinedLow: summarize(rows.filter(row => row.combinedPreview!.score < 80)),
      marketOn: summarize(market('RISK_ON')), marketOff: summarize(market('RISK_OFF')), marketMixed: summarize(market('MIXED')),
    }
  }).sort((a, b) => b.sample - a.sample)
}

export function startUsForward(database: () => DatabaseSync) {
  function enroll(report: UsScanReport, sessions: readonly ({ exchange: UsForwardRecord['exchange']; day: string } & UsForwardRecord['regular'])[]) {
    const publishedAt = report.publishedAt
    const published = Date.parse(publishedAt ?? '')
    if (!publishedAt || !Number.isFinite(published)) return
    const sql = database().prepare(`
      INSERT OR IGNORE INTO us_forward_records(id, session, feed, published_at, next_check, value) VALUES (?, ?, ?, ?, ?, ?)
    `)
    for (const row of report.results) {
      const decision = row.decision
      const plan = decision?.plan
      const id = decision?.episode?.id
      const bounds = sessions.find(session => session.exchange === row.exchange)
      if (!bounds || !decision || decision.direction !== 'AL' || decision.score === null || !id || !plan || decision.episode?.state === 'CONTINUES' ||
        plan.entry === null || plan.stop === null || plan.target === null || !validReplayLevels(plan.entry, plan.stop, plan.target)) continue
      const firstBar = bounds.open + Math.max(0, Math.ceil((published - bounds.open) / replayStep)) * replayStep
      if (published < bounds.open || firstBar + replayStep > bounds.close) continue
      const record: UsForwardRecord = {
        id, scanId: report.id, symbol: row.symbol, exchange: row.exchange, feed: report.settings.feed, session: bounds.day,
        publishedAt, decisionVersion: decision.version, policyVersion: report.policyVersion, strategy: plan.strategy,
        strategyVersion: plan.version, score: decision.score, combinedPreview: decision.combinedPreview,
        marketContextPreview: decision.marketContextPreview, entry: plan.entry, stop: plan.stop, target: plan.target, rule,
        firstBar, regular: { open: bounds.open, close: bounds.close }, status: 'OPEN', coverage: 'PENDING', outcome: null, resolvedAt: null,
      }
      sql.run(id, record.session, record.feed, publishedAt, firstBar + replayStep + feedWait(record.feed), JSON.stringify(record))
    }
  }

  async function follow(provider: ReturnType<typeof alpacaPaperClient> | undefined, now: number) {
    const sql = database()
    const due = sql.prepare('SELECT session, feed FROM us_forward_records WHERE next_check <= ? ORDER BY next_check LIMIT 1').get(now)
    if (!due) return
    const records = sql.prepare(`
      SELECT value FROM us_forward_records WHERE session = ? AND feed = ? AND next_check <= ? ORDER BY next_check LIMIT 20
    `).all(due.session, due.feed, now).map(row => JSON.parse(String(row.value)) as UsForwardRecord)
    if (!records.length) return
    const { feed, session } = records[0]
    const active = records.filter(item => now < item.regular.close + day)
    let error: unknown
    if (provider && active.length) {
      try {
        const cutoff = Math.min(now - feedWait(feed), Math.max(...active.map(item => item.regular.close)))
        const symbols = [...new Set([...active.map(item => item.symbol), 'SPY'])]
        const raw = await provider.intraday(symbols, feed, session, iso(cutoff))
        const observed = Math.max(now, Date.now())
        const earliest = Math.min(...active.map(item => item.firstBar))
        const insert = sql.prepare('INSERT OR IGNORE INTO us_replay_bars(symbol, day, feed, start, value) VALUES (?, ?, ?, ?, ?)')
        sql.exec('BEGIN IMMEDIATE')
        try {
          for (const symbol of symbols) for (const bar of collectBars(raw.get(symbol) ?? [], cutoff, observed)) {
            if (Date.parse(bar.start) >= earliest) insert.run(symbol, session, feed, bar.start, JSON.stringify(bar))
          }
          sql.exec('COMMIT')
        } catch (failure) {
          sql.exec('ROLLBACK')
          throw failure
        }
      } catch (failure) { error = failure }
    }
    const read = sql.prepare('SELECT value FROM us_replay_bars WHERE day = ? AND feed = ? AND symbol = ? ORDER BY start')
    const bars = (symbol: string) => read.all(session, feed, symbol).map(row => JSON.parse(String(row.value)) as ReplayBar)
    const benchmark = bars('SPY')
    const update = sql.prepare('UPDATE us_forward_records SET next_check = ?, value = ? WHERE id = ? AND next_check <= ?')
    const assessed = Math.max(now, Date.now())
    for (const record of records) {
      const result = assessUsForward(record, bars(record.symbol), benchmark, assessed)
      update.run(result.next, JSON.stringify(result.record), record.id, now)
    }
    if (error) throw error
    if (!provider && active.length) throw new Error('ABD ileri izleme, Alpaca veri bağlantısını bekliyor.')
  }

  function view(now: number, error: string | null): UsForwardView {
    const sql = database()
    const since = iso(now - 90 * day)
    const records = sql.prepare('SELECT value FROM us_forward_records WHERE published_at >= ? ORDER BY published_at DESC, id LIMIT 30')
      .all(since).map(row => JSON.parse(String(row.value)) as UsForwardRecord)
    const summary = sql.prepare(`
      SELECT json_extract(value, '$.coverage') AS coverage, json_extract(value, '$.status') AS status, COUNT(*) AS count
      FROM us_forward_records WHERE published_at >= ? GROUP BY coverage, status
    `).all(since)
    const totals = { pending: 0, timely: 0, late: 0, insufficient: 0, noTrigger: 0 }
    for (const row of summary) {
      const count = Number(row.count)
      if (row.coverage === 'PENDING') totals.pending += count
      if (row.coverage === 'TIMELY' && row.status !== 'NO_TRIGGER') totals.timely += count
      if (row.coverage === 'LATE') totals.late += count
      if (row.coverage === 'INSUFFICIENT') totals.insufficient += count
      if (row.status === 'NO_TRIGGER') totals.noTrigger += count
    }
    const comparisonRecords = sql.prepare("SELECT value FROM us_forward_records WHERE published_at >= ? AND json_extract(value, '$.coverage') = 'TIMELY' AND json_type(value, '$.combinedPreview.score') IN ('integer','real')").all(since)
      .map(row => JSON.parse(String(row.value)) as UsForwardRecord)
    return { rule, error, totals, cohorts: cohorts(now), records, shadowComparison: compareUsShadowScores(comparisonRecords, now) }
  }

  function cohorts(now: number) {
    const rows = database().prepare(`
      WITH evidence AS (
        SELECT session, feed, json_extract(value, '$.strategy') AS strategy,
          json_extract(value, '$.strategyVersion') AS strategyVersion, json_extract(value, '$.decisionVersion') AS decisionVersion,
          json_extract(value, '$.policyVersion') AS policyVersion, json_extract(value, '$.rule.version') AS ruleVersion,
          json_extract(value, '$.outcome.netR') AS netR,
          json_extract(value, '$.outcome.ambiguous') AS ambiguous
        FROM us_forward_records WHERE published_at >= ? AND json_extract(value, '$.coverage') = 'TIMELY'
      )
      SELECT strategy, strategyVersion, decisionVersion, policyVersion, ruleVersion, feed, COUNT(*) AS sample,
        COUNT(DISTINCT session) AS sessions, AVG(netR > 0) * 100 AS winPercent, AVG(netR) AS meanNetR,
        SUM(COALESCE(ambiguous, 0)) AS conservativeStops
      FROM evidence WHERE netR IS NOT NULL GROUP BY strategy, strategyVersion, decisionVersion, policyVersion, ruleVersion, feed
      ORDER BY sample DESC, strategy, strategyVersion, decisionVersion, policyVersion, ruleVersion, feed
    `).all(iso(now - 90 * day)) as unknown as Omit<UsForwardView['cohorts'][number], 'id'>[]
    return rows.map(row => ({ ...row, id: usForwardCohortId(row) }))
  }
  return { enroll, follow, view, cohorts }
}
