param([switch]$TarayiciyiAcma, [switch]$FiyatAnahtari, [switch]$BultenPostasi)

$ErrorActionPreference = 'Stop'
$node = Join-Path $PSScriptRoot 'runtime\node.exe'
$baslat = Join-Path $PSScriptRoot 'Baslat.mjs'
if (!(Test-Path -LiteralPath $node -PathType Leaf) -or !(Test-Path -LiteralPath $baslat -PathType Leaf)) {
    throw 'ZIP dosyasını tümüyle ayıkla ve Memobot-Hisse klasöründen yeniden başlat.'
}

function Get-GizliMetin([Security.SecureString]$anahtar) {
    $adres = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($anahtar)
    try {
        [Runtime.InteropServices.Marshal]::PtrToStringBSTR($adres)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($adres)
    }
}

function Save-YerelAyar([string]$dosya, [string]$metin) {
    $klasor = [IO.Path]::GetDirectoryName($dosya)
    [IO.Directory]::CreateDirectory($klasor) | Out-Null
    $gecici = Join-Path $klasor ([Guid]::NewGuid().ToString('N') + '.tmp')
    try {
        [IO.File]::WriteAllText($gecici, $metin)
        if ([IO.File]::Exists($dosya)) {
            [IO.File]::Replace($gecici, $dosya, [System.Management.Automation.Language.NullString]::Value)
        } else {
            [IO.File]::Move($gecici, $dosya)
        }
    } finally {
        [IO.File]::Delete($gecici)
    }
}

function Set-BultenOrtam($ayar) {
    $sifre = ConvertTo-SecureString -String $ayar.Password
    try {
        $env:BIST_BULLETIN_IMAP_HOST = 'imap.gmail.com'
        $env:BIST_BULLETIN_IMAP_USER = $ayar.User
        $env:BIST_BULLETIN_IMAP_PASSWORD = Get-GizliMetin $sifre
        $env:BIST_BULLETIN_IMAP_FOLDER = $ayar.Folder
        $env:BIST_BULLETIN_OSMANLI_FROM = $ayar.Osmanli
        $env:BIST_BULLETIN_OSMANLI_PDF_HOST = $ayar.OsmanliPdf
    } finally {
        $sifre.Dispose()
    }
}

$ayarKlasoru = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Memobot-Hisse' }
$anahtarDosyasi = if ($ayarKlasoru) { Join-Path $ayarKlasoru 'eodhd.dpapi' }
$postaDosyasi = if ($ayarKlasoru) { Join-Path $ayarKlasoru 'bulten-postasi.json' }
$oncekiAnahtar = $env:BIST_EODHD_API_KEY
$postaOrtamAdi = @('BIST_BULLETIN_IMAP_HOST', 'BIST_BULLETIN_IMAP_USER', 'BIST_BULLETIN_IMAP_PASSWORD',
    'BIST_BULLETIN_IMAP_FOLDER', 'BIST_BULLETIN_OSMANLI_FROM', 'BIST_BULLETIN_OSMANLI_PDF_HOST')
$oncekiPosta = @{}
foreach ($ad in $postaOrtamAdi) { $oncekiPosta[$ad] = [Environment]::GetEnvironmentVariable($ad, 'Process') }
$anahtar = $null
try {
    if ($BultenPostasi) {
        if (!$postaDosyasi) { throw 'Windows kullanıcı profilinin yerel veri dizini bulunamadı.' }
        $ayar = @{
            User = (Read-Host 'Bültenlerin geldiği Gmail adresin').Trim()
            Osmanli = (Read-Host 'Osmanlı bülteninin tam gönderen adresi').Trim()
            Folder = (Read-Host 'Gmail klasörü veya etiket adı (Gelen Kutusu için boş bırak)').Trim()
        }
        if (!$ayar.Osmanli) { throw 'Osmanlı bülteninin gönderen adresi gerekli.' }
        Write-Host 'PDF doğrudan e-postaya ekliyse PDF alan adını boş bırak.'
        $ayar.OsmanliPdf = (Read-Host 'Osmanlı e-postasında PDF bağlantısı varsa belge alan adı (isteğe bağlı)').Trim()
        $anahtar = Read-Host 'Gmail uygulama parolan' -AsSecureString
        $ayar.Password = ConvertFrom-SecureString -SecureString $anahtar
        Set-BultenOrtam $ayar
        & $node $baslat '--verify-bulletin-mailbox'
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        Save-YerelAyar $postaDosyasi ($ayar | ConvertTo-Json)
        Write-Host 'Bülten bağlantısı kaydedildi. Baslat.cmd ile Genel Bakış ekranını aç.'
        exit 0
    }

    if ($FiyatAnahtari) {
        if (!$anahtarDosyasi) { throw 'Windows kullanıcı profilinin yerel veri dizini bulunamadı.' }
        $anahtar = Read-Host 'EODHD API anahtarını gir' -AsSecureString
        $env:BIST_EODHD_API_KEY = Get-GizliMetin $anahtar
        & $node $baslat '--verify-eod-key'
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        Save-YerelAyar $anahtarDosyasi (ConvertFrom-SecureString -SecureString $anahtar)
        Write-Host 'Anahtar bu Windows kullanıcısı için kaydedildi. Baslat.cmd ile uygulamayı yeniden aç.'
        exit 0
    }

    if (!$oncekiAnahtar -and $anahtarDosyasi -and [IO.File]::Exists($anahtarDosyasi)) {
        try {
            $anahtar = ConvertTo-SecureString -String ([IO.File]::ReadAllText($anahtarDosyasi))
            $env:BIST_EODHD_API_KEY = Get-GizliMetin $anahtar
        } catch {
            Write-Warning 'Kayıtlı fiyat anahtarı okunamadı. Baslat.cmd -FiyatAnahtari ile bağlantıyı yeniden kur.'
        }
    }
    if (!$env:BIST_BULLETIN_IMAP_HOST -and $postaDosyasi -and [IO.File]::Exists($postaDosyasi)) {
        try {
            Set-BultenOrtam (ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($postaDosyasi)))
        } catch {
            Write-Warning 'Kayıtlı Gmail bağlantısı okunamadı. Baslat.cmd -BultenPostasi ile yeniden kur.'
        }
    }
    if ($TarayiciyiAcma) {
        & $node $baslat '--no-browser'
    } else {
        & $node $baslat
    }
    exit $LASTEXITCODE
} finally {
    $env:BIST_EODHD_API_KEY = $oncekiAnahtar
    foreach ($ad in $postaOrtamAdi) { [Environment]::SetEnvironmentVariable($ad, $oncekiPosta[$ad], 'Process') }
    if ($anahtar) { $anahtar.Dispose() }
}
