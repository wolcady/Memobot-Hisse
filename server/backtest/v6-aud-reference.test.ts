import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, writeFileSync, mkdtempSync, copyFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { decisionV2 } from '../monitor/decision-v2.ts'
import { decideUsScan } from '../us/decision-v2.ts'
import { replayPlan, replaySummary } from './strategy-replay.ts'
import type { ReplayBar, ReplayPlan } from './strategy-replay.ts'
import { usOptionSchema } from '../us/options-ledger.ts'
import { archiveOptionEntry, archiveOptionObservation, runOptionBacktest } from '../us/option-backtest.ts'
import { observeOption } from '../us/options-strategy.ts'
import { newOptionExitPlan } from '../us/option-exit.ts'
import { buildOptionClosingReport, optionClosingMarkdown } from '../us/option-closing-report.ts'
import { defaultUsOptionExitSettings } from '../../shared/us-market.ts'
import type { UsOptionRecommendation } from '../../shared/us-market.ts'

// Synthetic only; no provider, env credential, network, live runtime or broker calls.
const f = JSON.parse(readFileSync(new URL('../../docs/v6/fixtures/aud-006-v5-reference.json', import.meta.url), 'utf8'))
const iso = (n: number) => new Date(n).toISOString()
const q = 15 * 60_000
const at = Date.parse(f.replay.start)
const assessed = Date.parse(f.replay.assessed)
function bar(i: number, values: number[]): ReplayBar {
  const [open, high, low, close] = values
  return {start:iso(at+i*q),end:iso(at+(i+1)*q),observedAt:iso(at+(i+1)*q+1000),open,high,low,close,volume:1000}
}
function plan(bars: ReplayBar[], order: ReplayPlan['order']): ReplayPlan {
  return {id:'synthetic-reference',symbol:'SYNTH',session:'2025-11-28',at:iso(at+1000),strategy:'V2',version:'2',
    order,entry:10,stop:9,target:12,regular:{open:at,close:at+4*q},bars,benchmark:[]}
}
test('AUD-006 synthetic V5 reference: BIST decision and veto precedence', () => {
  assert.equal(f.source,'SYNTHETIC')
  assert.equal(f.source_sha,'d787b3c9808a5fc55255213a3ca35bc1cecc2cf7')
  const b = decisionV2(f.bist.input)
  assert.equal(b.action,f.bist.expected.action)
  assert.equal(b.reason,f.bist.expected.reason)
  assert.equal(decisionV2({...f.bist.input,riskVeto:true}).reason,f.bist.expected.veto)
  assert.equal(decisionV2({...f.bist.input,criticalDataReady:false}).action,f.bist.expected.missing)
})
test('AUD-006 synthetic V5 reference: US decision, plan and risk veto', () => {
  const u=f.us
  const input: Parameters<typeof decideUsScan>[0] = {bar:u.bar,prior:Array.from({length:20},()=>({...u.bar,volume:1000})),
    support:99,resistance:101,signals:[u.signal],regime:'ALIM_LEHİNE',fundamentalScore:50,decisionAt:u.end,marketBarEnd:u.end}
  const d=decideUsScan(input)
  assert.equal(d.direction,u.expected.direction)
  assert.equal(d.score,u.expected.score)
  assert.equal(d.plan?.stop,u.expected.stop)
  assert.equal(d.plan?.target,u.expected.target)
  const veto=decideUsScan({...input,regime:'RİSKLİ'})
  assert.equal(veto.direction,u.expected.veto)
  assert.equal(veto.plan,null)
})
test('AUD-006 synthetic V5 reference: breakout/limit fills, costs and missing labels', () => {
  const r=f.replay
  const loss=replayPlan(plan([bar(0,r.pre),bar(1,r.ambiguous)],'BREAKOUT'),r.settings,assessed)
  assert.equal(loss.status,'STOP')
  assert.equal(loss.fillEntry,r.expected.entry)
  assert.equal(loss.fillExit,r.expected.stop)
  assert.equal(loss.ambiguous,true)
  const expected=(9*(1-.002)*(1-.001)/(10.2*(1+.002)*(1+.001))-1)*100
  assert.ok(Math.abs(loss.netPercent!-expected)<1e-9)
  const win=replayPlan(plan([bar(1,r.limit[0]),bar(2,r.limit[1])],'LIMIT'),r.settings,assessed)
  assert.equal(win.status,'TARGET')
  assert.equal(win.fillEntry,10)
  assert.equal(win.fillExit,r.expected.target)
  assert.equal(win.exitAt,iso(at+3*q))
  const missing=replayPlan(plan([bar(2,r.limit[1])],'LIMIT'),r.settings,assessed)
  assert.equal(missing.status,'DATA_MISSING')
  assert.equal(missing.netPercent,null)
  assert.equal(replaySummary([loss,win,missing]).resolved,2)
})
function seedOption(d: DatabaseSync) {
  const o=f.option, now=Date.parse(o.at)
  let row={id:'SYNTH-OPTION',symbol:'SYNTH',at:o.at,signalAt:o.signalAt,strategy:'OPT_TREND',strategyVersion:'fixture-v1',
    optionFeed:'opra',stockFeed:'iex',status:'OPEN',entry:o.entry,stop:o.stop,target:o.target,
    underlyingPrice:100,invalidation:95,contract:{symbol:'SYNTH251219C00100000',side:'CALL',expiration:o.expiry,
      strike:100,delta:.5,ask:o.entry,bid:.95,quoteAt:o.at},history:[],closedAt:null,exitBid:null,
    exitPlan:newOptionExitPlan({at:o.at,stop:o.stop},defaultUsOptionExitSettings),
    portfolioEntry:{version:'option-portfolio-v1',quantity:o.quantity,multiplier:o.multiplier,costUsd:200,openedAt:o.at}} as unknown as UsOptionRecommendation
  d.exec(usOptionSchema)
  archiveOptionEntry(d,row)
  for (const [i,bid] of (o.bids as number[]).entries()) {
    const when=now+(i+1)*60000,quote={at:iso(when),bid,ask:bid+.05}
    archiveOptionObservation(d,row.id,{now:when,quote,stock:null})
    row=observeOption(row,quote,when)
  }
  d.prepare('INSERT INTO us_option_records(id,watch_key,at,status,value) VALUES (?,?,?,?,?)').run(row.id,row.id,row.at,row.status,JSON.stringify(row))
  d.prepare("INSERT INTO us_option_cash_journal(record_id,kind,at,cash_cents,pnl_cents) VALUES (?,'SELL',?,22000,2000)").run(row.id,row.closedAt!)
  return row
}
const snapshotAt=Date.parse('2025-11-24T22:00:00Z')
function evidence(d: DatabaseSync) {
  const o=f.option
  const replay=runOptionBacktest(d,o.settings,snapshotAt)
  assert.equal(replay.state,'READY')
  assert.equal(replay.metrics.grossPnlUsd,o.expected.gross)
  assert.equal(replay.metrics.costsUsd,o.expected.cost)
  assert.equal(replay.metrics.netPnlUsd,o.expected.net)
  assert.equal(replay.trades[0].exit,o.expected.exit)
  assert.equal(replay.trades[0].exitReason,o.expected.reason)
  const report=buildOptionClosingReport(d,'2025-11-24',snapshotAt,[])
  assert.equal(report.entries.length,1)
  assert.equal(report.closures.length,1)
  assert.equal(report.byFeed[0].grossPnlUsd,20)
  assert.equal(report.byFeed[1].grossPnlUsd,null)
  const markdown=optionClosingMarkdown(report,'CLOSED')
  assert.match(markdown,/ABD Opsiyonları/)
  return {replay,report,markdown}
}
test('AUD-006 synthetic V5 reference: option replay and report feed/unknown parity', () => {
  const d=new DatabaseSync(':memory:')
  try {seedOption(d); evidence(d)} finally {d.close()}
})
const hash=(path:string)=>createHash('sha256').update(readFileSync(path)).digest('hex')
test('AUD-006 synthetic closed SQLite backup restore: hash, integrity, replay/report and tamper rejection', () => {
  const dir=mkdtempSync(join(tmpdir(),'memobot-v6-aud006-'))
  try {
    const original=join(dir,'source.sqlite'),backup=join(dir,'backup.sqlite'),restored=join(dir,'restored.sqlite')
    const d=new DatabaseSync(original)
    let before: ReturnType<typeof evidence>
    try {seedOption(d);before=evidence(d)} finally {d.close()}
    // Only a cleanly closed synthetic database. Never copy a live SQLite/WAL set.
    const expected=hash(original)
    copyFileSync(original,backup)
    assert.equal(hash(backup),expected)
    const manifest={sha256:expected,kind:'SYNTHETIC_CLOSED_SQLITE',source_sha:f.source_sha}
    const manifestPath=join(dir,'manifest.json')
    writeFileSync(manifestPath,JSON.stringify(manifest),'utf8')
    const validate=(path:string)=>assert.equal(hash(path),JSON.parse(readFileSync(manifestPath,'utf8')).sha256,'backup hash mismatch')
    validate(backup)
    copyFileSync(backup,restored)
    validate(restored)
    const rd=new DatabaseSync(restored,{readOnly:true})
    try {
      assert.equal(Object.values(rd.prepare('PRAGMA integrity_check').get()!)[0],'ok')
      assert.deepEqual(evidence(rd),before!)
    } finally {rd.close()}
    const corrupt=join(dir,'corrupt.sqlite')
    const bytes=readFileSync(backup);bytes[0]^=255;writeFileSync(corrupt,bytes)
    assert.throws(()=>validate(corrupt),/backup hash mismatch/)
    assert.equal(hash(original),expected)
    assert.equal(hash(backup),expected)
  } finally {rmSync(dir,{recursive:true,force:true})}
})
