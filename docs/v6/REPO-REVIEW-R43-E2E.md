# V6-R43 (Playwright) — tam E2E çalışma zamanı kapsamı için sekiz başlık değerlendirmesi

26.12.2026. Salt okunur araştırma; hiçbir paket kurulmadı, hiçbir kod yazılmadı. Mevcut onay
(playwright-core@1.66.0, yalnız izole JS-only CI golden-image testi, UXF-006) bu değerlendirmeden
etkilenmez ve değişmedi. Bu doküman yalnız **yeni, ayrı bir kapsam** için: gerçek etkileşimli E2E
(tıklama, form, rota gezinme, erişilebilirlik ağacı okuma) — XPH-0030 (V5 rota/özellik paritesi),
XPH-0031 (WCAG 2.2 AA örnekleme), XPH-0034'ün (uzak salt-okunur geçişi) otomatik regresyon kanıtı
için.

## 1. Amaç/katkı

V6-REL-002'nin üç HIGH/blocking bulgusu (XPH-0030/0031/0034) gerçek tarayıcı kanıtı istiyor. Bu
oturumda manuel olarak yapılan tek seferlik tarayıcı kontrolü (32 rota smoke testi, erişilebilir
isim/rol örneklemesi) tekrarlanabilir/otomatik regresyon değildir — her kod değişikliğinde yeniden
elle yapılması gerekir. Amaç: bu kontrolleri CI'da otomatik, tekrarlanabilir hale getirmek.

## 2. Mevcut çözüm ve alternatif karşılaştırması

- **Mevcut**: elle built-in browser/cloud browser kontrolü (bu oturumda yapıldı, tekrarlanamaz);
  playwright-core@1.66.0 izole JS-only CI prototipi (yalnız statik görsel karşılaştırma/golden-image,
  etkileşim yok, UXF-006 kapsamı).
- **ALT-UXF-01 (native CDP, paketsiz)**: retained (V6-R43 kaydı). Devon Protocol'u doğrudan
  node:inspector/ws ile konuşarak gezinme+tıklama+DOM okuma yazılabilir, ancak bu, Playwright'ın
  zaten çözdüğü (bekleme/retry semantiği, çapraz tarayıcı, erişilebilirlik ağacı serileştirme, trace
  /video) sorunları sıfırdan yeniden yazmak demektir — kapsam ve bakım yükü büyük.
- **Selenium**: ALT-UXF-02 olarak zaten REJECTED (ayrı driver süreci, daha yavaş, daha zayıf
  erişilebilirlik API'si).
- **Puppeteer**: değerlendirilmedi (yalnız Chromium; WCAG/cross-browser kapsamı Playwright'tan dar).
- **Sonuç**: Playwright (veya @playwright/test) halen en az ek bakım yüküyle en çok kapsamı veren
  aday; CDP'yi sıfırdan yazmak gerekçesiz risk artışı olur.

## 3. Sürüm/pin ve lisans

Mevcut onaylı pin `playwright-core@1.66.0` (Apache-2.0). npm registry güncel sürüm: **1.66.1**
(playwright ve playwright-core aynı sürümde senkron yayınlanıyor), Apache-2.0, değişmedi. Öneri:
pin'i 1.66.1'e güncelle (patch sürüm, aynı majör/minör).

## 4. Doğrudan/transitif güvenlik ve bakım

- CVE-2025-59288 (HIGH, CWE-347, tarayıcı indirme betiklerinde sertifika doğrulama eksikliği):
  `playwright`/`playwright-core` **<1.55.1** sürümlerini etkiliyor, **1.55.1'de düzeltildi**. Hedef
  sürüm (1.66.1) zaten düzeltilmiş — bu CVE uygulanabilir değil.
- CVE-2025-9611 (DNS rebinding): ayrı pakette (`@playwright/mcp`, MCP sunucusu) — bu projede o paket
  kullanılmayacak, ilgisiz.
- Snyk: `playwright` paketi için "no known security issues", bakım "Healthy", topluluk "Active",
  sağlık skoru 92/100. Microsoft tarafından aktif bakımlı, 170M/hafta indirme.
- Bu oturumda osv.dev'e doğrudan API sorgusu ağ izin listesi tarafından reddedildi (yalnız npm/pip
  registry ve GitHub izinli); yukarıdaki kanıt web aramasıyla toplandı, CI'daki mevcut OSV batch
  script'i (`scripts/v6-uxf-r43-preflight.mjs` emsali) kurulum onaylanırsa 1.66.1 için tekrar
  çalıştırılabilir.

## 5. Matematiksel/teknik doğruluk

Uygulanamaz (quant/matematik kütüphanesi değil). Teknik doğruluk: gerçek Chromium/Firefox/WebKit
motorlarını çalıştırır (taklit/mock DOM değil); erişilebilirlik ağacı tarayıcının kendi native
AX API'sinden okunur — bu oturumda manuel yapılan `read_page`/`get_page_text` kontrolleriyle aynı
sınıf kanıt, yalnız otomatikleştirilmiş.

## 6. CPU/RAM/GPU/disk

- Paketin kendisi küçük (~3-8 MB unpacked). Asıl disk maliyeti tarayıcı ikili dosyaları:
  Chromium ~281 MB (örnek ölçüm, sürüme göre değişir). CI runner'da (OPS-002'de ölçülmüş) 85,85 GiB
  boş disk var — bolca yer.
  Yalnız Chromium indirilirse (`npx playwright install chromium`) toplam ~300 MB; üç tarayıcının
  tamamı istenirse ~650 MB+.
