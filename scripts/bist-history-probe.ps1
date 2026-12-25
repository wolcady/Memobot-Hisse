[CmdletBinding()]
param([switch]$LiveProbe, [string]$Symbol = 'THYAO', [string]$Start = '2015-01-01')

# BIST gecmis veri indirmesi oncesi olcum. Hicbir sey arsivlenmez, hicbir tabloya yazilmaz.
# Tek amaci: indirilecek fiyatlarin duzeltilmis mi duzeltilmemis mi oldugunu olcmek.
# Gerekce icin scripts/bist_history_probe.py basligina bakin.
$ErrorActionPreference = 'Stop'

function Get-ProbeSummary($Probe) {
    if (-not $Probe.outcome) { throw 'NO_OUTCOME' }
    if ($Probe.outcome -ne 'PROBE_COMPLETE_NOT_AN_ARCHIVE_WRITE') {
        return [ordered]@{ outcome = $Probe.outcome; usable = $false; reason = 'PROBE_DID_NOT_COMPLETE' }
    }
    $ticker = $Probe.signature.Ticker
    if (-not $ticker.present) { throw 'TICKER_MISSING' }
    $canRequestRaw = [bool]$ticker.acceptsAutoAdjust
    $adj = $Probe.adjustment

    # Karar tablosu. "Bilinmiyor" ile "duzeltme yok" ayri sonuclardir ve birlestirilmez.
    if (-not $canRequestRaw) {
        $verdict = 'ADJUSTED_ONLY'
        $stamp = 'OBSERVED_MUST_BE_DOWNLOAD_TIME'
    } elseif ($null -eq $adj.firstCloseDiffers) {
        $verdict = 'UNDETERMINED_NO_COMPARABLE_ROWS'
        $stamp = 'UNKNOWN'
    } elseif ($adj.firstCloseDiffers) {
        $verdict = 'RAW_AVAILABLE_AND_DIFFERS'
        $stamp = 'OBSERVED_MAY_BE_SESSION_CLOSE_IF_RAW_USED'
    } else {
        $verdict = 'RAW_AVAILABLE_NO_ACTION_IN_RANGE'
        $stamp = 'OBSERVED_MAY_BE_SESSION_CLOSE_IF_RAW_USED'
    }

    [ordered]@{
        outcome          = $Probe.outcome
        symbol           = $adj.symbol
        start            = $adj.start
        adjustedRows     = $adj.adjustedRows
        adjustedFirstDay = $adj.adjustedFirstDay
        acceptsAutoAdjust = $canRequestRaw
        acceptsActions   = [bool]$ticker.acceptsActions
        adjustmentRatio  = $adj.adjustmentRatio
        verdict          = $verdict
        observedStamping = $stamp
        archiveWritten   = $false
    }
}

if (-not $LiveProbe) {
    # Fixture: duzeltmesiz indirme destekleniyor ve seri gercekten farkli.
    $fixture = @'
{"outcome":"PROBE_COMPLETE_NOT_AN_ARCHIVE_WRITE",
 "signature":{"Ticker":{"present":true,"parameters":["self","period","interval","start","auto_adjust"],
 "acceptsAutoAdjust":true,"acceptsActions":false}},
 "adjustment":{"symbol":"TEST","start":"2015-01-01","adjustedRows":120,"adjustedFirstDay":"2015-01-02",
 "adjustedFirstClose":10.0,"unadjustedFirstClose":20.0,"firstCloseDiffers":true,"adjustmentRatio":2.0}}
'@ | ConvertFrom-Json
    $result = Get-ProbeSummary $fixture
    if ($result.verdict -ne 'RAW_AVAILABLE_AND_DIFFERS') { throw 'SELF_TEST_FAILED_VERDICT' }
    if ($result.adjustmentRatio -ne 2.0) { throw 'SELF_TEST_FAILED_RATIO' }
    if ($result.archiveWritten -ne $false) { throw 'SELF_TEST_FAILED_ARCHIVE_FLAG' }

    # Ikinci fixture: secenek yok -> duzeltilmis seriyle yetinilir, damga indirme ani olmalidir.
    $noOption = @'
{"outcome":"PROBE_COMPLETE_NOT_AN_ARCHIVE_WRITE",
 "signature":{"Ticker":{"present":true,"parameters":["self","period","interval","start"],
 "acceptsAutoAdjust":false,"acceptsActions":false}},
 "adjustment":{"symbol":"TEST","start":"2015-01-01","adjustedRows":120,"unadjusted":"PARAMETER_NOT_SUPPORTED"}}
'@ | ConvertFrom-Json
    $second = Get-ProbeSummary $noOption
    if ($second.verdict -ne 'ADJUSTED_ONLY') { throw 'SELF_TEST_FAILED_ADJUSTED_ONLY' }
    if ($second.observedStamping -ne 'OBSERVED_MUST_BE_DOWNLOAD_TIME') { throw 'SELF_TEST_FAILED_STAMP' }
    'SELF_TEST_PASS'
    return
}

$python = Join-Path $PSScriptRoot '..\runtime\borsapy-venv\Scripts\python.exe'
if (-not (Test-Path $python)) { throw "BORSAPY_PYTHON_MISSING: $python" }
$probe = Join-Path $PSScriptRoot 'bist_history_probe.py'
$start = [System.Diagnostics.Stopwatch]::StartNew()
$raw = & $python $probe $Symbol $Start
if ($LASTEXITCODE -ne 0) { throw "PROBE_EXIT_$LASTEXITCODE" }
$summary = Get-ProbeSummary ($raw | ConvertFrom-Json)
[ordered]@{ elapsedMs = $start.ElapsedMilliseconds; observedUtc = [DateTime]::UtcNow.ToString('o'); summary = $summary } | ConvertTo-Json -Depth 4
