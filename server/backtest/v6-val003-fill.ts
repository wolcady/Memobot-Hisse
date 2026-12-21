/** Synthetic Paper Only fill/cost reference. No exchange, provider, order or tax authorization. */
export type Market='BIST'|'US'|'OPT'
export type Currency='TRY'|'USD'
export type Side='BUY'|'SELL'
export type Session={open:number;close:number}
export type Policy={
  market:Market;quoteCurrency:Currency;baseCurrency:Currency;lot:number;tickMinor:number;multiplier:number
  minFeedDelayMs:number;maxQuoteAgeMs:number;maxFxAgeMs:number;latencyMs:number
  participationBps:number;slippageBps:number;commissionBps:number;minCommissionMinor:number
  exchangeFeeBps:number;commissionTaxBps:number;notionalTaxBps:number;sessions:Session[]
}
export type Order={side:Side;quantity:number;signalKnownAt:number;expiresAt:number;limitMinor:number|null;cashBaseMinor:number;position:number}
export type Quote={id:string;observedAt:number;availableAt:number;bidMinor:number;askMinor:number;bidSize:number;askSize:number;
  fx:{observedAt:number;knownAt:number;basePerQuotePpm:number}}
const ok=(v:unknown,msg:string)=>{if(!v)throw new Error(msg)}
const int=(v:number,min=0)=>Number.isSafeInteger(v)&&v>=min
const b=(n:number)=>BigInt(n)
const ceilDiv=(n:bigint,d:bigint)=>(n+d-1n)/d
const safe=(n:bigint)=>{const v=Number(n);ok(Number.isSafeInteger(v),'integer overflow');return v}
const ceilRate=(amount:bigint,rate:number,den=10000n)=>ceilDiv(amount*b(rate),den)
const inBps=(x:number)=>int(x)&&x<=10000
function checkPolicy(p:Policy){
  ok(['BIST','US','OPT'].includes(p.market)&&['TRY','USD'].includes(p.baseCurrency)&&p.quoteCurrency===(p.market==='BIST'?'TRY':'USD'),'market currency')
  ok([p.lot,p.tickMinor,p.multiplier].every(x=>int(x,1))&&(p.market==='OPT'||p.multiplier===1),'lot/tick/multiplier')
  ok([p.minFeedDelayMs,p.maxQuoteAgeMs,p.maxFxAgeMs,p.latencyMs,p.minCommissionMinor].every(x=>int(x))&&p.maxQuoteAgeMs>=p.minFeedDelayMs,'latency policy')
  ok([p.participationBps,p.slippageBps,p.commissionBps,p.exchangeFeeBps,p.commissionTaxBps,p.notionalTaxBps].every(inBps)&&p.participationBps>0&&p.slippageBps<10000,'cost rates')
  ok(p.sessions.length>0&&p.sessions.length<=400,'sessions')
  p.sessions.forEach((s,i)=>ok(int(s.open)&&int(s.close)&&s.open<s.close&&(i===0||p.sessions[i-1]!.close<=s.open),'session boundaries'))
}
function checkQuote(p:Policy,q:Quote){
  ok(typeof q.id==='string'&&q.id.length>0&&[q.observedAt,q.availableAt,q.bidSize,q.askSize].every(x=>int(x))&&int(q.bidMinor,1)&&int(q.askMinor,1),'quote shape')
  ok(q.askMinor>=q.bidMinor&&q.bidMinor%p.tickMinor===0&&q.askMinor%p.tickMinor===0&&q.availableAt-q.observedAt>=p.minFeedDelayMs,'quote PIT or tick')
  ok(int(q.fx.observedAt)&&int(q.fx.knownAt)&&q.fx.observedAt<=q.fx.knownAt&&int(q.fx.basePerQuotePpm,1),'FX shape')
  ok(p.quoteCurrency!==p.baseCurrency||q.fx.basePerQuotePpm===1000000,'same currency FX')
}
function price(p:Policy,o:Pick<Order,'side'>,q:Quote){
  const touch=b(o.side==='BUY'?q.askMinor:q.bidMinor),tick=b(p.tickMinor)
  const raw=touch*b(o.side==='BUY'?10000+p.slippageBps:10000-p.slippageBps)
  return safe((o.side==='BUY'?ceilDiv(raw,10000n*tick):raw/(10000n*tick))*tick)
}
function cost(p:Policy,side:Side,quantity:number,fillMinor:number,q:Quote){
  const notional=b(quantity)*b(fillMinor)*b(p.multiplier)
  const variable=ceilRate(notional,p.commissionBps)
  const commission=variable>b(p.minCommissionMinor)?variable:b(p.minCommissionMinor)
  const exchangeFee=ceilRate(notional,p.exchangeFeeBps)
  const commissionTax=ceilRate(commission,p.commissionTaxBps)
  const notionalTax=ceilRate(notional,p.notionalTaxBps)
  const fees=commission+exchangeFee+commissionTax+notionalTax
  const outflow=side==='BUY'?notional+fees:fees-notional
  // Round debit away from zero; round credits down. FX is base minor per quote minor.
  const fx=b(q.fx.basePerQuotePpm)
  const cashDelta=outflow>=0n?-ceilDiv(outflow*fx,1000000n):(-outflow*fx)/1000000n
  const touch=b(side==='BUY'?q.askMinor:q.bidMinor)
  const slip=(side==='BUY'?b(fillMinor)-touch:touch-b(fillMinor))*b(quantity)*b(p.multiplier)
  const spreadTwice=b(q.askMinor-q.bidMinor)*b(quantity)*b(p.multiplier)
  return {notionalQuoteMinor:safe(notional),commissionQuoteMinor:safe(commission),exchangeFeeQuoteMinor:safe(exchangeFee),
    commissionTaxQuoteMinor:safe(commissionTax),notionalTaxQuoteMinor:safe(notionalTax),totalFeesQuoteMinor:safe(fees),
    slippageQuoteMinor:safe(slip),halfSpreadTwiceQuoteMinor:safe(spreadTwice),cashDeltaBaseMinor:safe(cashDelta)}
}
 /** Static two-leg cost stress at a known quote. No fill, order, or future price assumed. */
