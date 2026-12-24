<#
.SYNOPSIS
V6-OPS-001 host baseline measurement — read-only, no network, no bot required.

.DESCRIPTION
Measures the target-host facts that scripts/measure-hisse-resources.ps1 cannot:
physical specs, per-drive capacity and free space, real GPU VRAM via nvidia-smi,
CPU package power/temperature where exposed, and a bounded CPU load sample.

Unlike measure-hisse-resources.ps1 this script does NOT require the Hisse server
to be listening on port 3017, so it can run before the software environment is
set up. It is the host half of the V6-XPH-0001 retest_plan ("Fiziksel specs, CPU
package power/sicaklik/throttling, CPU/RAM/VRAM/disk/worker/latency olcumu");
the per-process and live-decision-latency half still needs the bot running and
stays with measure-hisse-resources.ps1.

Honesty rules, matching shared/host-measurement-contract.ts:
  - Anything not actually measurable is reported as the string UNKNOWN.
    A fabricated 0 is never emitted.
  - source is always TARGET_HOST because this script only runs on the host.
    RESOURCE_BASELINE.md: "CI runner degerleri gercek PC olcumu sayilmaz" — do
    not run this in CI and present the output as a host measurement.
  - assessment is fixed to OBSERVATION_NOT_ACCEPTANCE. This script does not
    accept anything, does not activate anything and changes no budget.

Reads only. Writes a single JSON file to the path you give (default: your TEMP).
Sends nothing anywhere. Does not touch the repo, the registers, V5 or Main.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\measure-host-baseline.ps1

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\measure-host-baseline.ps1 -LoadSeconds 60
#>
[CmdletBinding()]
param(
    [ValidateRange(0, 600)][int]$LoadSeconds = 30,
    [ValidateRange(2, 60)][int]$IntervalSeconds = 2,
    [string]$OutputPath = (Join-Path $env:TEMP ("memobot-host-baseline-{0}.json" -f (Get-Date -Format 'yyyyMMdd-HHmmss')))
)
$ErrorActionPreference = 'Stop'

function Try-Measure {
    param([scriptblock]$Block)
    # Any metric we cannot genuinely read comes back as the string UNKNOWN,
    # never as a zero or an invented default.
    try {
        $v = & $Block
        if ($null -eq $v) { return 'UNKNOWN' }
        return $v
    } catch { return 'UNKNOWN' }
}

Write-Host '=== MemoBot Hisse — V6-OPS-001 host baseline (read-only) ===' -ForegroundColor Cyan
Write-Host 'Nothing is sent anywhere. No activation, no budget change.' -ForegroundColor DarkGray
Write-Host ''

# --- 1. Physical specs -------------------------------------------------------
Write-Host '[1/6] Physical specs...'
$cs  = Try-Measure { Get-CimInstance Win32_ComputerSystem }
$cpu = Try-Measure { Get-CimInstance Win32_Processor | Select-Object -First 1 }
$os  = Try-Measure { Get-CimInstance Win32_OperatingSystem }

$specs = [ordered]@{
    cpuName            = Try-Measure { $cpu.Name.Trim() }
    physicalCores      = Try-Measure { [int]$cpu.NumberOfCores }
    logicalProcessors  = Try-Measure { [int]$cpu.NumberOfLogicalProcessors }
    maxClockMHz        = Try-Measure { [int]$cpu.MaxClockSpeed }
    totalRamGiB        = Try-Measure { [math]::Round([double]$cs.TotalPhysicalMemory / 1GB, 2) }
    freeRamGiB         = Try-Measure { [math]::Round([double]$os.FreePhysicalMemory * 1KB / 1GB, 2) }
    osCaption          = Try-Measure { $os.Caption }
    osBuild            = Try-Measure { $os.BuildNumber }
}

# --- 2. Memory modules and configured speed ----------------------------------
Write-Host '[2/6] Memory modules...'
$memoryModules = Try-Measure {
    @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {
        [ordered]@{
            bank          = $_.BankLabel
            capacityGiB   = [math]::Round([double]$_.Capacity / 1GB, 2)
            configuredMHz = [int]$_.ConfiguredClockSpeed
        }
    })
}

