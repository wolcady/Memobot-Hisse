# MemoBot Hisse V6 — Master Plan V1.1 / başlangıç indeks

Kaynak: MHQ-V6-2026 V1.1 (09.12.2026), 50 sayfa; statik PDF. Bu indeks tam spesifikasyon değildir; GOV-002 ayrıntılı eşleme işidir. Görev başlıkları özet; kabul kriterleri PDF'den korunur. DONANIM.md, AGENTS.md ve RESOURCE_BASELINE.md bağlayıcıdır.

| Faz | Başlık | Görev | Ön koşul |
|---|---|---:|---|
| 00 / GOV | Proje yönetimi, kalıcı hafıza ve devir | 6 | Yok |
| 01 / AUD | V5 kaynak kodu ve operasyon denetimi | 6 | GOV |
| 02 / SEC | Public GitHub, sıfır ücret ve tedarik güvenliği | 6 | GOV, AUD |
| 03 / BDA | BIST veri ajanı ve point-in-time arşiv | 6 | AUD, SEC |
| 04 / UDA | ABD hisse veri ajanı ve temel veri | 6 | AUD, SEC |
| 05 / ODA | ABD opsiyon veri ajanı ve tarihsel zincir | 6 | AUD, SEC, UDA |
| 06 / CLD | GitHub tabanlı araştırma ve bulut veri hattı | 7 | SEC, BDA, UDA, ODA |
| 07 / VAL | Ortak backtest ve bilimsel doğrulama | 6 | CLD |
| 08 / UXF | Tam arayüz dönüşümü: tasarım sistemi | 6 | AUD, GOV |
| 09 / FAC | Ortak faktör kütüphanesi, rejim ve volatilite | 6 | VAL, BDA, UDA |
| 10 / BQT | BIST bağımsız Quant motoru | 6 | FAC, VAL, BDA |
| 11 / UQT | ABD hisse bağımsız Quant motoru | 6 | FAC, VAL, UDA |
| 12 / OPR | Opsiyon matematiksel fiyatlama ve volatilite yüzeyi | 6 | ODA, FAC, VAL |
| 13 / OQT | ABD opsiyon bağımsız Quant motoru | 6 | OPR, ODA, UQT, VAL |
| 14 / NWS | Haber, KAP, SEC ve olay etkisi | 6 | BDA, UDA, ODA, VAL |
| 15 / PRB | Olasılık, EV ve meta-labeling | 6 | VAL, BQT, UQT, OQT, NWS |
| 16 / RSK | Bağımsız risk ve merkezi hesap maruziyeti | 6 | PRB, OPR |
| 17 / EXE | İşlem, takip ve çıkış altyapısı | 6 | RSK, OQT, UQT |
| 18 / LRN | Otonom öğrenme, deney ve model sicili | 6 | CLD, VAL, PRB, RSK, EXE |
| 19 / ORC | Üç bağımsız orkestratör ve ortak kontrol | 6 | PRB, RSK, LRN, EXE |
| 20 / UIX | V5 arayüzünün tamamının yenilenmesi | 7 | UXF, CLD, BQT, UQT, OQT, LRN, ORC |
| 21 / REP | Raporlama, Telegram ve proje takibi | 6 | UIX, LRN, ORC |
| 22 / OPS | Kaynak, güvenlik ve Bekçi sertleştirme | 6 | CLD, UIX, EXE, REP |
| 23 / REL | Toplu regresyon, kontrollü dağıtım ve devir | 6 | OPS, REP, ORC |

24 faz, 146 görev, 56 repo, 100 deney. Sadece kabul kanıtı olan DONE görevleri ilerleme sayılır. CI_PASSED bilimsel/operasyonel kabul değildir. Main, public, deploy, risk, emir ve model aktivasyonu açık onay gerektirir.