- CPU/RAM: başsız (headless) tek tarayıcı örneği, sıralı/az sayıda sayfa gezintisi — hafif;
  CI runner'ın 4 vCPU/15,61 GiB RAM'i (OPS-002 ölçümü) fazlasıyla yeter. GPU: NO (gerek yok,
  headless).
- Gerçek hedef Windows host'a kurulum/çalıştırma **önerilmiyor** (bkz. madde 8) — yalnız CI.

## 7. Yerel/bulut ve ücretsiz kota/Windows/Python 3.12 uygunluğu

- Proje Node/TypeScript tabanlı; "Python 3.12" uyumluluğu bu bağımlılık için geçerli değil.
- Tarayıcı ikili indirme adresi (Microsoft'un CDN'i, `playwright.azureedge.net` benzeri) bu
  sandbox'ın mevcut ağ izin listesinde (yalnız npm/pip registry + GitHub) **yok**. CI runner'larında
  (GitHub Actions ubuntu/windows) bu kısıtlama yok, genel internet erişimi var — kurulum/indirme
  sorunsuz çalışır. Bu nedenle öneri: paket CI'da kurulup çalıştırılsın, bu sandbox'ta
  kurulmasın/denenmesin.
- Ücretsiz GitHub Actions kotası: mevcut ubuntu+windows job'lara üçüncü bir E2E job'u eklemek ek
  dakika tüketir ama proje zaten ücretsiz kota içinde kalıyor (OPS-003'ün kota/billing bulgusu
  ayrı, bu karardan etkilenmiyor).

## 8. Diğer ajan/motor/faz etkileri, entegrasyon riski, rollback ve alternatif

- **Etki**: yalnız devDependency + yeni CI job. BIST/ABD hisse/ABD opsiyon motorlarına, risk
  kapısına, emir yoluna veya herhangi bir runtime koduna **sıfır** etki.
- **Kapsam sınırı (önerilen)**: E2E testleri yalnız CI'da, `npm run build` ile üretilen statik
  uygulamayı yerel bir sunucuda (ör. `vite preview` veya basit bir statik sunucu) servis ederek
  çalışır. **Gerçek üretim hostuna (F:\Bots\Memobot-Hisse, port 3017) hiçbir şekilde bağlanmaz** —
  canlı bota dokunmaz, gerçek broker/PAPER hesabı kullanmaz.
  Not: Bu, XPH-0030/0031/0034'ün "gerçek tarayıcı" kanıt isteğini kısmen karşılar (gerçek Chromium
  motoru + gerçek DOM/AX ağacı), ama hedef host üzerinde canlı veriyle çalışan uygulamayı değil,
  CI'da inşa edilmiş statik derlemeyi test eder. Hedef hostta canlı doğrulama hâlâ ayrı, manuel bir
  adım olarak kalır (bu oturumda yapılan türden).
- **Entegrasyon riski**: düşük — yalnız yeni bir CI job'u ve `tests/e2e/` gibi ayrı bir dizin;
  mevcut `npm test` (node:test) akışına karışmaz.
- **Rollback**: devDependency'yi kaldır, yeni CI job'unu sil, `tests/e2e/` dizinini sil — iz
  bırakmaz.
- **Alternatif**: onay gelmezse, mevcut manuel built-in-browser kontrolü (bu oturumda yapıldığı
  gibi) periyodik olarak tekrarlanabilir; otomatik regresyon olmaz.

## Puanlama (Master Plan s.12 ağırlıkları)

İşlev 20: 18 (amaca tam uyuyor, kapsam sınırlı CI-only). Matematik/teknik 20: uygulanamaz, N/A
sayıldı — ağırlık diğer kalemlere yeniden dağıtılmadı, toplam hesaplanamaz olarak işaretlendi
(protokolün "kanıtsız puan uydurma" kuralı). Test/güvenilirlik 15: 14 (Microsoft bakımlı, büyük
kullanıcı tabanı, aktif CVE yok). CPU/RAM 15: 14 (CI'da bol kaynak; sandbox'ta kurulmuyor).
Entegrasyon 10: 9 (yalnız CI, runtime'a sıfır etki). Bakım 10: 9 (healthy/active). Lisans/güvenlik
10: 10 (Apache-2.0, hedef sürümde bilinen CVE yok). **Toplam: UNKNOWN/hesaplanamadı** (matematik/
teknik kalemi uygulanamaz olduğu için Master Plan'ın 100 puanlık formülü bu türde bir araç için
tanımsız; bu PASS/REJECT kararını etkilemiyor, yalnız sayısal toplamın anlamsız olduğunu kaydediyor).

## Karar

APPROVAL_PENDING — kurulum/aktivasyon için kullanıcının açık onayı gerekiyor. Onaylanırsa: pin
`playwright-core@1.66.0` → `playwright@1.66.1` / `@playwright/test@1.66.1`'e genişletilir (yalnız
CI'da kurulur), yeni `tests/e2e/` dizini ve ayrı CI job'u eklenir, XPH-0030/0031 için CI'da koşan
gerçek (ama yalnız statik build üzerinde, canlı hosta bağlanmayan) regresyon testleri yazılır.