# --- 3. Per-drive capacity and free space ------------------------------------
# This settles the open F: discrepancy: the plan assumed 464 GB active SATA but
# an earlier check observed a 240 GB Kingston A400. Until this is reconciled the
# 150 GB hot-disk budget is not proven satisfiable.
Write-Host '[3/6] Drive capacity and free space...'
$drives = Try-Measure {
    @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
        [ordered]@{
            drive        = $_.DeviceID
            label        = $_.VolumeName
            sizeGB       = [math]::Round([double]$_.Size / 1e9, 1)
            sizeGiB      = [math]::Round([double]$_.Size / 1GB, 1)
            freeGB       = [math]::Round([double]$_.FreeSpace / 1e9, 1)
            freeGiB      = [math]::Round([double]$_.FreeSpace / 1GB, 1)
            freePercent  = if ($_.Size -gt 0) { [math]::Round(100 * [double]$_.FreeSpace / [double]$_.Size, 1) } else { 'UNKNOWN' }
        }
    })
}

$physicalDisks = Try-Measure {
    @(Get-PhysicalDisk | ForEach-Object {
        [ordered]@{
            friendlyName = $_.FriendlyName
            mediaType    = "$($_.MediaType)"
            busType      = "$($_.BusType)"
            sizeGB       = [math]::Round([double]$_.Size / 1e9, 1)
            healthStatus = "$($_.HealthStatus)"
        }
    })
}

$smartPredictFail = Try-Measure {
    @(Get-CimInstance -Namespace root\wmi -ClassName MSStorageDriver_FailurePredictStatus | ForEach-Object {
        [ordered]@{ instance = $_.InstanceName; predictFailure = [bool]$_.PredictFailure }
    })
}

