# Hedef host doğrulama listesi — 25.12.2026

Bu oturumda yapılan değişikliklerin hedef makinede (F:\Bots\Memobot-Hisse, port 3017) doğrulanması
için biriktirilmiş liste. Sahip saat 18:00 civarında makinenin başında olacak.

Hiçbir madde tahmin kabul etmez: her birinin beklenen çıktısı yazılıdır ve beklenen çıktı gelmezse
o madde başarısızdır, "muhtemelen çalışıyordur" denmez.

## Tek hamlede çalıştır

Aşağıdaki blok otomatikleştirilebilir maddelerin tamamını sırayla koşturur ve sonucu tek dosyaya
yazar: `F:\Bots\Memobot-Hisse\runtime\host-check-<tarih>.txt`. Dosyayı olduğu gibi paylaş, geri
kalanı ben değerlendiririm. Bir madde patlarsa script durmaz, o maddeyi HATA diye işaretleyip devam
eder — tek bir arıza yüzünden diğer kontrolleri kaybetmemek için.

Önce 0. maddeyi (pull + yeniden başlat) yap, sonra bunu çalıştır.

```powershell
cd F:\Bots\Memobot-Hisse
$ErrorActionPreference = 'Continue'
$base = 'http://127.0.0.1:3017'
$out  = "runtime\host-check-$(Get-Date -Format yyyyMMdd-HHmm).txt"
function Say($t) { $t | Tee-Object -FilePath $out -Append }
function Try-Step($name, $block) {
  Say ""
  Say "===== $name ====="
  try { & $block | Out-String | ForEach-Object { Say $_ } }
  catch { Say ("HATA: " + $_.Exception.Message) }
}

Say "MemoBot Hisse host kontrolu  $(Get-Date -Format s)"
Try-Step "0. surum" { git log --oneline -3; git status --short }

Try-Step "1. tum evren taramasi (11 dk surebilir)" {
  $u = Invoke-RestMethod "$base/api/bist/borsapy?view=universe" -TimeoutSec 900
  "status: " + $u.status
  $u.result | Select-Object total, covered, uncovered, complete, startedAt, finishedAt | Format-List
  $u.result.chunks | Select-Object index, symbols, outcome, status, checked | Format-Table
  "sinyal satiri: " + $u.result.rows.Count
}

Try-Step "3. monitor kapsami" {
  $m = Invoke-RestMethod "$base/api/bist/monitor" -TimeoutSec 120
  $m.coverage | Format-List
  "missing: " + ($m.coverage.missing -join ', ')
}

Try-Step "4. PostgreSQL karar arsivi" {
  # Sembol zorunlu; portfoyde ne varsa onu kullan, yoksa THYAO.
  $sym = 'THYAO'
  try { $h = (Invoke-RestMethod "$base/api/bist/portfolio" -TimeoutSec 60).holdings
        if ($h -and $h.Count -gt 0) { $sym = $h[0].symbol } } catch {}
  "sembol: $sym"
  $d = Invoke-RestMethod "$base/api/bist/decisions?symbol=$sym&frame=1d" -TimeoutSec 180
  "canRecord: " + $d.canRecord
  if ($d.error) { "error: " + $d.error }
}

Try-Step "7a. guard ucu" { Invoke-RestMethod "$base/api/risk/guard" -TimeoutSec 60 | ConvertTo-Json -Depth 5 }

Try-Step "7b. guard trip / reset" {
  $g = "$base/api/risk/guard"
  "--- trip ---"
  Invoke-RestMethod $g -Method Post -ContentType 'application/json' -TimeoutSec 60 `
    -Body '{"action":"trip","scope":"US_EQUITY","by":"wolcady","reason":"host kontrolu"}' | ConvertTo-Json -Depth 5
  "--- gerekcesiz reset (409 beklenir) ---"
  try {
    Invoke-RestMethod $g -Method Post -ContentType 'application/json' -TimeoutSec 60 `
      -Body '{"action":"reset","scope":"US_EQUITY","by":"wolcady","reason":"   "}' | ConvertTo-Json -Depth 5
    "BEKLENMEDIK: reddedilmedi"
  } catch { "beklendigi gibi reddedildi: " + $_.Exception.Response.StatusCode.value__ }
  "--- gecerli reset ---"
  Invoke-RestMethod $g -Method Post -ContentType 'application/json' -TimeoutSec 60 `
    -Body '{"action":"reset","scope":"US_EQUITY","by":"wolcady","reason":"kontrol bitti"}' | ConvertTo-Json -Depth 5
  "--- gecmis silinmemis olmali ---"
  (Invoke-RestMethod $g -TimeoutSec 60).history | ConvertTo-Json -Depth 5
}

