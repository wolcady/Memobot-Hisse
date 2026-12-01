# Otomatik BIST 100 taraması

**Baslat.cmd** ana tarama ekranını açar. BIST 100 bileşenleri, günlük mumlar ve yaklaşık 15 dakika gecikmeli seans fiyatları borsapy üzerinden gelir. Temel puan İş Yatırım mali tablolarıyla hesaplanır. Tarama API anahtarı istemez. [Borsapy](https://github.com/saidsurucu/borsapy)

İzleme adayları güncel XU100 bileşenlerinden oluşur. Bağlantı veya değerlendirme verisi eksikse ilgili durum görünür ve eksik puan boş kalır. Seans taraması mevcut kişisel izleme listesine bağlı olmadan çalışır. Program arşivi yerelde `runtime/bist-monitor.sqlite` dosyasına kaydeder.

## Liste ölçütleri

| Puan | Ölçütler ve ağırlık |
| --- | --- |
| Temel | Temel Stratejiler ekranında gösterilen on koşul, son mali dönemin kârlılığını, sermayesini, likiditesini ve nakit üretimini ölçer. Banka ve sigortalarda finansal şirketlerin bilanço yapısına uygun koşullar kullanılır. |
| Teknik | Fiyat EMA20 üzerinde 25, EMA20 EMA50 üzerinde 20, kapanmış günlük RSI14 50–70 aralığında 15 ve varsayılan BIST profilinde en az bir günlük veya haftalık alım koşulu 40 puan. |

Tarama önce pozitif kâr ve öz kaynak ile en az 65 temel puan arar. Bu aşamayı geçen hisselerin teknik verisi hazırlanır. Adaylık için bir BIST alım koşulu, en az 65 teknik puan ve 70 birleşik puan gerekir. Birleşik puanın %60'ı temel, %40'ı teknik puandan gelir. Teknik ölçümler en az 50 ardışık tamamlanmış seans kullanır ve bazı stratejiler daha uzun geçmiş ister. Haftalık mum, haftanın tüm işlem seansları tamamlandığında hesaplanır. Seans içinde gecikmeli fiyat son stratejinin geçersizlik seviyesi ve günlük trendle değerlendirilir. [Teknik stratejiler ve veri](bist-technical-strategy.md)

Listede giriş seviyesi olarak yayımlandığı andaki referans fiyat görünür. Zarar kes 1,5 günlük ATR14 aşağıda, satım hedefi planlanan riskin iki katı yukarıdadır. Giriş ve çıkış listeleri taramadan taramaya karşılaştırılır. Veri eksikliği tek başına listeden çıkışa yol açmaz.

Özel hesap dönemi kullanan şirketlerde dönem bitişi şirketin mali takvimine göre hesaplanır. [FENER](https://www.kap.org.tr/en/Bildirim/1679746) · [MAVI](https://www.kap.org.tr/tr/Bildirim/1589386) · [BJKAS](https://kap.org.tr/tr/api/BildirimPdf/1698672) · [GSRAY](https://www.kap.org.tr/tr/Bildirim/1647490) · [TSPOR](https://www.kap.org.tr/tr/Bildirim/1698625)

## Seans ve raporlar

- **09.40 açılış öncesi.** 10.00'da başlayan sürekli işlemden 20 dakika önce son tamamlanmış seans değerlendirilir. Uygulama açıldığında bir sonraki taramanın verileri hazırlanır. Piyasa kapalıyken ekran son kapanışın hazırlık kapsamını gösterir.
- **Temel puan.** Her işlem seansının hazırlığında hesaplanır ve seans içi taramalarda kullanılır. Eksik kalan mali veriler için ilgili hisseler ayrıca sorgulanır.
- **Seans içi.** Gecikmeli fiyat ve teknik koşullar yaklaşık beş dakikada bir değerlendirilir. Aday değişimleri ile saatlik özetler **Raporlar** ekranına kaydedilir.
- **Seans sonu.** Pay Piyasası kapanışı normal günde 18.10, yarım günde 12.40'tır. Tamamlanmış günlük fiyat gelince kapanış raporu oluşur. Haftanın son işlem gününde haftalık kapanış özeti de hazırlanır.
- **Kapanış farkı.** Her hisse için o seans yayımlanan ilk giriş planı kullanılır. Sonraki taze bir fiyat gözlemi giriş koşulunu karşılarsa bu gözlem model girişidir. Kapanış farkı bu fiyat üzerinden TL/pay ve yüzde olarak verilir. Hedef ve zarar kes seviyeleri gözlenen fiyatlar üzerinden işaretlenir. Giriş gözlenmediyse getiri alanı boş kalır.

Takvim ve saatler Europe/Istanbul saat dilimini kullanır. 2025 ve 2026 tatilleri Borsa İstanbul takviminden, 2027 tarihleri yayımlanmış resmî tatiller ve BIST seans çizelgesinden alınır. Tarama programın yerel sunucusu açıkken çalışır. Raporlar kişisel inceleme için uygulama içinde sunulur. [BIST işlem saatleri](https://www.borsaistanbul.com/piyasalar/pay-piyasasi/islem-saatleri) · [BIST resmî tatilleri](https://www.borsaistanbul.com/resmi-tatil-gunleri) · [2027 resmî tatilleri](https://dhmi.gov.tr/AIPDocuments/LT_GEN_2_1_en.pdf)