# --- 4. GPU and real VRAM via nvidia-smi -------------------------------------
# measure-hisse-resources.ps1 reports gpuVram as UNKNOWN_WDDM_NOT_MEASURED
# because per-process VRAM is not exposed under WDDM. nvidia-smi gives the real
# device total/used, which is what the 3 GiB Hisse budget is checked against.
Write-Host '[4/6] GPU / VRAM...'
$gpu = Try-Measure {
    $smi = Get-Command nvidia-smi -ErrorAction SilentlyContinue
    if (-not $smi) { return $null }
    $raw = & nvidia-smi --query-gpu=name,memory.total,memory.used,memory.free,temperature.gpu,utilization.gpu,driver_version `
                        --format=csv,noheader,nounits 2>$null
    if (-not $raw) { return $null }
    @($raw | ForEach-Object {
        $f = $_ -split '\s*,\s*'
        [ordered]@{
            name           = $f[0]
            vramTotalGiB   = [math]::Round([double]$f[1] / 1024, 2)
            vramUsedGiB    = [math]::Round([double]$f[2] / 1024, 2)
            vramFreeGiB    = [math]::Round([double]$f[3] / 1024, 2)
            temperatureC   = [int]$f[4]
            utilPercent    = [int]$f[5]
            driverVersion  = $f[6]
        }
    })
}

# --- 5. CPU package power / temperature / throttling -------------------------
# Windows exposes none of these reliably without a vendor driver. We try the
# OpenHardwareMonitor/LibreHardwareMonitor WMI namespace if it happens to be
# running, and otherwise report UNKNOWN rather than guessing. HWiNFO remains the
# reference for package power and per-core temperature.
Write-Host '[5/6] CPU package power / temperature (best effort)...'
$thermal = [ordered]@{
    packagePowerW   = Try-Measure {
        $s = Get-CimInstance -Namespace root\OpenHardwareMonitor -ClassName Sensor -ErrorAction Stop |
             Where-Object { $_.SensorType -eq 'Power' -and $_.Name -match 'Package' } | Select-Object -First 1
        if ($s) { [math]::Round([double]$s.Value, 1) } else { $null }
    }
    packageTempC    = Try-Measure {
        $s = Get-CimInstance -Namespace root\OpenHardwareMonitor -ClassName Sensor -ErrorAction Stop |
             Where-Object { $_.SensorType -eq 'Temperature' -and $_.Name -match 'Package' } | Select-Object -First 1
        if ($s) { [math]::Round([double]$s.Value, 1) } else { $null }
    }
    acpiThermalZoneC = Try-Measure {
        $z = Get-CimInstance -Namespace root\wmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | Select-Object -First 1
        if ($z) { [math]::Round(([double]$z.CurrentTemperature / 10) - 273.15, 1) } else { $null }
    }
    note = 'HWiNFO remains the reference for package power, per-core temperature and throttling flags; UNKNOWN here does not mean absent.'
}

# --- 6. Bounded CPU load sample ----------------------------------------------
# A short, bounded sample of machine-wide CPU so a P95 exists at all. This is a
# host observation, not the per-process live/research split, and not the live
# decision latency — both of those need the bot running.
Write-Host ("[6/6] CPU sampling for {0}s..." -f $LoadSeconds)
$cpuSamples = New-Object System.Collections.Generic.List[double]
if ($LoadSeconds -gt 0) {
    $deadline = (Get-Date).AddSeconds($LoadSeconds)
    while ((Get-Date) -lt $deadline) {
        $v = Try-Measure {
            (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
        }
        if ($v -ne 'UNKNOWN' -and $null -ne $v) { $cpuSamples.Add([double]$v) }
        Start-Sleep -Seconds $IntervalSeconds
    }
}
function Get-Pct {
    param([double[]]$Values, [double]$P)
    if (-not $Values -or $Values.Count -eq 0) { return 'UNKNOWN' }
    $sorted = @($Values | Sort-Object)
    $idx = [math]::Ceiling($P / 100 * $sorted.Count) - 1
    if ($idx -lt 0) { $idx = 0 }
    return [math]::Round($sorted[$idx], 1)
}
$cpuLoad = [ordered]@{
    sampleCount  = $cpuSamples.Count
    meanPercent  = if ($cpuSamples.Count) { [math]::Round(($cpuSamples | Measure-Object -Average).Average, 1) } else { 'UNKNOWN' }
    p95Percent   = Get-Pct -Values $cpuSamples.ToArray() -P 95
    peakPercent  = if ($cpuSamples.Count) { [math]::Round(($cpuSamples | Measure-Object -Maximum).Maximum, 1) } else { 'UNKNOWN' }
    scope        = 'MACHINE_WIDE_NOT_PROCESS_SCOPED'
}

# --- Report ------------------------------------------------------------------
$report = [ordered]@{
    schema            = 'hisse-host-baseline-v1'
    generatedUtc      = (Get-Date).ToUniversalTime().ToString('o')
    source            = 'TARGET_HOST'
    assessment        = 'OBSERVATION_NOT_ACCEPTANCE'
    measuredBy        = 'scripts/measure-host-baseline.ps1'
    specs             = $specs
    memoryModules     = $memoryModules
    logicalDrives     = $drives
    physicalDisks     = $physicalDisks
    smartPredictFail  = $smartPredictFail
    gpu               = $gpu
    thermal           = $thermal
    cpuLoad           = $cpuLoad
    notMeasuredHere   = @(
        'Per-process live/research RAM split (needs the bot running: scripts/measure-hisse-resources.ps1)',
        'Live decision latency and queue age (needs the bot running)',
        'Heavy worker / native thread budget enforcement under real load',
        'Per-process GPU VRAM under WDDM',
        'Sustained thermal behaviour and throttling flags under a real load test'
    )
}

$json = $report | ConvertTo-Json -Depth 8
Set-Content -LiteralPath $OutputPath -Value $json -Encoding UTF8

Write-Host ''
Write-Host '=== Summary ===' -ForegroundColor Cyan
Write-Host ("CPU            : {0} ({1}C/{2}T)" -f $specs.cpuName, $specs.physicalCores, $specs.logicalProcessors)
Write-Host ("RAM            : {0} GiB total, {1} GiB free" -f $specs.totalRamGiB, $specs.freeRamGiB)
if ($gpu -ne 'UNKNOWN' -and $gpu) {
    foreach ($g in $gpu) { Write-Host ("GPU            : {0} — VRAM {1} GiB total / {2} GiB used" -f $g.name, $g.vramTotalGiB, $g.vramUsedGiB) }
} else {
    Write-Host 'GPU            : UNKNOWN (nvidia-smi not found on PATH)'
}
if ($drives -ne 'UNKNOWN' -and $drives) {
    foreach ($d in $drives) { Write-Host ("Drive {0,-3}      : {1} GB total, {2} GB free ({3}%)" -f $d.drive, $d.sizeGB, $d.freeGB, $d.freePercent) }
}
Write-Host ("CPU load       : mean {0}% / P95 {1}% / peak {2}% over {3} samples" -f $cpuLoad.meanPercent, $cpuLoad.p95Percent, $cpuLoad.peakPercent, $cpuLoad.sampleCount)
Write-Host ''
Write-Host ("Report written : {0}" -f $OutputPath) -ForegroundColor Green
Write-Host 'This is an observation, not an acceptance. No component was activated.' -ForegroundColor DarkGray
Write-Host 'Paste the summary above (or the JSON) back into the chat.' -ForegroundColor DarkGray
