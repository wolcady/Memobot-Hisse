# MemoBot Hisse — çalışma kuralları

Her görev başlamadan önce kökteki [DONANIM.md](DONANIM.md) ve [kaynak ölçüm kaydı](docs/v6/RESOURCE_BASELINE.md) okunur. V6 master planı/sicilleri eklendiğinde bunlar da okunur; bu donanım sözleşmesi eski bulut-only varsayımının yerine geçer.

- V5 main ve çalışan laptop dokunulmaz. V6 ayrı dallarda birikir; main/üretim ancak taşıma ve açık onayla.
- Eski laptop ölçümü ve özel eş zamanlı iki bot yük testi kullanıcı kararıyla kapsam dışıdır; V6 geliştirmesini bloke etmez. Hedef PC'de yeni yerel bileşenlerin aktivasyon öncesi kaynak ölçümü ve normal çalışma sırasında pasif izleme korunur.
- Görev raporunda kaynak etkisi, ölçüm kanıtı veya UNKNOWN, yerel/bulut seçimi ve gerekçesi, diğer botla çakışma, test/CI sonucu ve sonraki faz bağımlılıkları yer alır. Ölçülmeyen yerel bileşen etkinleştirilmez.
- 09.12.2026 nihai hedef: i7-14700F, 32 GB DDR5, RTX 3060 Ti, 223 GB sistem SSD + 464 GB aktif SATA SSD + 1,8 TB arşiv HDD + 931 GB harici soğuk yedek. Önceki i5 hedefi geçersiz; yeni kullanıcı onayı olmadan mevcut 4 işçi ve diğer kaynak bütçeleri artırılmaz. RAM/CPU/GPU/SSD bütçeleri, Python 3.12, sıfır ücret, canlı öncelik, ayrı süreçler/portlar ve güvenlik sözleşmesi bağlayıcıdır.
- Ham runtime verileri, anahtarlar, özel hesap veya işlem bilgileri repo/CI loglarına yazılmaz. Public görünürlük ve canlı emir izni ayrı onay ister.
- Faz sonu devir paketine DONANIM.md referansı ve açık kaynak ölçüm/performans blokları eklenir.
