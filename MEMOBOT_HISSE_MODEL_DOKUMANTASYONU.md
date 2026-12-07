# MemoBot Hisse model dokümantasyonu

## Veri ve kesim zamanı

Günlük OHLCV Borsapy. İlk dolumda en çok 260 kapanmış mum, sonrasında beş mumluk tamamlama. Bir sembol yeni listelendiyse gerçek geçmiş kadar veri saklanır. Seans içi takip, 15 dakikalık arşivin sürekli işlem mumlarını kullanır. UTC zamanları saklanır, seans sınırları İstanbul takvimindendir. Yeni tahminde alınma zamanı yayın anını aşan günlük kayıtlar kullanılmaz. Geriye dönük oluşturulan tahminlerin görünüm ve geçmiş analizi ayrı tutulur. 10:00 öncesi taramada aynı günün tamamlanmamış günlük mumu bulunmaz.

## Teknik göstergeler

- RVOL(n) = son günlük hacim / önceki n seans ortalaması. 5, 10, 20 ve 50 raporlanır. Varsayılan sınıflar 0,5, 0,8, 1,2, 2 ve 3 sınırlarına göre.
- Seans içi RVOL = bugünkü tamamlanmış dilime kadar birikimli hacim / aynı dilime kadar geçmiş seansların birikimli ortalaması. Açılış mumu veya arada mum eksikse boş.
- Hacim Z = (hacim − referans ortalama) / referans popülasyon sapması. Yüzdelik, referans hacimlerin son hacimden küçük veya eşit oranı. Mum hacmi × kapanış gün içi işlem tutarı için yaklaşıktır.
- TR = max(yüksek−düşük, |yüksek−önceki kapanış|, |düşük−önceki kapanış|). ATR14, Wilder ortalaması. Göreli oynaklık TR / önceki dönemin TR ortalaması. Yıllık oynaklık günlük log getirinin standart sapması × √252.
- OBV değişimi = kapanış farkı işareti × hacim toplamı. CMF, fiyatın gün aralığındaki kapanış konumuna dayalı hacim akışının toplam hacme oranı. MFI, tipik fiyat para akışının yükseliş tarafındaki payı ×100.
- Hacim uyumsuzluğu, fiyat yönüne zıt birden çok akış ve hacim ölçütünün görüş birliği. Satıcı baskısının azalması ve alıcı tükenmesi dört ikili koşulun toplamı. Geçmiş formasyon başarı oranı örnek gelene kadar boş.
- Teyitli pivotun iki yanında da varsayılan iki mum. Normalize çizgi eğimi ATR14’e bölünüp arktanjantla dereceye çevrilir. Formasyon teyidi bir sınırın kırılmasıdır. Fiyat projeksiyonu mesafesi kanal genişliğine dayanır.
- Merkez VWMA veya SMA. Z = (son fiyat − merkez) / ağırlıklı popülasyon sapması. Varsayılan bant 2σ. Sapma sıfırsa z boş.
- Araştırma puanı geçmiş performanstan bağımsız teknik değerlendirme. Bileşenler ekranda görülebilir. Resmî tavan, taban ve baz fiyat BIST Marj Bilgileri sabah dosyasından alınır. Temas, aynı seansa ait gözlenen yüksek veya düşük fiyatın ilgili limite eşit olmasıdır. Yakınlık eşiği %1. Emir defteri ve gerçekleşebilirlik ayrıca doğrulanmadı.

## Tahmin ve maliyet

Yöntem sürümü first-passage-1. Her eski kapanışta trend ve ATR hesaplanır. İşlem referansı bir sonraki açılış. Giriş–hedef ve giriş–stop mesafeleri tarihsel/bugünkü ATR oranıyla ölçeklenir. Eksik seans ve iki bariyerli mum sansür oluşturur. Açılış bariyeri aşılmışsa açılış fiyatı kullanılır.

Her adımda hedef kümülatif olasılığına açık_önceki × hedef_olay / riskte_adet eklenir. Stop da aynı şekilde hesaplanır. Açık olasılığı 1 − hedef − stop. Net beklenen getiri gözlenebilir sonuçların brüt ortalamasından iki yön komisyon ve kayma çıkarılarak elde edilir. Sansürlü getiri ortalaması seçilim yanlılığı taşıyabilir. Hedef zamanı, hedefe ulaşan kümülatif olasılık dağılımının medyanı ve %10–90 yüzdelikleri. Örnek azsa aralık boş. Örtüşen tarihsel pencereler bağımsız kabul edilmez.

Varsayılan maliyet bir yönde 10 baz puan komisyon, 0 baz puan kayma. Olasılıklar giriş gerçekleşmişse tarihsel açılış modeli altında koşullu. Tetik fiyatı ve sonraki tam mum açılışı arasındaki gerçek giriş olasılığı kalibre edilmedi. Şirket eylemi düzeltmeleri sağlayıcı serisine bağımlı. İleriye dönük karşılaştırmadan önce bu varsayımlar sabitlenir.

## Takip ve doğrulama

Açılış veya tetik fiyatı seçili moda göre. Sinyalin oluştuğu kısmi mum dışarıda. Aynı mumda olay sırası belirlenemiyorsa sonuç belirsiz. Sıfır hacim ve veri boşluğunda ilerleme bekler. Vade için resmî kapanış gerekli. Sonuçtan sonraki kapanışlar ek gözlem penceresinde izlenir. Model net getirisi ve gerçek portföy PnL ayrı hesaplanır.

Brier = ortalama (p − sonuç)². Log loss = −ortalama log(gerçekleşen sınıfın olasılığı). Süre hatası hedef başarısı elde edilenlerde hesaplanır. Kapanan sonuçlar hedef, stop ve vade. Öncesinden kapanan en az 30 eğitim örneği ve 20/5 seans ayrımıyla ilerleyen zaman dilimleri. Test diliminin sonucu eşik seçimine girmez. S20 ve geçmiş sonuç ağırlığı araştırma çıktısı olarak kalır.
