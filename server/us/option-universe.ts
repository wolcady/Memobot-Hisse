import type { UsAsset, UsOptionUnderlying, UsOptionUniverseView } from '../../shared/us-market.ts'

export const optionEtfs = ['SPY','QQQ','IWM'] as const
export const optionUniverseMaxAge = 36 * 60 * 60_000
export interface OptionUniverseSnapshot { observedAt:string; assets:UsOptionUnderlying[] }
export function parseOptionUniverse(input:unknown, now:number):OptionUniverseSnapshot {
  if (!Array.isArray(input) || !input.length) throw Error('Opsiyon varlık kataloğu boş veya geçersiz.')
  const rows=new Map<string,UsOptionUnderlying>()
  for(const raw of input){
    if(!raw || raw.status!=='active' || raw.class!=='us_equity' || typeof raw.symbol!=='string' ||
      !/^[A-Z][A-Z0-9.\-]{0,14}$/.test(raw.symbol) || typeof raw.name!=='string') continue
    const etf=optionEtfs.some(symbol=>symbol===raw.symbol)
    if (!['NYSE','NASDAQ'].includes(raw.exchange) && !(etf && ['ARCA','NYSEARCA','AMEX','BATS'].includes(raw.exchange))) continue
    const attributes=Array.isArray(raw.attributes)&&raw.attributes.every((item:unknown)=>typeof item==='string')?raw.attributes:null
    const eligibility:UsOptionUnderlying['eligibility']=attributes?.some((item:string)=>item==='has_options'||item==='options_enabled')?'OPTIONABLE':attributes?'NOT_OPTIONABLE':'UNKNOWN'
    const asset:UsOptionUnderlying={symbol:raw.symbol,name:raw.name,listingExchange:raw.exchange,
      calendarExchange:raw.exchange==='NASDAQ'?'NASDAQ':'NYSE',kind:etf?'ETF':'STOCK',eligibility}
    const prior=rows.get(asset.symbol)
    if(prior && (prior.listingExchange!==asset.listingExchange||prior.eligibility!==asset.eligibility))throw Error('Opsiyon varlık kataloğunda çelişkili sembol.')
    rows.set(asset.symbol,asset)
  }
  if(!rows.size)throw Error('Opsiyon varlık kataloğunda doğrulanmış varlık yok.')
  return {observedAt:new Date(now).toISOString(),assets:[...rows.values()].sort((a,b)=>a.symbol.localeCompare(b.symbol))}
}
export function freshOptionUniverse(snapshot:OptionUniverseSnapshot|undefined,now:number){
  const at=Date.parse(snapshot?.observedAt??'')
  return Number.isFinite(at)&&at<=now&&now-at<=optionUniverseMaxAge
}
export function optionUniverseView(snapshot:OptionUniverseSnapshot|undefined,top:readonly string[],now:number,error:string|null):UsOptionUniverseView{
  const assets=new Map(snapshot?.assets.map(row=>[row.symbol,row])??[])
  return {observedAt:snapshot?.observedAt??null,state:!snapshot?'UNAVAILABLE':freshOptionUniverse(snapshot,now)?'READY':'STALE',error,
    stocks:[...new Set(top)].flatMap(symbol=>{const row=assets.get(symbol);return row?.kind==='STOCK'?[row]:[]}),
    etfs:optionEtfs.map(symbol=>({symbol,asset:assets.get(symbol)??null}))}
}
export function optionUnderlying(snapshot:OptionUniverseSnapshot|undefined,symbol:string,now:number):UsOptionUnderlying|undefined{
  if(!freshOptionUniverse(snapshot,now))return undefined
  return snapshot?.assets.find(row=>row.symbol===symbol&&row.eligibility==='OPTIONABLE')
}
/** Only the calendar route is adapted for ARCA-listed ETFs; the listing remains in the option universe. */
export function optionScanAsset(asset:UsOptionUnderlying):UsAsset{
  return {symbol:asset.symbol,name:asset.name,exchange:asset.calendarExchange,paperTradable:false}
}
