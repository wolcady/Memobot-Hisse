[CmdletBinding()]
param(
    [string]$Proje = 'D:\MemoBot Hisse',
    [switch]$Uygula,
    [switch]$GeriAl
)

$ErrorActionPreference = 'Stop'

try {
    if ($Uygula -and $GeriAl) { throw 'Uygula ve GeriAl seçeneklerinden birini seç.' }
    $git = Get-Command git -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$git) { throw 'Git bulunamadı. YEREL-CODEX.txt dosyasındaki metni yerel Codex oturumunda kullan.' }
    if (!(Test-Path -LiteralPath $Proje -PathType Container)) {
        throw "Proje klasörü bulunamadı. -Proje ile kaynak klasörünü seç. Aranan klasör $Proje"
    }
    $klasor = (Resolve-Path -LiteralPath $Proje).ProviderPath
    $manifest = Join-Path $klasor 'package.json'
    if (!(Test-Path -LiteralPath $manifest -PathType Leaf)) {
        throw 'Kaynak klasöründe package.json bulunamadı. YEREL-CODEX.txt dosyasını kullan.'
    }
    $paket = Get-Content -LiteralPath $manifest -Encoding UTF8 -Raw | ConvertFrom-Json
    if ($paket.name -ne 'memobot-hisse') { throw 'Memobot Hisse kaynak klasörünü seç.' }
    $yama = Join-Path $PSScriptRoot 'Osmanli-Tek-Bulten.patch'
    if (!(Test-Path -LiteralPath $yama -PathType Leaf)) {
        throw 'Osmanli-Tek-Bulten.patch bulunamadı. ZIP içindeki dosyaları birlikte ayıkla.'
    }

    $gitDizini = Join-Path ([IO.Path]::GetTempPath()) ('memobot-git-' + [Guid]::NewGuid().ToString('N'))
    $secenekler = @('-C', $klasor, '--git-dir', $gitDizini, '--work-tree', $klasor, 'apply', '--ignore-space-change')
    if ($GeriAl) { $secenekler += '--reverse' }
    & $git.Source @secenekler --check -- $yama
    if ($LASTEXITCODE -ne 0) {
        throw 'Yama bu kaynakla eşleşmedi. Osmanli-Tek-Bulten.patch ve YEREL-CODEX.txt dosyalarını yerel Codex oturumunda kullan.'
    }
    if ($Uygula -or $GeriAl) {
        & $git.Source @secenekler -- $yama
        if ($LASTEXITCODE -ne 0) { throw 'Yama işlemi başarısız oldu.' }
        if ($GeriAl) { Write-Host 'Yama geri alındı.' }
        else { Write-Host 'Osmanlı yaması kaynak dosyalara uygulandı.' }
        Write-Host 'Arayüzü yeniden derle ve Memobot Hisse uygulamasını yeniden başlat.'
    } else {
        Write-Host 'Uyumluluk kontrolü başarılı. Kaynaklara uygulamak için Yama.cmd -Uygula komutunu çalıştır.'
    }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
