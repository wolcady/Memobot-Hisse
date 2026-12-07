# MemoBot Hisse geliştirme raporu

3 Aralık 2026

## 1. Yönetici özeti

MemoBot Hisse için 15 dakikalık arşiv, günlük araştırma, tahmin kaydı ve kapanış raporlarını aynı karar kimliğiyle bağlayan katman eklendi. Yeni araştırma skorları ve S20 gölge modunda. Bot 3017’de mevcut başlatıcıyla çalışıyor.

## 2. Güncelleme öncesi sistemin durumu

React, Vite ve TypeScript arayüzü. Node sunucusu ve SQLite. Baslat.cmd, Baslat.mjs üzerinden server/main.ts sürecini açıyor. Borsapy ve Gmail kaynakları ile Telegram teslimi önceden vardı.

## 3. Telegram sorununun kök nedeni

Önceki akış gönderimi tarama döngüsüne bağlamıştı. Değişiklik yoksa seans içi özet kuyruğa girmiyordu. Başarısız denemeler için kullanıcıya görünen ayrı teslim kaydı yoktu. Her geçmiş kesintinin teknik sebebi günlükte belirlenemiyor.

## 4. Telegram sorununa uygulanan çözüm

Bağımsız teslim döngüsü, kalıcı kuyruk, tekil olay anahtarı, 429 bekleme süresi ve artan geri çekilme. Kesinti anında doğrulanamayan teslim ayrı durum. getChat canlı sohbete ulaştı. Canlı deneme metni ve fotoğraf gönderimi ayrıca yapılmadı.

## 5. Yeni eklenen özellikler

Gelişmiş tarama, seçilmiş hisse takibi, tahmin arşivi ve performans. Grafik, Excel ve CSV. Süre/olasılık, önceki ve sonraki bağlam, yerel araştırma arşivi.

## 6. Mevcut özelliklerde yapılan değişiklikler

Genel Bakış ve hisse detayında araştırma özeti. Portföyde şirket grubu ve kaynak toplamları. Kapanış eklerinde araştırma, giriş denetimi ve zaman sıralı deney durumu.

## 7. Değiştirilen ve eklenen dosyalar

Ana modüller D:/MemoBot Hisse/MemoBot-Hisse-v1/server/research, D:/MemoBot Hisse/MemoBot-Hisse-v1/server/monitor, D:/MemoBot Hisse/MemoBot-Hisse-v1/server/report ve D:/MemoBot Hisse/MemoBot-Hisse-v1/src/pages/Research.tsx altında. Tam liste değişiklik günlüğünde.

## 8. Yeni veritabanı yapıları

Mevcut bist-monitor.sqlite içinde research_prices, research_universe, research_changes, research_predictions, research_events, research_meta, research_ranks, research_preopen, research_settings ve notification tabloları. Anahtarlar sembol/seans, tahmin, olay ve zaman tabanlı.

## 9. Hacim göstergeleri ve formülleri

RVOL gün hacmi / önceki n günlük ortalama. Referanslar 5/10/20/50 seans. Gün içi oran, aynı 15 dakikalık dilime kadar kesintisiz birikimli hacim. Z, ampirik yüzdelik, OBV, CMF, MFI ve işlem tutarı vekili var.

## 10. Volatilite göstergeleri ve formülleri

TR, önceki kapanışı içeren gün aralığı. ATR14 ve TR / geçmiş ortalama TR. Günlük log getirilerin standart sapması × √252 yıllıklandırılır.

## 11. Piyasa rejimi sınıflandırması

Göreli hacim, TR oranı, destek/direnç, kapanışın mumdaki konumu, fiyat yönü ve momentum birlikte kural sırasıyla değerlendirilir.

## 12. Öncü sinyal algoritmaları

Satış baskısı azalması veya pozitif uyumsuzluk ve fiyat yükselişi öncü AL üretebilir. Simetrik tükenme ve uyumsuzluk koşulları SAT üretebilir. İki yönün aynı anda oluşması NÖTR kalır.

## 13. Hacim uyumsuzluğu algoritması

Son hareketin yönüne karşı OBV, birikim/dağıtım akışı ve tipik fiyat para akışı karşılaştırılır. Zayıflayan hacim de göstergeye katılır. İki ölçüt uyumsuzluk eşiğini geçer.

## 14. Satıcı kuruması ve alıcı tükenmesi algoritması

Dört koşulun her biri 25 puan. Hacim, mumda kapanış yeri, destek veya direnç testi, oynaklık ve değer sapması kullanılır.

## 15. Trend çizgisi ve açı hesaplama yöntemi

Sağdaki mumları tamamlanmış iki pivot uzatılır. Normalize açı atan(fiyat eğimi / ATR) × 180/π. Temas ve retest toleransı ATR üzerinden.

## 16. Teknik formasyon algoritmaları

