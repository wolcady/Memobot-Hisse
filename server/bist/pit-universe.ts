/** Offline BDA-002 point-in-time contracts; no provider or runtime activation. */
export type Provenance = {
  sourceId: string
  reference: string
  eventId: string
  kind: 'OFFICIAL' | 'SYNTHETIC'
}
type Version = {
  id: string
  revision: number
  announcedAt: string | null
  availableAt: string | null
  observedAt: string
  provenance: Provenance
  cancelled: boolean
}
type Interval = { from: string; until: string | null }
export type Listing = Version & Interval & {
  instrumentId: string
  isin: string
  symbol: string
  endReason: 'SYMBOL_CHANGE' | 'ISIN_CHANGE' | 'DELISTED' | 'UNKNOWN' | null
}
export type Membership = Version & Interval & {
  instrumentId: string
  index: string
}
export type Action = Version & {
  instrumentId: string
  effectiveAt: string
} & (
  { kind: 'SPLIT' | 'BONUS'; sharesAfterPerBefore: number } |
  { kind: 'CASH_DIVIDEND'; grossCashPerShare: number; currency: 'TRY' } |
  { kind: 'RIGHTS'; newSharesPerOld: number; subscriptionPrice: number; currency: 'TRY' }
)
export type Coverage = Version & Interval & {
  scope: 'BIST_EQUITIES' | `INDEX:${string}` | `ACTIONS:${string}`
  state: 'COMPLETE' | 'PARTIAL' | 'UNKNOWN'
  includesDelisted: boolean
}
export interface PitData {
  listings: Listing[]
  memberships: Membership[]
  actions: Action[]
  coverage: Coverage[]
}
export type PitPoint = { effectiveAt: string; knownAt: string }
type KnownListing = { instrumentId: string; isin: string; symbol: string; evidence: Provenance }
type CoverageState = 'COMPLETE' | 'PARTIAL' | 'UNKNOWN'
const fail = (message: string): never => { throw new Error('PIT: ' + message) }
const check = (value: unknown, message: string) => { if (!value) fail(message) }
const id = (value: string) => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(value)
const symbol = (value: string) => typeof value === 'string' && /^[A-Z0-9]{1,16}$/.test(value)
const stamp = (s: string) => {
  check(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s, 'canonical UTC timestamp required')
  return s
}
// ISO 6166 check digit; an ISIN is an alias, not the permanent internal instrument ID.
export function validIsin(value: string): boolean {
  if (typeof value !== 'string' || !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(value)) return false
  const digits = [...value].map(char => /[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char).join('')
  return [...digits].reverse().reduce((sum, char, i) => {
    const n = Number(char) * (i % 2 ? 2 : 1)
    return sum + (n > 9 ? n - 9 : n)
  }, 0) % 10 === 0
}
const positive = (n: number) => typeof n === 'number' && Number.isFinite(n) && n > 0
const nonnegative = (n: number) => typeof n === 'number' && Number.isFinite(n) && n >= 0
function times(v: Version) {
  check(id(v.id) && Number.isSafeInteger(v.revision) && v.revision > 0 && typeof v.cancelled === 'boolean', 'version identity')
  stamp(v.observedAt)
  if (v.announcedAt !== null) stamp(v.announcedAt)
  if (v.availableAt !== null) stamp(v.availableAt)
  check((v.announcedAt === null || v.announcedAt <= v.observedAt) &&
    (v.availableAt === null || v.availableAt <= v.observedAt) &&
    (v.announcedAt === null || v.availableAt === null || v.announcedAt <= v.availableAt), 'knowledge chronology')
}
function interval(v: Interval) {
  stamp(v.from)
  if (v.until !== null) check(stamp(v.until) > v.from, 'empty/inverted interval')
}
function contains(v: Interval, at: string) { return v.from <= at && (v.until === null || at < v.until) }
function point(p: PitPoint) {
  stamp(p.effectiveAt); stamp(p.knownAt)
  check(p.knownAt <= p.effectiveAt, 'future knowledge cutoff')
}
function source(v: { provenance: Provenance }, mode: Provenance['kind']) {
  const p = v.provenance
  check(p?.kind === mode && id(p.sourceId) && id(p.eventId), 'provenance or fixture mode mismatch')
  const url = new URL(p.reference)
  check(url.protocol === 'https:' && !url.username && !url.password &&
    ![...url.searchParams.keys()].some(k => /token|key|secret|password|auth|signature/i.test(k)), 'unsafe evidence reference')
}
// Observation is a conservative knowledge lower bound even if publication was earlier.
// Null availability is not silently promoted to an evidenced historical availability.
function known(v: Version, cutoff: string) {
  return v.observedAt <= cutoff && (v.availableAt === null || v.availableAt <= cutoff) &&
    (v.announcedAt === null || v.announcedAt <= cutoff)
}
function versionGroups<T extends Version>(rows: T[], key: (r: T) => string, validate: (r: T) => void, mode: Provenance['kind']) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    times(row); source(row, mode); validate(row)
    const group = groups.get(row.id) ?? []
    group.push(row); groups.set(row.id, group)
  }
  for (const group of groups.values()) {
    group.sort((a, b) => a.revision - b.revision)
    for (let i = 1; i < group.length; i++) {
      const a = group[i - 1], b = group[i]
      check(b.revision === a.revision + 1 && b.observedAt >= a.observedAt && key(a) === key(b),
        'duplicate, missing or inconsistent revision')
    }
    check(group[0].revision === 1, 'missing original revision')
  }
  return groups
}
function latest<T extends Version>(groups: Map<string, T[]>, cutoff: string): T[] {
  const rows: T[] = []
  for (const group of groups.values()) {
    const row = group.filter(r => known(r, cutoff)).at(-1)
    if (row && !row.cancelled) rows.push(row)
  }
  return rows
}
export class BistPit {
  private listings
  private memberships
  private actions
  private coverage
  private mode: Provenance['kind']
  constructor(input: PitData, mode: Provenance['kind'] = 'OFFICIAL') {
    // Own the inputs: a later external mutation cannot rewrite prior knowledge.
    check(mode === 'OFFICIAL' || mode === 'SYNTHETIC', 'invalid source mode')
    this.mode = mode
    const data = structuredClone(input)
    this.listings = versionGroups(data.listings, r => r.instrumentId, r => {
      interval(r); check(id(r.instrumentId) && validIsin(r.isin) && symbol(r.symbol), 'listing identity')
      check(r.until === null ? r.endReason === null : ['SYMBOL_CHANGE', 'ISIN_CHANGE', 'DELISTED', 'UNKNOWN'].includes(r.endReason ?? ''), 'listing end reason')
    }, mode)
    this.memberships = versionGroups(data.memberships, r => r.instrumentId + '|' + r.index, r => {
      interval(r); check(id(r.instrumentId) && symbol(r.index), 'index identity')
    }, mode)
    this.actions = versionGroups(data.actions, r => r.instrumentId + '|' + r.kind, r => {
      stamp(r.effectiveAt); check(id(r.instrumentId), 'action identity')
      switch (r.kind) {
        case 'SPLIT': case 'BONUS': check(positive(r.sharesAfterPerBefore), 'share ratio'); break
        case 'CASH_DIVIDEND': check(nonnegative(r.grossCashPerShare) && r.currency === 'TRY', 'dividend'); break
        case 'RIGHTS': check(positive(r.newSharesPerOld) && nonnegative(r.subscriptionPrice) && r.currency === 'TRY', 'rights'); break
        default: fail('unsupported corporate action')
      }
    }, mode)
    this.coverage = versionGroups(data.coverage, r => r.scope, r => {
      interval(r)
      check((r.scope === 'BIST_EQUITIES' || /^INDEX:[A-Z0-9]{1,16}$/.test(r.scope) ||
        (r.scope.startsWith('ACTIONS:') && id(r.scope.slice(8)))) &&
        ['COMPLETE', 'PARTIAL', 'UNKNOWN'].includes(r.state) && typeof r.includesDelisted === 'boolean', 'coverage scope')
      // Complete evidence requires an explicit availability timestamp.
      check(r.state !== 'COMPLETE' || (r.availableAt !== null && r.until !== null), 'unproven complete coverage')
      if (r.state === 'COMPLETE' && r.scope.startsWith('ACTIONS:')) {
        check(r.until !== null && Date.parse(r.until) <= Date.parse(r.observedAt) + 1, 'future action coverage')
      }
    }, mode)
  }
  private coverageState(scope: Coverage['scope'], from: string, until: string, p: PitPoint): CoverageState {
    const rows = latest(this.coverage, p.knownAt).filter(r => r.scope === scope && r.from <= until &&
      (r.until === null || r.until > from))
    // Contradictory or partial overlapping evidence never produces a complete answer.
    if (rows.some(r => r.state !== 'COMPLETE' || !r.includesDelisted)) return rows.some(r => r.state !== 'UNKNOWN') ? 'PARTIAL' : 'UNKNOWN'
    // Require one evidence interval spanning the requested range (no implicit gap stitching).
    if (rows.some(r => r.from <= from && (r.until === null || r.until > until))) return 'COMPLETE'
    return rows.length ? 'PARTIAL' : 'UNKNOWN'
  }
  universe(p: PitPoint, index?: string): { members: KnownListing[]; coverage: CoverageState; survivorshipRisk: boolean; unresolved: string[] } {
    point(p)
    if (index !== undefined) check(symbol(index), 'index code')
    const rows = latest(this.listings, p.knownAt).filter(r => contains(r, p.effectiveAt))
    const byId = new Map<string, Listing>(), symbols = new Set<string>(), isins = new Set<string>()
    for (const row of rows) {
      check(!byId.has(row.instrumentId) && !symbols.has(row.symbol) && !isins.has(row.isin), 'ambiguous current instrument identity')
      byId.set(row.instrumentId, row); symbols.add(row.symbol); isins.add(row.isin)
    }
    const members = index === undefined ? [...byId.keys()] : latest(this.memberships, p.knownAt)
      .filter(r => r.index === index && contains(r, p.effectiveAt)).map(r => r.instrumentId)
    check(new Set(members).size === members.length, 'overlapping index membership')
    const unresolved = members.filter(k => !byId.has(k)).sort()
    let coverage = this.coverageState('BIST_EQUITIES', p.effectiveAt, p.effectiveAt, p)
    if (index !== undefined) {
      const indexed = this.coverageState(`INDEX:${index}`, p.effectiveAt, p.effectiveAt, p)
      if (coverage !== 'COMPLETE' || indexed !== 'COMPLETE') coverage = coverage === 'UNKNOWN' || indexed === 'UNKNOWN' ? 'UNKNOWN' : 'PARTIAL'
    }
    if (unresolved.length && coverage === 'COMPLETE') coverage = 'PARTIAL'
    return { members: members.flatMap(k => {
      const r = byId.get(k)
      return r ? [{ instrumentId: r.instrumentId, isin: r.isin, symbol: r.symbol, evidence: structuredClone(r.provenance) }] : []
    }).sort((a, b) => a.instrumentId.localeCompare(b.instrumentId)), coverage, survivorshipRisk: coverage !== 'COMPLETE', unresolved }
  }
  resolveSymbol(code: string, p: PitPoint) {
    check(symbol(code), 'ticker')
    const result = this.universe(p)
    const member = result.members.find(r => r.symbol === code)
    return { member: member ?? null, status: member ? 'KNOWN' : result.coverage === 'COMPLETE' ? 'ABSENT' : 'UNKNOWN' } as const
  }
  corporateActions(instrumentId: string, from: string, p: PitPoint) {
    point(p); stamp(from)
    check(id(instrumentId) && from <= p.effectiveAt, 'action range')
    return this.actionRange(instrumentId, from, p.effectiveAt, p)
  }
  private actionRange(instrumentId: string, from: string, until: string, p: PitPoint) {
    const rows = latest(this.actions, p.knownAt).filter(r => r.instrumentId === instrumentId &&
      r.effectiveAt > from && r.effectiveAt <= until)
      .sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt) || a.id.localeCompare(b.id))
    return { actions: structuredClone(rows), coverage: this.coverageState(`ACTIONS:${instrumentId}`, from, until, p) }
  }
  // One raw close-to-close interval. No provider-adjusted series or rights assumptions.
  returnBetween(instrumentId: string, previous: RawClose, current: RawClose, p: PitPoint) {
    point(p)
    for (const row of [previous, current]) {
      stamp(row.at); stamp(row.availableAt); stamp(row.observedAt); source(row, this.mode)
      check(row.instrumentId === instrumentId && row.basis === 'RAW' && row.currency === 'TRY' &&
        positive(row.close) && row.at <= row.availableAt && row.availableAt <= row.observedAt && row.observedAt <= p.knownAt, 'raw close provenance/availability')
    }
    check(previous.at < current.at && current.at <= p.effectiveAt &&
      previous.provenance.sourceId === current.provenance.sourceId, 'close interval/source mismatch')
    const result = this.actionRange(instrumentId, previous.at, current.at, p)
    if (result.coverage !== 'COMPLETE') return { status: 'UNKNOWN_COVERAGE', priceReturn: null, totalReturn: null } as const
    // Same-timestamp combinations need explicit source ordering/share basis.
    if (result.actions.some((r, i, a) => r.kind === 'RIGHTS' || (i > 0 && a[i - 1].effectiveAt === r.effectiveAt)))
      return { status: 'UNSUPPORTED_ACTION_COMBINATION', priceReturn: null, totalReturn: null } as const
    let shares = 1, cash = 0
    for (const r of result.actions) {
      if (r.kind === 'SPLIT' || r.kind === 'BONUS') shares *= r.sharesAfterPerBefore
      if (r.kind === 'CASH_DIVIDEND') cash += shares * r.grossCashPerShare
    }
    const priceReturn = shares * current.close / previous.close - 1
    const totalReturn = (shares * current.close + cash) / previous.close - 1
    check(Number.isFinite(priceReturn) && Number.isFinite(totalReturn), 'return overflow')
    return { status: 'KNOWN', priceReturn, totalReturn } as const
  }
}
export interface RawClose {
  instrumentId: string
  at: string
  availableAt: string
  observedAt: string
  provenance: Provenance
  close: number
  currency: 'TRY'
  basis: 'RAW'
}