Try-Step "7c. guard gozlem kaydi" {
  $u = Invoke-RestMethod "$base/api/us/market?paper=1" -TimeoutSec 180
  if ($u.riskGuard) { $u.riskGuard | ConvertTo-Json -Depth 5 }
  else { "gozlem kaydi yok: ABD PAPER preflight bu oturumda hic calismamis olabilir" }
}

Try-Step "7d. BIST model portfoy gozlemi" {
  $m = Invoke-RestMethod "$base/api/bist/model-portfolio" -TimeoutSec 180
  if ($m.riskGuard) { $m.riskGuard | ConvertTo-Json -Depth 5 }
  else { "gozlem yok: haftalik revizyon turu bu oturumda hic kosmamis (beklenebilir)" }
}

Try-Step "7e. opsiyon havuzu gozlemi" {
  $o = Invoke-RestMethod "$base/api/us/market?options=1" -TimeoutSec 180
  if ($o.riskGuard) { $o.riskGuard | ConvertTo-Json -Depth 5 }
  else { "gozlem yok: opsiyon risk degerlendirmesi bu oturumda hic kosmamis (beklenebilir)" }
}

Try-Step "kaynak" {
  Get-Process node -ErrorAction SilentlyContinue |
    Select-Object Id, @{n='RAM_MB';e={[int]($_.WorkingSet64/1MB)}}, CPU | Format-Table
  Get-Process python* -ErrorAction SilentlyContinue |
    Select-Object Id, @{n='RAM_MB';e={[int]($_.WorkingSet64/1MB)}}, CPU | Format-Table
}

Say ""
Say "===== bitti ====="
"Rapor: $out"
```

### Ayrıca gözle bakılacaklar (script yapamaz)

Script bittikten sonra arayüzde üç şey:

1. **Teknik Stratejiler → Evren: "Tüm uygun hisseler"** — sembol sayısı 100 değil ~575 olmalı; sonuç
   PARTIAL ise `missing` listesi dolu olmalı. Kaç sembolde sonuç üretildiğini not et. (madde 2)
2. **Telegram** — bir test bildirimi ve bir grafik gelsin; 403 çözüldü mü. (madde 5)
3. **SEC EDGAR** — bağlantı "Yapılandırıldı" mı, ABD temel verisi akıyor mu. (madde 6)

Üçünün de ekran görüntüsü yeter.

## 0. Önce yeni kodu al

Bekçi yalnız `origin main`'i çeker, çalışma ağacı ise `v6-foundation` dalındadır (bu oturumda
`runtime/watchdog/state.json` ile doğrulandı: `current: 7c33133…`, "Yerel sürüm GitHub main
sürümünden ileride"). Bu yüzden aşağıdaki işler yeni kod çekilmeden görülmez.

```powershell
cd F:\Bots\Memobot-Hisse
git status            # temiz olmalı; değilse önce onu konuş
git pull origin v6-foundation
```

Ardından botu yeniden başlat. Çakışma çıkarsa listeye devam etme, çıktıyı paylaş.

## 1. Tüm evren taraması (yeni uç)

```powershell
$u = Invoke-RestMethod 'http://127.0.0.1:3017/api/bist/borsapy?view=universe'
$u.status
$u.result | Select-Object total, covered, uncovered, complete, startedAt, finishedAt
$u.result.chunks | Select-Object index, symbols, outcome, status, checked
"sinyal satırı: " + $u.result.rows.Count
```

Beklenen: `status` READY; `total` 575 civarı; `chunks` 5 parça ve her biri 120 sembol (sonuncusu
daha az); `complete` true ise `covered == total`.

Dikkat: bir parça RATE_LIMITED alırsa kalan parçalar da anında reddedilir ve `covered` 0 döner —
bu kasıtlı bir korumadır, hata değil. O durumda taramayı yoğun olmayan bir saatte tekrarla.
Süre beklentisi: ölçülen 1,16 sn/sembol üzerinden yaklaşık 11 dakika.

## 2. Stratejiler tüm evrende

Arayüzde Teknik Stratejiler sayfası → **Evren: "Tüm uygun hisseler"**.

Beklenen: sembol listesi 100 değil ~575; stratejiler koşuyor; sonuç PARTIAL ise `missing` listesi
dolu olmalı ve bir sonraki döngüde küçülmeli. Kaç sembolde sonuç üretildiğini not et.

## 3. Monitör döngüsü dört işçiyle

Günlük aşamanın paralelliği 2'den 4'e çıkarıldı (575 sembol = 6 grup, iki işçiyle 3 tur, dörtle 2).
Bütçe ve 14 dakikalık tick payı değişmedi.

Beklenen: tam evren seçiliyken bir döngü PARTIAL yerine tamamlanıyor mu? Tamamlanmıyorsa
`coverage.evaluated` / `coverage.total` oranını ve `missing` sayısını not et — bütçeyi ona göre
yeniden değerlendiririz. CPU ve RAM kullanımını da gözle; dört eşzamanlı Python alt süreci
onaylı 4 ağır worker tavanının sınırıdır.

## 4. PostgreSQL karar arşivi

Bir hissenin karar sayfasını aç.

Beklenen: `canRecord` **true**. Tablolar ilk yazımda kendiliğinden oluşur. Oluşmazsa bağlantı
adresindeki parola kaçışını kontrol et (`@ : / # ?` karakterleri URL'de bozulur).

