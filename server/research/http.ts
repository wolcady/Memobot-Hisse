import type {IncomingMessage,ServerResponse} from 'node:http'
import {randomUUID} from 'node:crypto'
import {portfolioWriteRequest,uiRequest} from '../ui-request.ts'
import {researchPath} from '../../shared/research.ts'
import type {startResearch} from './runtime.ts'
import {renderPicture} from './picture.ts'
export async function serveResearch(req:IncomingMessage,res:ServerResponse,r:ReturnType<typeof startResearch>){
 const url=req.url??'/'
 if(url.split('?')[0]!==researchPath)return false
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 const json=(data:unknown,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(data));return true}
 try{
  const query=new URL(url,'http://localhost').searchParams
  if(req.method==='GET'&&uiRequest(req)){
   if(query.get('memory')==='1')return json(r.memory())
   const id=query.get('image')
   if(!id)return json(r.view(query.get('symbol')??undefined,query.get('archive')==='1'))
   const raw=r.chart(id,query.get('final')==='1')
   if(!raw)return json({message:'Grafik verisi yok.'},404)
   const bytes=await renderPicture(String(raw))
   res.writeHead(200,{'Content-Type':'image/png'}).end(bytes);return true
  }
  if(!portfolioWriteRequest(req)||!req.headers['content-type']?.startsWith('application/json'))return json({},403)
  const chunks:Buffer[]=[]
  let bytes=0
  for await(const chunk of req){bytes+=chunk.length;if(bytes>3000000)return json({},413);chunks.push(chunk)}
  const body=JSON.parse(Buffer.concat(chunks).toString())
  if(body.action==='save')return json({settings:r.alerts.save(body.settings),message:'Ayarlar kaydedildi.'})
  if(body.action==='cancel'){r.cancel(body.id);return json({message:'Takip arşive taşındı.'})}
  if(body.action==='xlsx'){
   if(!Array.isArray(body.rows)||body.rows.length>20000||body.rows.some((row:unknown)=>!Array.isArray(row)||row.length>80||row.some(v=>v!=null&&!['string','number','boolean'].includes(typeof v))))return json({},400)
   const out=await renderPicture(JSON.stringify(body.rows),'xlsx')
   res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}).end(out);return true
  }
  if(body.action==='check'){
   const result=await r.telegram?.check?.(AbortSignal.timeout(30000))
   const ok=result==='sent',message=ok?'Telegram sohbetine erişildi. Mesaj gönderilmedi.':result?.reason??'Bağlantı eksik.'
   r.alerts.record('check',r.clock(),ok?'CONNECTED':'FAILED',message)
   return json({message},ok?200:422)
  }
  if(['text','picture'].includes(body.action)){
   const target=r.telegram?.target()
   if(!target||!r.alerts.config().enabled)return json({message:'Telegram bağlantısını ve bildirimleri etkinleştir.'},422)
   r.alerts.enqueue('test/'+randomUUID(),target,r.clock(),{text:'MemoBot Hisse · Telegram deneme bildirimi',image:body.action==='picture'?JSON.stringify({symbol:'TEST'}):undefined})
   return json({message:'Deneme kuyruğa alındı. Teslim durumunu geçmişten izle.'})
  }
  return json({},400)
 }catch{return json({message:'İşlem tamamlanamadı. Veriyi ve ayar aralıklarını kontrol et.'},400)}
}
