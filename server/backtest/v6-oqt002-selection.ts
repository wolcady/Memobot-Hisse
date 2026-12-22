/** OQT-002: bounded synthetic-only CALL/PUT contract-selection experiment. */
import { evaluateOqt001, type Oqt001Policy, type OptionCandidateSnapshot, type UqtEnvelope } from './v6-oqt001-independent.ts'

export type Oqt002SelectionProfile = {
  version: string
  targetAbsDelta: number
  targetCalendarDteDays: number
  targetSignedMoneynessBps: number
  minimumDisplayedSize: number
}
export type Oqt002Input = {
  decisionId: string
  asOf: string
  equity: UqtEnvelope
  candidates: readonly OptionCandidateSnapshot[]
  policy: Oqt001Policy
  profile: Oqt002SelectionProfile
}
export type Oqt002Reason = 'INVALID_INPUT' | 'POLICY_INVALID' | 'PROFILE_INVALID' | 'CANDIDATE_SET_EMPTY' |
  'CANDIDATE_SET_LIMIT_EXCEEDED' | 'DUPLICATE_CONTRACT_ID' | 'OQT001_VETO' | 'SIDE_MISMATCH' |
  'EVENT_CONTEXT_PRESENT' | 'INSUFFICIENT_DISPLAYED_SIZE' | 'NON_SYNTHETIC_COHORT'
export type Oqt002CandidateResult = {
  contractId: string | null
  status: 'ELIGIBLE' | 'VETOED'
  vetoReasons: string[]
  sourceId: string | null
  snapshotHash: string | null
  deltaDistance: number | null
  calendarDteDays: number | null
  signedMoneynessBps: number | null
  spreadBps: number | null
  minimumDisplayedSize: number | null
  rank: number | null
}
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const id = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(x)
const validPolicy = (p: unknown): p is Oqt001Policy => {
  if (!object(p)) return false
  return id(p.version) && finite(p.maxSignalAgeMs) && p.maxSignalAgeMs > 0 &&
    finite(p.maxOptionAgeMs) && p.maxOptionAgeMs > 0 &&
    finite(p.minCalendarDteDays) && p.minCalendarDteDays >= 0 &&
    finite(p.maxCalendarDteDays) && p.maxCalendarDteDays >= p.minCalendarDteDays &&
    finite(p.maxSpreadBps) && p.maxSpreadBps >= 0 &&
    finite(p.minAbsDelta) && p.minAbsDelta >= 0 &&
    finite(p.maxAbsDelta) && p.maxAbsDelta <= 1 && p.maxAbsDelta >= p.minAbsDelta &&
    finite(p.minIv) && p.minIv > 0 && finite(p.maxIv) && p.maxIv >= p.minIv
}
const validProfile = (x: unknown, policy: Oqt001Policy): x is Oqt002SelectionProfile => {
  if (!object(x)) return false
  return id(x.version) && finite(x.targetAbsDelta) && x.targetAbsDelta >= policy.minAbsDelta &&
    x.targetAbsDelta <= policy.maxAbsDelta && finite(x.targetCalendarDteDays) &&
    x.targetCalendarDteDays >= policy.minCalendarDteDays && x.targetCalendarDteDays <= policy.maxCalendarDteDays &&
    finite(x.targetSignedMoneynessBps) && Math.abs(x.targetSignedMoneynessBps) <= 20_000 &&
    Number.isSafeInteger(x.minimumDisplayedSize) && Number(x.minimumDisplayedSize) >= 0
}
/**
 * Ranks only the supplied candidate subset. It is not a full-chain selector or an
 * economic forecast. Every candidate first passes OQT-001's independent gate.
 */
