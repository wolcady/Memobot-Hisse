param([switch]$AuthorizedLocalTest,[switch]$HistoryOnly)
$ErrorActionPreference = 'Stop'
if (-not $AuthorizedLocalTest) { throw 'Explicit local test authorization required.' }
$key = Read-Host 'Alpaca PAPER Key ID (masked)' -AsSecureString
$secret = Read-Host 'Alpaca PAPER Secret Key (masked)' -AsSecureString
$kp = [IntPtr]::Zero
$sp = [IntPtr]::Zero
try {
  $kp = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($key)
  $sp = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
  $payload = @{key=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($kp); secret=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($sp)} | ConvertTo-Json -Compress
  $probeArgs = @('--authorized-local-test','--stdin')
  if ($HistoryOnly) { $probeArgs += '--history-only' }
  $payload | & node (Join-Path $PSScriptRoot 'uda-001-local-probe.mjs') @probeArgs
  $code = $LASTEXITCODE
} finally {
  $payload = $null
  if ($kp -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($kp) }
  if ($sp -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($sp) }
  $key.Dispose()
  $secret.Dispose()
}
exit $code
