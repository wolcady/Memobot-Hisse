# Günlük bültenler

Memobot, Osmanlı Yatırım ve İnfo Yatırım bültenlerini yerel Windows oturumunda salt okunur IMAP üzerinden okur. Başlangıçta ve yaklaşık 20 dakikada bir Gmail'i kontrol eder. Son yedi gün içinde eşleşen en yeni sayıyı **Genel Bakış** ekranında gösterir. Gönderici, konu, alınma zamanı ve öne çıkan alıntılar görünür.

## Windows bağlantısı

1. Gmail hesabınızda 2 Adımlı Doğrulama açın ve Memobot için uygulama parolası oluşturun. Google hesabınızın normal parolası yerine bu parolayı kullanın. [Google uygulama parolaları](https://support.google.com/accounts/answer/185833)
2. Gmail'de bültenin gönderen bilgilerini açıp her kurumun tam e-posta adresini kopyalayın.
3. Memobot klasöründe `.\Baslat.cmd -BultenPostasi` çalıştırın. Adresleri ve uygulama parolasını yerel pencerede girin. Gelen Kutusu için klasör alanını boş bırakın. Bültenler otomatik arşivleniyorsa Gmail etiketinin tam adını kullanın.
4. Sunucu bağlantısı kurulunca `Baslat.cmd` ile yeniden açın. Parola Windows DPAPI ile kullanıcıya bağlı şifrelenmiş olarak `%LocalAppData%\Memobot-Hisse\bulten-postasi.json` dosyasında tutulur. Hesap bağlantısını kaldırmak için bu dosyayı kaldırın veya Google uygulama parolasını iptal edin.

Varsayılan filtre, doğru gönderen adresiyle birlikte konu satırında “günlük” veya “sabah” ve “bülten” arar. Yanıt ve iletme konuları atlanır. E-posta metni, HTML ve metin katmanı bulunan PDF ekleri desteklenir. Bağlantı içeren bültenler için, yapılandırılan yayıncı alan adındaki doğrudan HTTPS PDF'leri alınır. Tarama görüntülerinde okunabilir metin yoksa ekranda durum belirtilir.

## Karar Ajanı

Karar, İstanbul saatine göre aynı gün gönderilen, alınan ve karar anına kadar okunmuş bültenlerden seçili hisseyi açıkça anan alıntıları kaydeder. Her kurumun o tarihte bilinen son bülteni kullanılır. İki kurum da hisseye açıkça “SAT” veya “AZALT” yönü verirse ve Gmail her iki gönderenin DMARC doğrulamasını bildirirse, aksi halde “AL” veya “GÜÇLÜ AL” olacak sonuç “NÖTR” olarak incelemeye bırakılır. Olumlu bültenler ve diğer yorumlar açıklamaya girer. F, T ve birleşik puan formülü aynıdır. Arşiv kaydı yalnızca kullanılan alıntıları ve zaman damgalarını içerir.

## Sunucu ayarları

Windows başlatıcısı ayarları kendi sürecine aktarır. Kaynak koddan çalıştırmak için ortam değişkenleri kullanılabilir. Bülten bağlantısı yerel sunucu adresinde açılır.

| Değişken | Değer |
| --- | --- |
| `BIST_BULLETIN_IMAP_HOST`, `BIST_BULLETIN_IMAP_PORT` | Gmail için `imap.gmail.com` ve TLS 993. |
| `BIST_BULLETIN_IMAP_USER`, `BIST_BULLETIN_IMAP_PASSWORD` | Gmail adresi ve uygulama parolası. |
| `BIST_BULLETIN_IMAP_FOLDER` | Varsayılan `INBOX` veya Gmail etiketi. |
| `BIST_BULLETIN_OSMANLI_FROM`, `BIST_BULLETIN_INFO_FROM` | Tam gönderen adresleri. |
| `BIST_BULLETIN_OSMANLI_SUBJECT`, `BIST_BULLETIN_INFO_SUBJECT` | Varsayılan filtre yerine aranacak konu parçası. İsteğe bağlıdır. |
| `BIST_BULLETIN_OSMANLI_PDF_HOST`, `BIST_BULLETIN_INFO_PDF_HOST` | İsteğe bağlı, yayına ait tam HTTPS alan adı. |

Genel Bakış'taki bültenler için PostgreSQL gerekmez. Karar Ajanı, kayıtlı teknik ve temel verileri ile PostgreSQL karar arşivini kullanır. [Karar Ajanı kılavuzu](bist-decision-agent.md)
