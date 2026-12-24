# V6-OPS-005 / V6-XPH-0022 - local READ-ONLY target host inventory.
#
# This script installs nothing, upgrades nothing, writes nothing outside its own
# report file and starts no service. It only reads what is already on the host:
# OS build, Node and npm versions, the configured Python environments and their
# installed package sets, and whether each environment still satisfies its own
# manifest.
#
# Why read-only matters: an inventory taken from a run that installed packages
# describes what that run produced, not what was already there. The first
# watchdog start on this host installed about 130 packages, so that run's list is
# not valid inventory evidence. This script never does that.
#
# Usage (PowerShell, from anywhere):
#   powershell -ExecutionPolicy Bypass -File scripts\inventory-target-host.ps1 -RepoRoot F:\Bots\Memobot-Hisse
#
# Output: runtime/inventory/target-host-<timestamp>.json
# The report contains versions and package names only. No credentials, no
# account data, no file contents, no paths outside the repository root.

param(
  [Parameter(Mandatory = $true)][string]$RepoRoot
)

$ErrorActionPreference = 'Stop'

function Safe {
  param([scriptblock]$Block)
  try { & $Block } catch { 'UNKNOWN' }
}

if (-not (Test-Path -LiteralPath $RepoRoot)) { throw "RepoRoot not found: $RepoRoot" }
Set-Location -LiteralPath $RepoRoot

$startedUtc = (Get-Date).ToUniversalTime().ToString('o')

# --- host ------------------------------------------------------------------
$os = Safe { (Get-CimInstance Win32_OperatingSystem).Caption + ' ' + (Get-CimInstance Win32_OperatingSystem).BuildNumber }
$nodeVersion = Safe { (& node --version) 2>$null }
$npmVersion = Safe { (& npm --version) 2>$null }

# --- python environments (read-only) ---------------------------------------
$configPath = Join-Path $RepoRoot 'runtime\watchdog\python-environments.json'
$environments = @(
  @{ key = 'BORSAPY_PYTHON'; manifest = 'requirements-borsapy.txt' },
  @{ key = 'MEMOBOT_US_RESEARCH_PYTHON'; manifest = 'requirements-us-research.txt' }
)

$pythonReport = @()
$saved = $null
if (Test-Path -LiteralPath $configPath) {
  $saved = Safe { Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json }
}

foreach ($env in $environments) {
  $key = $env.key
  $manifest = $env.manifest
  $exe = 'UNKNOWN'
  if ($saved -and $saved.PSObject.Properties.Name -contains $key) {
    $candidate = $saved.$key.path
    if ($candidate -and (Test-Path -LiteralPath $candidate)) { $exe = $candidate }
  }

  $pythonVersion = 'UNKNOWN'
  $packageCount = -1
  $packages = @()
  $manifestVerified = $false
  $manifestOutput = 'NOT_RUN'

  if ($exe -ne 'UNKNOWN') {
    $pythonVersion = Safe { (& $exe -I -c "import sys; print(sys.version.split()[0])") 2>$null }
    $listed = Safe {
      & $exe -I -c "import json,importlib.metadata as m; print(json.dumps(sorted({(d.metadata['Name'] or '') + '==' + d.version for d in m.distributions() if d.metadata['Name']})))" 2>$null
    }
    if ($listed -ne 'UNKNOWN' -and $listed) {
      $parsed = Safe { $listed | ConvertFrom-Json }
      if ($parsed -ne 'UNKNOWN') { $packages = @($parsed); $packageCount = $packages.Count }
    }
    # Read-only manifest check: the verifier only reads metadata, it never installs.
    $verifier = Join-Path $RepoRoot 'scripts\v6-python-requirements.py'
    if (Test-Path -LiteralPath $verifier) {
      $manifestOutput = Safe { (& $exe -I $verifier $manifest 2>&1) | Out-String }
      $manifestVerified = ($LASTEXITCODE -eq 0)
    }
  }

  $pythonReport += [ordered]@{
    name             = $key
    manifest         = $manifest
    pythonVersion    = $pythonVersion
    packageCount     = $packageCount
    packages         = $packages
    manifestVerified = $manifestVerified
    manifestOutput   = ($manifestOutput -replace '\s+', ' ').Trim()
  }
}

# --- npm: installed vs lockfile (read-only) --------------------------------
$npmLsRaw = Safe { (& npm ls --all --json --package-lock-only=false 2>$null) | Out-String }
$npmAudit = Safe { (& npm audit --json 2>$null) | Out-String }

$auditTotals = 'UNKNOWN'
if ($npmAudit -ne 'UNKNOWN' -and $npmAudit) {
  $auditParsed = Safe { $npmAudit | ConvertFrom-Json }
  if ($auditParsed -ne 'UNKNOWN' -and $auditParsed.metadata) {
    $v = $auditParsed.metadata.vulnerabilities
    $auditTotals = [ordered]@{
      info = $v.info; low = $v.low; moderate = $v.moderate; high = $v.high; critical = $v.critical; total = $v.total
    }
  }
}

$installedCount = -1
if ($npmLsRaw -ne 'UNKNOWN' -and $npmLsRaw) {
  $lsParsed = Safe { $npmLsRaw | ConvertFrom-Json }
  if ($lsParsed -ne 'UNKNOWN' -and $lsParsed.dependencies) {
    $installedCount = ($lsParsed.dependencies.PSObject.Properties | Measure-Object).Count
  }
}

# --- report ----------------------------------------------------------------
$report = [ordered]@{
  schema                    = 'ops005-target-host-inventory-v1'
  source                    = 'TARGET_HOST'
  assessment                = 'OBSERVATION_ONLY_NOT_TARGET_ACCEPTANCE'
  installedDuringCollection = $false
  startedUtc                = $startedUtc
  os                        = $os
  nodeVersion               = $nodeVersion
  npmVersion                = $npmVersion
  npmTopLevelDependencies   = $installedCount
  npmAuditTotals            = $auditTotals
  pythonEnvironments        = $pythonReport
  notRecorded               = @(
    'no credentials, tokens or account data',
    'no file contents and no paths outside the repository root',
    'no market, broker or trade data'
  )
}

$outDir = Join-Path $RepoRoot 'runtime\inventory'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
$outPath = Join-Path $outDir ("target-host-$stamp.json")
$report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $outPath -Encoding UTF8

Write-Output "OPS-005 INVENTORY written: $outPath"
Write-Output ("OS: {0}" -f $os)
Write-Output ("Node: {0}  npm: {1}  npm top-level deps: {2}" -f $nodeVersion, $npmVersion, $installedCount)
foreach ($item in $pythonReport) {
  Write-Output ("{0}: python {1}, {2} packages, manifestVerified={3}" -f $item.name, $item.pythonVersion, $item.packageCount, $item.manifestVerified)
}
Write-Output "Nothing was installed, upgraded or started by this script."
