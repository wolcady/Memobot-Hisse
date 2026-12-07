# Strateji güncellemesi (Aralık 2026)

Bu sürüm otomatik taramaya ölçüm, 52 haftalık bağlam ve kademeli puanlama ekler. Ayarlar `shared/monitor.ts` içindeki `monitorRules` nesnesindedir.

## Performans defteri (Başarı Oranı sayfası)

- Her yeni aday, kapanış raporunda deftere yazılır ve hedef, zarar kes ya da `timeoutSessions` (10) seans dolana kadar günlük mumlarla izlenir.
- Aynı günlük mumda hem stop hem hedef görülürse stop sayılır. Açılış seviyenin ötesindeyse çıkış açılış fiyatından yapılır.
- Ölçülenler: kazanma oranı ve %95 Wilson aralığı, beklenti (R), kâr faktörü, ortalama getiri, XU100'e göre fazla getiri, ortalama seans, MFE/MAE, en uzun kayıp serisi, tetiklenmeme oranı.
- Kırılımlar: strateji, 52 hafta konumu, gölge uyarı var/yok, EMA20 uzaklığı, teknik ve birleşik puan dilimi, piyasa rejimi, Elder impulse, Osmanlı bülteni.
- 30 işlemin altındaki dilimler "örneklem az" olarak işaretlenir. Kapanış ve haftalık Telegram raporuna özet satırı eklenir.

## 52 hafta ve uzama bağlamı (`server/monitor/context.ts`)

| Sınıf | Koşul |
|---|---|
| Kırılım | Fiyat/52H zirve ≥ 0,97, son 3 seansta zirve aşıldı, hacim ≥ 1,5× ortalama, EMA20'den ≤ 2 ATR |
| Uzamış | Zirveye ≥ 0,97 ve (EMA20'den > 2,5 ATR veya RSI14 > 75 veya 5 seansta > 3 ATR) |
| Zirvede | Zirveye ≥ 0,97, diğerleri değil |
| Zirve altı | 0,90–0,97. Hedef 52H zirveyi aşıyorsa zirveye kadar en az 1,5R kalmalı |
| Düşen bıçak | Dibe ≤ %10 yakın ve fiyat EMA50/EMA200 altında (S05 hariç) |

Ek uyarılar: zirvede ayısal mum (kayan yıldız, ayı yutan, kara bulut), negatif RSI uyumsuzluğu, Elder impulse kırmızı.

`vetoMode: 'SHADOW'` iken bu uyarılar adayı engellemez, yalnızca gerekçeye ve deftere yazılır. Başarı Oranı sayfasındaki "Gölge uyarı" kırılımı yeterli örneğe ulaştığında `vetoMode: 'ENFORCE'` yapılabilir.

Kaynaklar: George & Hwang (2004, Journal of Finance), Liu, Liu & Ma (2011), Bornholt & Malin (2011), Huddart, Lang & Yetman (2009), Chen & Yu, Özkan (2021, BIST).

## Teknik puan (100)

| Bileşen | Puan |
|---|---|
| Fiyat > EMA20, EMA20 > EMA50, EMA50 > EMA200 | 10 + 10 + 10 |
| RSI14: 50–65 → 15, 65–70 → 10, 45–50 veya 70–75 → 5 | 0–15 |
| Alım tetiği: 30 + her ek bağımsız teyit 5 (S03/S13/S14/S15/S16 tek sayılır) | 30–40 |
| Son seans hacmi ≥ 20 günlük ortalama | 5 |
| 52 hafta konumu (kırılım 10, zirve altı 8, zirvede 6, orta bölge 0–7) | 0–10 |

Eski 25/20/15/40 puanı `legacyTechnicalScore` olarak kaydedilir ve arayüzde gösterilir.

## Giriş filtreleri (yalnızca yeni adaylar)

- Fiyat önceki kapanışın `maxGapAtr` (1) ATR'den fazla üstündeyse aday kovalanmaz.
- XU100 kapanışı EMA50 altında ve EMA50 < EMA200 ise birleşik eşik `weakRegimePenalty` (5) kadar yükselir.

## Temel puan

- Oranlar kademeli: eşiğin altı 0–%70, eşik %70, `full` seviyesi %100 pay. Kâr, öz kaynak ve faaliyet nakdi ikili kalır.
- Yeni ölçütler (veri yoksa puanı etkilemez): yıllık net kâr değişimi, yıllık hasılat değişimi, geçen yıl aynı dönem kârlı mı.
- Değerleme düzeltmesi (kotasyondaki piyasa değerinden): F/K × PD/DD ≤ 22,5 ise +5, F/K > 30 veya PD/DD > 8 ise −5.

## İsteğe bağlı modlar

- `stopMode: 'DEVSTOP'`: Kase sapma stopu (iki mumluk gerçek aralığın 30 seans ortalaması + 2,2 standart sapma).
- `targetMode: 'FIB'`: son 20 seans salınımının 1,272 uzatması (en az 1R ise).
