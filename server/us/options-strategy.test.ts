import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsOptionContract, UsOptionRecommendation, UsScanReport } from '../../shared/us-market.ts'
import { directionFixture } from './option-test-fixtures.ts'
import { observeOption, optionDirectionV1 as optionDirection, optionModel, selectOption } from './options-strategy.ts'

const now = Date.parse('2025-11-24T15:32:00Z')
const at = new Date(now).toISOString()
const end = '2025-11-24T15:30:00Z'
const scan: UsScanReport = {
  at, id: 'scan', eligible: 1, marketBarEnd: end, policyVersion: 'p1',
  settings: { automatic: false, feed: 'iex', strategies: ['EMA_V2'], maxSymbols: 1 },
  results: [directionFixture('ACME')],
}
const settings = { automatic: false, feed: 'opra' as const, minDays: 14, maxDays: 45, maxSpreadPercent: 15, stopPercent: 30, targetPercent: 60 }
const contract: UsOptionContract = {
  symbol: 'ACME251219C00100000', expiration: '2025-12-19', side: 'CALL', strike: 100, bid: 2, ask: 2.1, delta: 0.48, quoteAt: '2025-11-24T15:31:59Z',
}

function example() {
  const { choice } = optionDirection(scan.results[0], scan, now)
  assert.ok(choice)
  const item = selectOption([contract], scan.results[0], choice, scan, settings, [], now)
  assert.ok(item)
  return { item, choice }
}

test('Opsiyon önerisi tetik sonrası uygun kotasyonu kullanır ve çelişen dayanak yönünde bekler', () => {
  const { choice, item } = example()
  assert.equal(item.contract.side, 'CALL')
  assert.equal(item.entry, 2.1)
  assert.equal(item.status, 'OPEN')
  assert.equal(selectOption([{ ...contract, quoteAt: '2025-11-24T15:29:59Z' }], scan.results[0], choice, scan, settings, [], now), null)
  const conflict = { ...scan.results[0], signals: [...scan.results[0].signals, { ...scan.results[0].signals[0], direction: 'SAT' as const }] }
  assert.equal(optionDirection(conflict, scan, now).choice, undefined)
})

test('Sanal çıkış yalnızca sonraki teklif fiyatını kullanır ve dayanak yönünü ayrı ölçer', () => {
  const { item } = example()
  const future = '2025-11-24T15:33:00Z'
  assert.equal(observeOption(item, { at, bid: 3.6, ask: 3.8 }, now + 60000), item)
  const ended = observeOption(item, { at: future, bid: 3.6, ask: 3.8 }, now + 60000,
    { at: future, bid: 92, ask: 93 })
  assert.equal(ended.status, 'INVALIDATED')
  assert.equal(ended.exitBid, 3.6)
  assert.equal(ended.directionCorrect, false)
  assert.equal(observeOption(item, undefined, Date.parse('2025-12-20T06:00:00Z')).status, 'EXPIRED_UNMEASURED')
})

test('Opsiyon modeli yalnızca öneriden önce kapanmış eğitim kayıtlarıyla ileri değer ölçer', () => {
  const { item } = example()
  const start = Date.parse('2025-01-01T15:00:00Z')
  const examples: UsOptionRecommendation[] = Array.from({ length: 72 }, (_, index) => {
    const signalTime = start + index * 60_000
    const target = index % 2 === 0
    return {
      ...item, id: 'example-' + index, at: new Date(signalTime).toISOString(), closedAt: new Date(signalTime + 20000).toISOString(),
      status: target ? 'TARGET' : 'STOP', contract: { ...item.contract, delta: target ? 0.4 : 0.6 },
    }
  })
  assert.equal(optionModel(examples, new Date(start + 10 * 60_000).toISOString()).model.active, false)
  const mature = optionModel(examples, '2025-02-01T00:00:00Z').model
  assert.equal(mature.completed, 72)
  assert.equal(mature.active, true)
  assert.ok(mature.holdout >= 12)
})

test('Opsiyon motoru bozuk kotasyonları ve uyumsuz dayanak mumunu reddeder', () => {
  const { item, choice } = example()
  for (const invalid of [{ ...contract, ask: Infinity }, { ...contract, delta: NaN }, { ...contract, strike: 0 }]) {
    assert.equal(selectOption([invalid], scan.results[0], choice, scan, settings, [], now), null)
  }
  const row = scan.results[0]
  assert.equal(optionDirection({ ...row, chart: row.chart!.map(bar => ({ ...bar, end: '2025-11-24T15:15:00Z' })) }, scan, now).choice, undefined)
  const future = '2025-11-24T15:33:00Z'
  const closed = observeOption(item, { at: future, bid: 3.6, ask: 3.8 }, now + 60000,
    { at: future, bid: 92, ask: 90 })
  assert.equal(closed.status, 'TARGET')
  assert.equal(closed.directionCorrect, null)
  const exampleRecord = { ...item, status: 'TARGET' as const, closedAt: future }
  assert.equal(optionModel([exampleRecord, exampleRecord], '2025-11-25T00:00:00Z').model.completed, 0)
})

