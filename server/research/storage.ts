import type {DatabaseSync} from 'node:sqlite'
import type {DailyBar} from '../monitor/source.ts'
import type {SessionBook} from '../monitor/screen.ts'

export function install(db:DatabaseSync){
 db.exec(`
 CREATE TABLE IF NOT EXISTS research_prices(symbol TEXT,day TEXT,value TEXT,observed TEXT,PRIMARY KEY(symbol,day));
 CREATE TABLE IF NOT EXISTS research_universe(day TEXT,symbol TEXT,observed TEXT,value TEXT,PRIMARY KEY(day,symbol));
 CREATE TABLE IF NOT EXISTS research_changes(day TEXT,symbol TEXT,observed TEXT,value TEXT,PRIMARY KEY(day,symbol,observed));
 CREATE TABLE IF NOT EXISTS research_predictions(id TEXT PRIMARY KEY,day TEXT,symbol TEXT,original TEXT,state TEXT,chart TEXT,finalChart TEXT);
 CREATE TABLE IF NOT EXISTS research_events(id TEXT,kind TEXT,at TEXT,value TEXT,PRIMARY KEY(id,kind,at));
 CREATE TABLE IF NOT EXISTS research_meta(key TEXT PRIMARY KEY,value TEXT);
 CREATE TABLE IF NOT EXISTS research_preopen(day TEXT PRIMARY KEY,observed TEXT,value TEXT);
 CREATE TABLE IF NOT EXISTS research_ranks(day TEXT PRIMARY KEY,observed TEXT,value TEXT);
 `)
}
export function cache(db:DatabaseSync,rows:Map<string,DailyBar[]>,observed:string){
 const insert=db.prepare('INSERT OR IGNORE INTO research_prices VALUES(?,?,?,?)')
 for(const [symbol,bars] of rows)for(const b of bars){
  if(![b.open,b.high,b.low,b.close].every(x=>Number.isFinite(x)&&x>0) || b.high<Math.max(b.open,b.close)||b.low>Math.min(b.open,b.close))continue
  insert.run(symbol,b.date,JSON.stringify(b),observed)
 }
}
export function remember(db:DatabaseSync,book:SessionBook){
 if(!book.lastScanAt)return
 const first=db.prepare('INSERT OR IGNORE INTO research_universe VALUES(?,?,?,?)')
 const prev=db.prepare('SELECT value FROM research_changes WHERE day=? AND symbol=? ORDER BY observed DESC LIMIT 1')
 const change=db.prepare('INSERT OR IGNORE INTO research_changes VALUES(?,?,?,?)')
 for(const e of book.evaluations){
  const value=JSON.stringify({symbol:e.symbol,name:e.name,sector:e.sector,result:e.result,reason:e.reason,fundamentalScore:e.fundamentalScore,technicalScore:e.technicalScore,combinedScore:e.combinedScore})
  first.run(book.date,e.symbol,book.lastScanAt,value)
  if(prev.get(book.date,e.symbol)?.value!==value)change.run(book.date,e.symbol,book.lastScanAt,value)
 }
}
export function history(db:DatabaseSync,symbol:string,day:string,at?:string):DailyBar[]{
 return db.prepare('SELECT value FROM research_prices WHERE symbol=? AND day<=? AND observed<=? ORDER BY day DESC LIMIT 520')
 .all(symbol,day,at??'9999').reverse().map(r=>JSON.parse(String(r.value)))
}