```sql
-- psql ile
\c memobot_hisse
\dt
```

## 5. Telegram

Sahip 403'ü düzelttikten sonra: Ayarlar → "Deneme mesajı gönder" ve "Deneme görseli gönder".

Beklenen: ikisi de teslim; görsel testi `render.py` yolunu da doğrular (Pillow, V6-ADR-0073
kapsamındaki artık riskin işlevsel karşılığı).

## 6. SEC EDGAR

E-posta girildikten sonra ABD temel verilerinin akıp akmadığı.

Beklenen: SEC bağlantısı "Yapılandırıldı"; ABD tarafında temel veri gelmeye başlıyor. Gelmiyorsa
hata metnini al.

## 7. V6 risk guard — gözlem modu

Guard bu turda runtime'a bağlandı ama **kararı engellemiyor** (sahip kararı: önce gözlem).

**7a. Kill switch ucu.** Tarayıcıda `http://localhost:3017/api/risk/guard` açılır.

Beklenen: `{"killSwitches":[],"history":[]}`. Uzaktan (Tailscale) açılırsa da aynı yanıt gelmeli;
POST ise yalnız yerelden kabul edilir.

**7b. Elle trip ve reset.** PowerShell'de:

```powershell
$u = 'http://localhost:3017/api/risk/guard'
Invoke-RestMethod $u -Method Post -ContentType 'application/json' -Body '{"action":"trip","scope":"US_EQUITY","by":"wolcady","reason":"test"}'
Invoke-RestMethod $u -Method Post -ContentType 'application/json' -Body '{"action":"reset","scope":"US_EQUITY","by":"wolcady","reason":"test bitti"}'
```

Beklenen: ilk çağrı `killSwitches` içinde TRIPPED döndürür, ikincisi boşaltır. Gerekçesiz reset
denenirse 409 vermeli. `history` her iki işlemi de tutmalı (silinmez).

**7c. Gözlem kaydı.** ABD PAPER preflight'ı bir kez çalıştıktan sonra ABD ekranındaki
`risk-guard-last-observation` değeri.

Beklenen: `enforced: false`, bir `mode` (ALLOW / NO_NEW_RISK / HALT) ve `reconciliation`.
İlk koşuda `mode` büyük olasılıkla `NO_NEW_RISK` ve gerekçe `EQUITY_EVIDENCE_UNKNOWN_OR_STALE`
olacaktır — gün başı özkaynağı henüz gözlenmediği için; bu beklenen davranış, hata değil.
`skipped: ACCOUNT_REF_UNKNOWN` görülürse Alpaca hesabı okunamamış demektir.

**7d/7e. Diğer iki havuz.** BIST model portföyü ve opsiyon havuzu da artık kendi karar noktalarında
gözlemliyor ve kendi görünümlerinde raporluyor. İkisinde de "gözlem yok" çıkması beklenebilir: BIST
yalnız haftalık revizyon turunda, opsiyon yalnız risk değerlendirmesi koştuğunda yazar. Çıkarsa
`enforced` alanı **false** olmalı — guard hiçbir kararı engellemiyor.

**7f. Mutabakat.** ABD hisse kaydındaki `reconciliation` alanı.

Beklenen: defter ile Alpaca pozisyonları örtüşüyorsa `MATCHED`; Alpaca'da elle açılmış bir pozisyon
varsa `MISMATCH` (bu kasıtlı — defter botun ne yaptığını bilir, hesapta başka kimin ne yaptığını
bilemez). `UNKNOWN` ise broker anlık görüntüsü alınamamış.

## Not: bu oturumda çalışma alanında doğrulananlar

Aşağıdakiler burada koşturuldu, hedef hostta tekrar gerekmez; yalnız bağlam için:

- Atlanan altı PostgreSQL testi izole sentetik kümede koşturuldu, 6/6 PASS (V6-XPH-0012 CLOSED).
- Bayat bir beklenti bulundu ve düzeltildi: `strategy/runtime.test.ts` 16 strateji bekliyordu,
  tanımlı 17 (S16 ve S17 sonradan eklenmiş, test atlandığı için görülmemiş).
- `server/monitor` ve `server/research` test glob'una eklendi; `recommendation-memory.test.ts`
  var olmasına rağmen CI'da hiç koşmamıştı.
- Tam paket: yalnız önceden var olan iki Linux-only renderer hatası kalıyor.
