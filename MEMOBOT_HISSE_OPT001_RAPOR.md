# MEMOBOT-HISSE-OPT-001

## 2 Aralık mutabakatı

| Ölçü | Değer |
|---|---:|
| Taranan | 100 |
| Temel filtreyi geçen | 78 |
| Aday ve tetiklenen | 5 |
| Seans kapanışında açık | 5 |
| Terminal işlem | 0 |
| Tetik fiyatı ile ortalama kapanış getirisi | +%0,4899 |
| Model girişi ile ortalama kapanış getirisi | −%0,0134 |
| Giriş fiyatı farkı | %0,5027 |
| Plan R/R | 2,0000 |
| Model girişinde ortalama R/R | 1,7447 |

Tarihsel beş kayıt AT_CLOSE. Eski gerekçe metninden strateji kimliği çıkarılmadı. Bu yüzden eski adaylar genel defterde görünebilirken S01–S19 satırlarında doğrulanmış strateji sayacı artmaz. Sonraki kayıtlar karar, sinyal, birincil ve destekleyen strateji, sürüm, zaman dilimi ve ölçülebilen zamanları saklar. Piyasa zamanı ve sistem gözlem zamanı farklı alanlarda. Girdi teslimi, karar ve yayın aynı senkron adımda olduğunda milisaniye ayrımı ölçülmüyor.

## Portföy ve şirket grubu

Gerçek işlem satırları, pozisyonun ilk karar kaynağı, eşleşmiş model ve modelden bağımsız kayıtlar ayrı ölçülür. Ek alışlar ve kısmi satışlar hareketli maliyetle tek pozisyona yazılır. Modelin bilinen bitiş günü ile gerçek tam satış günü karşılaştırılır. Aynı gün sırası kayıtta bulunmadığında sonuç belirsiz. Grup ağırlığı, doğrulanmış açık pozisyon değerleriyle hesaplanır. AHGAZ ile ENERY için doğrulanmış iştirak oranı %72,86, kaynak dönemi 30 Eylül 2026. Canlı araştırmada bağlantının bilgisi 3 Aralık 2026’dan itibaren kullanılır.

## S19, S20 ve ret takibi

Önceki kapanıştan tamamlanan S19 sıralaması 09:40 öncesi dondurulabilir. S20, sektör ortalama 20 seans getirisi ve sektör içi sıra üzerinden %30/%20 seçer. Temel 75, EMA20>EMA50, RVOL 1,25, RSI 45–70, 1,5 ATR stop, 3 ATR hedef ve 10 seans vade. Ayrı gölge durumunda. Kabul ve retlerin ilk gözlemi ile gerekçe değişiklikleri arşivlenir. İlk kapanıştan sonraki 1/3/5/10/20 seans için doğrulanmış kapanış olan gözlemlerde ileri getiri hesaplanır. Sayısal S20 başarısı için yeterli arşiv yok.

## Rapor ve deneyler

Kapanış JSON ve Markdown eklerine giriş denetimi, takip planları, ileri getiriler, sıralama ve deney durumu eklendi. 2 ve 3 Aralık’ın mevcut e-posta kayıtları SENT. Üretilmiş raporlar dondurulduğu için yeni alanlar ilk yeni kapanışta görülecek. Gecikme, grup kotası, genişlik ve S19 dilimi için gerekli anlık tarihçe raporda listelenir. A–H ölçümleri en az 20 eğitim, 5 test seansı ve test başlamadan kapanmış 30 eğitim örneğini bekler.

## Kaynaklar

- [KAP, AHGAZ 30 Eylül 2026 dipnotları](https://www.kap.org.tr/tr/api/file/download/4028328da17e515d01a1b08ede292c9a#page=9)
- [KAP, ENERY 30 Eylül 2026 dipnotları](https://kap.org.tr/en/api/file/download/4028328da17e515f01a1b08971db55c6#page=56)
- [Moskowitz ve Grinblatt, 1999](https://onlinelibrary.wiley.com/doi/pdf/10.1111/0022-1082.00146)
