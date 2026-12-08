import type { UsDailyBar, UsOptionDirectionEvidence, UsOptionStrategyId, UsScanReport } from '../../shared/us-market.ts'

export const optionSetupVersion='option-setups-v1'
type Row=UsScanReport['results'][number]
type Side='CALL'|'PUT'
type TargetSource=NonNullable<UsOptionDirectionEvidence['targetSource']>
type Setup={id:UsOptionStrategyId;side:Side;stop:number;target:number;targetSource:TargetSource;rewardRisk:number;reason:string}
const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',dateStyle:'short'})
const avg=(values:number[])=>values.reduce((a,b)=>a+b,0)/values.length
const ema=(values:number[],period:number)=>{
 let v=avg(values.slice(0,period))
 for(const value of values.slice(period))v+=(value-v)*2/(period+1)
 return v
}
export function evaluateOptionSetups(bars:readonly UsDailyBar[],regime:Row['regime'],support:number|null,resistance:number|null){
 const last=bars.at(-1)!
 const prior=bars.slice(-21,-1),closes=bars.map(b=>b.close),prev=prior.at(-1)!
 const price=last.close,ema8=ema(closes,8),ema21=ema(closes,21)
 const momentum3Percent=(price/closes.at(-4)!-1)*100,momentum10=(price/closes.at(-11)!-1)*100
 const volumeRatio=last.volume/avg(prior.map(b=>b.volume))
 const high20=Math.max(...prior.map(b=>b.high)),low20=Math.min(...prior.map(b=>b.low))
 const previous5=prior.slice(-5),high5=Math.max(...previous5.map(b=>b.high)),low5=Math.min(...previous5.map(b=>b.low))
 const tr=bars.slice(1).map((b,i)=>Math.max(b.high-b.low,Math.abs(b.high-bars[i].close),Math.abs(b.low-bars[i].close)))
 const atr=avg(tr.slice(-15,-1)),shortRange=avg(tr.slice(-6,-1)),longRange=avg(tr.slice(-21,-6))
 const mean=avg(prior.map(b=>b.close)),deviation=Math.sqrt(avg(prior.map(b=>(b.close-mean)**2)))
 const z=deviation>0?(prev.close-mean)/deviation:0
 const setups:Setup[]=[]
 if(!Number.isFinite(volumeRatio)||volumeRatio<1||!Number.isFinite(atr)||atr<=0)return {setups,volumeRatio,ema8,ema21,momentum3Percent}
 for(const side of ['CALL','PUT'] as const){
  const sign=side==='CALL'?1:-1
  if(sign*(price-last.open)<=0)continue
  if((side==='CALL'&&regime==='RİSKLİ')||(side==='PUT'&&regime==='ALIM_LEHİNE'))continue
  const continuation=sign*momentum3Percent>0
  const trend=sign*(price-ema8)>0&&sign*(ema8-ema21)>0
  const break5=side==='CALL'?price>high5:price<low5
  const break20=side==='CALL'?price>high20:price<low20
  const pivot=side==='CALL'?Math.min(...bars.slice(-4).map(b=>b.low)):Math.max(...bars.slice(-4).map(b=>b.high))
  const stop=pivot-sign*atr*0.1
  const add=(id:UsOptionStrategyId,reason:string,level?:number)=>{
   const risk=sign*(price-stop)
   if(!(risk>=0.01&&stop>0&&Number.isFinite(risk)))return
   const barrier=side==='CALL'?resistance:support
   let target:number,source:TargetSource
   if(level!==undefined){target=level;source='MEAN'}
   else if(typeof barrier==='number'&&Number.isFinite(barrier)&&sign*(barrier-price)>=0.01){target=barrier;source='OBSERVED_LEVEL'}
   else {target=price+sign*2*risk;source='RISK_PROJECTION'}
   const rewardRisk=sign*(target-price)/risk
   if(target<=0||!Number.isFinite(rewardRisk)||rewardRisk<1.5-1e-8)return
   setups.push({id,side,stop,target,targetSource:source,rewardRisk,reason})
  }
  if(trend&&continuation&&(break5||sign*(prev.close-ema8)<=0))add('OPT_TREND','EMA8/21 trendi ve devam tetiği')
  if(continuation&&sign*momentum3Percent>=0.8&&sign*momentum10>=1.5&&volumeRatio>=1.2)add('OPT_MOMENTUM','3 ve 10 mum momentum + hacim')
  if(continuation&&break20&&volumeRatio>=1.2)add('OPT_BREAKOUT','20 mum kanalının hacimli kırılımı')
  if(continuation&&break5&&shortRange>0&&longRange>0&&shortRange<=longRange*0.7&&tr.at(-1)!>=shortRange*1.5&&volumeRatio>=1.2)add('OPT_VOLATILITY','Sıkışma sonrası gerçek aralık genişlemesi ve kırılım')
  if(regime==='NÖTR'&&deviation>0&&sign*z<=-1.5&&sign*(price-prev.close)>0&&sign*(mean-price)>0)add('OPT_MEAN_REVERSION','Nötr rejimde 1,5 standart sapma dönüşü',mean)
 }
 return {setups,volumeRatio,ema8,ema21,momentum3Percent}
}
const confirmation:Record<UsOptionStrategyId,UsOptionDirectionEvidence['confirmation']>={
 OPT_TREND:'TREND',OPT_MOMENTUM:'MOMENTUM',OPT_BREAKOUT:'BREAKOUT',OPT_VOLATILITY:'VOLATILITY',OPT_MEAN_REVERSION:'MEAN_REVERSION'}