export function selectOqt002(input: unknown) {
  const base = {
    version: 'oqt002.selection-experiment.v1' as const,
    scope: 'SUPPLIED_CANDIDATES_ONLY' as const,
    status: 'INPUT_VETOED' as const,
    decisionId: null as string | null,
    asOf: null as string | null,
    side: null as 'CALL' | 'PUT' | null,
    profileVersion: null as string | null,
    selectedContractId: null as string | null,
    candidateResults: [] as Oqt002CandidateResult[],
    action: 'NO_ORDER' as const,
    paperAllowed: false as const,
  }
  if (!object(input)) return { ...base, vetoReasons: ['INVALID_INPUT'] as Oqt002Reason[] }
  const { decisionId, asOf, equity, candidates, policy, profile } = input as Partial<Oqt002Input>
  if (!id(decisionId) || typeof asOf !== 'string' || !object(equity) || !Array.isArray(candidates)) {
    return { ...base, vetoReasons: ['INVALID_INPUT'] as Oqt002Reason[] }
  }
  if (!validPolicy(policy)) return { ...base, decisionId, asOf, vetoReasons: ['POLICY_INVALID'] as Oqt002Reason[] }
  if (!validProfile(profile, policy)) return { ...base, decisionId, asOf, vetoReasons: ['PROFILE_INVALID'] as Oqt002Reason[] }
  if (candidates.length === 0) return { ...base, status: 'NO_ELIGIBLE_CANDIDATE' as const, decisionId, asOf, profileVersion: profile.version, vetoReasons: ['CANDIDATE_SET_EMPTY'] as Oqt002Reason[] }
  if (candidates.length > 256) return { ...base, decisionId, asOf, profileVersion: profile.version, vetoReasons: ['CANDIDATE_SET_LIMIT_EXCEEDED'] as Oqt002Reason[] }

  const counts = new Map<string, number>()
  for (const candidate of candidates) {
    if (object(candidate) && id(candidate.contractId)) counts.set(candidate.contractId, (counts.get(candidate.contractId) ?? 0) + 1)
  }
  if ([...counts.values()].some(count => count > 1)) {
    return { ...base, decisionId, asOf, profileVersion: profile.version,
      vetoReasons: ['DUPLICATE_CONTRACT_ID'] as Oqt002Reason[] }
  }

  const side = equity.direction === 'LONG' ? 'CALL' : equity.direction === 'SHORT' ? 'PUT' : null
  if (!side) return { ...base, decisionId, asOf, profileVersion: profile.version, vetoReasons: ['INVALID_INPUT'] as Oqt002Reason[] }
  const eventPresent = equity.eventContext !== null && equity.eventContext !== undefined
  const results: Oqt002CandidateResult[] = candidates.map(raw => {
    const option = object(raw) ? raw as unknown as OptionCandidateSnapshot : null
    const contractId = option && id(option.contractId) ? option.contractId : null
    const reasons = new Set<string>()
    let checked: ReturnType<typeof evaluateOqt001> | null = null
    try {
      checked = evaluateOqt001({ decisionId, asOf, equity: equity as UqtEnvelope, option: option as OptionCandidateSnapshot, policy })
      if (checked.vetoReasons.length) {
        reasons.add('OQT001_VETO')
        for (const reason of checked.vetoReasons) reasons.add('OQT001_' + reason)
      }
    } catch {
      reasons.add('OQT001_VETO')
    }
    if (equity.feed !== 'SYNTHETIC' || (option && option.feed !== 'SYNTHETIC')) reasons.add('NON_SYNTHETIC_COHORT')
    if (option && option.side !== side) reasons.add('SIDE_MISMATCH')
    if (eventPresent) reasons.add('EVENT_CONTEXT_PRESENT')
    const minimumDisplayedSize = option && finite(option.bidSize) && finite(option.askSize)
      ? Math.min(option.bidSize, option.askSize) : null
    if (minimumDisplayedSize === null || minimumDisplayedSize < profile.minimumDisplayedSize) reasons.add('INSUFFICIENT_DISPLAYED_SIZE')
    const dte = checked?.calendarDteDays ?? null
    const spread = checked?.spreadBps ?? null
    let moneyness: number | null = null
    let deltaDistance: number | null = null
    if (option && finite(option.underlyingPrice) && option.underlyingPrice > 0 &&
      finite(option.strike) && option.strike > 0 && (option.side === 'CALL' || option.side === 'PUT')) {
      const sign = option.side === 'CALL' ? 1 : -1
      moneyness = sign * Math.log(option.underlyingPrice / option.strike) * 10_000
    }
    if (option && finite(option.greeks?.delta)) deltaDistance = Math.abs(Math.abs(option.greeks.delta) - profile.targetAbsDelta)
    const status = reasons.size ? 'VETOED' : 'ELIGIBLE'
    const result: Oqt002CandidateResult = {
      contractId, status, vetoReasons: [...reasons].sort(),
      sourceId: option && id(option.sourceId) ? option.sourceId : null,
      snapshotHash: option && typeof option.snapshotHash === 'string' ? option.snapshotHash : null,
      deltaDistance, calendarDteDays: dte, signedMoneynessBps: moneyness, spreadBps: spread,
      minimumDisplayedSize, rank: null,
    }
    if (status === 'ELIGIBLE') result.rank = 0
    return result
  })
  const eligible = results.filter(x => x.status === 'ELIGIBLE')
  const ranked = [...eligible].sort((a, b) =>
    a.deltaDistance! - b.deltaDistance! ||
    Math.abs(a.calendarDteDays! - profile.targetCalendarDteDays) - Math.abs(b.calendarDteDays! - profile.targetCalendarDteDays) ||
    Math.abs(a.signedMoneynessBps! - profile.targetSignedMoneynessBps) - Math.abs(b.signedMoneynessBps! - profile.targetSignedMoneynessBps) ||
    a.spreadBps! - b.spreadBps! ||
    b.minimumDisplayedSize! - a.minimumDisplayedSize! ||
    (a.contractId ?? '').localeCompare(b.contractId ?? ''))
  ranked.forEach((row, index) => { row.rank = index + 1 })
  const selected = ranked[0] ?? null
  return {
    ...base,
    status: selected ? 'SELECTED_FOR_FURTHER_RESEARCH' as const : 'NO_ELIGIBLE_CANDIDATE' as const,
    decisionId, asOf, side, profileVersion: profile.version,
    selectedContractId: selected?.contractId ?? null,
    candidateResults: results,
    vetoReasons: selected ? [] as Oqt002Reason[] : [...new Set(results.flatMap(row => row.vetoReasons))],
  }
}
