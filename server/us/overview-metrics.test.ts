import assert from 'node:assert/strict'
import test from 'node:test'
import type { UsScanReport, UsUniverseRankingView, UsTechnicalSignal, UsScanDecision } from '../../shared/us-market.ts'
import { overviewScanMetrics } from './overview-metrics.ts'

const at = '2026-12-07T15:01:00Z'
const barEnd = '2026-12-07T15:00:00Z'
const policy = 'test-policy'
const ranking: UsUniverseRankingView = {
  version:'test', tradingDay:'2026-12-07', session:'2026-12-07', phase:'open',
  observedAt:'2026-12-07T14:50:00Z', feed:'iex', policyVersion:policy, eligible:3, rankedCount:3, unavailableCount:0,
  top:['A','B','C'].map(symbol=>({symbol,score:70,high52:120,low52:80,distanceFromHigh52:10,distanceFromLow52:20,range52Score:8,range52State:'MID_RANGE',above50:true,above200:true})),
}
const signal: UsTechnicalSignal = {strategy:'ALPHA_V2',version:'test',direction:'AL',score:70,reason:'test',entry:100,stop:95,target:110,available:true,applicability:'APPLICABLE'}
const decision: UsScanDecision = {
  version:'test',direction:'AL',reason:'test',score:70,threshold:60,
  breakdown:{setup:25,statistics:0,levels:20,market:15,liquidity:10},statisticsStatus:'UNAPPROVED',
  fundamentalScore:80,volumeRatio:1.5,plan:{...signal,rewardRisk:2,targetSource:'STRATEGY'},
  episode:{since:barEnd,state:'FIRST',id:'episode'},
}
type Row=UsScanReport['results'][number]
const row=(symbol:string,patch:Partial<Row>={}):Row=>({symbol,exchange:'NYSE',barEnd,support:95,resistance:110,regime:'ALIM_LEHİNE',signals:[signal],decision,...patch})
const report=(rows:Row[],patch:Partial<UsScanReport>={}):UsScanReport=>({id:'test',at,publishedAt:at,marketBarEnd:barEnd,policyVersion:policy,settings:{feed:'iex',maxSymbols:24,strategies:['ALPHA_V2'],automatic:true},eligible:3,results:rows,...patch})
const passed=new Set(['A','B','C','D'])

test('overview excludes stale, unavailable, outside ranking and duplicate rows',()=>{
  const result=overviewScanMetrics(report([row('A'),row('A'),row('B',{barEnd:'2026-12-07T14:45:00Z'}),row('C',{signals:[{...signal,available:false}]}),row('D')]),ranking,policy,passed)
  assert.deepEqual(result.technical,{evaluated:1,passed:1,total:3})
  assert.deepEqual(result.candidates.map(item=>item.symbol),['A'])
})

test('overview excludes a stock whose current fundamental gate failed',()=>{
  const result=overviewScanMetrics(report([row('A'),row('B')]),ranking,policy,new Set(['B']))
  assert.deepEqual(result.candidates.map(item=>item.symbol),['B'])
})

test('overview distinguishes unobserved scan from observed zero candidates',()=>{
  assert.equal(overviewScanMetrics(null,ranking,policy,passed).technical,null)
  const result=overviewScanMetrics(report([row('A',{decision:{...decision,direction:'BEKLE',plan:null}})]),ranking,policy,passed)
  assert.deepEqual(result.technical,{evaluated:1,passed:1,total:3})
  assert.equal(result.candidates.length,0)
})

test('overview rejects superseded ranking, mismatched feed or policy',()=>{
  const scan=report([row('A')])
  assert.equal(overviewScanMetrics(scan,{...ranking,observedAt:'2026-12-07T15:02:00Z'},policy,passed).technical,null)
  assert.equal(overviewScanMetrics(scan,{...ranking,feed:'sip'},policy,passed).technical,null)
  assert.equal(overviewScanMetrics(scan,ranking,'other',passed).technical,null)
})

test('overview rejects invalid long plans and missing episode without losing technical coverage',()=>{
  const result=overviewScanMetrics(report([
    row('A',{decision:{...decision,plan:{...decision.plan!,stop:101}}}),
    row('B',{decision:{...decision,plan:{...decision.plan!,target:NaN}}}),
    row('C',{decision:{...decision,episode:undefined}})
  ]),ranking,policy,passed)
  assert.equal(result.technical?.evaluated,3)
  assert.equal(result.candidates.length,0)
})
