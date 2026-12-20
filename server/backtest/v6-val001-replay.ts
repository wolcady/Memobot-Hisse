import { createHash } from 'node:crypto'
import { replayPlan, replayStep } from './strategy-replay.ts'
import type { ReplayBar, ReplayPlan } from './strategy-replay.ts'

/** VAL-001 offline synthetic reference only. Not an order engine. */
export const cost = Object.freeze({ commissionBps: 10, slippageBps: 20, maxHoldBars: 3 })
const unit = 100_000_000 // integer cents * 1e8; exact two bps multipliers
const initial = 100_000 * unit
const seed = 1729
const iso = (n: number) => new Date(n).toISOString()
const hash = (x: string) => createHash('sha256').update(x).digest('hex')
type Bar = { start: number; close: number; open: number; session: number; slot: number }
type Decision = { session: number; at: number; buy: boolean; qty: number }
type Fill = { session: number; at: number; side: 'BUY' | 'SELL'; qty: number; price: number; cashDelta: number }
type State = {
  cursor: number; cash: number; lot: { session: number; qty: number; entry: number; basis: number } | null
  pending: Decision | null; decisions: Decision[]; fills: Fill[]
  equity: number[]; peak: number; drawdown: number; pnl: number
  feature: number | null; rng: number; maxExposure: number
}
const prices = [[1010,1020,1100], [1040,1050,990], [995,1010,1020], [1100,1090,1130]]
export const fixture: readonly Bar[] = Object.freeze(prices.flatMap((ps, session) => ps.map((p, slot) => Object.freeze({
  start: Date.UTC(2025, 0, 6 + session, 14, 30) + slot * replayStep,
  close: p, open: p, session, slot
}))))
const identity = hash(JSON.stringify({ schema: 1, fixture, cost, seed, initial, engine: 'VAL-001-synthetic-v1' }))
function requireValid(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const buyValue = (p: number, qty: number) => p * qty * (10000+cost.slippageBps) * (10000+cost.commissionBps)
const sellValue = (p: number, qty: number) => p * qty * (10000-cost.slippageBps) * (10000-cost.commissionBps)
export function start(): State {
  return {cursor: 0, cash: initial, lot: null, pending: null, decisions: [], fills: [], equity: [], peak: initial,
    drawdown: 0, pnl: 0, feature: null, rng: seed, maxExposure: 0}
}
export function executePart(input: State, from: number, through: number): State {
  requireValid(Number.isSafeInteger(from) && Number.isSafeInteger(through) && from === input.cursor &&
    through > from && through <= fixture.length, 'missing/duplicate/out-of-order partition')
  const s = structuredClone(input)
  for (let i=from; i<through; i++) {
    const b = fixture[i]!
    if (b.slot === 0) {
      requireValid(!s.lot && !s.pending, 'unexpected carry')
      // feature consumes only the completed first bar; decision becomes actionable at next open.
      s.feature = b.close
      s.rng = (Math.imul(1664525, s.rng) + 1013904223) >>> 0
      const d: Decision = {session:b.session, at:b.start+replayStep, buy:s.feature>=1000, qty:1+s.rng%3}
      s.decisions.push(d); s.pending = d.buy ? d : null
    } else if (b.slot === 1 && s.pending) {
      const d=s.pending, amount=buyValue(b.open,d.qty)
      requireValid(d.session === b.session && d.at === b.start && s.cash >= amount && !s.lot, 'invalid purchase')
      s.cash-=amount; s.lot={session:b.session,qty:d.qty,entry:b.open,basis:amount}
      s.fills.push({session:b.session,at:b.start,side:'BUY',qty:d.qty,price:b.open,cashDelta:-amount}); s.pending=null
    } else if (b.slot === 2 && s.lot) {
      const l=s.lot, amount=sellValue(b.close,l.qty)
      requireValid(l.session === b.session, 'invalid sale')
      s.cash+=amount; s.pnl+=amount-l.basis
      s.fills.push({session:b.session,at:b.start+replayStep,side:'SELL',qty:l.qty,price:b.close,cashDelta:amount})
      s.lot=null
    }
    const exposure=s.lot ? s.lot.qty*b.close*unit : 0
    const equity=s.cash+exposure
    requireValid([s.cash,s.pnl,exposure,equity].every(Number.isSafeInteger), 'integer overflow')
    s.maxExposure=Math.max(s.maxExposure,exposure)
    s.peak=Math.max(s.peak,equity); s.drawdown=Math.max(s.drawdown,s.peak-equity)
    s.equity.push(equity); s.cursor=i+1
  }
  return s
}
export function checkpoint(s: State, now: number, validUntil: number): string {
  requireValid(Number.isSafeInteger(now) && Number.isSafeInteger(validUntil) && now < validUntil, 'invalid expiry')
  const payload=JSON.stringify({identity,created:now,expires:validUntil,state:s})
  return JSON.stringify({payload,sha256:hash(payload)})
}
export function restore(bytes: string, now: number): State {
  requireValid(Number.isSafeInteger(now) && bytes.length <= 64_000, 'invalid checkpoint bound')
  const envelope=JSON.parse(bytes)
  requireValid(typeof envelope.payload==='string' && hash(envelope.payload) === envelope.sha256, 'checkpoint integrity')
  const p=JSON.parse(envelope.payload)
  requireValid(p.identity===identity && Number.isSafeInteger(p.created) && Number.isSafeInteger(p.expires) &&
    p.created<=now && now<p.expires, 'checkpoint identity or expiry')
  const s=p.state as State
  requireValid(Number.isSafeInteger(s.cursor) && s.cursor>=0 && s.cursor<=fixture.length &&
    Array.isArray(s.equity) && s.equity.length===s.cursor && Array.isArray(s.fills) &&
    Array.isArray(s.decisions) && Number.isSafeInteger(s.cash) && Number.isSafeInteger(s.rng), 'checkpoint state')
  // This fixture checksum is accidental-corruption detection, not trusted authentication.
  return s
}
export function finish(s: State): State {
  requireValid(s.cursor===fixture.length && !s.pending && !s.lot && s.cash===initial+s.pnl, 'incomplete replay')
  return s
}
/** Existing V5 actual function, same eligible entry and exit timestamps, raw prices and costs. */
export function compareExisting(s: State) {
  finish(s)
  return s.decisions.filter(d=>d.buy).map(d=>{
    const b=fixture.filter(b=>b.session===d.session)
    const bars: ReplayBar[]=b.map(x=>({start:iso(x.start),end:iso(x.start+replayStep),observedAt:iso(x.start+replayStep),
      open:x.open/100,close:x.close/100,low:x.close/100,high:x.close/100,volume:1000}))
    const p: ReplayPlan={id:String(d.session),symbol:'SYNTH',session:iso(b[0]!.start).slice(0,10),at:iso(d.at),
      strategy:'VAL_FIXTURE',version:'1',order:'BREAKOUT',entry:b[0]!.close/200,stop:b[0]!.close/400,target:b[0]!.close/25,
      regular:{open:b[0]!.start,close:b[2]!.start+replayStep},bars,benchmark:[]}
    const existing=replayPlan(p,cost,b[2]!.start+replayStep)
    const fills=s.fills.filter(f=>f.session===d.session)
    const buy=fills[0]!,sell=fills[1]!
    requireValid(fills.length===2 && existing.status==='SESSION_END' && existing.entryAt===iso(buy.at) &&
      existing.exitAt===iso(sell.at) && existing.fillEntry===buy.price/100 && existing.fillExit===sell.price/100 &&
      existing.netPercent!==null && Math.abs(existing.netPercent-100*(sell.cashDelta/-buy.cashDelta-1))<1e-10,'existing replay mismatch')
    return {session:d.session, entry:existing.fillEntry, exit:existing.fillExit, netPercent:existing.netPercent}
  })
}
