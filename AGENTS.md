# MemoBot Hisse — çalışma kuralları

Her görev başlamadan önce kökteki [DONANIM.md](DONANIM.md) ve [kaynak ölçüm kaydı](docs/v6/RESOURCE_BASELINE.md) okunur. V6 master planı ve sicilleri zorunludur; bu donanım sözleşmesi eski bulut-only varsayımının yerine geçer.

- V5 main ve çalışan laptop dokunulmaz. V6 ayrı dallarda birikir; main/üretim ancak taşıma ve açık onayla.
- Eski laptop ölçümü ve özel eş zamanlı iki bot yük testi kullanıcı kararıyla kapsam dışıdır; V6 geliştirmesini bloke etmez. Hedef PC'de yeni yerel bileşenlerin aktivasyon öncesi kaynak ölçümü ve normal çalışma sırasında pasif izleme korunur.
- Görev raporunda kaynak etkisi, ölçüm kanıtı veya UNKNOWN, yerel/bulut seçimi ve gerekçesi, diğer botla çakışma, test/CI sonucu ve sonraki faz bağımlılıkları yer alır. Ölçülmeyen yerel bileşen etkinleştirilmez.
- 09.12.2026 nihai hedef: i7-14700F, 32 GB DDR5, RTX 3060 Ti, 223 GB sistem SSD + 464 GB aktif SATA SSD + 1,8 TB arşiv HDD + 931 GB harici soğuk yedek. Önceki i5 hedefi geçersiz; yeni kullanıcı onayı olmadan mevcut 4 işçi ve diğer kaynak bütçeleri artırılmaz. RAM/CPU/GPU/SSD bütçeleri, Python 3.12, sıfır ücret, canlı öncelik, ayrı süreçler/portlar ve güvenlik sözleşmesi bağlayıcıdır.
- Ham runtime verileri, anahtarlar, özel hesap veya işlem bilgileri repo/CI loglarına yazılmaz. Public görünürlük ve canlı emir izni ayrı onay ister.
- Faz sonu devir paketine DONANIM.md referansı ve açık kaynak ölçüm/performans blokları eklenir.

## V6 merkezi proje hafızası
Her görevden önce docs/v6/MASTER_PLAN.md, PLAN_SCOPE.json, PHASE_REGISTER.json, TASK_REGISTER.json, CROSS_PHASE_REGISTER.json, RISK_REGISTER.json, DECISION_LOG.json, CHECKPOINT.json, önceki CLOSE/HANDOFF ve ilgili siciller okunur. Gerçek SHA/main/CI yeniden doğrulanır. Issue #10 takip aynası; sicil otoritedir. Kapsam değişikliği kaydedilir. CI fail ise ilerleme yok. Faz kapanışı ve devir kanıtı repoya kaydedilir.

## Donanım revizyonu kontrolü
09.12.2026: yeni specs değişikliği bildirildi; yeni değerler henüz doğrulanmadı. Yukarıdaki donanım yalnız son kayıtlı referans. CHECKPOINT.json hardware alanı ve HANDOFF_PROTOCOL.md okunur; V6-XPH-0001 / V6-RISK-0011 çözülmeden yeni yerel bileşen aktivasyonu yok. Donanımdan bağımsız geliştirme sürer. Yeni onaylı konfigürasyon geldiğinde donanım ve kaynak kayıtları aynı değişiklikte güncellenir.

## GOV-005 yönetim sicilleri
GOVERNANCE_PROTOCOL.md, CHANGE_LOG.json, TECH_DEBT_REGISTER.json, DEFERRAL_REGISTER.json ve TASK_ID_LOCK.json zorunlu okuma. Hassas değişiklik ayrı açık onay; engelleyici/yüksek/kritik/belirsiz iş ertelenmez. Geçmiş ID ve kayıtlar silinmez. CI sicil tutarlılığıdır; kullanıcı onayı veya gerçek host kanıtı değildir.

## GOV-006 CI ve kabul disiplini
CI_PROTOCOL.md, CI_POLICY.json, CI_EVIDENCE.json zorunlu. Önce gerçek HEAD/main/run/job/aktif CI kontrolü; aktif CI sırasında yeni push yok. DONE için gerçek SHA/run/job/adım kanıtı; faz DONE ancak görevler ve incoming kapısı tamam. Tek normal fast-forward commit; force push, Main/deploy/public/risk/emir/model ve kaynak limit değişikliği ayrı onay. Progress sicilden hesaplanır.

## Repo değerlendirme ve onay kapısı (AUD-001)
Her fazda Master Plan repo adaylarının tamamını ve faydalı yeni alternatifleri araştır. docs/v6/REPO_REVIEW_PROTOCOL.md ve REPO_REGISTER.json zorunlu. Yeni repo önerisi sekiz başlıklı değerlendirme ve açık kullanıcı onayı olmadan entegre edilmez. Onaylı repo hedef görevde test edilir; kanıt, pin, lisans, kaynak etkisi ve ret gerekçesi sicile yazılır. Faz kapanış/devir promptu bu kuralı taşır.
