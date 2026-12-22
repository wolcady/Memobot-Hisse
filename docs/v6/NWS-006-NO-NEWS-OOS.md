# V6-NWS-006 — Haber overlay ve no-news kontrolü

## Amaç ve karşılaştırma

Haberin katkısı, aynı point-in-time temel aday kümesinde iki kolu karşılaştırarak ölçülür: kontrol kolu haber veto overlay'ini yok sayar ve her temel adayı işler; haber kolu yalnız karar anında erişilebilir haberle veto edilen adayları çıkarır. Böylece temel strateji sinyali iki kolda sabit kalır.

`server/news/no-news-oos.ts` bu eşleştirilmiş, kilitli OOS karşılaştırmasının deterministik ölçüm sözleşmesidir. Girdide her aday için karar zamanı, sonuç zamanı, tam haber kapsamı teyidi, no-news/pass/veto durumu ve önceden tanımlanmış maliyetler sonrası forward net getiri bulunmalıdır. Eğitim/validasyon satırı, eksik haber kapsamı, duplicate aday, karar anından sonra görülen haber, karar öncesi gerçekleşen sonuç ve hatalı getiri reddedilir.

## Raporlanan ölçüler

- **False veto:** Haber tarafından veto edilmiş, fakat no-news kontrolünde maliyet sonrası pozitif getiri sağlamış temel aday.
- **Kaçırılan fırsat oranı:** False veto sayısı / no-news kolundaki pozitif getiri fırsatlarının sayısı.
- **Veto isabeti:** Veto edilen ve kontrol kolunda negatif getiri üretmiş adaylar / tüm vetolar. Bu yalnız betimleyici kayıp-kaçınma ölçüsüdür.
- **Artımlı net getiri:** Haber overlay kolu net getirileri toplamı eksi aynı aday kümesindeki no-news kontrol toplamı.

Ölçüler tanımlayıcıdır; güven aralığı, nedensellik veya istatistiksel anlamlılık iddiası üretmez. Gerçek araştırmada zaman sıralı kilitli OOS bölümü, point-in-time KAP/SEC erişilebilirlik saatleri, tam feed kapsaması, aynı temel adaylar, önceden sabitlenmiş maliyetler ve bağımsız sonuç fiyatları gerekir. Veri yokluğu "haber yok" olarak etiketlenemez.

## Faz sınırı ve ileri retest

2026-12-23 owner direction: the bot is currently offline, so the empirical historical run is assigned to V6-LRN-004 under the existing V6-XPH-0008. NWS-006 closes at the verified evaluator contract and synthetic tests; the empirical replay is not waived and no real news effect is claimed. At LRN-004, use the same baseline candidate snapshot in both arms, a single-use locked OOS period, complete point-in-time source coverage, fixed after-cost outcomes, and this evaluator’s false-veto/missed-opportunity measures.

## Doğrulama ve mevcut kanıt sınırı

Üç deterministik sentetik test, eşleştirilmiş toplamları, false-veto/kaçırılan-fırsat hesaplarını, OOS/coverage/dupe/leakage reddini ve sıfır payda davranışını kontrol eder. Sentetik testler gerçek piyasa performansı değildir.

Bu çalışma ortamında gerçek tarihsel point-in-time haber, eksiksiz kaynak kapsaması ve eşleşen maliyet sonrası fiyat sonuçları içeren özel OOS veri paketi bulunmuyor. Dolayısıyla gerçek OOS etkisi, haber vetosunun ekonomik yararı ve NWS faz kabul kapısı **doğrulanmış değildir**. KAP/SEC kaynak kullanım izni hakkındaki kullanıcı kararı korunur; burada veri toplama veya ham içerik depolama yapılmadı. Görev, gerçek OOS sonuçları sağlanana kadar teknik olarak uygulanmış olsa da ampirik kabul için açık kalmalıdır.

## Kaynak etkisi

CPU-only, küçük eşzamanlı/yerel fonksiyon; GPU uygun değil. Yerel ve testte sentetik girdi kullanılır. Hedef PC ölçümü UNKNOWN; bot runtime'ına, provider'a, modele, portföye veya emir yoluna bağlanmaz. Maliyet sonrası getiri girdisinin nasıl hesaplandığı deney manifestinde sabitlenmeden sonuç karşılaştırılamaz.
