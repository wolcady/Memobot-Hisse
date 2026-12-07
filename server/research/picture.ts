import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
export function renderPicture(payload:string, format:'png'|'xlsx'='png'):Promise<Buffer> {
  return new Promise((resolveResult,reject) => {
    const child = spawn(process.env.BORSAPY_PYTHON?.trim() || resolve('runtime/borsapy-venv/Scripts/python.exe'),['-X','utf8',resolve('server/research/render.py'),format],
      { windowsHide:true,timeout:45000,stdio:['pipe','pipe','pipe'] })
    const chunks:Buffer[]=[]
    child.stdout.on('data',chunk=>chunks.push(chunk))
    child.stderr.resume()
    child.stdin.on('error',reject)
    child.on('error',reject)
    child.on('close',code=>code===0 ? resolveResult(Buffer.concat(chunks)) : reject(Error('Çıktı oluşturulamadı.')))
    child.stdin.end(payload)
  })
}
