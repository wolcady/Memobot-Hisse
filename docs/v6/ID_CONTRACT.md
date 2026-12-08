# V6 kalıcı kimlik ve sicil sözleşmesi / 1.0.0

Kimlikler değişmez, yeniden kullanılmaz veya silinerek geri kazanılmaz. Faz V6-GOV gibi; görev V6-GOV-001; repo V6-R56; deney V6-E-VAL-001; model V6-M-BIST-0001; dataset V6-D-US-0001; çapraz faz V6-XPH-0001; risk V6-RISK-0001; ADR V6-ADR-0001; hata V6-BUG-0001; bağımlılık V6-DEP-0001; değişiklik V6-CHG-0001; kaynak V6-SRC-0001. Yeni kodlar tür içindeki bir sonraki kullanılmamış sıra numarasını alır; plan ID'leri korunur. Şema sürümü değişirse migration ve eski kayıtlar korunur. Örnek kayıt fixture'dır, gerçek açık bulgu değildir. Boş sicil sıfır kanıt demektir. GOV-002/003/004 kapsamındaki ayrıntılı eşleme, yaşam döngüsü ve üretici sonraki görevlerdir.

Doğrulama: `python scripts/validate-v6-registers.py` (Python 3.12, jsonschema 4.23.0). R56 aday bağımlılık yalnız geliştirme doğrulamasında; ürün runtime bağımlılığı yok.
