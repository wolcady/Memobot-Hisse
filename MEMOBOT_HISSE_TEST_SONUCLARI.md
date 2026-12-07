# MemoBot Hisse test sonuçları

Son kapsamlı çalıştırma 3 Aralık 2026. **131 Node ve 15 Python testi geçti, 6 PostgreSQL testi atlandı.** Son kod turunda kullanıcı isteğiyle kapsamlı testler tekrarlanmadı. Aşağıdaki PASS satırının doğrulama kapsamı üçüncü sütundadır. Canlı seans ve simülasyon kanıtı aynı kapsamda değildir.

## Telegram

| Kabul maddesi | Durum | Kanıt ve kapsam |
|---|---|---|
| Açılış sonrası görevler çalışıyor | PASS | 3 Aralık arşivinde OPEN_SESSION ve 32 SCAN. Önceki canlı akış. |
| Telegram bağlantısı kontrol ediliyor | PASS | Canlı getChat kayıtlı sohbete ulaştı. |
| Hisse seçim bildirimi gönderilebiliyor | NOT TESTED | Yeni tür için canlı gönderim denenmedi. |
| Grafik gönderilebiliyor | NOT TESTED | PNG üretildi ve ekranda açıldı. Telegram fotoğraf teslimi ölçülmedi. |
| Teknik özet paneli gönderilebiliyor | NOT TESTED | Panel grafik içinde. Canlı Telegram gönderimi ölçülmedi. |
| Toplu tarama bildirimi oluşturulabiliyor | PASS | Tarama raporu ve kuyruk birim testi. |
| Başarısız bildirimler tekrar deneniyor | PASS | Zamanı gelen yeniden deneme, SQLite kapatıp açma ile sınandı. |
| Mükerrer bildirim oluşmuyor | PASS | Tekil kuyruk talebi, teslim ve tekrar kuyruk birim testi. |

## Göstergeler

| Kabul maddesi | Durum | Kanıt ve kapsam |
|---|---|---|
| Göreceli hacim doğru hesaplanıyor | NOT TESTED | Göstergenin sayısal günlük referansı ayrı test edilmedi. |
| Göreceli volatilite doğru hesaplanıyor | NOT TESTED | ATR çıktısı kontrol edildi. TR oranı bağımsız karşılaştırılmadı. |
| Seans içi hacim doğru zamanla karşılaştırılıyor | PASS | Aynı dilimde 2× ve hacim eksikliği birim testi. |
| Piyasa rejimi belirleniyor | PASS | Güncel gösterge ekranında rejim ve açıklama üretildi. |
| Hacim uyumsuzluğu tespit ediliyor | NOT TESTED | Tarihsel doğruluk örneklemi yok. |
| Öncü AL/SAT sinyalleri hesaplanıyor | PASS | AL ve nötr sonuçlar canlı arayüzde gözlendi. SAT örneği ayrı sınanmadı. |
| Satıcı kuruması analiz ediliyor | NOT TESTED | Sayısal koşullar bağımsız yöntemle karşılaştırılmadı. |
| Alıcı tükenmesi analiz ediliyor | NOT TESTED | Sayısal koşullar bağımsız yöntemle karşılaştırılmadı. |
| Trend çizgileri oluşturuluyor | NOT TESTED | Grafik açıldı. Pivot çizgilerinin her türü ayrı sınanmadı. |
| Normalize trend açısı hesaplanıyor | NOT TESTED | Formül uygulandı. Bağımsız sayısal test yok. |
| Tavan ve taban bilgileri gösteriliyor | PASS | 3 Aralık BIST Marj Bilgileri dosyasından 631 fiyat limiti okundu. GARAN 128,70–157,30 ve THYAO 285,75–348,75. Dosya botun yerel arşivine yazıldı. |
| İstatistiksel adil değer hesaplanıyor | NOT TESTED | VWMA/SMA ve z değerlerinin bağımsız testi yok. |
| Formasyonlar tespit ediliyor | NOT TESTED | Sembol bazlı tür ve eşik hassasiyeti ölçülmedi. |
| Göstergeler tüm hisse evreninde çalışıyor | NOT TESTED | 575 katalog sembolü gözlendi. İlk dolumun tamamı beklenmedi. |
| Göstergelerin puanlamaya katkısı izlenebiliyor | PASS | Gösterge ve puan bileşenleri hisse ayrıntısında. |

## Grafik

| Kabul maddesi | Durum | Kanıt ve kapsam |
|---|---|---|
| Mum grafiği oluşturuluyor | PASS | Örnek GARAN PNG ve tarayıcıda 1200 piksel görsel. |
| Hacim gösteriliyor | PASS | GARAN örneğindeki alt hacim bölümü. |
| 52 haftalık zirve ve dip gösteriliyor | NOT TESTED | 252 mum varsa çiziliyor, ayrı doğrulanmadı. |
| Hareketli ortalamalar gösteriliyor | NOT TESTED | Görselde ayrı sayısal doğrulama yapılmadı. |
| Giriş, hedef ve stop doğru işaretleniyor | PASS | İlk plan girdileri PNG oluşturucusuna iletiliyor. |
| Stratejiye özel oluşumlar çiziliyor | NOT TESTED | Teyitli formasyon çizimi var, her stratejiye özgü çizim yok. |
| Zaman oku ve tahmini tarih gösteriliyor | PASS | İlk plan grafiğinde senaryo oku ve vade. |
| Grafik mobil cihazda okunabiliyor | NOT TESTED | Mobil tarama açıldı, grafik ayrıntısı telefonda denenmedi. |

