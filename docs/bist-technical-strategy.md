# BIST Teknik Stratejileri

**Teknik Stratejiler** seçilen hissenin borsapy üzerinden alınan gerçek kapanışlarını değerlendirir. Ekran ilk sembol için veri alır ve seçilen stratejilerin koşullarını, gösterge değerlerini ve izleme seviyelerini gösterir. Otomatik tarama bu profilin günlük ve haftalık varsayılanlarını temel filtreden geçen hisselerde kullanır.

| Strateji | Karar aralığı | BIST ölçütü |
| --- | --- | --- |
| S01 AlphaTrend | Günlük veya haftalık | Günlük ATR ve MFI 21, haftalık 10. Katsayı 1,5. |
| S02 EMA Trend Kırılımı | Günlük veya haftalık | Günlük EMA20/50/200, haftalık EMA4/10/40. |
| S03 Swing Imbalance / FVG | Günlük | EMA200 eğimi ve 30 seanslık ilk dönüş penceresi. |
| S04 Donchian Kanal Kırılımı | Günlük veya haftalık | Önceki 55 seans veya 20 hafta. ATR tamponu 0,5 ve hedef 2R. |
| S05 Yatay Piyasa Ortalamaya Dönüş | Günlük, haftalık ADX | Haftalık ADX 20 altında, günlük Bollinger20 ve RSI14. |
| S06 Günlük VWAP Geri Kazanımı | 15 dakika | Seans içinde açılıştan itibaren hesaplanan VWAP. |
| S07 Volatilite Sıkışması | Günlük | Bollinger genişliği yüzdeliği ve hacim teyidi. |
| S08 Funding ve Açık Pozisyon | Kripto | Binance perpetual verisi gerektirir. |
| S09 Önceki Gün Seviyesi | 15 dakika | Önceki BIST seansının tamamı ve kapanış teyidi. |
| S10 CVD Uyumsuzluğu | 15 dakika | Gerçek agresif alış/satış hacmi gerektirir. |
| S11 Cross-Crypto Lead-Lag | Kripto | Binance USDT perpetual evrenine özgüdür. |
| S12 Fibonacci Geri Çekilmesi | Günlük veya haftalık | EMA trendi, onaylı 3/3 pivot ve %50 seviye teyidi. |
| S13 Order Block | Günlük, haftalık trend | Haftalık EMA10/40 ve günlük ilk retest. |
| S14 Supply & Demand | Günlük, haftalık trend | Haftalık base ve displacement, günlük ilk retest. |
| S15 Pivot Kırılımı ve Retest | Günlük, haftalık pivotlar | Başlangıçta kapalı. Onaylı kümeler ve yapısal mesafe. |
| S16 Smart Money Structure | Günlük, haftalık yapı | Süpürme, en fazla beş seansta MSS ve on seanslık ilk retest. |

## Veri ve zaman

Günlük değerlendirme en fazla 240 ardışık tamamlanmış seansı kullanır. Tam haftalık mumlar bu günlük serinin BIST takvimindeki işlem günlerinden oluşur. 15 dakikalık yardımcı stratejiler, sürekli işlem saatlerine hizalanan gecikmeli mumları kullanır. Üst aralığın kapanışı karar anına göre sınırlandırılır. Bölünme benzeri bir fiyat değişimi veya eksik seans bulunduğunda göstergeler son tutarlı veri aralığıyla hesaplanır. Fiyatları doğrulanan seanslar fiyat göstergelerinde kullanılır. Hacim isteyen kurallar kendi pencerelerindeki lotların doğrulanmasını gerektirir. [Borsapy](https://github.com/saidsurucu/borsapy) · [BIST işlem saatleri](https://www.borsaistanbul.com/piyasalar/pay-piyasasi/islem-saatleri)

Stratejinin hazır olması gerekli mumların mevcut olduğunu gösterir. **BEKLE**, hesaplama yapıldığı ve alım veya çıkış koşulunun oluşmadığı anlamına gelir. S03, S13, S14, S15 ve S16 ortak fiyat yapısı kullandığından otomatik taramadaki 40 strateji puanı bir defa verilir.

## Yerel değerlendirme ve arşiv

Borsapy değerlendirmesi fiyat kaynağına doğrudan bağlıdır. Otomatik taramanın fırsat ve seans raporları yerel SQLite dosyasında tutulur. Veri ajanına bağlı arşivli teknik kararlar mevcut PostgreSQL kayıtlarından okunur.

- `GET /api/bist/strategies?preview=1` güncel BIST evrenini ve profil varsayılanlarını getirir.
- `POST /api/bist/strategies` isteğinde `preview: true` gönderildiğinde borsapy kapanışlarıyla değerlendirme alınır. `scope`, `symbol` ve `selection` değerlendirmeyi tanımlar.
- Mevcut arşivli değerlendirmeler PostgreSQL'deki karar ve mum kayıtlarını kullanır.