Tepe ve dip pivotlarının eğimi, aralık daralması ve ATR kullanılır. Yön, teyit, seviye, hacim desteği, geçersizleşme ve geometrik hedef kaydedilir. Tür bazında başarı için olgun tarihçe henüz yok.

## 17. İstatistiksel adil değer hesaplama yöntemi

VWMA veya SMA merkez ve ağırlıklı standart sapma. Fiyatın merkeze z uzaklığı, beş değer bölgesi. Finansal değerleme ekranı ayrı kaynaklarla çalışır.

## 18. Referans AXIS görsellerindeki özelliklerin MemoBot karşılıkları

Hacim ve oynaklık sayaçları, EMA seti, pivot çizgileri, destek/direnç, 252 seans sınırları, risk bölgesi ve kesikli zaman oku. Aşağıdaki örnek grafik gerçek geçmiş fiyatları kullanır.

## 19. Orijinal formülü bilinmeyen göstergeler

Görsel örneklerdeki kapalı formüller için açık kaynaklı eşdeğer ölçüler ve eşikler tanımlandı. Sayısal birebir eşleşme sınanmadı.

## 20. Güncellenen hisse seçim algoritması

Canlı seçim mevcut kural motoruyla yürür. Gelişmiş tarama her katalog sembolü için veri durumu gösterir. Araştırma seçimleri geçmiş performans ve örneklem dışı doğrulama için ayrıdır.

## 21. Puanlama sistemi ve ağırlıklar

Araştırma puanı 50 tabanına trend ±20, hacim ±12, akış ±8 ve teyitli formasyon ±10 ekler. Eski canlı temel ve teknik ağırlıkları korunur. Alternatif 40/60, 50/50 ve 60/40 çevrimdışı matriste.

## 22. Hedef fiyat hesaplama yöntemi

Canlı plan mevcut karar seviyesinden gelir. Deneysel karşılaştırma direnç, teyitli formasyon hedefi ve giriş + 3 ATR seviyelerini sınar. En iyi deneysel aday, risk ve güven eşikleri ardından seans başı net beklentiye göre sıralanır.

## 23. Stop fiyatı hesaplama yöntemi

Canlı planın arşivlenmiş stopu kullanılır. S20 mesafesi 1,5 ATR. Hedef, stop ve açıklık, gerçek açılış boşluğuyla yeniden değerlendirilir.

## 24. Tahmini hedef süresi hesaplama yöntemi

1/2/3/5/7/10/15/20/30 seans için gerçekleşme dağılımı. Hedefe koşullu ortalama, medyan ve %10–90 aralığı. Üst sınır varsayılan 10 seans.

## 25. Değerlendirilen istatistiksel modeller

Ampirik baz dağılım, trend ve ATR eşleme, yarışan riskler, zaman sıralı doğrulama. Lojistik ve izotonik kalibrasyon, blok bootstrap, GARCH ve HMM ek sonuç gerektiriyor.

## 26. Seçilen modeller ve seçim gerekçeleri

Geçmiş ATR ölçeğinde bariyerler, az parametreyle açıklanabilir. Yakın örnekler yetmezse tüm uygun geçmiş kullanılır. Eksik sonuçlar boş.

## 27. Olasılık hesaplama yöntemleri

Her seanstaki hedef ve stop oranları, önceki açık olasılığıyla çarpılıp kümülatif eklenir. Hedef + stop + açık toplamı 1. Aynı günlük mumdaki çift temas sağdan sansürlenir. Giriş olasılığı hesaplanmıyor.

## 28. Model güvenilirliği

Kapsam puanı, örneğin asgari örneğin dört katına oranının en çok 60 puan eden ölçeklemesi. Tahmin aralıklarının gerçek kapsaması veya dış örneklem güveni için ileri veri gerekli.

## 29. Backtest metodolojisi

20 tarihsel ve 5 ileri seans. Testten önce kapanan en az 30 eğitim örneği. Eğitimde seçilen eşik testte sabit. Mevcut aday geçmişiyle A–H kıyas hücreleri ve beş parametre taraması üretilebilir. Gecikme, tarihsel S19 genişliği ve grup kotası için ek anlık veri gerekir.

## 30. Eski ve yeni sistemin karşılaştırmalı sonuçları

2 Aralık beş açık model sonucu. Tetikten ortalama +%0,4899, model girişinden −%0,0134, fark %0,5027. R/R 2,0000 yerine model girişinde ortalama 1,7447. Canlı yeni model için yeterli kapanış birikmedi.

## 31. Hisse takip mekanizması

Yayından sonraki ilk tam 15 dakikalık mum, giriş geçerliliği, hedef/stop, belirsiz sıra ve vade. Eksik seans veya mumda ilerleme durur. Giriş modeli ve maliyetler tahmin anında kaydedilir.

