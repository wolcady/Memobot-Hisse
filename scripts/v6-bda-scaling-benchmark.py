"""BDA-001 bounded multiprocessing scaling of the existing synthetic EOD comparator."""
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
import json
import math
import multiprocessing as mp
import os
import platform
import runpy
import statistics
import subprocess
import sys
import time
from pathlib import Path

BASE = runpy.run_path(str(Path(__file__).with_name("v6-bda-synthetic-benchmark.py")))
COMPARE, FIXTURE, PEAK = BASE["COMPARE"], BASE["fixture"], BASE["peak_rss_bytes"]
SCALES, TRIALS, SESSIONS = BASE["SCALES"], BASE["TRIALS"], BASE["SESSIONS"]
WORKERS = (1, 2, 4)
SHARDS = 4
CUTOFF = "2026-01-01T00:00:00+03:00"

def compare(a, b, keys):
    return COMPARE(a, b, keys, CUTOFF, "TRY", "RAW")

def partition(keys, baseline, challenger):
    # All occurrences of a key must share a shard; preserve duplicate ordering.
    # Four fixed shards for every worker count; no changes to workload.
    groups = [([], [], []) for _ in range(SHARDS)]
    mapping = {symbol: int(symbol.removeprefix("SYN-")) % SHARDS for symbol, _ in keys}
    for key in keys:
        groups[mapping[key[0]]][0].append(key)
    for rows, pos in ((baseline, 1), (challenger, 2)):
        for row in rows:
            groups[mapping[row["symbol"]]][pos].append(row)
    assert sum(len(g[0]) for g in groups) == len(keys)
    assert sum(len(g[1]) for g in groups) == len(baseline)
    assert sum(len(g[2]) for g in groups) == len(challenger)
    return groups

def worker(group):
    keys, baseline, challenger = group
    start = time.process_time()
    result = compare(baseline, challenger, keys)
    return result, os.getpid(), time.process_time() - start, PEAK()

def merge(results):
    a, b = Counter(), Counter()
    for r in results:
        a.update(r["baseline"])
        b.update(r["challenger"])
    fields = results[0]["max_abs_ohlc"]
    return dict(expected=sum(r["expected"] for r in results),
        matched=sum(r["matched"] for r in results),
        baseline=dict(a), challenger=dict(b),
        max_abs_ohlc={f:max((r["max_abs_ohlc"][f] for r in results
                              if r["max_abs_ohlc"][f] is not None), default=None) for f in fields},
        volume_mismatch=sum(r["volume_mismatch"] for r in results),
        row_mismatch=sum(r["row_mismatch"] for r in results),
        real_latency="UNKNOWN", dataset_kind="SYNTHETIC")

def measure(symbols, workers):
    if symbols not in SCALES or workers not in WORKERS or workers > (os.cpu_count() or 1):
        raise ValueError("unsupported scenario or insufficient runner CPUs")
    keys, a, b = FIXTURE(symbols)
    reference = compare(a, b, keys)
    assert reference["matched"] == len(keys)-2 and reference["row_mismatch"] == 1
    assert reference["volume_mismatch"] == 1 and reference["challenger"]["duplicate"] == 1
    assert reference["challenger"]["missing_or_unusable"] == 2
    groups = partition(keys, a, b)
    peaks = {}
    wall, cpu, observed = [], [], []
    start_cold = time.perf_counter()
    with ProcessPoolExecutor(max_workers=workers, mp_context=mp.get_context("spawn")) as pool:
        for i in range(TRIALS+1):
            start_wall, start_cpu = time.perf_counter(), time.process_time()
            outcomes = list(pool.map(worker, groups, chunksize=1))
            result = merge([r[0] for r in outcomes])
            if result != reference:
                raise AssertionError(f"serial/parallel parity failed: {symbols}/{workers}")
            seconds = time.perf_counter()-start_wall
            compute_cpu = time.process_time()-start_cpu + sum(r[2] for r in outcomes)
            pids = {r[1] for r in outcomes}
            assert 1 <= len(pids) <= workers
            for _, pid, _, rss in outcomes:
                peaks[pid] = max(peaks.get(pid, 0), rss)
            if i == 0:
                cold = time.perf_counter()-start_cold
            else:
                wall.append(seconds)
                cpu.append(compute_cpu)
                observed.append(len(pids))
    parent_peak = PEAK()
    assert len(peaks) <= workers
    report = dict(kind="SYNTHETIC_COMPARATOR_SCALING", symbols=symbols, sessions=SESSIONS,
        expected_pairs=len(keys), matched=reference["matched"], input_rows=len(a)+len(b),
        fixed_shards=SHARDS, workers_configured=workers, distinct_workers_observed=len(peaks),
        workers_observed_per_warm_trial=observed, trials=TRIALS,
        cold_pool_first_result_seconds=cold, warm_wall_seconds_samples=wall,
        warm_wall_p50_seconds=statistics.median(wall),
        warm_wall_p95_nearest_rank_seconds=sorted(wall)[math.ceil(.95*len(wall))-1],
        warm_measured_cpu_p50_seconds=statistics.median(cpu),
        warm_pairs_per_second=len(keys)/statistics.median(wall),
        parent_peak_rss_bytes=parent_peak, worker_peak_rss_bytes=sorted(peaks.values()),
        sum_observed_process_peaks_bytes=parent_peak+sum(peaks.values()),
        memory_semantics="sum of observed process peaks, not simultaneous aggregate RSS; includes parent reference",
        cpu_semantics="parent trial CPU plus worker compare CPU; excludes worker IPC/initialization",
        parity="PASS", injected_mismatch=1, injected_missing_or_unusable=2,
        os=platform.system(), python=platform.python_version(), logical_cpus=os.cpu_count(),
        gpu="NOT_USED", target_host="UNKNOWN", provider_latency="UNKNOWN")
    print("BDA001_SCALING "+json.dumps(report, sort_keys=True), flush=True)

if __name__ == "__main__":
    mp.freeze_support()
    if len(sys.argv) == 3:
        measure(int(sys.argv[1]), int(sys.argv[2]))
    elif len(sys.argv) == 1:
        for n in SCALES:
            for w in WORKERS:
                subprocess.run([sys.executable, __file__, str(n), str(w)], check=True, timeout=90)
        print("BDA-001 scaling: all 9 synthetic scenarios completed; no network, no target host measurement.", flush=True)
    else:
        raise SystemExit("expected no arguments or SYMBOLS WORKERS")
