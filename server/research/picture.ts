import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Paketlenmis venv yorumlayicisi. Yolu platforma gore secilir: Windows'ta Scripts/python.exe,
 * diger sistemlerde bin/python. Burada daha once yalniz Windows yolu sabitlenmisti, bu yuzden
 * Windows disinda hicbir gorsel/Excel uretilemiyordu ve iki test kalici olarak kirmiziydi. Ayni
 * secim zaten `server/bist/borsapy.ts:59-61` icinde dogru yapiliyor; burasi ona hizalandi.
 */
function bundledPython(): string {
  const windows = process.platform === 'win32'
  const bundled = resolve('runtime/borsapy-venv', windows ? 'Scripts/python.exe' : 'bin/python')
  return existsSync(bundled) ? bundled : windows ? 'python' : 'python3'
}

export function renderPicture(payload:string, format:'png'|'xlsx'='png'):Promise<Buffer> {
  return new Promise((resolveResult,reject) => {
    const child = spawn(process.env.BORSAPY_PYTHON?.trim() || bundledPython(),['-X','utf8',resolve('server/research/render.py'),format],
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
