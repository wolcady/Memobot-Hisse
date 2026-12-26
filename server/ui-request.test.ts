// V6-XPH-0034: "remote deny, local allowed only under gates" icin server/ui-request.ts'in
// kendi karar mantiginin dogrudan, deterministik testi.
//
// server/bist/portfolio-access.test.ts zaten gercek bir loopback HTTP sunucusu uzerinden
// portfolioWriteRequest'in davranisini sinar, ama TCP loopback baglantisinda
// `socket.remoteAddress` HER ZAMAN 127.0.0.1'dir -- yani o test gercek bir "uzak makine"
// baglantisini (remoteAddress != 127.0.0.1) hic benzetemiyor. Bu dosya, ui-request.ts'in uc
// disa aktarilan fonksiyonunu (tailscaleReadRequest/portfolioWriteRequest/uiRequest) sentetik
// IncomingMessage nesneleriyle dogrudan cagirarak tam olarak bu siniri test eder: sahte
// Tailscale basliklariyla gelen ama soket seviyesinde loopback OLMAYAN bir istek -- gercekten
// uzak bir makineden gelmis gibi -- kosulsuz REDDEDILIR.
//
// KAPSAM SINIRLAMASI (XPH-0034 retest_plan'in tam istedigini KARSILAMAZ): bu, kodun karar
// mantigini (fonksiyon girdi->cikti) kanitlar; gercek iki-makine Tailscale aginda canli bir
// uzak baglanti denemesi degildir -- o hala bu ortamdan saglanamaz ve acik kaliyor.
import assert from 'node:assert/strict'
import test from 'node:test'
import type { IncomingMessage } from 'node:http'

process.env.MEMOBOT_TAILSCALE_HOST = 'sample.test:8443'
process.env.MEMOBOT_TAILSCALE_LOGIN = 'owner@example.test'
const { tailscaleReadRequest, portfolioWriteRequest, uiRequest, tailscaleUiConfigured } =
  await import('./ui-request.ts')

const HOST = 'sample.test:8443'
const LOGIN = 'owner@example.test'
const REMOTE_IP = '100.64.1.5' // ornek CGNAT/Tailscale IP -- loopback DEGIL

function mockRequest(opts: {
  method?: string
  headers?: Record<string, string>
  localAddress?: string
  remoteAddress?: string
}): IncomingMessage {
  return {
    method: opts.method ?? 'GET',
    headers: opts.headers ?? {},
    socket: {
      localAddress: opts.localAddress ?? '127.0.0.1',
      remoteAddress: opts.remoteAddress ?? '127.0.0.1',
    },
  } as unknown as IncomingMessage
}

test('MEMOBOT_TAILSCALE_HOST/LOGIN bu test sureci icin yapilandirilmis', () => {
  assert.equal(tailscaleUiConfigured, true)
})

test('tailscaleReadRequest: tam eslesen loopback istek GET/HEAD icin true doner', () => {
  const headers = { host: HOST, 'tailscale-user-login': LOGIN }
  assert.equal(tailscaleReadRequest(mockRequest({ method: 'GET', headers })), true)
  assert.equal(tailscaleReadRequest(mockRequest({ method: 'HEAD', headers })), true)
})

test('tailscaleReadRequest: GEREKCE socket uzak (loopback degil) ise dogru baslik/login dahi REDDEDILIR', () => {
  const headers = { host: HOST, 'tailscale-user-login': LOGIN }
  assert.equal(
    tailscaleReadRequest(mockRequest({ method: 'GET', headers, remoteAddress: REMOTE_IP })),
    false,
    'uzak soket adresi -- Tailscale basliklari dogru olsa bile reddedilmeli (remote deny)',
  )
  assert.equal(
    tailscaleReadRequest(mockRequest({ method: 'GET', headers, localAddress: REMOTE_IP })),
    false,
    'yerel soket adresi de loopback olmali',
  )
})

test('tailscaleReadRequest: yanlis host/login veya yazma metodu reddedilir', () => {
  assert.equal(tailscaleReadRequest(mockRequest({ method: 'GET', headers: { host: 'other.test', 'tailscale-user-login': LOGIN } })), false)
  assert.equal(tailscaleReadRequest(mockRequest({ method: 'GET', headers: { host: HOST, 'tailscale-user-login': 'baskasi@example.test' } })), false)
  assert.equal(tailscaleReadRequest(mockRequest({ method: 'POST', headers: { host: HOST, 'tailscale-user-login': LOGIN } })), false, 'salt-okunur gate yazma metoduna izin vermemeli')
})

test('uiRequest: cross-site her zaman reddedilir, local/tailscale+origin eslesmesi kabul edilir', () => {
  assert.equal(uiRequest(mockRequest({ headers: { host: HOST, 'tailscale-user-login': LOGIN, 'sec-fetch-site': 'cross-site' } })), false)
  assert.equal(uiRequest(mockRequest({ headers: { host: HOST, 'tailscale-user-login': LOGIN } })), true)
  assert.equal(uiRequest(mockRequest({ headers: { host: HOST, 'tailscale-user-login': LOGIN, origin: 'https://' + HOST } })), true)
  assert.equal(uiRequest(mockRequest({ headers: { host: HOST, 'tailscale-user-login': LOGIN, origin: 'https://baska.test' } })), false)
})

test('uiRequest: uzak soket adresiyle gelen tailscale-gorunumlu istek REDDEDILIR (ne local ne tailscale sayilir)', () => {
  assert.equal(
    uiRequest(mockRequest({ headers: { host: HOST, 'tailscale-user-login': LOGIN }, remoteAddress: REMOTE_IP })),
    false,
  )
})

test('portfolioWriteRequest: yalniz POST + (yerel VEYA tam Tailscale kimlik+origin) kabul edilir', () => {
  const identity = { host: HOST, 'tailscale-user-login': LOGIN, origin: 'https://' + HOST }
  assert.equal(portfolioWriteRequest(mockRequest({ method: 'POST', headers: identity })), true)
  assert.equal(portfolioWriteRequest(mockRequest({ method: 'GET', headers: identity })), false, 'yazma yalniz POST olabilir')
  assert.equal(portfolioWriteRequest(mockRequest({ method: 'POST', headers: { ...identity, 'sec-fetch-site': 'cross-site' } })), false)
  assert.equal(portfolioWriteRequest(mockRequest({ method: 'POST', headers: { ...identity, origin: 'https://baska.test' } })), false)
})

test('portfolioWriteRequest: uzak (loopback olmayan) soketten gelen Tailscale-gorunumlu yazma istegi KOSULSUZ reddedilir', () => {
  const identity = { host: HOST, 'tailscale-user-login': LOGIN, origin: 'https://' + HOST }
  assert.equal(
    portfolioWriteRequest(mockRequest({ method: 'POST', headers: identity, remoteAddress: REMOTE_IP })),
    false,
    'bu, XPH-0034 "remote deny, local allowed only under gates" sartinin dogrudan kaniti',
  )
})
