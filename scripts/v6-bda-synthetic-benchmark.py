"""BDA-001 synthetic comparator benchmark; standard library only, no network or runtime data."""
import ctypes
import json
import math
import os
import platform
import runpy
import statistics
import subprocess
import sys
import time
from datetime import date, timedelta
from pathlib import Path

COMPARE = runpy.run_path(str(Path(__file__).with_name("v6-bda-eod-comparison.py")))["compare"]
SESSIONS = 250
TRIALS = 5
SCALES = (30, 100, 500)

def peak_rss_bytes():
    if sys.platform == "win32":
        from ctypes import wintypes
        class Counters(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
                (name, ctypes.c_size_t) for name in (
                    "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage",
                    "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage",
                    "PagefileUsage", "PeakPagefileUsage")]
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        psapi = ctypes.WinDLL("psapi", use_last_error=True)
        kernel.GetCurrentProcess.restype = wintypes.HANDLE
        psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(Counters), wintypes.DWORD]
        psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
        counters = Counters()
        counters.cb = ctypes.sizeof(counters)
        if not psapi.GetProcessMemoryInfo(kernel.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
            raise OSError(ctypes.get_last_error(), "GetProcessMemoryInfo")
        return int(counters.PeakWorkingSetSize)
    import resource
    value = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return int(value if sys.platform == "darwin" else value * 1024)

def fixture(symbols):
    # Calendar dates here are synthetic labels, not an exchange calendar.
    dates = [(date(2025, 1, 1) + timedelta(days=i)).isoformat() for i in range(SESSIONS)]
    keys = [(f"SYN-{i:04}", day) for i in range(symbols) for day in dates]
    baseline = []
    for i, (symbol, day) in enumerate(keys):
        p = 100 + (i % 97)
        baseline.append(dict(symbol=symbol, session=day, known_at=day+"T19:00:00+03:00",
            currency="TRY", adjustment="RAW", open=str(p), high=str(p+2),
            low=str(p-1), close=str(p+1), volume=1000+i))
    challenger = list(baseline)
    challenger[0] = dict(challenger[0], close="100.5", volume=999)
    challenger.pop()
    challenger.append(dict(challenger[1]))
    return keys, baseline, challenger

def measure(symbols):
    assert symbols in SCALES
    keys, baseline, challenger = fixture(symbols)
    n = len(keys)
    wall, cpu = [], []
    for _ in range(TRIALS):
        start_cpu, start_wall = time.process_time(), time.perf_counter()
        result = COMPARE(baseline, challenger, keys, "2026-01-01T00:00:00+03:00", "TRY", "RAW")
        wall.append(time.perf_counter()-start_wall)
        cpu.append(time.process_time()-start_cpu)
        assert result["matched"] == n-2
        assert result["row_mismatch"] == 1 and result["volume_mismatch"] == 1
        assert result["challenger"]["duplicate"] == 1
        assert result["challenger"]["missing_or_unusable"] == 2
        assert result["dataset_kind"] == "SYNTHETIC" and result["real_latency"] == "UNKNOWN"
    rss = peak_rss_bytes()
    report = dict(kind="SYNTHETIC_COMPARATOR", symbols=symbols, sessions=SESSIONS,
        expected_pairs=n, input_rows=len(baseline)+len(challenger), matched=n-2,
        injected_mismatches=1, injected_missing_or_unusable=2, trials=TRIALS,
        wall_seconds_samples=wall, wall_p50_seconds=statistics.median(wall),
        wall_p95_nearest_rank_seconds=sorted(wall)[math.ceil(.95*len(wall))-1],
        cpu_p50_seconds=statistics.median(cpu),
        pairs_per_second=n/statistics.median(wall), peak_process_rss_bytes=rss,
        python=platform.python_version(), os=platform.system(), logical_cpus=os.cpu_count(),
        workers=1, gpu="NOT_USED", provider_latency="UNKNOWN", target_host="UNKNOWN")
    print("BDA001_SYNTHETIC_BENCHMARK "+json.dumps(report, sort_keys=True), flush=True)

if __name__ == "__main__":
    if len(sys.argv) == 2:
        measure(int(sys.argv[1]))
    else:
        for count in SCALES:
            subprocess.run([sys.executable, __file__, str(count)], check=True, timeout=90)
        print("BDA-001 synthetic comparator benchmark completed; no real provider requests or host measurements.", flush=True)