## 32. Arşiv sistemi

İlk plan, teknik girdiler, ayarlar ve ilk grafik sabit. Olaylar ve son grafik ayrı. Sonuçlanan kayıt arşive düşer ve sonraki kapanışlar varsayılan beş seans izlenir.

## 33. Geçmiş sonuçlardan öğrenme mekanizması

Sembol ve strateji kırılımı, Brier, log loss ve kalibrasyon özetlenir. Önceki sonuçlar deney G ve H’de ağırlık sınırıyla kullanılır. Canlı seçimde otomatik parametre terfisi yapılmadı.

## 34. Model güncelleme ve sürümleme sistemi

first-passage-1 model etiketi ve her kayıtta ayar kopyası. Ayar değişikliği gelecek planlara uygulanır. S19 açılış öncesi arşivinde gözlem zamanı denetlenir.

## 35. Telegram bildirim örnekleri

GARAN · Yeni seçim. Giriş, hedef, stop, R/R, vade, olasılıklar, örnek büyüklüğü ve gerekçeler. Sonuç mesajına çıkış nedeni ve net yüzde eklenir. Örnek metin biçim tarifidir.

## 36. Örnek hisse grafikleri

3 Aralık GARAN ilk planı geçmişten oluşturulmuştur. Borsapy’de bulunan kapanmış fiyat örneği ve geçmiş karar seviyeleri. [Örnek PNG](./Ornek-GARAN-tahmin.png).

## 37. Yeni arayüz ekran görüntüleri

Masaüstü ve 390 CSS piksel tarama görüntüsü sohbetin tarayıcı kontrolünde gösterildi. Ayrı ekran görüntüsü dosyası kaydedilmedi. Grafik PNG dosyası ayrıca sunuluyor.

## 38. Gerçekleştirilen testler ve sonuçları

131 Node geçti, 6 PostgreSQL entegrasyonu atlandı. 15 Python geçti. Tarayıcıda dört menü, filtre/sıralama, grafik yüklenmesi ve 390 piksel görünüm denetlendi. Son küçük düzenlemelerde geniş test paketi kullanıcı talebiyle çalıştırılmadı.

## 39. CPU, RAM, disk ve çalışma süresi karşılaştırması

Tek gözlem. Önce 100,5 MB çalışan set ve 1,42 MB tarama SQLite dosyası. İlk yeni ölçüm 105,9 MB çalışan set, dolumda 2,34 MB SQLite, araştırma uç noktası 142 ms. Çalışma süreleri farklı olduğundan toplam CPU sayaçları kıyaslanamaz.

## 40. Bilinen eksiklikler

Sembol ve seans bazında resmî fiyat limitleri BIST Marj Bilgileri dosyasından alınır. Uzaklık yalnızca aynı güne ait fiyat bulunduğunda gösterilir. Ardışık temas beş önceki işlem gününe kadar incelenir. Derinlik, gerçekleşebilirlik ve giriş olasılığı ölçülmüyor. İnce arşiv ve örtüşen örnekler güven sınırını düşürüyor.

## 41. Tamamlanamayan işlemler ve nedenleri

Yeni modelin gerçek seans başarısı, S20–S19 sonuç kıyası, giriş gecikmesi senaryoları, ileri dönem kalibrasyonu ve formasyon başına performans için yeterli veri henüz yok. Yeni kapanış ekinin gerçek gönderimi bir sonraki sonuç bekliyor.

## 42. Kullanıcının yapması gereken işlemler

Mevcut Baslat.cmd ve bağlantılar çalışıyor. İsteğe bağlı gerçek Telegram deneme düğmeleri Ayarlar’da. Botun piyasa seansında açık kalması ileri örnek birikmesini sağlar.

## 43. Gelecekte yapılabilecek geliştirmeler

Olay anındaki resmî limit, bölünme/temettü dönüşümleri ve daha sık kotasyon arşivi. Elde edilen verilerle kalibrasyon, grup kotası, zamanlama ve S20 için daha güçlü kıyas.

## 44. Genel sonuç ve teknik değerlendirme

Yeni takip ve raporlama devrede. Tahmin başarısı, kapanmış ileriye dönük kayıtlar geldikçe hesaplanır. Açık geliştirmeler ile gözleme bağlı kabul başlıkları kontrol listesinde işaretlendi.

## Kaynaklar

- [KAP, AHGAZ 30 Eylül 2026 dipnotları](https://www.kap.org.tr/tr/api/file/download/4028328da17e515d01a1b08ede292c9a#page=9)
- [KAP, ENERY 30 Eylül 2026 dipnotları](https://kap.org.tr/en/api/file/download/4028328da17e515f01a1b08971db55c6#page=56)
- [Moskowitz ve Grinblatt, 1999](https://onlinelibrary.wiley.com/doi/pdf/10.1111/0022-1082.00146)
