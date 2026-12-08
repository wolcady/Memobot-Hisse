import type { DatabaseSync } from 'node:sqlite'
import type { UsPaperPortfolio } from '../../shared/us-market.ts'
import { optionPaperClientId,type OptionPaperRecord } from './option-paper.ts'

/** Never infer account flatness from an equity-only filtered broker list. */
export function brokerFlatForUpdate(portfolio:UsPaperPortfolio){
 return Array.isArray(portfolio.positions)&&portfolio.positions.length===0&&
  Array.isArray(portfolio.orders)&&portfolio.orders.length===0&&
  portfolio.orderLimitReached===false&&portfolio.hasOtherAssets===false
}
/** Check the complete durable ledger, not the 50-row dashboard projection. */
export function optionPaperFlatForUpdate(db:DatabaseSync){
 try{
  const entries=new Map<string,OptionPaperRecord>(),exits=new Map<string,OptionPaperRecord>()
  const rows=db.prepare('SELECT id,account_ref,recommendation_id,side,value FROM us_option_paper_orders').iterate()
  for(const row of rows){
   const r=JSON.parse(String(row.value)) as OptionPaperRecord
   if(!r||r.id!==row.id||r.accountRef!==row.account_ref||r.recommendationId!==row.recommendation_id||r.side!==row.side||
    !['buy','sell'].includes(r.side)||r.id!==optionPaperClientId(r.accountRef,r.recommendationId,r.side)||
    !Number.isSafeInteger(r.qty)||r.qty<=0||!Number.isSafeInteger(r.filled)||r.filled<0||r.filled>r.qty)return false
   const key=JSON.stringify([r.accountRef,r.recommendationId])
   if(r.side==='buy'&&r.state==='VOID'&&r.filled===0&&['canceled','expired','rejected'].includes(r.status??''))continue
   if(r.state!=='FILLED'||r.status!=='filled'||r.filled!==r.qty||!r.brokerId||
    typeof r.average!=='number'||!Number.isFinite(r.average)||r.average<=0)return false
   const target=r.side==='buy'?entries:exits
   if(target.has(key))return false
   target.set(key,r)
  }
  if(entries.size!==exits.size)return false
  for(const [key,entry] of entries){
   const exit=exits.get(key)
   if(!exit||exit.symbol!==entry.symbol||exit.filled!==entry.filled)return false
  }
  return true
 }catch{return false}
}
/** Schema readiness is local-only. It neither requests market data nor submits orders. */
export function optionStorageReady(db:DatabaseSync){
 try{
  db.prepare('SELECT id,value FROM us_option_records LIMIT 0').all()
  db.prepare('SELECT id,value FROM us_option_settings LIMIT 0').all()
  db.prepare('SELECT id,account_ref,recommendation_id,side,value FROM us_option_paper_orders LIMIT 0').all()
  db.prepare('SELECT record_id,kind,at FROM us_option_cash_journal LIMIT 0').all()
  return true
 }catch{return false}
}