export function estimateBistRoundTrip(p:Policy,q:Quote,quantity:number,asOf:number){
 checkPolicy(p);checkQuote(p,q)
 ok(p.market==='BIST'&&p.baseCurrency==='TRY'&&p.quoteCurrency==='TRY'&&int(quantity,1)&&quantity%p.lot===0&&int(asOf),'BIST cost scenario')
 if(q.availableAt>asOf||asOf-q.observedAt>p.maxQuoteAgeMs||q.fx.knownAt>asOf||asOf-q.fx.observedAt>p.maxFxAgeMs||!p.sessions.some(s=>s.open<=q.observedAt&&q.availableAt<s.close))return null
 const maxQty=safe((b(Math.min(q.bidSize,q.askSize))*b(p.participationBps)/(10000n*b(p.lot)))*b(p.lot))
 if(quantity>maxQty)return null
 const buy=price(p,{side:'BUY'},q),sell=price(p,{side:'SELL'},q)
 if(sell<=0)return null
 const debit=-cost(p,'BUY',quantity,buy,q).cashDeltaBaseMinor,credit=cost(p,'SELL',quantity,sell,q).cashDeltaBaseMinor
 const mid=q.bidMinor+(q.askMinor-q.bidMinor)/2
 return {entryMinor:buy,exitStressMinor:sell,costReturn:safe(b(debit)-b(credit))/(mid*quantity),debitMinor:debit,creditMinor:credit,referenceMidMinor:mid,quantity,scenarioOnly:true as const}
}
/** Replays ONE paper order against ordered executable quote opportunities. Each quote's displayed
 * side size is a separate fixture liquidity budget, not inferred from OHLCV or guaranteed real fill.
 * Session windows are supplied point-in-time UTC intervals; no real calendar is asserted. */
