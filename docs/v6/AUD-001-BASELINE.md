# V6-AUD-001 — V5 referans ve runtime kanıt sınırı
Plan V1.1, 09.12.2026. Kapsam: Main/branch/CI/runtime referansı. Repo: wolcady/Memobot-Hisse. Bu kayıt yeni CI kabulü değildir.

## Git referansları (GitHub API doğrulaması)
- Korunan main: d787b3c9808a5fc55255213a3ca35bc1cecc2cf7; V5 referans kodu, deploy kanıtı değil.
- AUD giriş HEAD: 6b4dd6c92211087d02ed5ec6955cd33cf3960053; tree b282adc1efcb5b1f99b943acc31e860843b02af4.
- Compare main...AUD giriş: ahead 11, behind 0, merge base main SHA. Aktif V6 CI yok (8 run tamamlandı).
- Zincir (eskiden yeniye):
  - c76be8bd1ef1829fbab36efd2983bb3f2c4e83b6 — donanım bütçesi
  - 86a74e8fee0e6df904e0d3ae7ab527cfde8e2fe6 — ölçüm kapsamı
  - 9fe31b4af2c9c0c902b7edc035cf1832442ca05b — GOV base
  - a3f199c0bc1a5a27ca9dd23f360b60f834b9a460 — GOV-001
  - f863fd3e8998df26c223703b488fc2cd06620e7e — GOV-002
  - 187abdf730469ff287f736e7136824fa4e564e1d — GOV-003
  - d8834b74f0003eb2d1447b7d87c8a6f396332aed — GOV-004
  - bf96500afbe0d82ea39857b72f07b14e32f56ef7 — GOV-005
  - 786d86f08fa2868d4141c6089c979444550faba6 — GOV-006 son kabul edilmiş görev
  - d947d01888857ae4da14d10fab5d1f1ddd447f32 — GOV kapanış kayıtları
  - 6b4dd6c92211087d02ed5ec6955cd33cf3960053 — DPAPI test izolasyonu
- Kaynak: https://github.com/wolcady/Memobot-Hisse/compare/d787b3c9808a5fc55255213a3ca35bc1cecc2cf7...6b4dd6c92211087d02ed5ec6955cd33cf3960053

