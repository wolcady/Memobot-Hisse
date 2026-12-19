import test from 'node:test'
import assert from 'node:assert/strict'
import { rawCloseReturns, validateBar } from './uda-003-bars.ts'
import type { Action, ActionCoverage, Bar } from './uda-003-bars.ts'
import { UsPitUniverse } from './uda-002-universe.ts'
import type { CalendarDay } from './uda-002-universe.ts'

const ts = (day: string, hour: string) => day + 'T' + hour + ':00.000Z'
const day1 = '2026-11-25', day2 = '2026-11-27'
const firstKnown = ts(day1, '12:00'), cutoff = ts(day2, '19:00')
function calendarDay(date: string, close: string, state: 'FULL' | 'HALF'): CalendarDay {
  return { date, state, exchange: 'NYSE', openUtc: ts(date,'14:30'), closeUtc: ts(date,close),
    revision: 1, availableAt: firstKnown, observedAt: firstKnown, cancelled: false,
    evidence: { sourceId: 'test', reference: 'https://example.invalid/calendar', eventId: date, kind: 'SYNTHETIC' } }
}
const calendar = new UsPitUniverse([], [calendarDay(day1,'21:00','FULL'),calendarDay(day2,'18:00','HALF')], 'SYNTHETIC')
function daily(date: string, close: string, price: number): Bar {
  return { instrumentId:'ID',feed:'iex',basis:'RAW',timeframe:'DAILY',label:'NY_DATE',nativeAt:ts(date,'05:00'),
    start:ts(date,'14:30'),end:ts(date,close),availableAt:ts(date,close),observedAt:ts(date,close),
    open:price,high:price,low:price,close:price,volume:100 }
}
const prev=daily(day1,'21:00',100), curr=daily(day2,'18:00',51)
const coverage:ActionCoverage={instrumentId:'ID',state:'COMPLETE',evidenceId:'test',fromExclusive:prev.end,
  throughInclusive:curr.end,availableAt:curr.end,observedAt:cutoff}
const split:Action={id:'split',instrumentId:'ID',kind:'SPLIT',sharesAfterPerBefore:2,revision:1,cancelled:false,
  effectiveAt:curr.start,availableAt:firstKnown,observedAt:firstKnown}
const dividend:Action={id:'div',instrumentId:'ID',kind:'CASH_DIVIDEND',usdPerShare:1,shareBasis:'AT_EFFECTIVE_TIME',
  revision:1,cancelled:false,effectiveAt:ts(day2,'15:00'),availableAt:firstKnown,observedAt:firstKnown}
const returns=(actions:Action[],c:ActionCoverage|null=coverage)=>rawCloseReturns(prev,curr,'NYSE',calendar,actions,c,cutoff)
test('raw, split adjusted and cash-inclusive returns remain distinct',()=>{
  const r=returns([dividend,split])
  assert.equal(r.status,'READY')
  assert.ok(Math.abs(r.rawPriceReturn!+.49)<1e-12)
  assert.ok(Math.abs(r.splitAdjustedPriceReturn!-.02)<1e-12)
  assert.ok(Math.abs(r.totalReturn!-.04)<1e-12)
})
test('mixed feeds and already-adjusted inputs cannot be used as raw',()=>{
  for(const bar of [{...curr,feed:'sip' as const},{...curr,basis:'SPLIT_ADJUSTED' as const}])
    assert.throws(()=>rawCloseReturns(prev,bar,'NYSE',calendar,[],coverage,cutoff),/RAW_DAILY_PAIR/)
})
test('unknown, partial, and later-observed action coverage fail closed',()=>{
  for(const c of [null,{...coverage,state:'PARTIAL' as const},{...coverage,observedAt:ts(day2,'19:01')}])
    assert.equal(returns([],c).status,'UNKNOWN_COVERAGE')
})
test('late action correction is invisible and a known cancellation removes the split',()=>{
  const cancel={...split,revision:2,cancelled:true,observedAt:ts(day2,'19:01')}
  assert.equal(returns([split,cancel]).splitAdjustedPriceReturn,returns([split]).splitAdjustedPriceReturn)
  assert.equal(returns([split,{...cancel,observedAt:cutoff}]).splitAdjustedPriceReturn,-.49)
})
test('ambiguous same-time action ordering and missing revision are rejected',()=>{
  assert.equal(returns([split,{...dividend,effectiveAt:split.effectiveAt}]).status,'AMBIGUOUS_ACTION_ORDER')
  assert.throws(()=>returns([{...split,revision:2}]),/ACTION_REVISION/)
})
test('daily early close and native midnight label must agree with explicit calendar',()=>{
  assert.equal(validateBar(curr,'NYSE',calendar,cutoff).end,curr.end)
  assert.throws(()=>validateBar({...curr,nativeAt:curr.end},'NYSE',calendar,cutoff),/DAILY_BOUNDS/)
  assert.throws(()=>validateBar({...curr,end:ts(day2,'17:00')},'NYSE',calendar,cutoff),/DAILY_BOUNDS/)
})
test('intraday end label may equal close but a starting label there is outside core',()=>{
  const bar:Bar={...curr,timeframe:'INTRADAY',label:'END',nativeAt:curr.end,start:ts(day2,'17:59')}
  assert.equal(validateBar(bar,'NYSE',calendar,cutoff).end,curr.end)
  assert.throws(()=>validateBar({...bar,label:'START'},'NYSE',calendar,cutoff),/INTRADAY_LABEL/)
  const after=ts(day2,'18:01')
  assert.throws(()=>validateBar({...bar,start:curr.end,end:after,nativeAt:curr.end,label:'START',availableAt:after,observedAt:after},'NYSE',calendar,cutoff),/CORE_SESSION/)
})
test('unclosed or unseen bars and invalid OHLCV are rejected',()=>{
  assert.throws(()=>validateBar({...curr,availableAt:ts(day2,'17:59')},'NYSE',calendar,cutoff),/BAR_NOT_CLOSED_OR_KNOWN/)
  assert.throws(()=>validateBar({...curr,observedAt:ts(day2,'19:01')},'NYSE',calendar,cutoff),/BAR_NOT_CLOSED_OR_KNOWN/)
  assert.throws(()=>validateBar({...curr,low:curr.close+1},'NYSE',calendar,cutoff),/OHLCV/)
})
