[CmdletBinding()]
param(
    [string]$Proje = $PSScriptRoot,
    [switch]$Kontrol,
    [switch]$GeriAl
)

$ErrorActionPreference = 'Stop'
$yama = @'
diff --git a/docs/bist-bulletins.md b/docs/bist-bulletins.md
index d269211..1e0dbf4 100644
--- a/docs/bist-bulletins.md
+++ b/docs/bist-bulletins.md
@@ -1,19 +1,19 @@
 # Günlük bültenler
 
-Memobot, Osmanlı Yatırım ve İnfo Yatırım bültenlerini yerel Windows oturumunda salt okunur IMAP üzerinden okur. Başlangıçta ve yaklaşık 20 dakikada bir Gmail'i kontrol eder. Son yedi gün içinde eşleşen en yeni sayıyı **Genel Bakış** ekranında gösterir. Gönderici, konu, alınma zamanı ve öne çıkan alıntılar görünür.
+Memobot, Osmanlı Yatırım bültenlerini yerel Windows oturumunda salt okunur IMAP üzerinden okur. Başlangıçta ve yaklaşık 20 dakikada bir Gmail'i kontrol eder. Son yedi gün içinde eşleşen en yeni sayıyı **Genel Bakış** ekranında gösterir. Gönderici, konu, alınma zamanı ve öne çıkan alıntılar görünür.
 
 ## Windows bağlantısı
 
 1. Gmail hesabınızda 2 Adımlı Doğrulama açın ve Memobot için uygulama parolası oluşturun. Google hesabınızın normal parolası yerine bu parolayı kullanın. [Google uygulama parolaları](https://support.google.com/accounts/answer/185833)
-2. Gmail'de bültenin gönderen bilgilerini açıp her kurumun tam e-posta adresini kopyalayın.
-3. Memobot klasöründe `.\Baslat.cmd -BultenPostasi` çalıştırın. Adresleri ve uygulama parolasını yerel pencerede girin. Gelen Kutusu için klasör alanını boş bırakın. Bültenler otomatik arşivleniyorsa Gmail etiketinin tam adını kullanın.
+2. Gmail'de Osmanlı Yatırım bülteninin tam gönderen adresini kopyalayın.
+3. Memobot klasöründe `.\Baslat.cmd -BultenPostasi` çalıştırın. Gmail adresini, Osmanlı Yatırım gönderen adresini ve uygulama parolasını yerel pencerede girin. Gelen Kutusu için klasör alanını boş bırakın. Bültenler otomatik arşivleniyorsa Gmail etiketinin tam adını kullanın.
 4. Sunucu bağlantısı kurulunca `Baslat.cmd` ile yeniden açın. Parola Windows DPAPI ile kullanıcıya bağlı şifrelenmiş olarak `%LocalAppData%\Memobot-Hisse\bulten-postasi.json` dosyasında tutulur. Hesap bağlantısını kaldırmak için bu dosyayı kaldırın veya Google uygulama parolasını iptal edin.
 
 Varsayılan filtre, doğru gönderen adresiyle birlikte konu satırında “günlük” veya “sabah” ve “bülten” arar. Yanıt ve iletme konuları atlanır. E-posta metni, HTML ve metin katmanı bulunan PDF ekleri desteklenir. Bağlantı içeren bültenler için, yapılandırılan yayıncı alan adındaki doğrudan HTTPS PDF'leri alınır. Tarama görüntülerinde okunabilir metin yoksa ekranda durum belirtilir.
 
 ## Karar Ajanı
 
-Karar, İstanbul saatine göre aynı gün gönderilen, alınan ve karar anına kadar okunmuş bültenlerden seçili hisseyi açıkça anan alıntıları kaydeder. Her kurumun o tarihte bilinen son bülteni kullanılır. İki kurum da hisseye açıkça “SAT” veya “AZALT” yönü verirse ve Gmail her iki gönderenin DMARC doğrulamasını bildirirse, aksi halde “AL” veya “GÜÇLÜ AL” olacak sonuç “NÖTR” olarak incelemeye bırakılır. Olumlu bültenler ve diğer yorumlar açıklamaya girer. F, T ve birleşik puan formülü aynıdır. Arşiv kaydı yalnızca kullanılan alıntıları ve zaman damgalarını içerir.
+Karar Ajanı, İstanbul saatine göre aynı gün gönderilen, alınan ve karar anına kadar okunmuş en yeni Osmanlı Yatırım bülteninden seçili hisseyi açıkça anan alıntıları gerekçeye ekler. Bülten görüşü nitel bir girdidir. Nihai etiket teknik, temel ve Haber/KAP kurallarından hesaplanır. Yeni arşiv kayıtları kullanılan alıntıları ve zaman damgalarını içerir.
 
 ## Sunucu ayarları
 
@@ -24,8 +24,8 @@ Windows başlatıcısı ayarları kendi sürecine aktarır. Kaynak koddan çalı
 | `BIST_BULLETIN_IMAP_HOST`, `BIST_BULLETIN_IMAP_PORT` | Gmail için `imap.gmail.com` ve TLS 993. |
 | `BIST_BULLETIN_IMAP_USER`, `BIST_BULLETIN_IMAP_PASSWORD` | Gmail adresi ve uygulama parolası. |
 | `BIST_BULLETIN_IMAP_FOLDER` | Varsayılan `INBOX` veya Gmail etiketi. |
-| `BIST_BULLETIN_OSMANLI_FROM`, `BIST_BULLETIN_INFO_FROM` | Tam gönderen adresleri. |
-| `BIST_BULLETIN_OSMANLI_SUBJECT`, `BIST_BULLETIN_INFO_SUBJECT` | Varsayılan filtre yerine aranacak konu parçası. İsteğe bağlıdır. |
-| `BIST_BULLETIN_OSMANLI_PDF_HOST`, `BIST_BULLETIN_INFO_PDF_HOST` | İsteğe bağlı, yayına ait tam HTTPS alan adı. |
+| `BIST_BULLETIN_OSMANLI_FROM` | Osmanlı Yatırım bülteninin tam gönderen adresi. |
+| `BIST_BULLETIN_OSMANLI_SUBJECT` | Varsayılan filtre yerine aranacak konu parçası. İsteğe bağlıdır. |
+| `BIST_BULLETIN_OSMANLI_PDF_HOST` | İsteğe bağlı, yayına ait tam HTTPS alan adı. |
 
 Genel Bakış'taki bültenler için PostgreSQL gerekmez. Karar Ajanı, kayıtlı teknik ve temel verileri ile PostgreSQL karar arşivini kullanır. [Karar Ajanı kılavuzu](bist-decision-agent.md)
diff --git a/packaging/windows/Kur-ve-Baslat.ps1 b/packaging/windows/Kur-ve-Baslat.ps1
index 2280259..cc2e50b 100644
--- a/packaging/windows/Kur-ve-Baslat.ps1
+++ b/packaging/windows/Kur-ve-Baslat.ps1
@@ -40,9 +40,7 @@ function Set-BultenOrtam($ayar) {
         $env:BIST_BULLETIN_IMAP_PASSWORD = Get-GizliMetin $sifre
         $env:BIST_BULLETIN_IMAP_FOLDER = $ayar.Folder
         $env:BIST_BULLETIN_OSMANLI_FROM = $ayar.Osmanli
-        $env:BIST_BULLETIN_INFO_FROM = $ayar.Info
         $env:BIST_BULLETIN_OSMANLI_PDF_HOST = $ayar.OsmanliPdf
-        $env:BIST_BULLETIN_INFO_PDF_HOST = $ayar.InfoPdf
     } finally {
         $sifre.Dispose()
     }
@@ -53,8 +51,7 @@ $anahtarDosyasi = if ($ayarKlasoru) { Join-Path $ayarKlasoru 'eodhd.dpapi' }
 $postaDosyasi = if ($ayarKlasoru) { Join-Path $ayarKlasoru 'bulten-postasi.json' }
 $oncekiAnahtar = $env:BIST_EODHD_API_KEY
 $postaOrtamAdi = @('BIST_BULLETIN_IMAP_HOST', 'BIST_BULLETIN_IMAP_USER', 'BIST_BULLETIN_IMAP_PASSWORD',
-    'BIST_BULLETIN_IMAP_FOLDER', 'BIST_BULLETIN_OSMANLI_FROM', 'BIST_BULLETIN_INFO_FROM',
-    'BIST_BULLETIN_OSMANLI_PDF_HOST', 'BIST_BULLETIN_INFO_PDF_HOST')
+    'BIST_BULLETIN_IMAP_FOLDER', 'BIST_BULLETIN_OSMANLI_FROM', 'BIST_BULLETIN_OSMANLI_PDF_HOST')
 $oncekiPosta = @{}
 foreach ($ad in $postaOrtamAdi) { $oncekiPosta[$ad] = [Environment]::GetEnvironmentVariable($ad, 'Process') }
 $anahtar = $null