test('independent CALL and PUT direction can qualify even when stock decision waits',()=>{
  const wait={version:'stock',direction:'BEKLE' as const,reason:'Stock decision threshold not met',score:55,threshold:65,
    breakdown:{setup:25,statistics:0,levels:20,market:0,liquidity:10},statisticsStatus:'UNAPPROVED' as const,fundamentalScore:80,volumeRatio:1.25,plan:null}
  for(const side of ['CALL','PUT'] as const){
    const row={...directionFixture('ACME',side),decision:wait}
    const result=optionDirection(row,scan,now)
    assert.ok(result.choice)
    assert.equal(result.choice.side,side)
    assert.equal(result.choice.evidence.version,'option-direction-v1')
    assert.equal(result.choice.evidence.underlyingRewardRisk,2)
    assert.equal(result.choice.evidence.volumeRatio,1.25)
    assert.equal(result.choice.evidence.underlyingTarget,side==='CALL'?110:90)
    assert.equal(result.choice.invalidation,side==='CALL'?95:105)
    const selected=selectOption([{...contract,side,delta:side==='CALL'?0.48:-0.48,
      symbol:side==='CALL'?contract.symbol:'ACME251219P00100000'}],row,result.choice,scan,settings,[],now)
    assert.equal(selected?.contract.side,side)
    assert.equal(selected?.directionEvidence?.side,side)
  }
})

test('stock exit alone does not create PUT: momentum, trend and close must support downside',()=>{
  const bullish=directionFixture('ACME')
  const fakeExit={...bullish,signals:[{...bullish.signals[0],direction:'SAT' as const,stop:95,target:110}]}
  assert.equal(optionDirection(fakeExit,scan,now).choice,undefined)
  const bearish=directionFixture('ACME','PUT')
  const exit={...bearish,signals:[{...bearish.signals[0],stop:95,target:110}]}
  const result=optionDirection(exit,scan,now)
  assert.equal(result.choice?.invalidation,105)
  assert.equal(result.choice?.evidence.underlyingTarget,90)
})

test('symmetric market vetoes and stale or unverified strategies prevent options entries',()=>{
  const up=directionFixture('ACME'),down=directionFixture('ACME','PUT')
  assert.equal(optionDirection({...up,regime:'RİSKLİ'},scan,now).choice,undefined)
  assert.equal(optionDirection({...down,regime:'ALIM_LEHİNE'},scan,now).choice,undefined)
  assert.equal(optionDirection({...up,regime:'VERİ_EKSİK'},scan,now).choice,undefined)
  for(const signal of [{...up.signals[0],available:false},{...up.signals[0],candleClosedAt:'2025-11-24T15:15:00Z'},
    {...up.signals[0],applicability:'SOURCE_UNAVAILABLE' as const},{...up.signals[0],strategy:'S04' as const}]){
    assert.equal(optionDirection({...up,signals:[signal]},scan,now).choice,undefined)
  }
  assert.equal(optionDirection(up,{...scan,publishedAt:'2025-11-24T15:33:00Z'},now).choice,undefined)
  assert.equal(optionDirection(up,scan,Date.parse(end)+18*60_000+1).choice,undefined)
})

test('direction rejects missing volume, invalid bars and inadequate underlying reward/risk',()=>{
  const up=directionFixture('ACME')
  const mutate=(index:number,change:Partial<NonNullable<typeof up.chart>[number]>)=>({...up,chart:up.chart!.map((bar,i)=>i===index?{...bar,...change}:bar)})
  assert.equal(optionDirection(mutate(21,{volume:399}),scan,now).choice,undefined)
  assert.equal(optionDirection(mutate(3,{volume:0}),scan,now).choice,undefined)
  assert.equal(optionDirection(mutate(21,{close:Infinity}),scan,now).choice,undefined)
  assert.equal(optionDirection({...up,resistance:102,signals:[{...up.signals[0],target:102}]},scan,now).choice,undefined)
  assert.equal(optionDirection({...up,resistance:99,signals:[{...up.signals[0],target:null}]},scan,now).choice,undefined)
})

test('legacy directional outcomes cannot populate the new direction cohort',()=>{
  const {item,choice}=example()
  const legacy=Array.from({length:30},(_,i)=>({...item,id:'legacy-'+i,directionEvidence:undefined,
    at:'2025-10-01T14:30:00Z',closedAt:'2025-10-02T14:30:00Z',status:'TARGET' as const,returnPercent:60}))
  const selected=selectOption([contract],scan.results[0],choice,scan,settings,legacy,now)
  assert.equal(selected?.cohortSample,0)
  assert.equal(selected?.targetFrequency,null)
})
