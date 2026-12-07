import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { UsForwardCohort, UsForwardModelView, UsForwardRecord, UsFrozenForwardModel } from '../../shared/us-market.ts'

export const usForwardModelSchema = `
  CREATE TABLE IF NOT EXISTS us_forward_models (
    id TEXT PRIMARY KEY, frozen_at TEXT NOT NULL, value TEXT NOT NULL
  );
`
const day = 86_400_000
const windowDays = 45
const minimumSamples = 30
const minimumSessions = 10
const minimumBucketSize = 5
const bucketPrior = 12
const version = 'us-forward-score-calibration-v1'
const marketDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', dateStyle: 'short' })
const iso = (time: number) => new Date(time).toISOString()
const plusDays = (date: string, amount: number) => iso(Date.parse(date + 'T12:00:00Z') + amount * day).slice(0, 10)
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const mean = (values: readonly number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null

export class UsForwardModelError extends Error {}

export function usForwardCohortId({ strategy, strategyVersion, decisionVersion, policyVersion, ruleVersion, feed }: UsForwardCohort) {
  return hash([strategy, strategyVersion, decisionVersion, policyVersion, ruleVersion, feed])
}

export function forwardModelExamples(records: readonly UsForwardRecord[], asOf: number) {
  return records.flatMap(row => {
    const r = row.outcome?.netR
    const published = Date.parse(row.publishedAt)
    const entry = Date.parse(row.outcome?.entryAt ?? '')
    const exit = Date.parse(row.outcome?.exitAt ?? '')
    const observed = Date.parse(row.outcome?.outcomeObservedAt ?? '')
    const resolved = Date.parse(row.resolvedAt ?? '')
    if (row.coverage !== 'TIMELY' || !Number.isFinite(row.score) || row.score < 0 || row.score > 100 ||
      typeof r !== 'number' || !Number.isFinite(r) ||
      !(published <= entry && entry < exit && exit <= observed && observed <= resolved && resolved <= asOf)) return []
    return [{ id: row.id, session: row.session, score: row.score, win: r > 0 ? 1 : 0, observed, r }]
  })
}
type Example = ReturnType<typeof forwardModelExamples>[number]

function matchingCohort(row: UsForwardRecord, cohort: UsForwardCohort) {
  return row.strategy === cohort.strategy && row.strategyVersion === cohort.strategyVersion &&
    row.decisionVersion === cohort.decisionVersion && row.policyVersion === cohort.policyVersion &&
    row.rule.version === cohort.ruleVersion && row.feed === cohort.feed
}

function uniqueRecords(records: readonly UsForwardRecord[]) {
  const counts = new Map<string, number>()
  for (const row of records) counts.set(row.id, (counts.get(row.id) ?? 0) + 1)
  return records.filter(row => counts.get(row.id) === 1)
}

export function fitUsForwardModel(cohort: UsForwardCohort, records: readonly UsForwardRecord[], now: number): UsFrozenForwardModel {
  const examples = forwardModelExamples(uniqueRecords(records.filter(row =>
    matchingCohort(row, cohort) && Date.parse(row.publishedAt) >= now - 90 * day)), now)
  const trainingSessions = new Set(examples.map(row => row.session)).size
  if (examples.length < minimumSamples || trainingSessions < minimumSessions) {
    throw new UsForwardModelError('Modeli sabitlemek için en az 30 uygun kapanış ve 10 farklı seans gerekli.')
  }
  const wins = examples.reduce((count, row) => count + row.win, 0)
  if (wins === 0 || wins === examples.length) throw new UsForwardModelError('Eğitim için hem kazanç hem de kazançsız sonuç gerekli.')
  const baselineProbability = (wins + 1) / (examples.length + 2)
  const minimums = [0, 70, 80]
  const buckets = minimums.map((minimum, index) => {
    const group = examples.filter(item => item.score >= minimum && item.score < (minimums[index + 1] ?? Infinity))
    const sample = group.length
    const probability = sample < minimumBucketSize ? baselineProbability :
      (group.reduce((total, item) => total + item.win, 0) + baselineProbability * bucketPrior) / (sample + bucketPrior)
    return { minimum, sample, probability, shadowPoints: Math.round((probability - baselineProbability) * 15) }
  })
  if (buckets.filter(bucket => bucket.sample >= minimumBucketSize).length < 2) {
    throw new UsForwardModelError('Puanın katkısını ölçmek için iki puan aralığında en az beşer kapanış gerekli.')
  }
  const evaluateFrom = plusDays(marketDay.format(now), 1)
  return {
    id: usForwardCohortId(cohort), cohort, version, frozenAt: iso(now), trainingFrom: iso(now - 90 * day),
    evaluateFrom, evaluateThrough: plusDays(evaluateFrom, windowDays - 1),
    trainingFingerprint: hash(examples.sort((a, b) => a.id.localeCompare(b.id))),
    trainingSample: examples.length, trainingSessions, baselineProbability, buckets,
  }
}

export function assessUsForwardModel(model: UsFrozenForwardModel, records: readonly UsForwardRecord[], now: number) {
  const frozen = Date.parse(model.frozenAt)
  const cutoffDay = plusDays(model.evaluateThrough, 1)
  const examples: Example[] = forwardModelExamples(uniqueRecords(records.filter(row =>
    matchingCohort(row, model.cohort) && row.session >= model.evaluateFrom && row.session <= model.evaluateThrough && Date.parse(row.publishedAt) > frozen &&
    row.resolvedAt !== null && Number.isFinite(Date.parse(row.resolvedAt)) && marketDay.format(Date.parse(row.resolvedAt)) <= cutoffDay)), now)
  const bySession = new Map<string, number[]>()
  const baselineLoss: number[] = []
  const modelLoss: number[] = []
  for (const { score, session, win } of examples) {
    const probability = [...model.buckets].reverse().find(bucket => score >= bucket.minimum)?.probability ?? model.baselineProbability
    const baseline = (win - model.baselineProbability) ** 2
    const modeled = (win - probability) ** 2
    baselineLoss.push(baseline)
    modelLoss.push(modeled)
    const gains = bySession.get(session) ?? []
    gains.push(baseline - modeled)
    bySession.set(session, gains)
  }
  const baselineBrier = mean(baselineLoss)
  const modelBrier = mean(modelLoss)
  const pairedSessionGain = mean([...bySession.values()].map(values => mean(values)!))
  const sample = examples.length
  const sessions = bySession.size
  const finished = marketDay.format(now) > cutoffDay
  const state = !finished ? 'COLLECTING' : sample < minimumSamples || sessions < minimumSessions ? 'INSUFFICIENT' :
    baselineBrier !== null && modelBrier !== null && baselineBrier > modelBrier && (pairedSessionGain ?? 0) > 0 ? 'IMPROVED' : 'NO_GAIN'
  return { state, sample, sessions, baselineBrier, modelBrier, pairedSessionGain } satisfies UsForwardModelView['models'][number]['evaluation']
}

export function startUsForwardModels(database: () => DatabaseSync) {
  function matching(cohort: UsForwardCohort, from: string, through: string) {
    return database().prepare(`
      SELECT value FROM us_forward_records WHERE published_at BETWEEN ? AND ? AND feed = ?
        AND json_extract(value, '$.coverage') = 'TIMELY'
        AND json_extract(value, '$.strategy') = ? AND json_extract(value, '$.strategyVersion') = ?
        AND json_extract(value, '$.decisionVersion') = ? AND json_extract(value, '$.policyVersion') = ?
        AND json_extract(value, '$.rule.version') = ? AND json_type(value, '$.outcome.netR') IN ('integer', 'real')
    `).all(from, through, cohort.feed, cohort.strategy, cohort.strategyVersion, cohort.decisionVersion, cohort.policyVersion, cohort.ruleVersion)
      .map(row => JSON.parse(String(row.value)) as UsForwardRecord)
  }

  function freeze(cohort: UsForwardCohort, now: number) {
    const id = usForwardCohortId(cohort)
    if (database().prepare('SELECT 1 FROM us_forward_models WHERE id = ?').get(id)) {
      throw new UsForwardModelError('Bu sürüm ve veri akışı için model zaten sabitlenmiş.')
    }
    const model = fitUsForwardModel(cohort, matching(cohort, iso(now - 90 * day), iso(now)), now)
    const saved = database().prepare('INSERT OR IGNORE INTO us_forward_models(id, frozen_at, value) VALUES (?, ?, ?)')
      .run(model.id, model.frozenAt, JSON.stringify(model))
    if (!saved.changes) throw new UsForwardModelError('Bu sürüm ve veri akışı için model zaten sabitlenmiş.')
  }

  function view(now: number): UsForwardModelView {
    const models = database().prepare('SELECT value FROM us_forward_models ORDER BY frozen_at DESC LIMIT 20').all().map(row => {
      const model = JSON.parse(String(row.value)) as UsFrozenForwardModel
      const archiveThrough = plusDays(model.evaluateThrough, 2) + 'T00:00:00.000Z'
      const through = iso(now) < archiveThrough ? iso(now) : archiveThrough
      const evaluation = assessUsForwardModel(model, matching(model.cohort, model.frozenAt, through), now)
      return { model, evaluation }
    })
    return { minimumSamples, minimumSessions, models }
  }

  return { freeze, view }
}