@@ -64,13 +61,11 @@ try {
         $ayar = @{
             User = (Read-Host 'Bültenlerin geldiği Gmail adresin').Trim()
             Osmanli = (Read-Host 'Osmanlı bülteninin tam gönderen adresi').Trim()
-            Info = (Read-Host 'İnfo bülteninin tam gönderen adresi').Trim()
             Folder = (Read-Host 'Gmail klasörü veya etiket adı (Gelen Kutusu için boş bırak)').Trim()
         }
-        if (!$ayar.Osmanli -and !$ayar.Info) { throw 'En az bir bülten gönderen adresi gerekli.' }
-        Write-Host 'PDF doğrudan e-postaya ekliyse aşağıdaki iki alanı boş bırak.'
+        if (!$ayar.Osmanli) { throw 'Osmanlı bülteninin gönderen adresi gerekli.' }
+        Write-Host 'PDF doğrudan e-postaya ekliyse PDF alan adını boş bırak.'
         $ayar.OsmanliPdf = (Read-Host 'Osmanlı e-postasında PDF bağlantısı varsa belge alan adı (isteğe bağlı)').Trim()
-        $ayar.InfoPdf = (Read-Host 'İnfo e-postasında PDF bağlantısı varsa belge alan adı (isteğe bağlı)').Trim()
         $anahtar = Read-Host 'Gmail uygulama parolan' -AsSecureString
         $ayar.Password = ConvertFrom-SecureString -SecureString $anahtar
         Set-BultenOrtam $ayar
diff --git a/packaging/windows/WINDOWS-KURULUM.txt b/packaging/windows/WINDOWS-KURULUM.txt
index ce6257a..443e0f4 100644
--- a/packaging/windows/WINDOWS-KURULUM.txt
+++ b/packaging/windows/WINDOWS-KURULUM.txt
@@ -14,14 +14,14 @@ Uygulamayı durdurmak için başlatma penceresinde Ctrl+C tuşlarına bas.
 Günlük e-posta bültenleri
 
 Gmail hesabında 2 Adımlı Doğrulama açıkken bir uygulama parolası oluştur.
-Gmail'de Osmanlı ve İnfo bültenlerinin tam gönderen adreslerini kontrol et.
+Gmail'de Osmanlı Yatırım bülteninin tam gönderen adresini kontrol et.
 Uygulama klasöründe şu komutu çalıştır:
 
   .\Baslat.cmd -BultenPostasi
 
-Gmail adresi, gönderenler ve uygulama parolası yerel pencerede girilir.
-Gelen Kutusu için klasör alanını boş bırak. PDF e-postaya ekliyse alan adı
-alanlarını da boş bırak. E-posta bir PDF bağlantısı içeriyorsa yalnızca
+Gmail adresi, Osmanlı gönderen adresi ve uygulama parolası yerel pencerede girilir.
+Gelen Kutusu için klasör alanını boş bırak. PDF e-postaya ekliyse PDF alan adını
+da boş bırak. E-posta bir PDF bağlantısı içeriyorsa yalnızca
 yayıncının tanıdığın alan adını gir.
 
 Bağlantı başarıyla sınanınca ayar kaydedilir. Baslat.cmd dosyasını tekrar
diff --git a/server/bulletins/bulletins.test.ts b/server/bulletins/bulletins.test.ts
index dc06948..88f6893 100644
--- a/server/bulletins/bulletins.test.ts
+++ b/server/bulletins/bulletins.test.ts
@@ -72,21 +72,29 @@ test('extracts text from PDF attachments and handles link-only mail', async () =
 })
 
 test('uses only the latest matching bulletin known at decision time', () => {
-  const other: MailBulletin = { ...document, id: 'other', source: 'info', points: [{ text: 'THYAOX: SAT', origin: 'PDF eki' }] }
-  const future: MailBulletin = { ...document, id: 'later', source: 'info', observedAt: '2026-11-27T08:06:00.000Z' }
-  const old: MailBulletin = { ...document, id: 'old', source: 'info', sentAt: '2026-11-26T09:00:00.000Z' }
-  const snapshot = relevantBulletins([document, other, future, old], 'THYAO', checkedAt)
+  const legacy = { ...document, id: 'other', source: 'info', receivedAt: '2026-11-27T07:10:00.000Z' } as unknown as MailBulletin
+  const future: MailBulletin = { ...document, id: 'later', observedAt: '2026-11-27T08:06:00.000Z' }
+  const old: MailBulletin = { ...document, id: 'old', sentAt: '2026-11-26T09:00:00.000Z' }
+  const snapshot = relevantBulletins([future, old, legacy, document], 'THYAO', checkedAt)
   assert.equal(snapshot.items.length, 1)
+  assert.equal(snapshot.items[0].id, document.id)
   assert.equal(snapshot.items[0].opinion, 'SAT/ÇIKIŞ')
+  assert.deepEqual(relevantBulletins([legacy], 'THYAO', checkedAt).items, [])
+  assert.deepEqual(relevantBulletins([document], 'THYAOX', checkedAt).items, [])
   const conflicting = { ...document, points: [...document.points, { text: 'THYAO: AL', origin: 'PDF eki' }] }
   assert.equal(relevantBulletins([conflicting], 'THYAO', checkedAt).items[0].opinion, null)
 })
 
 test('mailbox is opt-in and its feed omits credentials and full message content', async () => {
-  const env = { BIST_BULLETIN_IMAP_HOST: 'imap.gmail.com', BIST_BULLETIN_IMAP_USER: 'fixture@example.org',
-    BIST_BULLETIN_IMAP_PASSWORD: 'test secret here', BIST_BULLETIN_OSMANLI_FROM: sender.email }
+  const legacy = { BIST_BULLETIN_INFO_FROM: 'legacy@example.org' }
+  const mailbox = { BIST_BULLETIN_IMAP_HOST: 'imap.gmail.com', BIST_BULLETIN_IMAP_USER: 'fixture@example.org',
+    BIST_BULLETIN_IMAP_PASSWORD: 'test secret here', ...legacy }
+  assert.equal(bulletinMailbox(legacy), 'NOT_CONFIGURED')
+  assert.equal(bulletinMailbox(mailbox), 'CONFIG_ERROR')
+  const env = { ...mailbox, BIST_BULLETIN_OSMANLI_FROM: sender.email }
   const parsed = bulletinMailbox(env)
-  assert.notEqual(typeof parsed, 'string')
+  assert.ok(typeof parsed !== 'string')
+  assert.deepEqual(parsed.senders.map(({ id, email }) => ({ id, email })), [{ id: 'osmanli', email: sender.email }])
   let calls = 0
   const read = async () => { calls++; return [document] }
   const off = startBulletins({}, '127.0.0.1', read)
@@ -98,6 +106,7 @@ test('mailbox is opt-in and its feed omits credentials and full message content'
   try {
     await configured.ready()
     assert.equal(configured.feed().status, 'READY')
+    assert.deepEqual(configured.feed().sources, ['osmanli'])
     assert.equal(configured.feed().bulletins[0].id, 'test-mail')
     assert.doesNotMatch(JSON.stringify(configured.feed()), /secret|fixture@example\.org/)
   } finally {
diff --git a/server/bulletins/config.ts b/server/bulletins/config.ts
index 8c8a383..d21bfd4 100644
--- a/server/bulletins/config.ts
+++ b/server/bulletins/config.ts
@@ -30,20 +30,13 @@ export function bulletinMailbox(env: Record<string, string | undefined>) {
     ? env.BIST_BULLETIN_IMAP_PASSWORD?.replace(/[ \t]/g, '') : env.BIST_BULLETIN_IMAP_PASSWORD
   const port = Number(env.BIST_BULLETIN_IMAP_PORT ?? 993)
   const folder = env.BIST_BULLETIN_IMAP_FOLDER?.trim() || 'INBOX'
-  const senders: Sender[] = []
-  for (const id of ['osmanli', 'info'] as const) {
-    const prefix = 'BIST_BULLETIN_' + id.toUpperCase()
-    const email = env[prefix + '_FROM']?.trim().toLowerCase()
-    if (!email) continue
-    const subject = env[prefix + '_SUBJECT']?.trim() || undefined
-    const pdfHost = env[prefix + '_PDF_HOST']?.trim().toLowerCase() || undefined
-    if (!emailAddress.test(email) || (subject && subject.length > 120) ||
-      (pdfHost && (!hostName.test(pdfHost) || !/\.[a-z][a-z0-9-]*$/i.test(pdfHost)))) return 'CONFIG_ERROR'
-    senders.push({ id, email, subject, pdfHost })
-  }
-  if (!host && !user && !password && !senders.length) return 'NOT_CONFIGURED'
+  const email = env.BIST_BULLETIN_OSMANLI_FROM?.trim().toLowerCase()
+  const subject = env.BIST_BULLETIN_OSMANLI_SUBJECT?.trim() || undefined
+  const pdfHost = env.BIST_BULLETIN_OSMANLI_PDF_HOST?.trim().toLowerCase() || undefined
+  if (!host && !user && !password && !email) return 'NOT_CONFIGURED'
   if (!host || !hostName.test(host) || !user || /[\r\n]/.test(user) ||
     !password || !Number.isInteger(port) || port < 1 || port > 65535 || /[\r\n]/.test(folder) ||
-    !senders.length || new Set(senders.map(({ email }) => email)).size !== senders.length) return 'CONFIG_ERROR'
-  return { host, port, user, password, folder, senders } satisfies BulletinMailbox
+    !email || !emailAddress.test(email) || (subject && subject.length > 120) ||
+    (pdfHost && (!hostName.test(pdfHost) || !/\.[a-z][a-z0-9-]*$/i.test(pdfHost)))) return 'CONFIG_ERROR'
+  return { host, port, user, password, folder, senders: [{ id: 'osmanli', email, subject, pdfHost }] } satisfies BulletinMailbox
 }
diff --git a/server/bulletins/runtime.ts b/server/bulletins/runtime.ts
index 7a08154..08d8c34 100644
--- a/server/bulletins/runtime.ts
+++ b/server/bulletins/runtime.ts
@@ -11,12 +11,9 @@ const refreshMs = 20 * 60_000
 const newMailWaitMs = 50_000
 
 function newest(documents: MailBulletin[]) {
-  const picked = new Map<MailBulletin['source'], MailBulletin>()
-  for (const document of documents.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) ||
-    b.observedAt.localeCompare(a.observedAt))) {
-    if (!picked.has(document.source)) picked.set(document.source, document)
-  }
-  return [...picked.values()]
+  return documents.filter(({ source }) => source === 'osmanli')
+    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.observedAt.localeCompare(a.observedAt))
+    .slice(0, 1)
 }
 
 export function relevantBulletins(documents: MailBulletin[], symbol: string, cutoff: string): DecisionBulletins {
@@ -55,7 +52,8 @@ export function startBulletins(
     if (typeof config === 'string') return
     let next = refreshMs
     try {
-      const received = await read(config, documents, clock, AbortSignal.any([control.signal, AbortSignal.timeout(newMailWaitMs)]))
+      const received = (await read(config, documents, clock, AbortSignal.any([control.signal, AbortSignal.timeout(newMailWaitMs)])))
+        .filter(({ source }) => source === 'osmanli')
       for (const document of received) documents.set(document.id, document)
       for (const [id, document] of documents) {
         if (Date.parse(document.receivedAt) < clock() - bulletinHistoryMs) documents.delete(id)
diff --git a/server/connections/config.ts b/server/connections/config.ts
index 47aa745..d20ae72 100644
--- a/server/connections/config.ts
+++ b/server/connections/config.ts
@@ -60,7 +60,7 @@ export function effectiveConnections(base: ConnectionEnvironment, values: Connec
   const env = { ...base }
   for (const [key, value] of Object.entries(values)) env[key] = value ?? undefined
   if (!env.BIST_BULLETIN_IMAP_HOST &&
-    (env.BIST_BULLETIN_IMAP_USER || env.BIST_BULLETIN_IMAP_PASSWORD || env.BIST_BULLETIN_OSMANLI_FROM || env.BIST_BULLETIN_INFO_FROM)) {
+    (env.BIST_BULLETIN_IMAP_USER || env.BIST_BULLETIN_IMAP_PASSWORD || env.BIST_BULLETIN_OSMANLI_FROM)) {
     env.BIST_BULLETIN_IMAP_HOST = 'imap.gmail.com'
   }
   return env
diff --git a/server/connections/store.ts b/server/connections/store.ts
index 27b8cdf..6e33e2d 100644
--- a/server/connections/store.ts
+++ b/server/connections/store.ts
@@ -9,6 +9,7 @@ export type ConnectionValues = Record<string, string | null>
 export type ConnectionEnvironment = Record<string, string | undefined>
 
 const keys = new Set(Object.values(connectionGroups).flatMap(({ fields }) => fields.map(({ key }) => key)))
+const retiredBulletinFields = new Set(['BIST_BULLETIN_INFO_FROM', 'BIST_BULLETIN_INFO_SUBJECT', 'BIST_BULLETIN_INFO_PDF_HOST'])
 const appId = Buffer.from('Memobot Hisse connections v1')
 const maxStored = 256_000
 
@@ -104,6 +105,7 @@ export function connectionStore(env: ConnectionEnvironment) {
       }
       const values: ConnectionValues = {}
       for (const [key, item] of Object.entries(value.values)) {
+        if (retiredBulletinFields.has(key)) continue
         if ((!keys.has(key) && !newsTokenName.test(key)) || (item !== null && typeof item !== 'string')) {
           throw new Error('Invalid storage')
         }
diff --git a/server/decision/config.ts b/server/decision/config.ts
index e2f23b6..662a98f 100644
--- a/server/decision/config.ts
+++ b/server/decision/config.ts
@@ -1,7 +1,7 @@
 import type { DecisionModel } from '../../shared/decision.ts'
 
 export const decisionModel = {
-  version: 'bist-decision-2',
+  version: 'bist-decision-3',
   weights: { fundamental: 0.60, technical: 0.40 },
   thresholds: {
     disagreement: 25,
diff --git a/server/decision/decision.test.ts b/server/decision/decision.test.ts
index 1fe4ef1..2de44e8 100644
--- a/server/decision/decision.test.ts
+++ b/server/decision/decision.test.ts
@@ -19,7 +19,7 @@ function sample(f = 82, t = 80, frame: DecisionFrame = '1d', exit = false): Deci
 }
 const evaluate = (evidence: DecisionEvidence, request: DecisionRequest = testRequest()) => evaluateDecision(request, evidence, recordedAt)
 
-test('two authenticated explicit exits can defer a buy while other bulletin context leaves the rule intact', () => {
+test('only Osmanlı contributes bulletin context and its opinion does not override the label', () => {
   const mail = {
     subject: 'Günlük Bülten', receivedAt: '2026-11-26T09:00:00.000Z', observedAt: '2026-11-26T09:01:00.000Z',
     opinion: 'SAT/ÇIKIŞ' as const, authenticated: true, points: [{ text: 'DTEST: SAT', origin: 'PDF eki' }],
@@ -27,16 +27,16 @@ test('two authenticated explicit exits can defer a buy while other bulletin cont
   const bulletins: DecisionBulletins = {
     affectedLabel: false, items: [{ ...mail, id: 'o', source: 'osmanli' }, { ...mail, id: 'i', source: 'info' }],
   }
-  const deferred = evaluate({ ...sample(80, 80), bulletins })
-  assert.equal(deferred.label, 'NÖTR')
-  assert.equal(deferred.rule, 'BULLETIN_CONFLICT')
-  assert.equal(deferred.combined_score, 80)
-  assert.equal(deferred.bulletins?.affectedLabel, true)
-  assert.equal(bulletins.affectedLabel, false)
-  const future = { ...bulletins, items: [bulletins.items[0], { ...bulletins.items[1], observedAt: '2026-11-26T12:01:00.000Z' }] }
-  assert.equal(evaluate({ ...sample(80, 80), bulletins: future }).label, 'GÜÇLÜ AL')
-  const unauthenticated = { ...bulletins, items: [bulletins.items[0], { ...bulletins.items[1], authenticated: false }] }
-  assert.equal(evaluate({ ...sample(80, 80), bulletins: unauthenticated }).label, 'GÜÇLÜ AL')
+  const run = evaluate({ ...sample(80, 80), bulletins })
+  assert.equal(run.label, 'GÜÇLÜ AL')
+  assert.equal(run.rule, evaluate(sample(80, 80)).rule)
+  assert.equal(run.combined_score, 80)
+  assert.deepEqual(run.bulletins, { affectedLabel: false, items: [bulletins.items[0]] })
+  assert.match(run.explanation, /Osmanlı Yatırım bülteni/)
+  assert.doesNotMatch(run.explanation, /İnfo Yatırım/)
+  assert.equal(bulletins.items.length, 2)
+  const future = { ...bulletins, items: [{ ...bulletins.items[0], observedAt: '2026-11-26T12:01:00.000Z' }, bulletins.items[1]] }
+  assert.deepEqual(evaluate({ ...sample(80, 80), bulletins: future }).bulletins?.items, [])
   assert.equal(evaluate({ ...sample(80, 80), bulletins, fundamental: null }).label, 'DEĞERLENDİRİLEMİYOR')
 })
 
diff --git a/server/decision/evaluate.ts b/server/decision/evaluate.ts
index 1190798..40a01fe 100644
--- a/server/decision/evaluate.ts
+++ b/server/decision/evaluate.ts
@@ -146,8 +146,9 @@ export function evaluateDecision(request: DecisionRequest, evidence: DecisionEvi
   const risks = fundamentals?.risks ?? []
   const news = decisionNews(evidence.news, symbol, cutoff, report, risks)
   const bulletins = evidence.bulletins && {
-    items: evidence.bulletins.items.filter(({ receivedAt, observedAt }) =>
-      knownBy(receivedAt, cutoff) && knownBy(observedAt, cutoff) && localDay(Date.parse(receivedAt)) === localDay(Date.parse(cutoff))),
+    items: evidence.bulletins.items.filter(({ source, receivedAt, observedAt }) =>
+      source === 'osmanli' && knownBy(receivedAt, cutoff) && knownBy(observedAt, cutoff) &&
+      localDay(Date.parse(receivedAt)) === localDay(Date.parse(cutoff))),
     affectedLabel: false,
   }
   const disagreement = f === null || t === null ? null : Math.abs(f - t)
@@ -190,13 +191,6 @@ export function evaluateDecision(request: DecisionRequest, evidence: DecisionEvi
       const baseline = classify(f, t, combined, diverging, serious, criticalFinancial.length > 0, heldExit, conflict)
       news.affectedLabel = outcome.label !== baseline.label
     }
-    const bulletinExits = new Set(bulletins?.items.filter(({ opinion, authenticated }) =>
-      authenticated && opinion === 'SAT/ÇIKIŞ').map(({ source }) => source))
-    if (bulletins && bulletinExits.has('osmanli') && bulletinExits.has('info') && (outcome.label === 'AL' || outcome.label === 'GÜÇLÜ AL')) {
-      outcome = { label: 'NÖTR', rule: 'BULLETIN_CONFLICT',
-        reason: 'Her iki kurumun günlük bülteninde bu hisse için açık çıkış görüşü vardı. Alım değerlendirmesi incelemeye bırakıldı.' }
-      bulletins.affectedLabel = true
-    }
   }
 
   const lines: string[] = []
@@ -221,7 +215,7 @@ export function evaluateDecision(request: DecisionRequest, evidence: DecisionEvi
   }
   if (news.coverage !== 'AVAILABLE') lines.push(news.coverage === 'PARTIAL' ? 'Haber/KAP kapsamı kısmi.' : 'Haber/KAP verisi alınamadı.')
   if (bulletins?.items.length) {
-    lines.push('Kararda ' + bulletins.items.map(({ source }) => bulletinSources[source]).join(' ve ') + ' bültenleri incelendi.')
+    lines.push('Karar gerekçesine ' + bulletinSources.osmanli + ' bülteni eklendi.')
   }
   lines.push(outcome.reason)
   if (outcome.rule === 'HELD_EXIT') lines.push(exits.length > 0
diff --git a/server/decision/runtime.test.ts b/server/decision/runtime.test.ts
index c1a86ca..31d50ae 100644
--- a/server/decision/runtime.test.ts
+++ b/server/decision/runtime.test.ts
@@ -26,7 +26,7 @@ test('cannot claim a recorded decision without PostgreSQL', async () => {
     const page = await runtime.get('DTEST', '1d')
     assert.equal(page.canRecord, false)
     assert.equal(page.run, null)
-    assert.equal(page.model.version, 'bist-decision-2')
+    assert.equal(page.model.version, 'bist-decision-3')
     await assert.rejects(runtime.run({ ...testRequest(), historical: false }), /PostgreSQL/)
   } finally {
     await Promise.all([runtime.stop(), data.stop(), strategy.stop(), fundamental.stop(), news.stop()])
diff --git a/shared/bulletins.ts b/shared/bulletins.ts
index fdf065d..56329c5 100644
--- a/shared/bulletins.ts
+++ b/shared/bulletins.ts
@@ -2,7 +2,6 @@ export const bulletinsPath = '/api/bist/bulletins'
 
 export const bulletinSources = {
   osmanli: 'Osmanlı Yatırım',
-  info: 'İnfo Yatırım',
 } as const
 
 export type BulletinSource = keyof typeof bulletinSources
@@ -33,7 +32,8 @@ export interface BulletinFeed {
 }
 
 export interface DecisionBulletins {
-  items: (Pick<BulletinPreview, 'id' | 'source' | 'subject' | 'receivedAt' | 'observedAt' | 'points'> & {
+  items: (Pick<BulletinPreview, 'id' | 'subject' | 'receivedAt' | 'observedAt' | 'points'> & {
+    source: BulletinSource | 'info' // Stored decisions may reference the previous bulletin source.
     opinion: BulletinOpinion | null
     authenticated: boolean
   })[]
diff --git a/shared/connections.ts b/shared/connections.ts
index 49341c7..07b8b8a 100644
--- a/shared/connections.ts
+++ b/shared/connections.ts
@@ -22,19 +22,16 @@ export const connectionGroups = {
     ],
   },
   gmail: {
-    title: 'Gmail bültenleri', description: 'Osmanlı ve İnfo bültenlerinin posta kutusunu bağla.',
+    title: 'Gmail bültenleri', description: 'Osmanlı Yatırım bültenlerinin geldiği posta kutusunu bağla.',
     fields: [
       { key: 'BIST_BULLETIN_IMAP_USER', label: 'Gmail adresi', placeholder: 'ornek@gmail.com' },
       { key: 'BIST_BULLETIN_IMAP_PASSWORD', label: 'Gmail uygulama parolası', kind: 'secret' },
       { key: 'BIST_BULLETIN_OSMANLI_FROM', label: 'Osmanlı gönderen adresi' },
-      { key: 'BIST_BULLETIN_INFO_FROM', label: 'İnfo gönderen adresi' },
       { key: 'BIST_BULLETIN_IMAP_FOLDER', label: 'Posta klasörü veya Gmail etiketi', placeholder: 'INBOX' },
       { key: 'BIST_BULLETIN_IMAP_HOST', label: 'IMAP sunucusu', placeholder: 'imap.gmail.com' },
       { key: 'BIST_BULLETIN_IMAP_PORT', label: 'IMAP TLS bağlantı noktası', kind: 'number', placeholder: '993' },
       { key: 'BIST_BULLETIN_OSMANLI_SUBJECT', label: 'Osmanlı konu filtresi', placeholder: 'İsteğe bağlı' },
-      { key: 'BIST_BULLETIN_INFO_SUBJECT', label: 'İnfo konu filtresi', placeholder: 'İsteğe bağlı' },
       { key: 'BIST_BULLETIN_OSMANLI_PDF_HOST', label: 'Osmanlı PDF alan adı', placeholder: 'Bağlantılı PDF için isteğe bağlı' },
-      { key: 'BIST_BULLETIN_INFO_PDF_HOST', label: 'İnfo PDF alan adı', placeholder: 'Bağlantılı PDF için isteğe bağlı' },
     ],
   },
   eodhd: {
diff --git a/src/components/BulletinPanel.tsx b/src/components/BulletinPanel.tsx
index aed8966..392bf16 100644
--- a/src/components/BulletinPanel.tsx
+++ b/src/components/BulletinPanel.tsx
@@ -41,8 +41,11 @@ export function BulletinPanel() {
     return () => { cancel.abort(); clearTimeout(timer) }
   }, [])
 
+  const item = feed?.bulletins.find(({ source }) => source === 'osmanli')
+  const older = item && dateKey(item.receivedAt) !== feed?.day
+
   return (
-    <section className="panel fundamental-panel bulletin-panel" aria-label="Günlük aracı kurum bültenleri">
+    <section className="panel fundamental-panel bulletin-panel" aria-label="Osmanlı Yatırım bültenleri">
       <PanelHeading title="Günlük bültenler" actions={feed?.checkedAt &&
         <span className="panel-context">Son posta kontrolü {shortTime(feed.checkedAt)}</span>} />
       <div className="fundamental-body">
@@ -50,37 +53,29 @@ export function BulletinPanel() {
         {!feed && !failed && <LoadingState text="Bültenler yükleniyor…" />}
         {feed?.status === 'NOT_CONFIGURED' && (
           <div className="prices-connect">
-            <p>Osmanlı ve İnfo bültenlerini otomatik almak için Windows klasöründen posta bağlantısını kur.</p>
+            <p>Osmanlı Yatırım bültenlerini otomatik almak için Windows klasöründen posta bağlantısını kur.</p>
             <code>.\Baslat.cmd -BultenPostasi</code>
           </div>
         )}
         {feed?.status === 'CHECKING' && <LoadingState text="Posta kutusu kontrol ediliyor…" />}
         {feed && notices[feed.status] && <p role="status">{notices[feed.status]}</p>}
-        {feed && (feed.sources.length > 0 && feed.status !== 'LOCAL_ONLY') && (
-          <div className="bulletin-grid">
-            {(['osmanli', 'info'] as const).map((source) => {
-              const item = feed.bulletins.find(({ source: id }) => id === source)
-              const older = item && dateKey(item.receivedAt) !== feed.day
-              return (
-                <article className="bulletin-entry" key={source}>
-                  <div className="bulletin-entry-heading">
-                    <h3>{bulletinSources[source]}</h3>
-                    {older && <Badge tone="muted">Önceki bülten</Badge>}
-                  </div>
-                  {item ? (
-                    <>
-                      <p className="bulletin-subject">{item.subject}</p>
-                      <time dateTime={item.receivedAt}>E-postanın alınması {shortTime(item.receivedAt)}</time>
-                      {item.issue && <p role="status">{issues[item.issue]}</p>}
-                      {item.points.length > 0 && <ul className="bulletin-points">{item.points.map(({ text, origin }) => (
-                        <li key={text}><span>{text}</span><small>{origin}</small></li>
-                      ))}</ul>}
-                    </>
-                  ) : <p>{feed.sources.includes(source) ? 'Bülten bekleniyor.' : 'Gönderici adresi eklenmedi.'}</p>}
-                </article>
-              )
-            })}
-          </div>
+        {feed?.sources.includes('osmanli') && feed.status !== 'LOCAL_ONLY' && (
+          <article className="bulletin-entry">
+            <div className="bulletin-entry-heading">
+              <h3>{bulletinSources.osmanli}</h3>
+              {older && <Badge tone="muted">Önceki bülten</Badge>}
+            </div>
+            {item ? (
+              <>
+                <p className="bulletin-subject">{item.subject}</p>
+                <time dateTime={item.receivedAt}>E-postanın alınması {shortTime(item.receivedAt)}</time>
+                {item.issue && <p role="status">{issues[item.issue]}</p>}
+                {item.points.length > 0 && <ul className="bulletin-points">{item.points.map(({ text, origin }) => (
+                  <li key={text}><span>{text}</span><small>{origin}</small></li>
+                ))}</ul>}
+              </>
+            ) : <p>Bülten bekleniyor.</p>}
+          </article>
         )}
       </div>
     </section>
diff --git a/src/components/DecisionPanel.tsx b/src/components/DecisionPanel.tsx
index d3aa45d..cfc6628 100644
--- a/src/components/DecisionPanel.tsx
+++ b/src/components/DecisionPanel.tsx
@@ -85,6 +85,12 @@ function DecisionRecord({ run }: { run: DecisionRun }) {
   const market = run.market
   const candle = market?.candle
   const report = run.fundamental?.report
+  const explanation = run.explanation
+    .replace(/Kararda (?:Osmanlı Yatırım ve İnfo Yatırım|İnfo Yatırım ve Osmanlı Yatırım) bültenleri incelendi\./u,
+      'Karar gerekçesine Osmanlı Yatırım bülteni eklendi.')
+    .replace(/Kararda İnfo Yatırım bültenleri incelendi\. ?/u, '')
+    .replace('Her iki kurumun günlük bülteninde bu hisse için açık çıkış görüşü vardı. Alım değerlendirmesi incelemeye bırakıldı.',
+      'Alım kararı önceki model kuralıyla incelemeye bırakıldı.')
   return (
     <>
       <div className="decision-result">
@@ -100,7 +106,7 @@ function DecisionRecord({ run }: { run: DecisionRun }) {
       {run.diverging && <p className="decision-warning">Temel ve teknik puanlar ayrışıyor.</p>}
       <div className="fundamental-decision">
         <h3>Kayıtlı karar gerekçesi</h3>
-        <p>{run.explanation}</p>
+        <p>{explanation}</p>
         {run.issues.length > 1 && <ul className="decision-issues">{run.issues.slice(1).map((issue) => <li key={issue}>{issue}</li>)}</ul>}
         <time dateTime={run.recordedAt}>Kayıt {stamp(run.recordedAt)}</time>
         <span>{run.model.version} · {run.holding === null ? 'Pozisyon belirtilmedi' : run.holding ? 'Eldeki pozisyon' : 'Pozisyon yok'}</span>
@@ -130,15 +136,16 @@ function DecisionRecord({ run }: { run: DecisionRun }) {
 }
 
 function BulletinEvidence({ bulletins }: { bulletins: DecisionBulletins }) {
+  const items = bulletins.items.filter(({ source }) => source === 'osmanli')
   return (
     <details className="fundamental-details" open={bulletins.affectedLabel || undefined}>
-      <summary>Günlük bültenler{bulletins.affectedLabel && ' · Alım incelemeye bırakıldı'}</summary>
-      {bulletins.items.length ? (
+      <summary>Osmanlı Yatırım bülteni{bulletins.affectedLabel && ' · Arşivde alım incelemeye bırakıldı'}</summary>
+      {items.length ? (
         <ul className="decision-news-list">
-          {bulletins.items.map((item) => (
+          {items.map((item) => (
             <li key={item.id}>
               <div>
-                <strong>{bulletinSources[item.source]}</strong>
+                <strong>{bulletinSources.osmanli}</strong>
                 <span>{stamp(item.receivedAt)}{item.opinion && ' · Bülten görüşü ' + item.opinion}
                   {item.opinion && !item.authenticated && ' · Gönderen doğrulaması bulunamadı'}</span>
                 <p>{item.subject}</p>
diff --git a/src/pages.css b/src/pages.css
index 8cc7ed5..d372101 100644
--- a/src/pages.css
+++ b/src/pages.css
@@ -424,7 +424,6 @@
 .prices-connect { display: grid; gap: 8px; justify-items: start; }
 .prices-connect code { color: var(--text); background: var(--inset); border-radius: 6px; padding: 8px 10px; }
 .prices-table th, .prices-table td { white-space: nowrap; }
-.bulletin-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
 .bulletin-entry { min-width: 0; padding: 14px; border: 1px solid var(--line); border-radius: 8px; background: var(--inset); }
 .bulletin-entry-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
 .bulletin-entry h3 { margin: 0; font-size: 14px; }
@@ -433,5 +432,4 @@
 .bulletin-points { margin: 12px 0 0; padding-left: 17px; display: grid; gap: 9px; }
 .bulletin-points li { overflow-wrap: anywhere; line-height: 1.5; }
 .bulletin-points small { display: block; margin-top: 2px; }
-@media (max-width: 680px) { .bulletin-grid { grid-template-columns: minmax(0, 1fr); } }
 @media (max-width: 570px) { .prices-widget { height: 365px; } }
'@

function Find-Change($metin, $satirlar) {
    $desen = '(?m)^' + (($satirlar | ForEach-Object { [Regex]::Escape($_) }) -join '\r?\n') + '\r?\n'
    [Regex]::Matches($metin, $desen)
}

$plan = @()
try {
    $klasor = (Resolve-Path -LiteralPath $Proje).ProviderPath
    $paketYolu = Join-Path $klasor 'package.json'
    if (!(Test-Path -LiteralPath $paketYolu -PathType Leaf)) {
        throw "package.json bulunamadı. Denetlenen klasör $klasor. Kaynaklar başka bir klasördeyse -Proje ile yolunu belirt."
    }
    $paket = Get-Content -LiteralPath $paketYolu -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($paket.name -ne 'memobot-hisse') { throw 'Memobot Hisse kaynak klasörünü seç.' }

    foreach ($parca in (($yama -replace '\r\n', "`n") -split '(?m)(?=^diff --git )')) {
        if (!$parca.Trim()) { continue }
        $baslik = [Regex]::Match($parca, '(?m)^\+\+\+ b/([A-Za-z0-9_./-]+)$')
        $ad = $baslik.Groups[1].Value
        if (!$baslik.Success -or $ad.StartsWith('/') -or $ad.Split('/') -contains '..') { throw 'Yama dosyası okunamadı.' }
        $dosya = Join-Path $klasor $ad
        if (!(Test-Path -LiteralPath $dosya -PathType Leaf)) { throw "Kaynak dosyası bulunamadı. $ad" }
        $baytlar = [IO.File]::ReadAllBytes($dosya)
        $bom = $baytlar.Length -ge 3 -and $baytlar[0] -eq 239 -and $baytlar[1] -eq 187 -and $baytlar[2] -eq 191
        $kodlama = [Text.UTF8Encoding]::new($bom, $true)
        $baslangic = if ($bom) { 3 } else { 0 }
        $ilk = $kodlama.GetString($baytlar, $baslangic, $baytlar.Length - $baslangic)
        $metin = $ilk

        $bolumler = $parca -split '(?m)^@@ [^\n]+\n'
        foreach ($bolum in ($bolumler | Select-Object -Skip 1)) {
            $satirlar = $bolum.TrimEnd([char]10) -split "`n"
            $eski = @($satirlar | Where-Object { $_.StartsWith(' ') -or $_.StartsWith('-') } |
                ForEach-Object { $_.Substring(1) })
            $yeni = @($satirlar | Where-Object { $_.StartsWith(' ') -or $_.StartsWith('+') } |
                ForEach-Object { $_.Substring(1) })
            if ($GeriAl) { $aranan = $yeni; $yazilacak = $eski }
            else { $aranan = $eski; $yazilacak = $yeni }

            $eslesen = @(Find-Change $metin $aranan)
            if ($eslesen.Count -eq 0 -and @(Find-Change $metin $yazilacak).Count -eq 1) { continue }
            if ($eslesen.Count -ne 1) { throw "Dosya yerel sürümle eşleşmiyor. $ad" }
            $konum = $eslesen[0]
            $eol = if ($konum.Value.Contains("`r`n")) { "`r`n" } else { "`n" }
            $metin = $metin.Remove($konum.Index, $konum.Length).Insert($konum.Index, ($yazilacak -join $eol) + $eol)
        }

        if (![String]::Equals($ilk, $metin, [StringComparison]::Ordinal)) {
            $geciciAd = $dosya + '.osmanli-' + [Guid]::NewGuid().ToString('N')
            $plan += [pscustomobject]@{
                Dosya = $dosya
                Kodlama = $kodlama
                Metin = $metin
                Gecici = $geciciAd + '.tmp'
                Yedek = $geciciAd + '.bak'
            }
        }
    }

    if (!$plan.Count) { Write-Host 'Kaynaklar zaten istenen durumla eşleşiyor.'; return }
    if ($Kontrol) { Write-Host "Uyumluluk kontrolü başarılı. $($plan.Count) dosya hazır."; return }

    try {
        foreach ($islem in $plan) {
            [IO.File]::WriteAllText($islem.Gecici, $islem.Metin, $islem.Kodlama)
        }
        foreach ($islem in $plan) {
            [IO.File]::Replace($islem.Gecici, $islem.Dosya, $islem.Yedek)
        }
    } catch {
        foreach ($islem in $plan) {
            if ([IO.File]::Exists($islem.Yedek)) {
                [IO.File]::Copy($islem.Yedek, $islem.Dosya, $true)
                [IO.File]::Delete($islem.Yedek)
            }
        }
        throw
    } finally {
        foreach ($islem in $plan) { [IO.File]::Delete($islem.Gecici) }
    }
    foreach ($islem in $plan) { [IO.File]::Delete($islem.Yedek) }
    if ($GeriAl) { Write-Host 'Osmanlı yaması geri alındı.' }
    else { Write-Host "Osmanlı yaması uygulandı. $($plan.Count) dosya güncellendi." }
    Write-Host 'Uygulamanın kaynak klasöründe npm run build çalıştır ve botu yeniden başlat.'
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    [Console]::Error.WriteLine('Yerel V1 dosyaları farklıysa Osmanlı yamasını yerel Codex oturumunda mevcut kaynaklara uyarla.')
    exit 1
}
