// V6-XPH-0030/0031 E2E destek: `dist/` dizinini duz bir statik HTTP sunucusu olarak servis eder.
// Kasitli olarak vite preview/dev KULLANMAZ: vite.config.ts'teki dataAgent eklentisi dev/preview
// sunucusuna gercek backend runtime'ini (startUsMarket, startBistRuntime, startBorsapy -- Python
// alt sureci dahil -- vb.) bagliyor, bu da E2E testinin tek amaci olan UI rota/erisilebilirlik
// kontrolu icin gereksiz ve istenmeyen bir yan etki olurdu (gercek olmayan kimlik bilgisiyle bile
// alt surec baslatma riski). HashRouter kullanildigi icin (src/main.tsx) sunucu tarafi rotalama
// gerekmez: her yol index.html'i dondurur, geri kalani istemci tarafinda `#/...` ile cozulur.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname, normalize } from 'node:path'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.png': 'image/png', '.ico': 'image/x-icon',
}

export function startStaticServer(root: string, port: number) {
  const base = resolve(root)
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    let path = normalize(decodeURIComponent(url.pathname))
    if (path.includes('..')) { res.writeHead(400); res.end(); return }
    let file = resolve(base, '.' + path)
    if (!file.startsWith(base)) { res.writeHead(400); res.end(); return }
    try {
      const data = await readFile(file)
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' })
      res.end(data)
    } catch {
      // SPA fallback: any unknown path serves index.html; the app's own router (and its own
      // "Sayfa bulunamadı" NotFound element) decides what to show for an unknown hash route.
      try {
        const data = await readFile(resolve(base, 'index.html'))
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(data)
      } catch {
        res.writeHead(404); res.end('not found')
      }
    }
  })
  return new Promise<{ close: () => Promise<void>; url: string }>((done, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      done({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((res) => server.close(() => res())),
      })
    })
  })
}