## CI referansı (run, job, adım ve log)
| Ref | Run / attempt | Job | Sonuç | Test toplam / başarılı / başarısız / skipped |
|---|---|---|---|---|
| V5 main | [48077306126](https://github.com/wolcady/Memobot-Hisse/actions/runs/48077306126) / 1 | 147515579641 | SUCCESS | 324 / 318 / 0 / 6 |
| GOV-006 | [48299549552](https://github.com/wolcady/Memobot-Hisse/actions/runs/48299549552) / 2 | 148289731375 | SUCCESS (kapanış kaydı) | 324 / 318 / 0 / 6 |
| GOV ilk kapanış | [48300775715](https://github.com/wolcady/Memobot-Hisse/actions/runs/48300775715) / 1 | 148292156754 | FAILURE (kapanış kaydı) | 324 / 317 / 1 / 6 |
| GOV son kapanış / AUD giriş | [48301438485](https://github.com/wolcady/Memobot-Hisse/actions/runs/48301438485) / 1 | 148294473607 | SUCCESS | 324 / 318 / 0 / 6 |

Main Windows tests and build job: npm test/build success. AUD giriş Windows tests and build job: Validate V6 governance registers, Run npm test, Run npm run build success. Log: bağlantı testleri ayrı seri 3/3 PASS; kalan 321 test 315 PASS, 6 skipped, 0 fail. GOV-006 ve ilk kapanışın ayrıntısı PHASE-00-CLOSE.md ve TECH_DEBT_REGISTER.json kaynaklı; yeni AUD giriş ve main logları doğrudan okundu. DPAPI şifreleme/timeout/test beklentileri ve package.json izolasyonu değiştirilmez. V6-DEBT-0001/0002 ve V6-RISK-0007 AUD-006'da açık; rerun veya skip PASS sayılmaz.

## Runtime referans matrisi
| Alan | Durum | Kanıt / sınır |
|---|---|---|
| Sunucuda kurulu SHA / çalışan process SHA | UNKNOWN | Host erişimi yok; GitHub main eşitliği varsayılmaz. |
| Runtime DB şema sürümü (gerçek host) | UNKNOWN | DB/metadata okunmadı; migration uygulandı varsayılmaz. |
| Kullanıcı UI açılış bildirimi | USER_REPORTED | PHASE-00-CLOSE.md; bağımsız erişim veya test değil. |
| Kaynak kodu paket sürümü | VERIFIED_SOURCE: 1.0.0 | main package.json:4; DB schema version değildir. |
| Bağlantı depolama payload formatı | VERIFIED_SOURCE: 1 | main server/connections/store.ts:105–121; DPAPI payload formatı, global runtime şeması değil. |
| ABD/opsiyon DB kod referansı | VERIFIED_SOURCE | main server/us/runtime.ts:90,148–188; runtime/us-market.sqlite, idempotent CREATE ve modüler schema SQL; gerçek tablo/şema sürümü değil. |
| Opsiyon readiness kodu | VERIFIED_SOURCE | main server/us/runtime.ts:1255–1257; server/us/option-update-safety.ts:38–47 dört tablonun kolon sorgusunu dener. Başarı yalnız readiness; global migration version veya trading readiness değil. |
| Watchdog sağlık/sürüm kodu | VERIFIED_SOURCE | main scripts/watchdog.mjs:40–52 ve server/watchdog.ts:19–31; checkout SHA ve authenticated health/status yolları. Checkout SHA tek başına çalışan process kanıtı değildir. |
| Gerçek host port, kaynaklar, rollback/restore | UNKNOWN | Yerel erişim/ölçüm yok; CI host kanıtı değil. |

Kod referansları yukarıdaki immutable main SHA'ya göre. İncelenen kaynaklarda tüm runtime için tek kanıtlanmış numeric schema version bulunmadı; uygulama sürümüyle ikame edilmez. AUD-002/003 tam şema/UI envanteridir, bu görevde yapılmaz.

## Takip / doğrulama
- V6-RISK-0006 → AUD-004: host ve ölçüm UNKNOWN; host kanıtı için salt okunur gerçek checkout SHA, Watchdog current/phase/timestamp ve çalışan süreç/build ilişkisinin teyidi; DB şema metadata ve readiness, yalnız yetkili yerel gözlem. Ham runtime, bağlantı sırları, hesap veya pozisyon verileri Git'e gönderilmez. Host erişimi sağlanmadan UNKNOWN kalır.
- V6-DEBT-0001/0002, V6-RISK-0007 → AUD-006: skipped gerekçeleri ve DPAPI kararlılığı/regresyon; restore kanıtı ayrı.
- V6-XPH-0001, V6-RISK-0011, V6-CHG-0001 → OPS-001 donanım revizyonu; yeni specs/ölçüm yok, aktivasyon kapalı. Son DONANIM.md blob a93954beadd17da02e81c8a2f206e182ab6ea52d. 4 işçi, RAM/VRAM/disk sınırı değişmedi. Mevcut kayıtlar yinelenmedi; yeni doğrulanmış çapraz bulgu yok.
- Eski laptop ve özel çift bot testi WAIVED (V6-DEF-0001/0002); PASS değil. Main, V5, risk/emir/model/public/deploy dokunulmadı.
- Kaynak etkisi: CI_ONLY; runtime değişikliği yok; ölçüm NOT_APPLICABLE bu dokümantasyon işi için, gerçek host UNKNOWN. Ortak zamanlama değişikliği yok.
- Kabul: Git ref zinciri ve CI kayıtları sabit; runtime UNKNOWN ve kullanıcı bildirimi ayrı; tek yeni CI başarı ve kabul kaydı şart. Son kabul edilmiş checkpoint GOV-006 olarak kalır; kendi commit SHA'sı tahmin edilmez.

## AUD-001 tamamlayıcı repo denetimi
İlk CI 48302760902/job 148299126691 SUCCESS; 318/324, 6 skipped, 0 fail. R56 değerlendirme ve mevcut kullanım kanıtı REPO-REVIEW-R56.md; R54 ön tarama ve AUD-004 hedefi. REPO_REVIEW_PROTOCOL.md tüm fazlarda zorunlu. V6-XPH-0002 → SEC-003; yeni repo entegrasyonu yok. İlk commit değişmedi; bu ek normal fast-forward commit ve ayrı, sıralı tek CI; AUD-002 açılmadı.
