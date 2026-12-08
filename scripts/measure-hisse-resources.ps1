[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$RepoRoot,
    [ValidateRange(1,65535)][int]$Port=3017,
    [ValidateRange(10,3600)][int]$DurationSeconds=120,
    [ValidateRange(2,60)][int]$IntervalSeconds=5,
    [string]$OutputPath=(Join-Path $env:TEMP ("memobot-hisse-resource-{0}.json" -f (Get-Date -Format 'yyyyMMdd-HHmmss'))),
    [switch]$SkipDisk
)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $RepoRoot).Path.TrimEnd('\')
if (-not (Test-Path -LiteralPath (Join-Path $root 'server\main.ts'))) { throw 'RepoRoot must be the MemoBot Hisse repository.' }
if ($Port -eq 8787) { throw 'Port 8787 belongs to Memobot Kripto.' }
$logical=[int](Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors
if ($logical -lt 1) { throw 'Cannot determine logical CPU count.' }
function Get-BotSnapshot {
    $rows=@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine,CreationDate)
    $byId=@{}; foreach($r in $rows){ $byId[[int]$r.ProcessId]=$r }
    $listeners=@(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
    $ids=New-Object 'System.Collections.Generic.HashSet[int]'
    # Require a unique listener with a Node command matching the Hisse server.
    if($listeners.Count -ne 1){ return $null }
    $owner=[int]$listeners[0]
    $r=$byId[$owner]
    if(!$r -or $r.Name -notmatch '^node(\.exe)?$' -or $r.CommandLine -notmatch 'server[\\/]main\.ts'){return $null}
    # Relative paths alone cannot prove repo identity; require absolute root in
    # command line of listener or watchdog, or explicit caller confirmation via
    # unique port and matching server entry point. Mark evidence in report.
    $identity='port+node-entrypoint'
    if($r.CommandLine.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0){$identity='absolute-repo-path'}
    [void]$ids.Add($owner)
    $parent=$byId[[int]$r.ParentProcessId]
    if($parent -and $parent.Name -match '^node(\.exe)?$' -and $parent.CommandLine -match 'scripts[\\/]watchdog\.mjs' -and $parent.CreationDate -le $r.CreationDate){
        [void]$ids.Add([int]$parent.ProcessId)
        if($parent.CommandLine.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0){$identity='absolute-repo-path'}
    }
    do {
        $changed=$false
        foreach($r in $rows){
            if($ids.Contains([int]$r.ParentProcessId) -and $byId[[int]$r.ParentProcessId].CreationDate -le $r.CreationDate){
                if($ids.Add([int]$r.ProcessId)){$changed=$true}
            }
        }
    }while($changed)
    $processes=@{}
    $ws=0L; $private=0L; $threads=0; $missing=0
    foreach($id in $ids){
        try{
            $p=Get-Process -Id $id -ErrorAction Stop
            $key=('{0}:{1}' -f $id,$p.StartTime.ToUniversalTime().Ticks)
            $processes[$key]=[double]$p.CPU
            $ws+=[long]$p.WorkingSet64; $private+=[long]$p.PrivateMemorySize64; $threads+=$p.Threads.Count
        }catch{$missing++}
    }
    if($processes.Count -eq 0){return $null}
    [pscustomobject]@{At=[DateTime]::UtcNow;Cpu=$processes;WorkingSet=$ws;Private=$private;Threads=$threads;Count=$processes.Count;Missing=$missing;Identity=$identity;Owner=$owner}
}
function Get-Stat($values){
    $a=@($values | Where-Object { $null -ne $_ } | Sort-Object)
    if(!$a.Count){return $null}
    [pscustomobject]@{mean=[math]::Round(($a|Measure-Object -Average).Average,3);p95=[math]::Round([double]$a[[math]::Max(0,[int][math]::Ceiling(.95*$a.Count)-1)],3);peak=[math]::Round([double]$a[-1],3)}
}
function Get-DiskUsage {
    $stack=New-Object 'System.Collections.Generic.Stack[string]'
    $stack.Push($root)
    $bytes=0L; $files=0L; $errors=0; $skipped=0
    while($stack.Count){
        $dir=$stack.Pop()
        try{
            foreach($item in (Get-ChildItem -LiteralPath $dir -Force -ErrorAction Stop)){
                if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){$skipped++;continue}
                if($item.PSIsContainer){$stack.Push($item.FullName)}
                else{$bytes+=[long]$item.Length;$files++}
            }
        }catch{$errors++}
    }
    [pscustomobject]@{logicalBytes=$bytes;GB=[math]::Round($bytes/1e9,3);GiB=[math]::Round($bytes/1GB,3);files=$files;scanErrors=$errors;skippedReparsePoints=$skipped;assessment=if($errors -or $skipped){'UNKNOWN_INCOMPLETE'}elseif($bytes -gt 150e9){'OVER_BUDGET'}else{'WITHIN_SCANNED_ROOT_ONLY'}}
}
$samples=New-Object 'System.Collections.Generic.List[object]'
$prev=$null; $invalid=0; $started=[DateTime]::UtcNow
$clock=[Diagnostics.Stopwatch]::StartNew()
Write-Host "Sampling Hisse port $Port (no bot restart or workload injection)..."
do{
    $snap=Get-BotSnapshot
    if($null -eq $snap){$invalid++;$prev=$null}
    else{
        $cores=$null; $newProcesses=0; $vanished=0
        if($prev -and $snap.Owner -eq $prev.Owner){
            $dt=($snap.At-$prev.At).TotalSeconds; $cpu=0.0
            foreach($k in $snap.Cpu.Keys){
                if($prev.Cpu.ContainsKey($k)){$cpu+=[math]::Max(0,$snap.Cpu[$k]-$prev.Cpu[$k])}
                else{$newProcesses++}
            }
            foreach($k in $prev.Cpu.Keys){if(!$snap.Cpu.ContainsKey($k)){$vanished++}}
            if($dt -gt 0){$cores=$cpu/$dt}
        }
        $mem=Get-CimInstance Win32_OperatingSystem -Property TotalVisibleMemorySize,FreePhysicalMemory
        $samples.Add([pscustomobject]@{
            utc=$snap.At.ToString('o');identity=$snap.Identity;workingSetGiB=$snap.WorkingSet/1GB;privateGiB=$snap.Private/1GB;
            cpuLogicalEquivalent=$cores;cpuMachinePercent=if($null -ne $cores){100*$cores/$logical}else{$null};
            processCount=$snap.Count;threadCount=$snap.Threads;missedProcesses=$snap.Missing;newProcesses=$newProcesses;vanishedProcesses=$vanished;
            systemFreeGiB=([double]$mem.FreePhysicalMemory*1KB/1GB)
        })
        $prev=$snap
    }
    if($clock.Elapsed.TotalSeconds -ge $DurationSeconds){break}
    Start-Sleep -Seconds $IntervalSeconds
}while($true)
$disk=$null
if(!$SkipDisk){Write-Host 'Counting file sizes under Hisse repo (no file contents)...';$disk=Get-DiskUsage}
$ws=Get-Stat @($samples|ForEach-Object workingSetGiB)
$private=Get-Stat @($samples|ForEach-Object privateGiB)
$cores=Get-Stat @($samples|ForEach-Object cpuLogicalEquivalent)
$cpu=Get-Stat @($samples|ForEach-Object cpuMachinePercent)
$report=[ordered]@{
    schema='hisse-resource-baseline-v1';startedUtc=$started.ToString('o');sampleCount=$samples.Count;invalidSamples=$invalid;
    logicalProcessors=$logical;port=$Port;samplingSeconds=$DurationSeconds;intervalSeconds=$IntervalSeconds;
    assessment='OBSERVATION_ONLY_NOT_TARGET_ACCEPTANCE';workingSetGiB=$ws;privateGiB=$private;cpuLogicalEquivalent=$cores;cpuMachinePercent=$cpu;
    sampledCombinedRam=if(!$ws -or !$private -or $invalid){'UNKNOWN'}elseif([math]::Max($ws.peak,$private.peak) -gt 12){'OVER_BUDGET'}else{'WITHIN_SAMPLED_AGGREGATE_ONLY'};
    liveVsResearch='UNKNOWN_NOT_CLASSIFIED';heavyWorkerLimit='UNKNOWN_NOT_ENFORCED';gpuVram='UNKNOWN_WDDM_NOT_MEASURED';
    disk=$disk;systemFreeGiB=Get-Stat @($samples|ForEach-Object systemFreeGiB);samples=@($samples.ToArray());
    limitations=@('Process-tree samples can miss short-lived workers and shared working set can double count. CPU is a lower bound when workers exit between samples.','Port and entrypoint are not cryptographic repo identity; confirm listener is Hisse.','Disk scan excludes external paths and reparse points; logical sizes are not allocated size.','No active load, GPU attribution, live latency or separate research-process acceptance measured.','No credentials, command lines, paths or account data in report.')
}
$report|ConvertTo-Json -Depth 7|Set-Content -LiteralPath $OutputPath -Encoding UTF8
$report | Select-Object assessment,sampleCount,invalidSamples,workingSetGiB,privateGiB,cpuLogicalEquivalent,cpuMachinePercent,sampledCombinedRam,disk,gpuVram | ConvertTo-Json -Depth 5 | Write-Host
Write-Host ("Local JSON: "+$OutputPath)
