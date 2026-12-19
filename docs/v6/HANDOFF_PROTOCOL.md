# V6 GOV-004 — Checkpoint ve devir protokolü
Master Plan V1.1 s.9,19,48–49. Araç salt okunur; runtime/DB, ağ, emir veya model aktivasyonu yok.
- Her görev başında gerçek branch/main/CI'ı GitHub'dan doğrula; CHECKPOINT.json son kabul edilmiş referansı taşır, yeni commit kendi SHA'sını bilemez. Gerçek CI yoksa UNKNOWN/CI_PENDING; yeni görev açılmaz. Şema 1.1.0; eski checkpoint commit geçmişinde korunur.
- `python scripts/v6-handoff.py verify` şema, görev/faz, son kabul edilmiş SHA/CI ve donanım blob kimliği kontrolü.
- `python scripts/v6-handoff.py checkpoint` mevcut doğrulanabilir kayıt JSON'u; yeni görev sonucu ve kanıtı kontrollü commit içinde güncelle.
- `python scripts/v6-handoff.py report --phase V6-GOV` giriş/çıkış, açık görev, incoming/outgoing/bloker ve sonraki faz/ilk görev.
- `python scripts/v6-handoff.py handoff --phase V6-GOV` kapanış ve sonraki sohbet promptu taslağı; tüm görevler DONE, ön koşullar DONE, incoming kapalı ve faz DONE olmadan "TASLAK" olarak kalır. Faz sonunda gerçek CLOSE/HANDOFF dosyalarına kaydet; sicil farkı, gerçek kanıt, rollback/host/onay bilgilerini tamamla. Otomatik phase DONE veya deploy yok.
- `python scripts/v6-handoff.py self-test` CI'da giriş/çıkış dry-run ve negatif testler. CI yalnız sicil ve üretici doğrulamasıdır, gerçek donanım/host kanıtı değildir.
## Donanım değişikliği kontrolü
DONANIM.md blob SHA'sı checkpoint'e bağlı; dosya değiştiğinde checkpoint ve kaynak etkisi aynı commit'te güncellenir. 14.12.2026 kullanıcı tüm kayıtlı parçaları teyit etti; yalnız soğutucu Scythe Mugen 6 Dual Fan Black Edition. CHECKPOINT revision_status CONFIRMED satın alma teyididir, fiziksel host ölçümü değildir. V6-XPH-0001 / V6-RISK-0011 açık; yerel aktivasyon kapalı, bütçeler aynı. OPS-001 gerçek montaj, CPU sıcaklık/güç/throttling ve kaynak/latency ölçümü, CLD/OPS sınıflandırması gerekli.

## Repo değerlendirme devri
REPO_REVIEW_PROTOCOL.md ve REPO_REGISTER.json her fazın zorunlu okuma listesinde. Kapanışta tüm plan repo adayları, yeni alternatifler, kullanıcı onayı, pin/lisans, test/benchmark, güvenlik ve kaynak UNKNOWN, ret gerekçesi ile hedef görevler raporlanır. Sonraki sohbet promptu sekiz başlıklı değerlendirme ve onay öncesi entegrasyon yasağını içerir.

## GPU kararının devri (V6-ADR-0005)
Her sonraki faz başlangıç ve handoff promptu AGENTS.md/DONANIM.md GPU değerlendirme kuralını taşır: CPU/GPU/ücretsiz bulut uygunluğunu karşılaştır, ölçülebilir fayda varsa GPU adayını ihmal etme; GPU parite, VRAM/CPU/RAM, süre ve canlı gecikme kanıtı, ortak lease, mevcut bütçeler ve CPU fallback korunur. GPU ağır adayları değerlendir; çalışma sınıfı değişikliği ayrı onay, ölçüm UNKNOWN ise aktivasyon yok. GPU uygunluğu YES/NO/UNKNOWN, gerekçe, kanıt ve kaynak tercihi her görev raporunda yer alır.

## Bulut backtest devri (V6-ADR-0006)
CLOUD_BACKTEST_PROTOCOL.md ve ilgili XPH'ler her faz promptunda zorunlu okuma. CLD/VAL/LRN/OPS/UIX/REP/REL kabulünde süre/kapasite preflight, checkpoint/resume, parite, incomplete veto, gerçek kaynak kanıtı ve açık onay adayları devredilir. Dinamik VRAM/ağır yerel sınıf ayrı onay; mevcut sınırlar korunur.

## Notion coordination — V6-ADR-0012 / V6-CHG-0004
[NOTION_TRACKING_PROTOCOL.md](NOTION_TRACKING_PROTOCOL.md) is mandatory: read existing Notion records before every task; sync existing task/phase/dashboard on every status and CI change; GitHub verified registers prevail. Preserve blocked/unknown status and log failed sync in checkpoint/handoff. Every future START, CLOSE, HANDOFF and generated chat prompt carries this rule. No private trade, credentials, account or licensed raw data transfer.

## 19.12.2026 — Kalıcı adaptif model kullanımı (V6-ADR-0019 / V6-CHG-0007)
- Tüm 24 faz ve 146 görev, gelecekteki tüm sohbetler ve devirlerde varsayılan GPT-6.2 Sol Instant (Instant). Rutin koordinasyon, kayıt/doküman düzenleme, standart kod ve test, GitHub/Notion eşitleme, CI kontrolü ve basit hata düzeltmelerinde Sol Medium kullanılmaz veya önerilmez.
- Yalnız gerçekten gerekli karmaşık mimari, kritik güvenlik/PIT/matematiksel doğrulama, belirsiz ve ciddi hata veya kalıcı test başarısızlığı gibi işlerde Instant yeterli değilse kısa gerekçe ile GPT-6.2 Sol Medium öner; kullanıcı gerektiğinde manuel geçiş yapar. Kritik iş bitince Instant'a dön. Otomatik model değiştirme yeteneği varsayılmaz; gereksiz yükseltme yok.
- Bu çalışma tercihi görev kalitesini, kaynak/CI, güvenlik, veri ve kabul kapılarını değiştirmez. Her yeni START/CLOSE/HANDOFF ve üretilen sohbet promptunda aktar; eski tarihli model önerileri bu açıklamaya tabidir.

## 19.12.2026 — Model geçiş komutu ve eylem disiplini (V6-ADR-0021 / V6-CHG-0009)
- Tüm 24 faz ve 146 görevde önceki Instant varsayılanı korunur. Gerçekten gerekli karmaşık/kritik işte Instant yeterli değilse kullanıcıya tek ve net bir model komutu ver: **Şimdi GPT-6.2 Sol — Medium.** Kritik iş bittiğinde: **Şimdi GPT-6.2 Sol — Instant.** Kullanıcı model menüsünden geçişi kendisi yapar. Otomatik geçiş varsayılmaz; gereksiz geçiş isteme.
- "Devam" talebi, mevcut yetki ve kabul kapıları içinde sıradaki somut işlemi yapmak anlamına gelir. Önce mevcut araçları kullan; aynı durum özetini, tekrarlanan özrü veya yapılmamış işi yapılmış gibi sunmayı bırak. Bir işlem gerçekten bloke ise tek seferde tam neden ve gerekli kullanıcı eylemini belirt. Başarılı testleri gerekçesiz tekrarlama. Tamamlanan işi kanıt/commit/CI ile bildir. Bu kural tüm yeni sohbet, START/CLOSE/HANDOFF ve üretilen promptlarda geçerlidir; kapsam, güvenlik ve kabul kapılarını değiştirmez.
