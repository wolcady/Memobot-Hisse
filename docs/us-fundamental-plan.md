# MemoBot Hisse V1 ABD temel analiz planı

ABD temel analizinde iki aşama kullanılır. OpenBB ve SEC EDGAR, NYSE ve Nasdaq şirketlerinin toplu temel taramasını besler. TradingAgents, temel filtreden geçen ve teknik taramada öne çıkan kısa liste için kaynaklı şirket araştırması üretir. Temel puan ve filtre kararı MemoBot tarafından hesaplanır.

## Toplu temel tarama

1. **Evreni belirle.** NYSE ve Nasdaq birlikte veya ayrı seçilebilir. Yeni borsalar daha sonra eklenebilir.
2. **Şirket finansallarını al.** İlk adaptör adayı OpenBB V5'in SEC modülüdür. Gelir tablosu, bilanço ve nakit akışı için açık SEC EDGAR verileri kullanılır. Temel filtre ücretli veri aboneliği veya dil modeli çağrısı gerektirmeden çalışacak şekilde tasarlanır. İlk yükleme süresine göre SEC toplu arşivi de değerlendirilecek. [OpenBB SEC finansal tabloları](https://docs.openbb.co/odp/python/reference/sec/financial_statements) · [SEC EDGAR API ve toplu arşiv](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
3. **Veriyi ve puanı yerelde sakla.** İlk taramadan sonra yeni veya düzeltilmiş finansal bildirim geldiğinde ilgili şirketi yeniden puanla. Her değerlendirmede kaynak bağlantısı, rapor dönemi, yayımlanma zamanı, puan sürümü ve gerekçe saklanır. Geçmiş testte yalnızca karar anında yayımlanmış rapor sürümü kullanılır.
4. **Teknik takip evrenini oluştur.** Sürekli teknik taramaya temel filtreden geçen hisseler girer. Bir hisse listeden düşerse yeni alıma adaylığı kapanır. Açık PAPER pozisyonu ve bekleyen emirler işlem takibinde kalır.

## Kısa listedeki şirketlerin araştırılması

TradingAgents, kısa listedeki hisseler için finansal değişimleri, değerlemeyi, haberleri ve riskleri kaynaklarıyla birlikte özetler. Rapor, MemoBot'taki hisse incelemesini ve Telegram kartındaki kısa yorumu besleyebilir. Çekirdek akış, TradingAgents raporu olmadan da hesaplanan metriklerden kısa yorum üretebilir. TradingAgents'in model ve veri erişimi seçime göre maliyet doğurabilir. [TradingAgents](https://github.com/TauricResearch/TradingAgents#usage)

## Uygulamadan önce netleşecek kararlar

- Büyüme, kârlılık, nakit akışı ve borçluluk ölçümlerinden hangilerinin eleme şartı, hangilerinin puan katkısı olacağı.
- Sektörlere göre metrikler ve eşikler ile eksik veya eski finansal verinin filtrede nasıl ele alınacağı.
- Küçük bir hisse grubunda OpenBB ve SEC değerlerinin, rapor zamanlarının ve sonradan düzeltilen verilerin karşılaştırılması. Ardından ilk geniş taramanın ve günlük güncellemenin süre ve kaynak kullanımının ölçülmesi.
- TradingAgents sürümü, araştırma yapılacak azami aday sayısı, çalışma sıklığı ve maliyet sınırı.

## 5 Aralık 2026 uygulama kaydı

- Toplu ve artımlı filtre, doğrudan SEC EDGAR finansalları ve kayıtlı sektör kurallarıyla çalışır.
- OpenBB SEC 2.0.0, hisse finansalları ekranından elle açılan karşılaştırma için kullanılır. Aynı dönem ve USD bulunan ilk yıllık tablo altı ölçümde EDGAR ile yan yana gösterilir. Veri sürümü, karşılaştırma zamanı ve temel alınan EDGAR gözlemi saklanır. Bildirim sürümü eşliği ve geniş evren yükü ana kabul kontrolünde ölçülecek. [OpenBB SEC](https://pypi.org/project/openbb-sec/2.0.0/)
- TradingAgents 0.7.1'in temel analiz ajanı, günlük teknik taramada AL veya SAT tetikleyen ve hâlâ temel filtreden geçen hisselerde istek üzerine kullanılabilir. Yalnızca kayıtlı SEC verisiyle Türkçe yorum oluşturur. OpenAI anahtarı ve model kimliği Ayarlar → Bağlantılar bölümünde, araştırma ABD Piyasası → hisse finansalları altında yer alır. Aynı taramadaki tamamlanmış rapor yeniden kullanılır. New York gününde toplam üç deneme yapılabilir. [TradingAgents 0.7.1](https://github.com/TauricResearch/TradingAgents/releases/tag/v0.7.1)
- Araştırma süreci Borsapy'den ayrı `runtime/us-research-venv` ortamını kullanır. Tarama, puanlama ve emir döngüsü araştırma çağrısına bağlı değildir.
