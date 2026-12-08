import type { UsOptionRecommendation } from '../../shared/us-market.ts'
export const optionNoticeVersion='option-notice-v1'
type Record=UsOptionRecommendation
type Quote=Record['history'][number]
export interface OptionNoticeEvent {
 id:string
 at:string
 label:string
 kind:'ENTRY'|'CLOSE'|'STOP_UPDATE'|'RISK'
 details:string[]
}
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)
const fmt=new Intl.NumberFormat('tr-TR',{maximumFractionDigits:4})
const value=(n:number|null|undefined)=>finite(n)?fmt.format(n):'—'
const money=(n:number|null|undefined)=>value(n)+' USD'
const fresh=(at:string,now:number)=>Number.isFinite(Date.parse(at))&&Date.parse(at)<=now&&now-Date.parse(at)<=30*60000
const riskLabels:Readonly<{[key:string]:string}>={
 QUOTE_UNAVAILABLE:'Güncel opsiyon kotasyonu yok',UNDERLYING_UNALIGNED:'Dayanak kotasyonu eşleşmiyor',
 GREEKS_UNAVAILABLE:'Greeks güncel değil veya eksik',IV_UNAVAILABLE:'IV güncel değil veya eksik',
 QUOTE_FALLBACK:'Yedek kotasyon akışı',WIDE_SPREAD:'Alış-satış makası genişledi',
 NEAR_STOP:'Aktif stopa yaklaşıldı',IV_DROP_20_PERCENT:'IV girişe göre en az %20 düştü',
 HIGH_GAMMA:'Gamma hassasiyeti yüksek',EXPIRY_WITHIN_3_DAYS:'Vade en fazla 3 gün',
 LEGACY_QUANTITY_UNKNOWN:'Eski pozisyonun sözleşme adedi bilinmiyor'
}
export function optionNoticeEvents(record:Record,previous:Record|undefined,now:number):OptionNoticeEvent[]{
 const prefix=record.symbol+' · '+record.contract.side+' · '
 const result:OptionNoticeEvent[]=[]
 if(!previous&&record.status==='OPEN'&&fresh(record.at,now)){
  result.push({id:record.id+'/OPEN',at:record.at,label:prefix+'Sanal giriş',kind:'ENTRY',details:[]})
 }else if(record.status!=='OPEN'&&(!previous||previous.status==='OPEN')&&record.closedAt&&fresh(record.closedAt,now)){
  const phase=record.status==='EXPIRED_UNMEASURED'?'Vade doldu · sonuç ölçülemedi':record.status==='TARGET'?'Sanal kâr al':
   record.status==='STOP'?(record.exitPlan?.reason==='TRAILING_STOP'?'Sanal trailing stop':record.exitPlan?.reason==='BREAK_EVEN'?'Sanal break-even':'Sanal zarar kes'):
   record.status==='TIME_EXIT'?'Sanal süre çıkışı':record.status==='EXPIRY_EXIT'?'Sanal vade öncesi çıkış':'Dayanak geçersizleşti'
  const funding=record.portfolioEntry,exit=record.exitBid
  const pnl=funding&&finite(exit)?Math.round((exit*funding.quantity*funding.multiplier-funding.costUsd)*100)/100:null
  result.push({id:record.id+'/'+record.status,at:record.closedAt,label:prefix+phase,kind:'CLOSE',
   details:[record.status==='EXPIRED_UNMEASURED'?'Çıkış fiyatı/PnL bilinmiyor; prim muhasebesi çözülmemiş.':
    'Ölçülen bid '+money(exit)+' · Brüt PnL '+money(pnl)+' · Getiri %'+value(record.returnPercent)]})
 }else if(previous?.status==='OPEN'&&record.status==='OPEN'){
  const m=record.monitoring
  const change=record.exitPlan?.changes.at(-1)
  const oldStop=previous.exitPlan?.activeStop??previous.stop
  if(change&&change.to>oldStop&&change.to===record.exitPlan?.activeStop&&fresh(change.at,now)&&
    Date.parse(change.quoteAt)>Date.parse(previous.exitPlan?.lastQuoteAt??previous.at)){
   result.push({id:record.id+'/stop/'+change.quoteAt,at:change.at,label:prefix+(change.mode==='TRAILING'?'Trailing stop yükseldi':'Break-even aktif'),kind:'STOP_UPDATE',
    details:['Aktif stop '+money(oldStop)+' → '+money(change.to)+' · Zirve bid '+money(record.exitPlan?.peakBid)]})
  }
  if(m&&fresh(m.observedAt,now)&&m.state!=='SESSION_CLOSED'&&m.state!=='CLOSED'){
   const old=new Set(previous.monitoring?.alerts??[])
   for(const alert of new Set(m.alerts)){
    if(old.has(alert)||!Object.prototype.hasOwnProperty.call(riskLabels,alert))continue
    result.push({id:record.id+'/risk/'+alert,at:m.observedAt,label:prefix+'Risk: '+riskLabels[alert],kind:'RISK',
     details:['Uyarı: '+riskLabels[alert]+' · '+m.state+' · '+m.source,'Son bid '+money(m.bid)+' · Dayanak '+money(m.underlying)]})
   }
  }
 }
 return result
}
export function optionNoticeLines(record:Record,event:OptionNoticeEvent){
 const active=record.exitPlan?.activeStop??record.stop,m=record.monitoring,f=record.portfolioEntry
 const score=record.scoreEvidence,g=m?.greeks??(event.kind==='ENTRY'?record.contract.greeks:null)
 const iv=event.kind==='ENTRY'?record.contract.impliedVolatility:m?.iv
 return [
  event.label+' · SANAL',record.contract.symbol+' · Vade '+record.contract.expiration+' · Kullanım '+money(record.contract.strike),
  ...event.details,
  'Giriş / aktif stop / hedef '+[record.entry,active,record.target].map(value).join(' / ')+' USD',
  'Adet '+value(f?.quantity)+' · İlk prim maliyeti '+money(f?.costUsd)+' · '+record.strategy,
  'Puan '+value(score?.total)+'/100 · '+(record.optionFeed==='opra'?'OPRA':'Gösterge (gerçek kotasyon değil)'),
  'IV %'+value(finite(iv)?iv*100:null)+' · Δ '+value(g?.delta)+' · Γ '+value(g?.gamma)+' · Θ '+value(g?.theta)+' · Vega '+value(g?.vega)+' · Rho '+value(g?.rho),
  ...(event.kind==='ENTRY'?['İlk spread %'+value(record.spreadPercent)+' · OI '+value(record.liquidityEvidence?.openInterest)+' · Hacim '+value(record.liquidityEvidence?.previousSessionVolume)]:
   m?['Son gözlem '+m.state+' · IV değişimi '+value(m.ivChangePoints)+' puan']:[]),
  ...(event.kind==='ENTRY'&&record.exitPlan?['Süre sınırı '+record.exitPlan.timeDeadline+' · Vade öncesi '+record.exitPlan.policy.exitBeforeExpiryDays+' gün']:[]),
  ...(event.kind==='ENTRY'?[record.reason.slice(0,140)]:[]),
  'Stop/gerçekleşme garanti değildir; komisyon hariç.'
 ]
}
export function optionPremiumChart(record:Record){
 const map=new Map<string,Quote>()
 const append=(q:Quote)=>{
  if(Number.isFinite(Date.parse(q.at))&&finite(q.bid)&&finite(q.ask)&&q.bid>=0&&q.ask>0&&q.ask>=q.bid)map.set(q.at,q)
 }
 const c=record.contract
 if(c.quoteAt&&finite(c.bid)&&finite(c.ask))append({at:c.quoteAt,bid:c.bid,ask:c.ask})
 for(const q of record.history.slice(-59))append(q)
 return {premium:[...map.values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).slice(-60),
 premiumPlan:{entry:record.entry,initialStop:record.stop,activeStop:record.exitPlan?.activeStop??record.stop,target:record.target,exit:record.exitBid}}
}
