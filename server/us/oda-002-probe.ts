// ODA-002: Explicit, local-only option data diagnostic; never imported by runtime.
type Credentials = {key:string;secret:string}
type Obj = Record<string,unknown>
type Query = {label:string;path:string;params:Record<string,string>;kind:'snapshot'|'quote'|'bars'|'trades';feed:'INDICATIVE_REQUESTED'|'UNSPECIFIED';symbol?:string;start?:string;end?:string}
const object=(v:unknown):v is Obj => !!v && typeof v==='object' && !Array.isArray(v)
const finite=(v:unknown):v is number => typeof v==='number' && Number.isFinite(v)
const timestamp=(v:unknown)=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):null
const validSymbol=(v:string)=>/^AAPL\d{6}[CP]\d{8}$/.test(v)
const old='AAPL240315C00225000' // published documentation example; actual activity unknown
const ranges={before:['2024-01-01','2024-01-31'],feb:['2024-02-01','2024-02-29'],recent:['2026-12-18','2026-12-18']} as const
function history(label:string,kind:'bars'|'trades',symbol:string,range:readonly [string,string]):Query{
 const start=range[0]+'T00:00:00Z',end=range[1]+'T23:59:59Z'
 return {label,kind,path:'/v1beta1/options/'+kind,feed:'UNSPECIFIED',symbol,start,end,params:{symbols:symbol,start,end,limit:kind==='bars'?'100':'50',...(kind==='bars'?{timeframe:'1Day'}:{})}}
}
const chain:Query={label:'AAPL_CHAIN',kind:'snapshot',path:'/v1beta1/options/snapshots/AAPL',feed:'INDICATIVE_REQUESTED',params:{feed:'indicative',root_symbol:'AAPL',expiration_date_gte:'2027-01-01',expiration_date_lte:'2027-02-19',limit:'100'}}
function latest(kind:'snapshot'|'quote',symbol:string):Query{
 return {label:kind==='quote'?'LATEST_QUOTE':'CONTRACT_SNAPSHOT',kind,path:kind==='quote'?'/v1beta1/options/quotes/latest':'/v1beta1/options/snapshots',feed:'INDICATIVE_REQUESTED',symbol,params:{feed:'indicative',symbols:symbol,...(kind==='snapshot'?{limit:'1'}:{})}}
}
function header(h:Headers,n:string){const v=h.get(n);return v!==null&&/^\d{1,16}$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null}
function summarize(body:unknown,q:Query,now:number){
 if(!object(body))return null
 const token=body.next_page_token
 if(token!==undefined&&token!==null&&typeof token!=='string')return null
 const map=body[q.kind==='snapshot'?'snapshots':q.kind==='quote'?'quotes':q.kind]
 if(!object(map))return null
 const keys=Object.keys(map)
 if(keys.some(k=>!validSymbol(k)||(q.symbol!==undefined&&k!==q.symbol)))return null
 const times:number[]=[]
 let quoteCount=0,tradeCount=0,greeksCount=0,ivCount=0,barCount=0,sizeCount=0
 const quote=(v:unknown)=>{if(!object(v))return;const t=timestamp(v.t);if(t!==null&&t<=now&&finite(v.bp)&&finite(v.ap)&&v.bp>=0&&v.ap>=v.bp){times.push(t);quoteCount++;if(finite(v.bs)&&finite(v.as)&&Number.isSafeInteger(v.bs)&&Number.isSafeInteger(v.as)&&v.bs>=0&&v.as>=0)sizeCount++}}
 for(const k of keys){
  const value=map[k]
  if(q.kind==='snapshot'){
   if(!object(value))return null
   quote(value.latestQuote)
   if(object(value.latestTrade)){const t=timestamp(value.latestTrade.t);if(t!==null&&t<=now&&finite(value.latestTrade.p)&&finite(value.latestTrade.s)){tradeCount++;times.push(t)}}
   const g=value.greeks
   if(object(g)&&['delta','gamma','theta','vega','rho'].every(x=>finite(g[x])))greeksCount++
   if(finite(value.impliedVolatility)&&value.impliedVolatility>0)ivCount++
  }else if(q.kind==='quote'){if(!object(value))return null;quote(value)}
  else {
   if(!Array.isArray(value))return null
   if(value.length>Number(q.params.limit))return null
   for(const item of value){
    if(!object(item))return null
    const t=timestamp(item.t)
    if(t===null||t<Date.parse(q.start!)||t>Date.parse(q.end!)||t>now)return null
    if(q.kind==='bars'){
     if(!finite(item.o)||!finite(item.h)||!finite(item.l)||!finite(item.c)||!finite(item.v)||item.l<=0||item.l>Math.min(item.o,item.c)||item.h<Math.max(item.o,item.c)||item.v<0)return null
     barCount++
    }else {if(!finite(item.p)||!finite(item.s)||item.p<=0||item.s<=0)return null;tradeCount++}
    times.push(t)
   }
  }
 }
 if((q.kind==='snapshot'||q.kind==='quote')&&keys.length>Number(q.params.limit??'100'))return null
 return {summary:{symbolCount:keys.length,quoteCount,quoteSizeCount:sizeCount,tradeCount,greeksCount,ivCount,barCount,firstUtc:times.length?new Date(Math.min(...times)).toISOString():null,lastUtc:times.length?new Date(Math.max(...times)).toISOString():null,hasMore:typeof token==='string'&&token.length>0},sample:keys.sort()[0]}
}
async function boundedJson(response:Response):Promise<unknown>{
 if(!response.body)throw Error('MISSING_BODY')
 const reader=response.body.getReader();const parts:Uint8Array[]=[];let bytes=0
 try{while(true){const {value,done}=await reader.read();if(done)break;if(!value)continue;bytes+=value.length;if(bytes>2_000_000){await reader.cancel();throw Error('BODY_LIMIT')}parts.push(value)}
 const all=new Uint8Array(bytes);let at=0;for(const part of parts){all.set(part,at);at+=part.length}
 try{return JSON.parse(new TextDecoder().decode(all))}finally{all.fill(0)}
 }finally{for(const part of parts)part.fill(0);reader.releaseLock()}
}
export async function probeOptions(access:Credentials,authorized:boolean,request:typeof fetch=fetch,now=Date.now()){
 const results:unknown[]=[]
 if(!authorized||!access.key.trim()||!access.secret.trim())return {outcome:'NOT_AUTHORIZED_OR_MISSING',results}
 if(now<Date.parse('2026-12-19T00:20:00Z'))return {outcome:'WINDOW_NOT_CLOSED',results}
 const jobs=[chain]
 while(jobs.length){
  const q=jobs.shift()!
  const url=new URL(q.path,'https://data.alpaca.markets');url.search=new URLSearchParams(q.params).toString()
  const started=performance.now()
  try{
   const response=await request(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(12_000),headers:{'APCA-API-KEY-ID':access.key,'APCA-API-SECRET-KEY':access.secret,Accept:'application/json'}})
   const meta={label:q.label,feed:q.feed,status:response.status,rateLimit:header(response.headers,'x-ratelimit-limit'),rateRemaining:header(response.headers,'x-ratelimit-remaining'),elapsedMs:Math.round(performance.now()-started)}
   if(!response.ok){results.push(meta);await response.body?.cancel();return {outcome:'HTTP_ERROR_STOP',results}}
   const data=summarize(await boundedJson(response),q,now)
   results.push({...meta,summary:data?.summary??null})
   if(!data)return {outcome:'INVALID_RESPONSE_STOP',results}
   if(q===chain){
    const sample=data.sample
    if(sample)jobs.push(latest('snapshot',sample),latest('quote',sample))
    jobs.push(history('BEFORE_FEB_DAILY','bars',old,ranges.before),history('FEB_DAILY','bars',old,ranges.feb),history('FEB_TRADES','trades',old,ranges.feb))
    if(sample)jobs.push(history('RECENT_DAILY','bars',sample,ranges.recent),history('RECENT_TRADES','trades',sample,ranges.recent))
   }
  }catch{return {outcome:'REQUEST_FAILED_STOP',results}}
 }
 return {outcome:'PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF',results}
}
