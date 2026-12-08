import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { optionIdentity } from './option-chain.ts'

export type OptionPaperSide='buy'|'sell'
export interface OptionPaperPlan { id:string;symbol:string;side:OptionPaperSide;qty:number;limit:number }
export interface OptionPaperFill { id:string;clientId:string;symbol:string;side:OptionPaperSide;qty:number;filled:number;average:number|null;status:string }
export interface OptionPaperRecord extends OptionPaperPlan {
 accountRef:string;recommendationId:string;state:'SUBMITTING'|'PENDING'|'PARTIAL'|'FILLED'|'VOID'|'ATTENTION';brokerId:string|null;filled:number;average:number|null;status:string|null;updatedAt:string
}
export const optionPaperSchema=[
 'CREATE TABLE IF NOT EXISTS us_option_paper_orders (id TEXT PRIMARY KEY, account_ref TEXT NOT NULL, recommendation_id TEXT NOT NULL, side TEXT NOT NULL, value TEXT NOT NULL, UNIQUE(account_ref,recommendation_id,side))'
].join('; ')
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const number=(value:unknown)=>typeof value==='number'||typeof value==='string'&&value.trim()!==''?Number(value):NaN
const terminal=new Set(['canceled','expired','rejected'])
const pending=new Set(['new','accepted','pending_new','accepted_for_bidding','partially_filled','pending_cancel','done_for_day','held','stopped'])
export function optionPaperClientId(accountRef:string,recommendationId:string,side:OptionPaperSide){
 return 'mbo-'+createHash('sha256').update(JSON.stringify([accountRef,recommendationId,side])).digest('hex').slice(0,40)
}
export function optionPaperPayload(plan:OptionPaperPlan){
 if(!/^mbo-[0-9a-f]{40}$/.test(plan.id)||!optionIdentity(plan.symbol)||!['buy','sell'].includes(plan.side)||
  !Number.isSafeInteger(plan.qty)||plan.qty<1||plan.qty>100||!Number.isFinite(plan.limit)||plan.limit<=0||
  Math.abs(plan.limit*100-Math.round(plan.limit*100))>1e-6||Math.round(plan.limit*100)<1)
  throw Error('Geçersiz PAPER opsiyon limit emri.')
 return {client_order_id:plan.id,symbol:plan.symbol,qty:String(plan.qty),side:plan.side,
  position_intent:plan.side==='buy'?'buy_to_open':'sell_to_close',type:'limit',time_in_force:'day',order_class:'simple',
  limit_price:plan.limit.toFixed(2),extended_hours:false}
}
export function parseOptionPaperFill(raw:unknown,expectedId:string):OptionPaperFill{
 const row=raw as Record<string,unknown>|null
 const qty=number(row?.qty),filled=number(row?.filled_qty),average=number(row?.filled_avg_price)
 if(!row||row.asset_class!=='us_option'||typeof row.id!=='string'||!uuid.test(row.id)||
  row.client_order_id!==expectedId||typeof row.symbol!=='string'||!optionIdentity(row.symbol)||
  (row.side!=='buy'&&row.side!=='sell')||!['simple',''].includes(String(row.order_class??''))||
  row.type!=='limit'||!Number.isSafeInteger(qty)||qty<1||!Number.isSafeInteger(filled)||filled<0||filled>qty||
  (filled>0&&(!Number.isFinite(average)||average<=0))||typeof row.status!=='string')
  throw Error('PAPER opsiyon emir yanıtı doğrulanamadı.')
 return {id:row.id,clientId:expectedId,symbol:row.symbol,side:row.side,qty,filled,average:filled>0?average:null,status:row.status}
}
export function reconcileOptionPaper(record:OptionPaperRecord,fill:OptionPaperFill|null,now:number):OptionPaperRecord{
 const at=new Date(now).toISOString()
 const attention=()=>({...record,state:'ATTENTION' as const,updatedAt:at})
 if(!fill||fill.clientId!==record.id||fill.symbol!==record.symbol||fill.side!==record.side||fill.qty!==record.qty||
  (record.brokerId&&record.brokerId!==fill.id)||!Number.isSafeInteger(fill.filled)||fill.filled<record.filled||fill.filled>record.qty||
  (fill.filled>0&&(!Number.isFinite(fill.average)||fill.average!<=0)))return attention()
 let state:OptionPaperRecord['state']
 if(fill.status==='filled'&&fill.filled===record.qty)state='FILLED'
 else if(terminal.has(fill.status))state=fill.filled===0?'VOID':'PARTIAL'
 else if(pending.has(fill.status)&&fill.filled<record.qty)state=fill.filled?'PARTIAL':'PENDING'
 else return attention()
 return {...record,brokerId:fill.id,filled:fill.filled,average:fill.average,status:fill.status,state,updatedAt:at}
}
type Provider={
 submitOptionPaperLimit(plan:OptionPaperPlan):Promise<OptionPaperFill>
 optionPaperOrder(id:string):Promise<OptionPaperFill|null>
 cancelOptionPaperOrder(id:string):Promise<void>
}
export function startOptionPaperOrders(database:()=>DatabaseSync){
 const read=(id:string)=>{const row=database().prepare('SELECT value FROM us_option_paper_orders WHERE id=?').get(id);return row?JSON.parse(String(row.value)) as OptionPaperRecord:undefined}
 const save=(row:OptionPaperRecord)=>{database().prepare('UPDATE us_option_paper_orders SET value=? WHERE id=?').run(JSON.stringify(row),row.id)}
 const list=()=>database().prepare('SELECT value FROM us_option_paper_orders ORDER BY rowid DESC LIMIT 50').all().map(row=>JSON.parse(String(row.value)) as OptionPaperRecord)
 // Infrastructure only: no runtime caller may submit until the broker preflight and protection policy are integrated.
 // Explicit gate is intentionally false by default. A persisted intent is never automatically resubmitted.
 async function submit(provider:Provider,plan:OptionPaperPlan,accountRef:string,recommendationId:string,enabled=false){
  if(!enabled)throw Error('PAPER opsiyon emirleri kapalı.')
  if(!/^[0-9a-f]{64}$/.test(accountRef)||!recommendationId||plan.id!==optionPaperClientId(accountRef,recommendationId,plan.side))throw Error('PAPER emir kapsamı geçersiz.')
  optionPaperPayload(plan)
  const db=database()
  db.exec('BEGIN IMMEDIATE')
  let record:OptionPaperRecord
  try{
   if(read(plan.id))throw Error('Mevcut PAPER emir niyeti yeniden gönderilemez.')
   const rows=db.prepare('SELECT value FROM us_option_paper_orders WHERE account_ref=?').all(accountRef).map(row=>JSON.parse(String(row.value)) as OptionPaperRecord)
   if(plan.side==='buy'){
    if(rows.some(r=>r.side==='buy'&&r.state!=='VOID'&&!rows.some(s=>s.side==='sell'&&s.recommendationId===r.recommendationId&&s.state==='FILLED'&&r.state==='FILLED'&&s.filled===r.filled)))throw Error('Önceki PAPER opsiyon pozisyonu uzlaştırılmadı.')
   }else{
    const entry=rows.find(r=>r.recommendationId===recommendationId&&r.side==='buy')
    if(!entry||entry.symbol!==plan.symbol||entry.state!=='FILLED'||entry.filled!==plan.qty)throw Error('Doğrulanmış tam giriş dolumu olmadan çıkış yapılamaz.')
   }
   record={...plan,accountRef,recommendationId,state:'SUBMITTING',brokerId:null,filled:0,average:null,status:null,updatedAt:new Date().toISOString()}
   db.prepare('INSERT INTO us_option_paper_orders(id,account_ref,recommendation_id,side,value) VALUES (?,?,?,?,?)').run(plan.id,accountRef,recommendationId,plan.side,JSON.stringify(record))
   db.exec('COMMIT')
  }catch(error){db.exec('ROLLBACK');throw error}
  try{record=reconcileOptionPaper(record,await provider.submitOptionPaperLimit(plan),Date.now())}
  catch{record=reconcileOptionPaper(record,null,Date.now())}
  save(record);return record
 }
 async function reconcile(provider:Provider,id:string,accountRef:string){
  const row=read(id)
  if(!row||row.accountRef!==accountRef)throw Error('PAPER emir kapsamı eşleşmedi.')
  let fill:OptionPaperFill|null
  try{fill=await provider.optionPaperOrder(id)}catch{fill=null}
  const latest=read(id)!
  const next=reconcileOptionPaper(latest,fill,Date.now());save(next);return next
 }
 async function cancel(provider:Provider,id:string,accountRef:string){
  const row=read(id)
  if(!row||row.accountRef!==accountRef||!row.brokerId||!['PENDING','PARTIAL'].includes(row.state))throw Error('İptal edilebilir PAPER emri doğrulanamadı.')
  await provider.cancelOptionPaperOrder(row.brokerId)
  return reconcile(provider,id,accountRef)
 }
 return {list,submit,reconcile,cancel}
}