export function optionSetupDirection(row:Row|undefined,scan:UsScanReport|undefined,now:number){
 const stamp=Date.parse(row?.barEnd??''),published=Date.parse(scan?.publishedAt??scan?.at??'')
 const chart=row?.chart
 if(!row||!scan||!chart||chart.length<22||row.reason||row.barEnd!==scan.marketBarEnd||
 !Number.isFinite(stamp)||!Number.isFinite(published)||published<stamp||published>now||now<stamp||now-stamp>18*60_000||date.format(stamp)!==date.format(now))
 return {reason:'Güncel ve doğrulanmış en az 22 dayanak mumu yok.'} as const
 if(row.regime==='VERİ_EKSİK')return {reason:'Dayanak piyasa rejimi doğrulanamadı.'} as const
 const bars=chart.slice(-60)
 if(bars.some((bar,i)=>![bar.open,bar.high,bar.low,bar.close,bar.volume].every(Number.isFinite)||
 bar.low<=0||bar.high<Math.max(bar.open,bar.close)||bar.low>Math.min(bar.open,bar.close)||bar.volume<0||
 !Number.isFinite(Date.parse(bar.at))||!Number.isFinite(Date.parse(bar.end))||Date.parse(bar.end)-Date.parse(bar.at)!==900_000||
 Date.parse(bar.end)>stamp||(i>0&&Date.parse(bar.at)<Date.parse(bars[i-1].end)))||
 Date.parse(bars.at(-1)!.end)!==stamp||bars.slice(-21,-1).some(bar=>bar.volume<=0))
 return {reason:'Dayanak OHLCV, hacim veya kapanış sırası geçersiz.'} as const
 const evidence=evaluateOptionSetups(bars,row.regime,row.support,row.resistance)
 const setups=evidence.setups
 if(!setups.length)return {reason:'Beş bağımsız opsiyon stratejisinde teyitli yön ve risk planı yok.'} as const
 if(new Set(setups.map(s=>s.side)).size!==1)return {reason:'Opsiyon stratejilerinin CALL ve PUT tetikleri çelişiyor.'} as const
 // Deterministic priority: expansion/breakout, momentum, trend, then mean reversion.
 const priority:UsOptionStrategyId[]=['OPT_VOLATILITY','OPT_BREAKOUT','OPT_MOMENTUM','OPT_TREND','OPT_MEAN_REVERSION']
 const selected=[...setups].sort((a,b)=>priority.indexOf(a.id)-priority.indexOf(b.id))[0]
 const direction:UsOptionDirectionEvidence={version:optionSetupVersion,side:selected.side,candleEnd:row.barEnd!,regime:row.regime,
  volumeRatio:evidence.volumeRatio,ema8:evidence.ema8,ema21:evidence.ema21,momentum3Percent:evidence.momentum3Percent,
  primaryStrategy:selected.id,strategies:setups.map(s=>s.id),confirmation:confirmation[selected.id],
  invalidation:selected.stop,underlyingTarget:selected.target,underlyingRewardRisk:selected.rewardRisk,targetSource:selected.targetSource}
 return {choice:{side:selected.side,signal:{strategy:selected.id,version:optionSetupVersion+'/'+selected.id,reason:selected.reason},
  price:bars.at(-1)!.close,invalidation:selected.stop,evidence:direction}} as const
}
