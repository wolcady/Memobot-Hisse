# Hedef host doğrulama listesi — 25.12.2026

Bu oturumda yapılan değişikliklerin hedef makinede (F:\Bots\Memobot-Hisse, port 3017) doğrulanması
için biriktirilmiş liste. Sahip saat 18:00 civarında makinenin başında olacak.

Hiçbir madde tahmin kabul etmez: her birinin beklenen çıktısı yazılıdır ve beklenen çıktı gelmezse
o madde başarısızdır, "muhtemelen çalışıyordur" denmez.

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

## Not: bu oturumda çalışma alanında doğrulananlar

Aşağıdakiler burada koşturuldu, hedef hostta tekrar gerekmez; yalnız bağlam için:

- Atlanan altı PostgreSQL testi izole sentetik kümede koşturuldu, 6/6 PASS (V6-XPH-0012 CLOSED).
- Bayat bir beklenti bulundu ve düzeltildi: `strategy/runtime.test.ts` 16 strateji bekliyordu,
  tanımlı 17 (S16 ve S17 sonradan eklenmiş, test atlandığı için görülmemiş).
- `server/monitor` ve `server/research` test glob'una eklendi; `recommendation-memory.test.ts`
  var olmasına rağmen CI'da hiç koşmamıştı.
- Tam paket: yalnız önceden var olan iki Linux-only renderer hatası kalıyor.