export function simulateFill(p:Policy,o:Order,quotes:readonly Quote[],asOf:number){
  checkPolicy(p)
  ok(['BUY','SELL'].includes(o.side)&&int(o.quantity,1)&&o.quantity%p.lot===0&&int(o.signalKnownAt)&&int(o.expiresAt)&&o.expiresAt>o.signalKnownAt&&int(asOf)&&asOf>=o.signalKnownAt,'order bounds')
  ok(o.limitMinor===null||(int(o.limitMinor,1)&&o.limitMinor%p.tickMinor===0),'limit tick')
  ok(int(o.cashBaseMinor)&&int(o.position)&&(o.side!=='SELL'||o.quantity<=o.position)&&quotes.length<=10000,'funds/position')
  const executableAt=safe(b(o.signalKnownAt)+b(p.latencyMs))
  const ids=new Set<string>();let lastTime=-1,lastObs=-1
  // Validate the whole supplied manifest; future observations may be included but never consumed.
  for(const q of quotes){checkQuote(p,q);ok(!ids.has(q.id)&&q.availableAt>lastTime&&q.observedAt>=lastObs,'duplicate/order quote');ids.add(q.id);lastTime=q.availableAt;lastObs=q.observedAt}
  let remaining=o.quantity,cash=o.cashBaseMinor,position=o.position
  const fills:({quoteId:string;at:number;quantity:number;fillMinor:number;fxPpm:number}&ReturnType<typeof cost>)[]=[]
  const excluded:{quoteId:string;reason:string}[]=[]
  for(const q of quotes){
    if(!remaining)break
    let reason=''
    if(q.availableAt>asOf)break
    if(q.observedAt<executableAt||q.availableAt>=o.expiresAt)reason='LATENCY_OR_EXPIRY'
    else if(q.availableAt-q.observedAt>p.maxQuoteAgeMs)reason='STALE_QUOTE'
    else if(!p.sessions.some(s=>s.open<=q.observedAt&&q.availableAt<s.close))reason='SESSION_CLOSED'
    else if(q.fx.knownAt>q.availableAt||q.availableAt-q.fx.observedAt>p.maxFxAgeMs)reason='FX_UNAVAILABLE'
    if(reason){excluded.push({quoteId:q.id,reason});continue}
    const px=price(p,o,q)
    if(px<=0||(o.limitMinor!==null&&(o.side==='BUY'?px>o.limitMinor:px<o.limitMinor))){excluded.push({quoteId:q.id,reason:'LIMIT_OR_PRICE'});continue}
    const size=o.side==='BUY'?q.askSize:q.bidSize
    const available=safe((b(size)*b(p.participationBps)/(10000n*b(p.lot)))*b(p.lot))
    let quantity=Math.min(remaining,available)
    if(o.side==='BUY'&&quantity>0){
      // Integer lot binary search, monotone explicit nonnegative fees.
      let lo=0,hi=quantity/p.lot
      while(lo<hi){const mid=lo+Math.ceil((hi-lo)/2);if(-cost(p,o.side,mid*p.lot,px,q).cashDeltaBaseMinor<=cash)lo=mid;else hi=mid-1}
      quantity=lo*p.lot
    }
    if(!quantity){excluded.push({quoteId:q.id,reason:'LIQUIDITY_OR_CASH'});continue}
    const c=cost(p,o.side,quantity,px,q)
    if(safe(b(cash)+b(c.cashDeltaBaseMinor))<0){excluded.push({quoteId:q.id,reason:'INSUFFICIENT_CASH_FOR_FEES'});continue}
    cash=safe(b(cash)+b(c.cashDeltaBaseMinor));position=safe(b(position)+(o.side==='BUY'?b(quantity):-b(quantity)));remaining-=quantity
    fills.push({quoteId:q.id,at:q.availableAt,quantity,fillMinor:px,fxPpm:q.fx.basePerQuotePpm,...c})
  }
  return {fills,excluded,filled:o.quantity-remaining,remaining,cashBaseMinor:cash,position,
    status:remaining===0?'FILLED':asOf>=o.expiresAt?'EXPIRED':fills.length?'PARTIAL':'UNFILLED'}
}
/** Separate linear theta stress mark, not a transaction cost; never add to actual quote PnL.
 * thetaPerUnitMinorPerDay is signed option premium sensitivity; multiplier is policy supplied. */
export function thetaScenario(p:Policy,premiumMinor:number,thetaPerUnitMinorPerDay:number,days:number,contracts:number){
  checkPolicy(p)
  ok(p.market==='OPT'&&int(premiumMinor)&&Number.isSafeInteger(thetaPerUnitMinorPerDay)&&int(days)&&int(contracts,1),'theta inputs')
  const old=b(premiumMinor),raw=old+b(thetaPerUnitMinorPerDay)*b(days),mark=raw>0n?raw:0n
  return {scenarioMarkMinor:safe(mark),scenarioPnlQuoteMinor:safe((mark-old)*b(p.multiplier)*b(contracts)),transactionFee:false as const}
}

