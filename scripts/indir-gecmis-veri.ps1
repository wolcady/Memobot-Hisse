[CmdletBinding()]
param(
    [ValidateSet('BIST', 'US', 'Both')][string]$Side = 'Both',
    [string]$Symbols,
    [string]$Start = '2016-01-01',
    [string]$End,
    [ValidateSet('raw', 'split', 'dividend', 'all')][string]$Adjustment = 'raw',
    [ValidateSet('iex', 'sip')][string]$Feed = 'iex',
    [switch]$SpanOnly,
    [switch]$SelfTest
)

# Gecmis veri indirme. Iki taraf AYRI calisir cunku durumlari ayni degil:
#
#   ABD  -- Alpaca'da 'adjustment' acik bir parametre, yani duzeltmesiz ('raw') veri istenebiliyor.
#           Arsiv (us_price_daily) bu commit'te kuruldu; observed_at tasiyor, yani PIT kesimi
#           yapilabiliyor. Indirme burada gercekten iner.
#
#   BIST -- borsapy 0.11.0 kaynagi okundu: adjust=False ham fiyat, actions=True bolunme ve nakit
#           temettu veriyor. Duzeltme esasi arsivde anahtarin parcasi, damga indirme ani.
#           Sermaye islemi kapsami KISMI: BONUS ve RIGHTS bu kaynakta yok.
#           Lisans: V6-ADR-0077 sahip beyanli izin; dogrulanmis saglayici yetkisi degil, yeniden
#           dagitim ve public yayin kapsam disi.
#
# Anahtarlar hicbir yere yazdirilmaz; sifreli baglanti deposundan okunur.

$ErrorActionPreference = 'Stop'
$repo = Resolve-Path (Join-Path $PSScriptRoot '..')

function Invoke-NodeCaptured {
    # Node bazen stderr'a zararsiz tani bilgisi yazar (orn. node:sqlite deneysel uyarisi).
    # $ErrorActionPreference='Stop' ile 2>&1 birlikte kullanilinca PowerShell 5.1 bu satiri
    # sonlandirici hataya cevirir ve gercek cikis kodunu hic goremeyiz. Dogru olan kaynak
    # $LASTEXITCODE'dur (alttaki CLI'nin kendi 0/1/2/3 sozlesmesi); bu yuzden yakalama sirasinda
    # hata tercihi gecici olarak gevsetiliyor, cagiran yine de cikis koduna gore karar veriyor.
    param([string]$ScriptPath, [string[]]$Arguments)
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & node $ScriptPath @Arguments 2>&1
    } finally {
        $ErrorActionPreference = $previous
    }
    [ordered]@{ exitCode = $LASTEXITCODE; output = ($output -join [Environment]::NewLine) }
}

function Invoke-UsBackfill {
    param([string[]]$Arguments)
    $script = Join-Path $repo 'scripts\backfill-us-prices.ts'
    if (-not (Test-Path $script)) { throw "US_BACKFILL_SCRIPT_MISSING: $script" }
    # Cikis kodu anlamlidir: 0 tam, 1 kismi (basarisiz parti var), 2 gecersiz girdi, 3 baglanti yok.
    Invoke-NodeCaptured -ScriptPath $script -Arguments $Arguments
}

function Get-RunPlan {
    param([string]$SideValue, [bool]$Span)
    # Hangi tarafta ne yapilacagi. BIST'te indirme YOK -- bu bir eksiklik degil, olculmemis bir
    # duzeltme esasiyla kalici arsiv yazmayi reddetmektir.
    $plan = [ordered]@{}
    if ($SideValue -in @('US', 'Both')) {
        $plan['US'] = if ($Span) { 'MEASURE_SPAN' } else { 'DOWNLOAD' }
    }
    if ($SideValue -in @('BIST', 'Both')) {
        $plan['BIST'] = if ($Span) { 'MEASURE_SPAN' } else { 'DOWNLOAD' }
    }
    return $plan
}

if ($SelfTest) {
    $both = Get-RunPlan -SideValue 'Both' -Span $false
    if ($both['US'] -ne 'DOWNLOAD') { throw 'SELF_TEST_US_PLAN' }
    if ($both['BIST'] -ne 'DOWNLOAD') { throw 'SELF_TEST_BIST_PLAN' }
    $spanPlan = Get-RunPlan -SideValue 'US' -Span $true
    if ($spanPlan['US'] -ne 'MEASURE_SPAN') { throw 'SELF_TEST_SPAN_PLAN' }
    if ($spanPlan.Contains('BIST')) { throw 'SELF_TEST_SIDE_FILTER' }
    $bistOnly = Get-RunPlan -SideValue 'BIST' -Span $false
    if ($bistOnly.Contains('US')) { throw 'SELF_TEST_SIDE_FILTER_US' }
    'SELF_TEST_PASS'
    return
}

$plan = Get-RunPlan -SideValue $Side -Span ([bool]$SpanOnly)
$report = [ordered]@{ startedUtc = [DateTime]::UtcNow.ToString('o'); plan = $plan; results = [ordered]@{} }

if ($plan.Contains('US')) {
    if ($plan['US'] -eq 'MEASURE_SPAN') {
        $report.results['US'] = Invoke-UsBackfill -Arguments @('--span', '--feed', $Feed, '--adjustment', $Adjustment)
    } else {
        if (-not $Symbols) { throw 'US tarafi icin -Symbols gerekli (ornek: -Symbols AAPL,MSFT)' }
        # -End verilmezse bugune (UTC) kadar istenir; alttaki CLI'nin kendisi hala acik bir
        # tarih bekler (sessiz "simdi" varsayimi yok), yalnizca bu kabukta doldurulur.
        $effectiveEnd = if ($End) { $End } else { [DateTime]::UtcNow.ToString('yyyy-MM-dd') }
        $report.results['US'] = Invoke-UsBackfill -Arguments @(
            '--symbols', $Symbols, '--start', $Start, '--end', $effectiveEnd,
            '--feed', $Feed, '--adjustment', $Adjustment)
    }
}

if ($plan.Contains('BIST')) {
    $script = Join-Path $repo 'scripts\backfill-bist-prices.ts'
    if (-not (Test-Path $script)) { throw "BIST_BACKFILL_SCRIPT_MISSING: $script" }
    if ($plan['BIST'] -eq 'MEASURE_SPAN') {
        $bistArgs = @('--span', '--adjustment', $Adjustment)
    } else {
        if (-not $Symbols) { throw 'BIST tarafi icin -Symbols gerekli (ornek: -Symbols THYAO,ASELS)' }
        $bistArgs = @('--symbols', $Symbols, '--since', $Start, '--adjustment', $Adjustment)
    }
    # Cikis kodu: 0 tam, 1 kismi (cokmus sembol var), 2 gecersiz girdi.
    $report.results['BIST'] = Invoke-NodeCaptured -ScriptPath $script -Arguments $bistArgs
}

$report['finishedUtc'] = [DateTime]::UtcNow.ToString('o')
$report | ConvertTo-Json -Depth 6
