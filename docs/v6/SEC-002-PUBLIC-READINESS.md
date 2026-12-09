# V6-SEC-002 — Public GitHub uygunluk raporu
10.12.2026 | DONE — assessment only | V1.1 s.21 | ADR-0007 APPROVAL_PENDING
## Giriş ve kanıt
SEC-001 DONE; kabul kayıt CI 48405055530/job 148664900052 SUCCESS (ff21ffc84fe513b4e1f1f396feb4f1d62e75dd50), zorunlu üç adım başarılı, Main değişmedi, aktif CI yok. SEC-001 denetimi yalnız erişilen kapsam: iki UI placeholder FALSE_POSITIVE, doğrulanmış sır 0; üç erişilemeyen job ve diğer erişilemeyen yüzeyler UNKNOWN, RISK-0003 OPEN. Bu rapor yeni yayın onayı değildir.
## Mevcut durum
GitHub REST metadata: mevcut repo PUBLIC, default Main, root repo license null. HEAD recursive tree 506 entries, not truncated; license/copying/notice dosyası yok; kontrol edilen csv/parquet/xlsx/db/duckdb/jsonl/model/archive/image/pdf uzantılarında tracked dosya yok. Bu yalnız uzantı envanteri, gömülü veri/yasal izin veya tarihsel içerik garantisi değil. package.json private:true npm yayın bayrağıdır, GitHub visibility kontrolü değildir. .gitignore .env, anahtar, runtime, log, DB, yedek gibi kalemleri kapsar; mevcut tracked içeriği geriye dönük korumaz. SOURCE_REGISTER ve DATASET_REGISTER boş; sağlayıcı izinleri, ticari kullanım, saklama, yeniden dağıtım ve cloud entitlement UNKNOWN. CI contents:read, persist-credentials:false; action SHA pin ve transitive güvenlik SEC-003. Gerçek GitHub hesap kotası ve bütçe ayarları UNKNOWN; SEC-005.
## Alternatifler
| Seçenek | Fayda | Engel / sonuç |
|---|---|---|
| Mevcut public repo | Mevcut CI, standart ücretsiz runner | Tüm görünür geçmiş ve kaynak kod, log/artifact ve özel mantık riski; lisans/izin belirsiz; yeni yayın için NOT_APPROVED. Geçici mevcut durum, görünürlük değişmedi. |
| Yalnız private repo | Sınırlı erişim | Dahil edilen compute/storage kotası hesap planına bağlı; uzun iş kapasitesi ve bütçe UNKNOWN, ücretli fallback yasak. Önceden public kopyaları geri alamaz. |
| Ayrı temiz public araştırma reposu + özel operasyonel alan | İzinli araştırma ve sentetik testleri ayırır; standard public runner uygun | Önerilen tasarım; yeni repo/visibility/transfer/lisans onayı, manifest ve güvenlik/izin/ücretsiz bütçe kapıları gerekli. Henüz oluşturulmadı. |
GitHub resmi dokümanına göre public standart hosted runner kullanımı ücretsiz, private kullanım dahil edilen bütçeye bağlı; storage ve diğer ürünler ayrıca değerlendirilmeli. Public visibility kod/fork ve Actions loglarını görünür kılar. Bu nedenle ücretsiz compute veri güvenliğinden üstün değil.
## Hedef mimari (öneri, uygulama değil)
1. Operasyonel alan: yerel çalışma, private erişimle yönetilen kod ve gizli/runtime veriler ayrı; mevcut repo PUBLIC olduğundan bugün private diye varsayma. Görünürlük değişikliği ayrı onay, Main/V5 ve çalışan sistem korunur.
2. Araştırma alanı: temiz yeni Git geçmişi; orijinal repo fork/clone/mirror veya eski history kopyalama yok. Yalnız elle incelenmiş allowlist kod modülleri ve sentetik fixtures; lisans/ownership/third-party notice onayı; sır ve veri kontrolü yeni snapshot'a tekrar uygulanır. Gönderilecek kaynak kod da kullanıcıya ait fikri hak olarak ayrı yayın onayı ister.
3. Public runner: trusted pinned workflow, read-only as default, egress izinli kaynakla sınırlı; public job gerçek hesap/işlem credential veya private repo read token alamaz. Lisanslı ham veri ancak cloud kullanım ve ilgili çıkış izinleri teyit edilirse kaynaktan çekilebilir; public log/artifact/cache sızıntısı yok. Ayrıntılı erişim matrisi: docs/v6/SEC-002-ACCESS-MATRIX.md.
4. Çıktı: schema/manifest, experiment/dataset/code/config hash, seed, izin kapsamı, complete/partial, doğrulanmış izinli sonuç; private eğitim verisi/parametreleri veya ham hesap verisi türetilmiş model/checkpoint ile de sızabilir; türevler varsayılan DENY. Yerel import imza/hash/provenance ve bilimsel/risk/onay kapılarıyla; otomatik aktivasyon yok.
5. Uzun backtest/Optuna/WF/Monte Carlo cloud politikası ve 60–120 dk hedefi, parçalama/resume, ücretsiz kota/soft deadline korunur. Uygun ücretsiz ve izinli cloud yolu yoksa BLOCKED; otomatik ağır yerel fallback yok. GPU kuralı aynı, bu değerlendirme CPU/IO (GPU NO), gerçek host ölçümü NOT_APPLICABLE.
## Karar ve yayın kapısı
V6-ADR-0007 APPROVAL_PENDING yalnız ayrı repo/visibility/yayın kararı; mevcut tasarım değerlendirmesi onaya sunulabilir ancak SEC-002'nin CI kabulü gerçek yayın onayı sayılmaz. SEC-003 supply-chain/trusted CI, SEC-004 izin ve lisans, SEC-005 sıfır ücret bütçe/stop, SEC-006 açık yayın onayı ve blokajlar. CLD-003/006 XPH-0020/0021 uygulama/test. Sır veya veri riski unresolved ise yayın yok. Mevcut public görünürlük değiştirilmedi, geçmiş rewrite yok, yeni repo veya yeni dependency yok. Yeni repo oluşturma, public/private değişimi, kod aktarımı, lisans seçimi, ücretli kaynak, Main merge/deploy ayrı açık onay. Önceden yayılmış kopyalar visibility değişimiyle geri alınmış sayılmaz.
## Kaynaklar
- docs/v6/PLAN_SCOPE.json (SEC-002), SEC-001-AUDIT.md, CLOUD_BACKTEST_PROTOCOL.md, AUD-005-DATA-LEARNING-AUDIT.md, SOURCE_REGISTER.json, DATASET_REGISTER.json
- https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility
- https://docs.github.com/en/actions/concepts/billing-and-usage
- https://docs.github.com/en/billing/concepts/product-billing/github-actions
- https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository

## Kabul kanıtı
Exact HEAD 0891a7a670bdc3dab7aa1ae6860191c80a10945c; CI 48406535219/job 148670230461 SUCCESS; governance/test/build required steps SUCCESS. 329 tests, 323 pass, 6 PostgreSQL skips, zero fail; DPAPI serial 3/3. SEC-001 opt-in audit step skipped as expected for SEC-002 documentation commit. Assessment accepted, not authorization for publication, repo creation, visibility change, license, data transfer or runtime activation.
https://github.com/wolcady/Memobot-Hisse/actions/runs/48406535219
Nihai kayıt CI başarılı olmadan SEC-003 açılmaz. SEC-003 R47/R48 and XPH-0002; gerçek entegrasyon için ayrı repo değerlendirme/onay kapısı geçerli.
