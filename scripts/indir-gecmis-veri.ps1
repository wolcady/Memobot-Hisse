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
#   BIST -- borsapy gunluk serisi bolunmeye gore duzeltilmis (borsapy_reader.py:256 kendi yorumu).
#           Duzeltmesiz istenebiliyor mu HENUZ OLCULMEDI. research_prices write-once oldugu icin
#           yanlis damgalanmis bir indirme kalicidir; bu yuzden BIST tarafinda bu komut once OLCER
#           ve hicbir sey indirmez. Olcum sonucuna gore indirme ayri bir adimdir.
#
# Anahtarlar hicbir yere yazdirilmaz; sifreli baglanti deposundan okunur.

$ErrorActionPreference = 'Stop'
$repo = Resolve-Path (Join-Path $PSScriptRoot '..')

function Invoke-UsBackfill {
    param([string[]]$Arguments)
    $script = Join-Path $repo 'scripts\backfill-us-prices.ts'
    if (-not (Test-Path $script)) { throw "US_BACKFILL_SCRIPT_MISSING: $script" }
    $output = & node $script @Arguments 2>&1
    $code = $LASTEXITCODE
    # Cikis kodu anlamlidir: 0 tam, 1 kismi (basarisiz parti var), 2 gecersiz girdi, 3 baglanti yok.
    [ordered]@{ exitCode = $code; output = ($output -join [Environment]::NewLine) }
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
        $plan['BIST'] = 'PROBE_ONLY_ADJUSTMENT_UNMEASURED'
    }
    return $plan
}

if ($SelfTest) {
    $both = Get-RunPlan -SideValue 'Both' -Span $false
    if ($both['US'] -ne 'DOWNLOAD') { throw 'SELF_TEST_US_PLAN' }
    if ($both['BIST'] -ne 'PROBE_ONLY_ADJUSTMENT_UNMEASURED') { throw 'SELF_TEST_BIST_PLAN' }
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
        if (-not $End) { throw 'US tarafi icin -End gerekli (ornek: -End 2026-12-24)' }
        $report.results['US'] = Invoke-UsBackfill -Arguments @(
            '--symbols', $Symbols, '--start', $Start, '--end', $End,
            '--feed', $Feed, '--adjustment', $Adjustment)
    }
}

if ($plan.Contains('BIST')) {
    # Olcum, indirme degil. Sonucu 'verdict' alaninda; ADJUSTED_ONLY cikarsa duzeltmesiz seri
    # alinamiyor demektir ve gecmise tarihli damga kullanilamaz.
    $probe = Join-Path $PSScriptRoot 'bist-history-probe.ps1'
    if (-not (Test-Path $probe)) { throw "BIST_PROBE_MISSING: $probe" }
    $report.results['BIST'] = [ordered]@{
        note   = 'Olcum yapildi, hicbir sey arsivlenmedi.'
        probe  = (& $probe -LiveProbe -Start $Start | Out-String).Trim()
    }
}

$report['finishedUtc'] = [DateTime]::UtcNow.ToString('o')
$report | ConvertTo-Json -Depth 6
