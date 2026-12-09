# V6-R56 jsonschema — mevcut GOV CI kullanımı değerlendirmesi
09.12.2026 / V6-AUD-001 ek denetimi; yeni kurulum veya entegrasyon yok. Master Plan V1.1 s.12,19,46. Kapsam GOV doğrulaması; CLD/LRN manifest kullanımına ayrı değerlendirme ve açık onay gerekir.

| Ölçüt | Değerlendirme / kanıt |
|---|---|
| Amaç / katkı | JSON Schema Draft 2020-12 sicil, plan ve checkpoint doğrulaması. Python kodunda Draft202012Validator.check_schema/validate; tip, zorunlu alan, enum, ID ve şekil kontrolü. Semantik referans, lifecycle, CI kanıtı, kullanıcı onayı ve donanım kontrolü ayrı proje kurallarıdır. |
| Mevcut çözüm / alternatif | Mevcut stdlib json + özel require kontrolleri tek başına şema sözleşmesini uygulamaz; jsonschema ile tamamlanır. Ek repo taraması: horejsek/python-fastjsonschema (https://github.com/horejsek/python-fastjsonschema), draft-04/06/07 odaklı hız alternatifi; mevcut Draft 2020-12 şemalarıyla eşdeğerlik kanıtı yok. Hız darboğazı da gösterilmedi. Mevcut iş için değiştirme önerilmez; kurulum/test yok. |
| Lisans ve bakım | MIT, 4.23.0 wheel 8 Temmuz 2024; Python 3.12 ile mevcut Windows CI başarılı. Upstream release/changelog devam ediyor; pin en güncel sürüm olduğu iddia edilmez. https://pypi.org/project/jsonschema/4.23.0/ ; https://github.com/python-jsonschema/jsonschema/releases ; https://github.com/python-jsonschema/jsonschema/blob/main/CHANGELOG.rst |
| Güvenlik | Upstream GitHub security sayfasında yayımlanmış advisory görünmedi; sıfır açık garantisi değil. 4.23.0 sabit, transitif sürümler workflow'da sabit değil; hash/SBOM/OSV taraması UNKNOWN. Güvenilmeyen schema veya dış ref, sınırsız JSON/regex, remote retrieval riskleri; yalnız repodaki kontrollü şemalar, dış şema alımı yok, gelecekte untrusted manifestlerde explicit offline registry/size bounds ve format kontrolleri. https://github.com/python-jsonschema/jsonschema/security ; https://python-jsonschema.readthedocs.io/en/v4.23.0/api/jsonschema/validators/ |
| Matematik / teknik | Finansal model değil; standarda göre şema doğrulaması. Upstream çoklu draft ve test suite desteği; proje pozitif/negatif testleri var. Tam upstream conformance suite bu görevde çalıştırılmadı; şema PASS finansal/operasyonel doğruluk değildir. |
| CPU / RAM / GPU / disk | CPU-only tek CI adımı; GPU kullanılmıyor, ürün runtime etkisi yok. Wheel 88.5 kB (paket indirme boyutu, kurulu bağımlılık toplamı değil). AUD-001 log: install 12:33:55–12:33:57 UTC, son doğrulama PASS 12:33:58 UTC; kaba log aralığı, izole benchmark değil. Peak CPU/RSS, toplam kurulu disk ve hedef PC ölçümü UNKNOWN; kaynak limiti değişmedi. |
| Yerel / bulut | Mevcut GitHub Windows/Python 3.12 CI kullanımı doğrulandı, ücretsiz kota/entitlement ayrıca takip. Yerelde V5 runtime veya yeni araştırma aktivasyonu yok. |
| Diğer ajan/motor/faz | BIST/US/OPT karar, risk, emir, model veya DB etkisi yok; GOV kayıt bütünlüğü, CLD manifest ve LRN model sicili potansiyeli. SEC-003 tedarik kontrolü ve OPS-005 güvenlik teyidi; CLD/LRN genişletmesi onay bekler. |
| Risk / alternatif / geri dönüş | Pin eskimesi, transitif drift, remote ref, yanlış schema ile false pass. Semantik kontrolleri kaldırma; hash/pin/advisory incele, CI fail-closed. Alternatif mevcut özel kontrol + standart validator; geri dönüş normal reviewed revert, force yok. |
| Puan | Master Plan ağırlıkları geçerli; bağımsız benchmark ve kapsamlı güvenlik kanıtı eksik, sayısal toplam UNKNOWN. |
| Karar | CI_PASSED, yalnız halihazırda kullanılan GOV geliştirme CI kapsamı. Yeni entegrasyon, runtime, CLD/LRN veya versiyon yükseltme için açık kullanıcı onayı yok. Geçmiş kullanım kaydı tamamlandı, geriye dönük onay uydurulmadı. |

## Doğrudan kullanım kanıtı
- Kaynak: `.github/workflows/ci.yml` — Validate V6 governance registers adımı `python -m pip install "jsonschema==4.23.0"` ve `python scripts/validate-v6-registers.py`; `scripts/v6-handoff.py` ve ilgili doğrulayıcılar. Runtime manifest/dependency değişmedi.
- AUD-001 ilk commit a5f60e964f6ab9166e0c47c8531f409c1840e5a4, https://github.com/wolcady/Memobot-Hisse/actions/runs/48302760902, job 148299126691 SUCCESS. Log: jsonschema 4.23.0, attrs 26.1.0, jsonschema-specifications 2025.9.1, referencing 0.37.0, rpds-py 2026.9.1, typing-extensions 4.16.0. Bunlar gözlenen çözüm, lockfile değil.
- Register PASS: 24 faz, 146 görev, 56 aday, 100 deney; 4 + 3 + 12 + 6 + 10 + 8 negatif proje kontrolü (43 toplam; hepsi yalnız jsonschema testi değildir), devir dry-run PASS. npm test: bağlantı 3/3, kalan 315/321, toplam 318/324, 6 skipped, 0 fail; build PASS.
- SEC-003: transitif pin/hash, advisory/SBOM ve fail-closed offline ref değerlendirmesi; gerçek güvenlik kabulü henüz yok.

## R54 — AUD fazı ön tarama
Plan adayı https://github.com/giampaolo/psutil (BSD-3-Clause, https://github.com/giampaolo/psutil/blob/master/LICENSE) Windows ve Python süreç/ağaç, CPU, bellek, disk I/O gözlemi için uygun aday. Mevcut `scripts/measure-hisse-resources.ps1` bağımlılıksız salt okunur baseline olarak kalır. psutil GPU VRAM veya Windows Job Objects kaynak enforcement sağlamaz; process RSS toplamı sistem RAM ile eşit değildir, örnekleme kısa süreç kaçırabilir. Pin, bakım/güvenlik, gerçek CPU/RAM/disk overhead, erişim hataları ve P95 parite AUD-004'te değerlendirilecek. OPS-001/006 ve CLD kaynak sözleşmesi etkisi var; canlı süreç, ağ/port, broker yetkisi yok. Ek alternatif taraması: https://github.com/prometheus-community/windows_exporter (sistem/process metrics, servis/HTTP exporter operasyon yükü; şimdiki read-only tek seferlik ölçüm için gereksiz ek yüzey; entegrasyon önerilmiyor, benchmark yok). AUD-004'te mevcut PowerShell ile psutil karşılaştırma ve kullanıcıya sekiz başlıklı teklif; onaydan önce kurulum/entegrasyon yok. R54 CANDIDATE, pin UNKNOWN, yeni repo eklenmedi.

## SEC-003 progress
CI 48412087914/job 148690157206 exact HEAD f2b4d6a71cd523d1fea4a9acfb128c19a12875f9 SUCCESS; 9/9 official PyPI wheel metadata/bytes SHA-256 matched, 6 synthetic checks, 0 PyPI version metadata advisories across 9; npm ci installed 141, audited 142, reported 0 vulnerabilities; 329 tests 323 pass 6 skipped 0 fail. No assertion of full advisory coverage.
Six governance wheel hashes verified and CI lock prepared; explicit offline registry already passed 3 negative tests in CI 48409733636. New hash-enforced installation CI pending. License/SBOM/OSV coverage and XPH-0002 still OPEN; no CLD/LRN or host use approved.

CI 48416419808/job 148705621661 exact HEAD c9392402ab317e43cdac4006b42e70ce1a8aa8c4 SUCCESS; approved OSV API 200/200, 0 affected identities, 9 synthetic checks, NO_KNOWN_ADVISORIES; 329 tests/323 pass/6 skip/0 fail, governance and build PASS. Scope only pinned npm and CI Python, not runtime Python or action internals.
Hash-enforced install previously passed CI 48413812172; local Python SBOM/license evidence pending new CI. XPH-0002 IN_PROGRESS. No runtime or CLD/LRN approval.

## SEC-003 scoped acceptance — XPH-0002
CI 48417543891/job 148709635885 exact HEAD fb2feecd6b5725d1d85939fecdc33d01e675830e SUCCESS; governance, npm test (329 total, 323 pass, 6 PostgreSQL skip, 0 fail), build PASS. Local Python inventory 9/9, license claims 9/9, R56 six all have license file metadata/presence; 7 MIT, 1 MIT-CMU, 1 PSF-2.0 total; et-xmlfile/openpyxl no separately detected license files, metadata MIT. Python inventory SHA256 c8510378c2ad6b389c0dc1d69a550601a6e3ef2fa53619d2aba0fb0f18992b38. npm lock 191 components, 192 graph nodes, 269 edges, 0 missing graph nodes/licenses; installed 141 components, 142 nodes, 218 edges, 0 missing graph nodes/licenses. Five synthetic checks PASS, INVENTORY_CHECK_PASS. Metadata and graph reference coverage, not full CycloneDX schema/semantic edge parity or legal clearance.
R56 existing Windows/Python 3.12 CI-only finding resolved: 6 exact version/hash wheel identities verified against PyPI metadata/bytes and hash-enforced install; offline schema guard and negative tests; OSV 6 included in 200/200 query with no known advisories; six installed license claims and license-file presence verified; local SBOM inventory validated against lock. No runtime, CLD/LRN extension, full legal clearance or future security guarantee. R56 scoped closure only.
https://github.com/wolcady/Memobot-Hisse/actions/runs/48417543891
https://github.com/wolcady/Memobot-Hisse/actions/runs/48412087914
https://github.com/wolcady/Memobot-Hisse/actions/runs/48413812172
https://github.com/wolcady/Memobot-Hisse/actions/runs/48416419808
https://github.com/wolcady/Memobot-Hisse/actions/runs/48409733636
docs/v6/REPO-REVIEW-R56.md
requirements-ci-governance-win-py312.lock.txt
scripts/v6-sbom-license.py
Closure record CI pending. Existing CI-only R56 remains CI_PASSED; new host/runtime/CLD/LRN use still requires separate review and approval.
