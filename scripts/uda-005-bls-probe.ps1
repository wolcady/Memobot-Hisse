[CmdletBinding()]
param([switch]$LiveProbe)

# One public BLS GET only. No key, no retries, no disk archive.
$ErrorActionPreference = 'Stop'
function Get-BlsSummary($Response) {
    if ($Response.status -ne 'REQUEST_SUCCEEDED') { throw 'BLS_REQUEST_NOT_SUCCEEDED' }
    $series = @($Response.Results.series)
    if ($series.Count -ne 1 -or $series[0].seriesID -ne 'CUUR0000SA0') { throw 'UNEXPECTED_SERIES' }
    $periods = @($series[0].data | Where-Object { $_.period -match '^M(0[1-9]|1[0-2])$' })
    if ($periods.Count -eq 0) { throw 'NO_MONTHLY_OBSERVATIONS' }
    $labels = @($periods | ForEach-Object { '{0}-{1}' -f $_.year, $_.period.Substring(1) } | Sort-Object)
    if (@($labels | Sort-Object -Unique).Count -ne $labels.Count) { throw 'DUPLICATE_MONTH' }
    $validCount = @($periods | Where-Object { $_.value -match '^-?\d+(\.\d+)?$' }).Count
    $missingCount = @($periods | Where-Object { $_.value -eq '-' }).Count
    if ($validCount + $missingCount -ne $labels.Count) { throw 'UNEXPECTED_VALUE' }
    [ordered]@{ series = 'CUUR0000SA0'; monthlyCount = $labels.Count; numericCount = $validCount; missingCount = $missingCount; firstMonth = $labels[0]; lastMonth = $labels[-1]; vintageVerified = $false; entitlementVerified = $false }
}
if (-not $LiveProbe) {
    $fixture = '{"status":"REQUEST_SUCCEEDED","Results":{"series":[{"seriesID":"CUUR0000SA0","data":[{"year":"2025","period":"M02","value":"-"},{"year":"2025","period":"M01","value":"0"},{"year":"2025","period":"M13","value":"2"}]}]}}' | ConvertFrom-Json
    $result = Get-BlsSummary $fixture
    if ($result.monthlyCount -ne 2 -or $result.numericCount -ne 1 -or $result.missingCount -ne 1 -or $result.firstMonth -ne '2025-01' -or $result.lastMonth -ne '2025-02') { throw 'SELF_TEST_FAILED' }
    'SELF_TEST_PASS'
    return
}
$start = [System.Diagnostics.Stopwatch]::StartNew()
try {
    $response = Invoke-RestMethod -Method Get -Uri 'https://api.bls.gov/publicAPI/v2/timeseries/data/CUUR0000SA0' -TimeoutSec 30
    $summary = Get-BlsSummary $response
    [ordered]@{ outcome = 'PROBE_COMPLETE_NOT_ENTITLEMENT_PROOF'; elapsedMs = $start.ElapsedMilliseconds; observedUtc = [DateTime]::UtcNow.ToString('o'); summary = $summary } | ConvertTo-Json -Depth 4
} catch {
    # Do not dump provider bodies. A failed request is not proof of entitlement denial.
    [ordered]@{ outcome = 'PROBE_FAILED'; elapsedMs = $start.ElapsedMilliseconds; errorType = $_.Exception.GetType().Name } | ConvertTo-Json
    exit 1
}
