/** Small TTL cache for validated, non-price reference data only. */
export function optionReferenceCache<T>(maxEntries=16,ttlMs=15*60_000,clock=Date.now){
 const entries=new Map<string,{expires:number;value:T}>()
 const pending=new Map<string,Promise<T>>()
 return function load(key:string,fetchValue:()=>Promise<T>):Promise<T>{
  const now=clock()
  const cached=entries.get(key)
  if(cached&&cached.expires>now){
   entries.delete(key);entries.set(key,cached)
   return Promise.resolve(cached.value)
  }
  entries.delete(key)
  const active=pending.get(key)
  if(active)return active
  // Never retain unbounded concurrent keys; reject excess rather than bypass limits.
  if(pending.size>=maxEntries)return Promise.reject(new Error('Reference cache capacity reached.'))
  const task=Promise.resolve().then(fetchValue).then(value=>{
   entries.set(key,{expires:clock()+ttlMs,value})
   while(entries.size>maxEntries)entries.delete(entries.keys().next().value!)
   return value
  }).finally(()=>pending.delete(key))
  pending.set(key,task)
  return task
 }
}
