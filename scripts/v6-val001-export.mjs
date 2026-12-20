// Synthetic-only independent reference export for third-party comparators.
import { fixture, cost, start, executePart, finish } from '../server/backtest/v6-val001-replay.ts'
const s=finish(executePart(start(),0,fixture.length))
const scale=10_000_000_000
let cash=start().cash
const rows=fixture.map((b,index)=>{
  const d=s.decisions.find(x=>x.session===b.session)
  const signedQty=d.buy?(b.slot===1?d.qty:b.slot===2?-d.qty:0):0
  const fill=s.fills.find(f=>f.session===b.session&&((b.slot===1&&f.side==='BUY')||(b.slot===2&&f.side==='SELL')))
  cash+=fill?.cashDelta??0
  return {index,session:b.session,slot:b.slot,start:b.start,close:b.close/100,open:b.open/100,
    signedQty,expectedCash:cash/scale,expectedEquity:s.equity[index]/scale,
    expectedFill:fill?{side:fill.side,qty:fill.qty,rawPrice:fill.price/100,at:fill.at,cashDelta:fill.cashDelta/scale}:null}
})
console.log(JSON.stringify({schema:1,synthetic:true,seed:1729,initialCash:start().cash/scale,cost,rows}))
