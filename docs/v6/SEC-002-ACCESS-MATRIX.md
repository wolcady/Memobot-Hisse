# V6-SEC-002 — Veri ve erişim matrisi (önerilen sözleşme)
10.12.2026 | DONE — assessment only | ADR-0007 | Uygulanmadı
A = aday, ancak açık sınıflandırma/lisans/yayın onayı + allowlist; D = DENY; C = yalnız izinli, erişim kontrollü ücretsiz alan ve ayrı onay; yerel erişim de rol ve amaçla sınırlı. Varsayılan DENY. Public repo/log/cache/artifact okuyucusunun yetkisi güven sınırı değildir. Secret masking tek başına koruma değil.
| İçerik | Yerel/özel operasyon | Public Git kodu | Public runner girdisi | Public log/cache/artifact |
|---|---|---|---|---|
| İncelenmiş araştırma kodu ve sentetik fixture | A | A | A | A (yalnız izinli) |
| Strateji/model kaynak kodu, özgün algoritma | A | A (fikri hak/yayın onayı) | A | A (izinli özet) |
| Piyasa ham OHLC, şirket/SEC/KAP/haber/OPRA | C | D varsayılan | C (yalnız kaynak/cloud şartı doğrulanırsa) | D varsayılan; yeniden dağıtım ayrıca kanıt |
| Özel hesap, gerçek/PAPER işlem geçmişi, pozisyon, emir, kullanıcı/portföy | C | D | D | D |
| API/SMTP/Telegram/Tailscale/broker anahtarı, runtime config, DB, backup | C | D | D (public research) | D |
| Sentetik backtest sonucu, izinli agregat | A | A | A | A (izinli manifest ve kontrol) |
| Özel/veri lisansı belirsiz türetilmiş model, checkpoint veya optimizasyon çıktısı | C | D | D | D |
| Kaynak/veri/model lisansı, provenance veya sınıflandırma UNKNOWN | C yalnız inceleme | D | D | D |
| Onaylı araştırma dataset manifest/hash ve temiz model adayı | A | A | A | A (bilimsel/izin kapıları) |
## Roller ve işlem yetkileri
| Rol | Operasyon | Araştırma |
|---|---|---|
| Kullanıcı/owner | Ayrı onay ile ayar ve yayın | Ayrı onay ile repo/yayın/lisans |
| Geliştirme ajanı | V6 branch ve gerekli read-only inceleme; Main/V5/deploy yok | İnceleme/tasarım; yeni repo/yayın yok |
| Public CI / araştırma runner | Özel alan, broker, işlem veya secret erişimi D | Trusted kod, izinli veri, read-only minimum token; ayrı onaylı çıktı yolu |
| Public okuyucu/fork/PR | Özel alan D; mevcut public kodun görünür olduğu kabul edilir | Public içerik okunabilir; write/trusted secrets D |
| Yerel bot/model import | Mevcut risk/emir yetkisi değişmez | Doğrulanmış izinli çıktı import; aktivasyon ayrı onay |
## Fail-closed kontrol noktaları
Sınıflandırma ve source/dataset ID, lisans/entitlement, kullanım/saklama/yeniden dağıtım/cloud izni, kod ve veri SHA, manifest ve çıktı kontrolü, ücretsiz bütçe ve yetkili workflow; eksikse ilgili BLOCKED kodu. Secret veya private payload varsa deny; raw log ve artifact yükleme yok. No private tokens in public research. SEC-003/004/005/006 ve CLD-003/006 doğrulama görevleri ayrı; XPH-0020/0021. Şu an gerçek veri veya model aktarımı yapılmadı. Main, V5, visibility, DPAPI, kaynak bütçesi ve uzun cloud backtest politikası değişmedi.

Kabul: https://github.com/wolcady/Memobot-Hisse/actions/runs/48406535219; tasarım değerlendirmesi, uygulama veya yayın izni değil. ADR-0007 APPROVAL_PENDING.
