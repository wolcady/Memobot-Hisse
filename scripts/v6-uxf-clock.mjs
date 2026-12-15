// Test-only wall-clock fixture for the existing UXF-006 screenshot reference.
// The accepted source and real runtime clocks are never modified.
// Preserve Date parsing/UTC/explicit arguments and real performance.now().
export const referenceTime='2026-12-15T06:17:41.000Z';
export function freezeReferenceClock(iso){
  const RealDate=globalThis.Date;
  const fixed=RealDate.parse(iso);
  if(!Number.isFinite(fixed))throw Error('invalid screenshot reference clock');
  const FrozenDate=new Proxy(RealDate,{
    construct(target,args,newTarget){return Reflect.construct(target,args.length?args:[fixed],newTarget)},
    apply(){return new RealDate(fixed).toString()},
    get(target,key,receiver){return key==='now'?()=>fixed:Reflect.get(target,key,receiver)}
  });
  globalThis.Date=FrozenDate;
  if(Date.now()!==fixed||new Date().getTime()!==fixed||Date()!==new RealDate(fixed).toString()||
     Date.parse(iso)!==fixed||new Date(2000,0,1).getTime()!==new RealDate(2000,0,1).getTime()||
     new Date(0).getTime()!==0||Date.UTC(2000,0,1)!==RealDate.UTC(2000,0,1))
    throw Error('screenshot clock fixture self-check failed');
}
