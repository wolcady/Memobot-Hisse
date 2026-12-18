# MemoBot Hisse v1

**Otomatik BIST 100 Taraması** program açıldığında başlar. Borsapy fiyatlarıyla ve İş Yatırım mali tablolarıyla temel ve teknik puanları, aday değişikliklerini, izleme seviyelerini ve seans raporlarını hazırlar. [Tarama ölçütleri ve saatler](docs/bist-monitor.md)

**Temel Stratejiler** son mali dönemin on göstergeyle nasıl puanlandığını gösterir. **Teknik Stratejiler** gerçek BIST kapanışlarıyla günlük ve haftalık stratejileri değerlendirir. [Teknik stratejiler](docs/bist-technical-strategy.md)

**Piyasa Fiyatları** ekranında borsapy ile kapanmış fiyat mumları ve İş Yatırım’dan dönemsel mali tablolar görüntülenir. Bürküt bağlantısı toplu gün sonu verisi ve haftalık mumlar için kullanılabilir.

## Windows x64

Taşınabilir pakette `Baslat.cmd` otomatik tarama ekranını varsayılan tarayıcıda açar. Aynı sunucu zaten çalışıyorsa onu kullanır. Bağlantı ayarları paketin `WINDOWS-KURULUM.txt` dosyasında açıklanır. [Günlük bültenler](docs/bist-bulletins.md) · [Fiyat ekranı ve kaynak kapsamı](docs/bist-data-agent.md#piyasa-fiyatları-ekranı)

## Geliştirme

Node.js 22.18 ve üzeriyle çalıştırın.

V6, Python 3.12 ile resmî 0.11.0 wheel'inden SHA-256 doğrulamalı yerel `0.11.0+memobot.1` OHLCV paketini hazırlar. Teknik haricî tarama modülü ve bağımlılığı yoktur; yerel MemoBot taramaları korunur. `scripts/v6-bda-build-borsapy.py --wheelhouse runtime/bda-wheelhouse` ile wheel üretin ve ayrı sanal ortamda wheel dosyasıyla `-r requirements-borsapy.txt` birlikte kurun. Bekçi V6 bootstrap aynı hazırlığı kullanır. Gerçek kurulum ve aktivasyon ayrı kabul gerektirir. Kurulu ortamın yorumlayıcısını `BORSAPY_PYTHON` ile seçebilirsiniz. Ayrıntı: [BDA-001 yerel OHLCV build](docs/v6/BDA-001-BORSAPY-PRICE-BUILD.md).

```sh
npm ci
npm run dev
npm test
```

`npm run build` TypeScript denetimini ve statik üretim derlemesini çalıştırır. `npm start` üretim derlemesini ve durum API’sini birlikte sunar.

## BIST Veri Ajanı

Sağlayıcı araştırması, güvenli yapılandırma, PostgreSQL ve yetkili adaptör sözleşmesi ayrı kılavuzdadır. Sağlayıcı tanımlanmadan önce ajan `SOURCE_NOT_CONFIGURED` durumundadır. [BIST Veri Ajanı kılavuzu](docs/bist-data-agent.md)

## Entegrasyon noktaları

- [shared/bist.ts](shared/bist.ts), BIST mum verisinin ve durum API’sinin ortak sözleşmesidir.
- [monitor.ts](shared/monitor.ts), otomatik taramanın aday, kapsam ve rapor verilerini tanımlar.
- [workspace.tsx](src/workspace.tsx), tarama durumunu ve kişisel izleme listesini arayüz bileşenlerine aktarır. [watchlists.ts](src/data/watchlists.ts), kişisel izleme listelerini tarayıcıya kaydeder.

## BIST Haber ve KAP Ajanı

Yetkili akış, salt okunur durum API’si, PostgreSQL ve kaynak izinleri [Haber ve KAP Ajanı kılavuzunda](docs/bist-news-agent.md) açıklanır. Kaynak tanımlanana kadar kart `SOURCE_NOT_CONFIGURED` gösterir.

## BIST Teknik Strateji Ajanı

**Teknik Stratejiler** ekranı, Veri Ajanı kapsamındaki bir sembolü kapanmış mumlarla değerlendirir ve kararı PostgreSQL'e kaydeder. [Strateji kataloğu ve veri sözleşmesi](docs/bist-technical-strategy.md)

## BIST Temel Analiz Ajanı

Hisse detayındaki **Temel Analiz** bölümü KAP raporlarını sektör profiline göre puanlar ve sonuçları PostgreSQL'de arşivler. Birleşik karar için Teknik Ajanın kayıtlı `technical_score` alanı gerekir. [Yerel KAP raporu aktarımı, gösterge formülleri ve model](docs/bist-fundamental-agent.md)

## BIST Orkestratör / Karar Ajanı

Hisse detayındaki **Karar Ajanı**, günlük ve haftalık değerlendirmelerde Veri, Teknik Strateji, Temel Analiz ve Haber/KAP kayıtlarını birleştirir. Karar ve dayanakları PostgreSQL'de arşivlenir. [Girdi sözleşmesi, eşikler ve karar geçmişi](docs/bist-decision-agent.md)

## Backtest / Tarihsel Doğrulama

**Tarihsel Doğrulama** ekranı, özgün ajan kararlarını doğrulanmış sonraki seans fiyatlarıyla ölçer ve raporları arşivler. [Kapsam, yerel fiyat dosyası ve ölçüm kuralları](docs/bist-backtest.md)