## Tahmin modeli

| Kabul maddesi | Durum | Kanıt ve kapsam |
|---|---|---|
| Hedef fiyat hesaplanıyor | PASS | İlk plan ve alternatif hedef model kayıtları. |
| Stop fiyatı hesaplanıyor | PASS | Plan stopu, ATR mesafesi ve boşluk kuralı. |
| Tahmini süre hesaplanıyor | PASS | Yeterli olay oluşan yapay örnekte koşullu dağılım. |
| Takip süresi belirleniyor | PASS | İlk plan kaydında vade. |
| Olasılıkların toplamı %100 | PASS | Yapay örnekte sayısal toplam. |
| Tahmin güvenilirliği hesaplanıyor | PASS | Örnek kapsamı skoru. Olasılık kalibrasyonu açık. |
| Eksik veri durumunda sahte sonuç üretilmiyor | PASS | Yetersiz örnek, hacim ve eksik mum senaryoları. |
| Model geçmiş veriler üzerinde doğrulanıyor | BLOCKED | Yeterli ileriye dönük kapanmış örnek yok. |
| Gelecek veri sızıntısı bulunmuyor | NOT TESTED | Kesim zamanı birim testi geçti. Bütün deneyler için uçtan uca doğrulama yok. |

## Takip ve arşiv

| Kabul maddesi | Durum | Kanıt ve kapsam |
|---|---|---|
| Seçilen hisse otomatik takibe alınıyor | PASS | Yerel yeniden başlatma senaryosu ve iki geriye dönük gerçek kayıt. |
| Giriş bekleme durumu doğru çalışıyor | PASS | Yapay saatle WAITING ve ACTIVE. |
| Giriş öncesi hedef veya stop yanlış işlenmiyor | PASS | Yayından önceki mum işlem dışı kaldı. |
| Hedef bildirimi çalışıyor | PASS | Hedef olayı bir kez kaydedildi. Canlı Telegram gönderimi ayrıca ölçülmedi. |
| Stop bildirimi çalışıyor | NOT TESTED | Sanal boşluk stopu sınandı. Canlı Telegram teslimi ölçülmedi. |
| Süre dolumu çalışıyor | NOT TESTED | Resmî kapanışa bağlandı, ayrı kabul testi yapılmadı. |
| Aynı mumda hedef ve stop senaryosu yönetiliyor | PASS | Belirsiz sonuç ve boş net getiri. |
| Fiyat boşlukları yönetiliyor | PASS | Stop altı ilk açılış fiyatından sanal çıkış. |
| Eksik veri yönetiliyor | PASS | Eksik mumda durdu ve sıra gelince devam etti. |
| Uygulama yeniden başlatıldığında takip devam ediyor | PASS | SQLite yeniden açıldı, hedef sonucu ve özgün belge kaldı. |
| Kapalı kalınan saatlerdeki olaylar kontrol ediliyor | PASS | Yapay yeniden başlatma sonrası arşivdeki iki mumu okudu. |
| İlk tahmin kayıtları korunuyor | PASS | Ayar değişimi ve yeniden açmada aynı ilk grafik ve komisyon. |
| Sonuçlanan hisseler arşivleniyor | PASS | Terminal sonuç kalıcı, ilk ve son grafik ayrı. |
| Geçmiş kayıtlar sonraki seçimlerde kullanılıyor | BLOCKED | Araştırma G/H değişkeni var. Canlı kullanım için bağımsız kanıt bekleniyor. |
| Performans istatistikleri doğru hesaplanıyor | PASS | Açık pozisyon ve eksik olasılık kalibrasyon paydasına girmiyor. |

## Arayüz

| Kabul maddesi | Durum | Kanıt ve kapsam |
|---|---|---|
| Mevcut tasarım korunuyor | PASS | Ortak kabuk ve koyu tema üzerinde yeni tarama. |
| Yeni sekmeler çalışıyor | PASS | Dört yeni başlık DOM’da açıldı. |
| Kartlar düzgün görüntüleniyor | PASS | Takip kartları, fiyat ve grafik açıldı. |
| Mobil görünüm çalışıyor | PASS | 390 CSS pikselde belge yatay taşmadı. Fiziksel telefon denenmedi. |
| Filtreler ve sıralama çalışıyor | PASS | A1CAP filtresi ve hisse kodu azalan sıra. |
| Ayarlar kalıcı olarak kaydediliyor | PASS | Yapay SQLite ayar testi. Son arayüz formu ayrı kaydetme testi görmedi. |
| Mevcut özelliklerde regresyon oluşmuyor | NOT TESTED | Son küçük düzenlemeler sonrası kapsamlı test tekrarlanmadı. |

## Canlı gözlem kalan başlıklar

Yeni kapanış e-postası, ilk yeni sinyal ve Telegram fotoğraf teslimi, S19/S20 karşılaştırması ve tüm evrenin dolumu bu turda bitmiş kabul edilmedi. 2 ve 3 Aralık’ın daha önce gönderilmiş kapanış eklerinin teslim durumu SENT.
