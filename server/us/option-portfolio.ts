import type { DatabaseSync } from 'node:sqlite'
import type { UsOptionRecommendation,UsOptionPortfolioEntry,UsOptionPortfolioView,UsOptionPortfolioMovement } from '../../shared/us-market.ts'
export const optionPortfolioVersion='option-portfolio-v1'
export const optionPortfolioSchema=[
 "CREATE TABLE IF NOT EXISTS us_option_portfolio (id INTEGER PRIMARY KEY CHECK(id=1), initial_cents INTEGER NOT NULL CHECK(initial_cents>0), initialized_at TEXT NOT NULL)",
 "CREATE TABLE IF NOT EXISTS us_option_cash_journal (record_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('BUY','SELL','UNMEASURED')), at TEXT NOT NULL, cash_cents INTEGER NOT NULL, pnl_cents INTEGER, PRIMARY KEY(record_id,kind), CHECK((kind='BUY' AND cash_cents<0 AND pnl_cents IS NULL) OR (kind='SELL' AND cash_cents>=0 AND pnl_cents IS NOT NULL) OR (kind='UNMEASURED' AND cash_cents=0 AND pnl_cents IS NULL)))",
 "CREATE INDEX IF NOT EXISTS us_option_cash_journal_at ON us_option_cash_journal(at)"
].join('; ')
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)
const cents=(n:number)=>Math.round(n*100)
const usd=(n:number)=>n/100
type FundedRecord=Pick<UsOptionRecommendation,'id'|'at'|'status'|'closedAt'|'entry'|'exitBid'|'contract'|'history'|'optionFeed'|'riskEvidence'|'portfolioEntry'>
type CashRow={recordId:string;kind:UsOptionPortfolioMovement['kind'];at:string;cashCents:number;pnlCents:number|null}
function safeCents(n:number){return Number.isSafeInteger(n)&&n>=0}
export function makePortfolioEntry(record:FundedRecord):UsOptionPortfolioEntry{
 const risk=record.riskEvidence
 if(!risk||risk.multiplier!==100||!Number.isSafeInteger(risk.quantity)||risk.quantity<1||!finite(record.entry)||record.entry<=0||!Number.isFinite(Date.parse(record.at)))throw Error('Sanal portföy giriş bilgisi geçersiz.')
 const cost=cents(record.entry*risk.multiplier*risk.quantity)
 if(!safeCents(cost)||cost<=0||cents(risk.premiumUsd)!==cost||cents(risk.maximumLossUsd)!==cost)throw Error('Sanal portföy prim maliyeti uyuşmuyor.')
 return {version:optionPortfolioVersion,quantity:risk.quantity,multiplier:risk.multiplier,costUsd:usd(cost),openedAt:record.at}
}
function validEntry(record:FundedRecord){
 try{
  const expected=makePortfolioEntry(record),actual=record.portfolioEntry
  return !!actual&&actual.version===expected.version&&actual.quantity===expected.quantity&&actual.multiplier===expected.multiplier&&actual.costUsd===expected.costUsd&&actual.openedAt===expected.openedAt
 }catch{return false}
}
function account(db:DatabaseSync){
 const row=db.prepare('SELECT initial_cents, initialized_at FROM us_option_portfolio WHERE id=1').get()
 return row?{initial:Number(row.initial_cents),at:String(row.initialized_at)}:null
}
function journal(db:DatabaseSync):CashRow[]{
 return db.prepare('SELECT record_id,kind,at,cash_cents,pnl_cents FROM us_option_cash_journal ORDER BY at,record_id,kind').all().map(row=>({
 recordId:String(row.record_id),kind:String(row.kind) as CashRow['kind'],at:String(row.at),cashCents:Number(row.cash_cents),pnlCents:row.pnl_cents===null?null:Number(row.pnl_cents)}))
}
function exitCents(record:FundedRecord){
 if(!validEntry(record)||record.status==='OPEN'||record.status==='EXPIRED_UNMEASURED'||!finite(record.exitBid)||record.exitBid<0||!record.closedAt||
 !Number.isFinite(Date.parse(record.closedAt))||Date.parse(record.closedAt)<Date.parse(record.at))throw Error('Sanal portföy çıkış bilgisi geçersiz.')
 const value=cents(record.exitBid*record.portfolioEntry!.multiplier*record.portfolioEntry!.quantity)
 if(!safeCents(value))throw Error('Sanal portföy çıkış tutarı geçersiz.')
 return value
}
export function optionPortfolioView(db:DatabaseSync,referenceCapitalUsd:number,now:number):UsOptionPortfolioView{
 const a=account(db),rows=journal(db)
 const records=db.prepare("SELECT value FROM us_option_records WHERE json_type(value,'$.portfolioEntry')='object' OR id IN (SELECT record_id FROM us_option_cash_journal)").all()
 .map(row=>JSON.parse(String(row.value)) as FundedRecord)
 const legacyRecords=Number(db.prepare("SELECT count(*) AS n FROM us_option_records WHERE json_type(value,'$.portfolioEntry') IS NULL OR json_type(value,'$.portfolioEntry')!='object'").get()?.n??0)
 const initial=a?.initial??cents(referenceCapitalUsd),reasons:string[]=[]
 let cash=initial,realized=0,openCost=0,knownValue=0,stale=0,unresolved=0,unresolvedCost=0,openCount=0,closedMeasured=0
 if(!safeCents(initial)||initial<=0||(!a&&(rows.length||records.length))||(a&&(!Number.isFinite(Date.parse(a.at))||Date.parse(a.at)>now)))reasons.push('ACCOUNT_INVALID')
 const byId=new Map<string,CashRow[]>()
 for(const row of rows){
  if(!Number.isSafeInteger(row.cashCents)||!Number.isFinite(Date.parse(row.at))||Date.parse(row.at)>now||(a&&Date.parse(row.at)<Date.parse(a.at)))reasons.push('JOURNAL_INVALID')
  cash+=row.cashCents
  const group=byId.get(row.recordId)??[];group.push(row);byId.set(row.recordId,group)
 }
 const seen=new Set<string>()
 for(const r of records){
  seen.add(r.id)
  if(!validEntry(r)){reasons.push('ENTRY_INVALID');continue}
  const e=r.portfolioEntry!,cost=cents(e.costUsd),group=byId.get(r.id)??[]
  const buy=group.find(x=>x.kind==='BUY'),sell=group.find(x=>x.kind==='SELL'),unknown=group.find(x=>x.kind==='UNMEASURED')
  if(!buy||buy.cashCents!==-cost||buy.at!==r.at||buy.pnlCents!==null){reasons.push('BUY_MISMATCH');continue}
  if(r.status==='OPEN'){
   openCount++;openCost+=cost
   if(group.length!==1||r.closedAt!==null)reasons.push('OPEN_MISMATCH')
   const mark=r.history.at(-1)??{at:r.contract.quoteAt??'',bid:r.contract.bid}
   const at=Date.parse(mark.at)
   if(!finite(mark.bid)||mark.bid<0||!Number.isFinite(at)||at>now||now-at>(r.optionFeed==='opra'?90000:1200000)){stale++;continue}
   const value=cents(mark.bid*e.quantity*e.multiplier)
   if(!safeCents(value)){reasons.push('MARK_INVALID');continue}
   knownValue+=value
  }else if(r.status==='EXPIRED_UNMEASURED'){
   unresolved++;unresolvedCost+=cost
   if(group.length!==2||!unknown||unknown.at!==r.closedAt||unknown.cashCents!==0||unknown.pnlCents!==null||r.exitBid!==null)reasons.push('UNMEASURED_MISMATCH')
  }else{
   try{const proceeds=exitCents(r);if(group.length!==2||!sell||sell.at!==r.closedAt||sell.cashCents!==proceeds||sell.pnlCents!==proceeds-cost)reasons.push('SELL_MISMATCH')
    else{realized+=sell.pnlCents;closedMeasured++}
   }catch{reasons.push('EXIT_INVALID')}
  }
 }
 if(rows.some(x=>!seen.has(x.recordId)))reasons.push('ORPHAN_MOVEMENT')
 if(!safeCents(cash)||![realized,openCost,knownValue,unresolvedCost].every(Number.isSafeInteger)||cash!==initial+realized-openCost-unresolvedCost)reasons.push('CASH_RECONCILIATION')
 const invalid=reasons.length>0,complete=!invalid&&!stale&&!unresolved
 if(stale)reasons.push('STALE_MARKS')
 if(unresolved)reasons.push('UNMEASURED_EXPIRY')
 const equity=complete?cash+knownValue:null
 const result:UsOptionPortfolioView={version:optionPortfolioVersion,state:invalid?'INTEGRITY_ERROR':!a?'NOT_STARTED':complete?'READY':'INCOMPLETE_VALUATION',
 initializedAt:a?.at??null,observedAt:new Date(now).toISOString(),initialCapitalUsd:usd(initial),cashUsd:invalid?null:usd(cash),
 openCostUsd:invalid?null:usd(openCost),knownOpenValueUsd:invalid?null:usd(knownValue),openValueUsd:invalid||stale?null:usd(knownValue),
 equityUsd:equity===null?null:usd(equity),conservativeEquityUsd:invalid?null:usd(cash+knownValue),realizedPnlUsd:invalid?null:usd(realized),
 unrealizedPnlUsd:invalid||stale?null:usd(knownValue-openCost),totalPnlUsd:equity===null?null:usd(equity-initial),returnPercent:equity===null?null:100*(equity-initial)/initial,
 staleMarks:stale,unresolvedExpiries:unresolved,unresolvedCostUsd:usd(unresolvedCost),legacyRecords,openCount,closedMeasuredCount:closedMeasured,feesUsd:0,
 movements:rows.slice(-60).reverse().map(r=>({recordId:r.recordId,kind:r.kind,at:r.at,cashChangeUsd:usd(r.cashCents),realizedPnlUsd:r.pnlCents===null?null:usd(r.pnlCents)})),reasons:[...new Set(reasons)]}
 return result
}
/** Caller must hold the same write transaction as the recommendation INSERT. */
export function reservePortfolioEntry(db:DatabaseSync,record:FundedRecord,referenceCapitalUsd:number,now:number,availableCashUsd:number){
 if(!validEntry(record)||record.status!=='OPEN'||record.at!==new Date(now).toISOString())throw Error('Sanal portföy kabulü geçersiz.')
 const cost=cents(record.portfolioEntry!.costUsd),initial=cents(referenceCapitalUsd)
 if(!safeCents(initial)||initial<=0||!finite(availableCashUsd)||cost>cents(availableCashUsd))throw Error('Sanal portföy nakdi yetersiz.')
 db.prepare('INSERT OR IGNORE INTO us_option_portfolio(id,initial_cents,initialized_at) VALUES (1,?,?)').run(initial,record.at)
 const a=account(db)!
 const net=Number(db.prepare('SELECT coalesce(sum(cash_cents),0) AS n FROM us_option_cash_journal').get()?.n??0)
 if(!safeCents(a.initial+net)||cost>a.initial+net)throw Error('Sanal portföy nakdi yetersiz.')
 db.prepare("INSERT INTO us_option_cash_journal(record_id,kind,at,cash_cents,pnl_cents) VALUES (?,'BUY',?, ?,NULL)").run(record.id,record.at,-cost)
}
/** Caller must hold the same write transaction as the successful compare-and-update. */
export function settlePortfolioExit(db:DatabaseSync,record:FundedRecord){
 if(!record.portfolioEntry)return
 if(!validEntry(record)||!record.closedAt||record.status==='OPEN')throw Error('Sanal portföy kapanışı geçersiz.')
 const buy=db.prepare("SELECT cash_cents FROM us_option_cash_journal WHERE record_id=? AND kind='BUY'").get(record.id)
 const cost=cents(record.portfolioEntry.costUsd)
 if(!buy||Number(buy.cash_cents)!==-cost)throw Error('Sanal portföy giriş hareketi eksik.')
 if(db.prepare("SELECT 1 FROM us_option_cash_journal WHERE record_id=? AND kind!='BUY'").get(record.id))throw Error('Sanal portföy kapanışı zaten kaydedilmiş.')
 if(record.status==='EXPIRED_UNMEASURED'){
  if(record.exitBid!==null)throw Error('Ölçülemeyen vade çıkışı çelişkili.')
  db.prepare("INSERT INTO us_option_cash_journal(record_id,kind,at,cash_cents,pnl_cents) VALUES (?,'UNMEASURED',?,0,NULL)").run(record.id,record.closedAt)
 }else{
  const proceeds=exitCents(record)
  db.prepare("INSERT INTO us_option_cash_journal(record_id,kind,at,cash_cents,pnl_cents) VALUES (?,'SELL',?,?,?)").run(record.id,record.closedAt,proceeds,proceeds-cost)
 }
}
