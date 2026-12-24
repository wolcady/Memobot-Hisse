#!/usr/bin/env python3
"""V6-OPS-002 — hosted runner butce olcumu (V6-XPH-0016 kalan kalemleri).

Bu script hicbir sey aktive etmez, hicbir gercek is yuku calistirmaz ve hicbir
butceyi degistirmez. Yaptigi uc sey var:

  1. QUANT THROUGHPUT — sabit tohumlu, sinirli, deterministik bir sayisal is
     yuku (rolling ortalama/varyans + kovaryans) calistirip gercek throughput,
     duvar suresi, surec CPU suresi ve peak RSS olcer. Hash/IO ornegi DEGILDIR:
     CLD-007 zaten onu olcmustu; bu, quant hesabina benzeyen kayan nokta is
     yukudur.

  2. UPLOAD REZERVI — gercekci boyutta bir artifact yukunu diske yazip sikistirma
     ve digest maliyetini olcer. AG UZERINDEN yukleme suresi burada olculmez;
     onu is akisindaki ayri upload adimi olcer ve bu script ciktisinda
     network_upload_seconds alani UNKNOWN kalir.

  3. GUARD ENFORCEMENT — timeout, OOM ve disk guard'larinin BEYAN degil
     UYGULAMA oldugunu kanitlar: her biri ayri bir cocuk surecte isletim sistemi
     sinirina carptirilir ve cocugun gercekten durduruldugu dogrulanir.

Yalniz Python 3.12 standart kutuphanesi kullanilir; yeni bagimlilik yoktur.
Linux'a ozgudur (resource.setrlimit); baska platformda calistirilmaz.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import random
import resource
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# Sinirlar: job suresi tavanini asla zorlamayacak sekilde kucuk tutulur.
QUANT_SAMPLES = 120_000
QUANT_WINDOW = 50
ARTIFACT_BYTES = 4 * 1024 * 1024
CHILD_TIMEOUT_SECONDS = 2.0
OOM_LIMIT_BYTES = 192 * 1024 * 1024
FSIZE_LIMIT_BYTES = 2 * 1024 * 1024


def fail(message: str) -> None:
    print(f"OPS-002 DIAGNOSTIC FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


# ---------------------------------------------------------------------------
# 1. Quant throughput
# ---------------------------------------------------------------------------

def measure_quant_throughput() -> dict[str, object]:
    """Sabit tohumlu sentetik fiyat serisi uzerinde rolling istatistik + kovaryans.

    Gercek piyasa verisi degildir ve hicbir strateji/performans iddiasi tasimaz;
    yalnizca bu runner'in kayan nokta is yukundeki throughput'unu olcer.
    """
    rng = random.Random(20261224)
    series_a = [100.0]
    series_b = [100.0]
    for _ in range(QUANT_SAMPLES):
        series_a.append(series_a[-1] * (1.0 + rng.gauss(0.0, 0.01)))
        series_b.append(series_b[-1] * (1.0 + rng.gauss(0.0, 0.012)))

    start_wall = time.perf_counter_ns()
    start_cpu = time.process_time_ns()

    window_sum = 0.0
    window_sq = 0.0
    checksum = 0.0
    cov_sum = 0.0
    mean_a = 0.0
    mean_b = 0.0
    count = 0

    for i in range(1, len(series_a)):
        ret_a = series_a[i] / series_a[i - 1] - 1.0
        ret_b = series_b[i] / series_b[i - 1] - 1.0

        window_sum += ret_a
        window_sq += ret_a * ret_a
        if i > QUANT_WINDOW:
            old = series_a[i - QUANT_WINDOW] / series_a[i - QUANT_WINDOW - 1] - 1.0
            window_sum -= old
            window_sq -= old * old
        span = min(i, QUANT_WINDOW)
        mean = window_sum / span
        variance = max(window_sq / span - mean * mean, 0.0)
        checksum += mean + variance ** 0.5

        count += 1
        delta_a = ret_a - mean_a
        mean_a += delta_a / count
        delta_b = ret_b - mean_b
        mean_b += delta_b / count
        cov_sum += delta_a * (ret_b - mean_b)

    wall_ns = time.perf_counter_ns() - start_wall
    cpu_ns = time.process_time_ns() - start_cpu
    seconds = wall_ns / 1e9
    return {
        "scope": "LINUX_SYNTHETIC_QUANT_FLOAT",
        "samples": QUANT_SAMPLES,
        "window": QUANT_WINDOW,
        "wall_ns": wall_ns,
        "process_cpu_ns": cpu_ns,
        "samples_per_second": round(QUANT_SAMPLES / seconds, 3) if seconds > 0 else None,
        "rolling_checksum": round(checksum, 9),
        "covariance": round(cov_sum / count, 12) if count else None,
        "note": "synthetic float workload; not market data and not a performance claim",
    }


# ---------------------------------------------------------------------------
# 2. Upload rezervi (yerel hazirlik maliyeti)
# ---------------------------------------------------------------------------

def measure_upload_preparation() -> dict[str, object]:
    rng = random.Random(777)
    payload = bytes(rng.getrandbits(8) for _ in range(64 * 1024)) * (ARTIFACT_BYTES // (64 * 1024))
    with tempfile.TemporaryDirectory() as tmp:
        raw_path = Path(tmp) / "artifact.bin"
        gz_path = Path(tmp) / "artifact.bin.gz"

        start = time.perf_counter_ns()
        raw_path.write_bytes(payload)
        os.sync()
        write_ns = time.perf_counter_ns() - start

        start = time.perf_counter_ns()
        with gzip.open(gz_path, "wb", compresslevel=6) as handle:
            handle.write(payload)
        os.sync()
        compress_ns = time.perf_counter_ns() - start

        start = time.perf_counter_ns()
        digest = hashlib.sha256(raw_path.read_bytes()).hexdigest()
        digest_ns = time.perf_counter_ns() - start

        compressed_size = gz_path.stat().st_size

    return {
        "raw_bytes": len(payload),
        "compressed_bytes": compressed_size,
        "write_ns": write_ns,
        "compress_ns": compress_ns,
        "digest_ns": digest_ns,
        "local_preparation_ns": write_ns + compress_ns + digest_ns,
        "digest_sha256_prefix": digest[:16],
        "network_upload_seconds": "UNKNOWN",
        "payload_compressibility": "INCOMPRESSIBLE_WORST_CASE",
        "note": ("local artifact preparation only; network upload time is measured by the separate workflow "
                 "step. The payload is random bytes, so gzip cannot shrink it and compressed_bytes may exceed "
                 "raw_bytes: this is a deliberate worst case for sizing a reserve, not a typical artifact, "
                 "which would compress."),
    }


# ---------------------------------------------------------------------------
# 3. Guard enforcement — her biri gercek bir cocuk surecte
# ---------------------------------------------------------------------------

CHILD_OOM = (
    "import resource,sys\n"
    f"resource.setrlimit(resource.RLIMIT_AS, ({OOM_LIMIT_BYTES}, {OOM_LIMIT_BYTES}))\n"
    "chunks=[]\n"
    "try:\n"
    "    while True:\n"
    "        chunks.append(bytearray(8*1024*1024))\n"
    "except MemoryError:\n"
    "    sys.stdout.write('OOM_GUARD_TRIGGERED')\n"
    "    sys.exit(7)\n"
    "sys.exit(0)\n"
)

CHILD_FSIZE = (
    "import resource,sys,signal,tempfile,os\n"
    f"resource.setrlimit(resource.RLIMIT_FSIZE, ({FSIZE_LIMIT_BYTES}, {FSIZE_LIMIT_BYTES}))\n"
    "signal.signal(signal.SIGXFSZ, signal.SIG_IGN)\n"
    "fd,path=tempfile.mkstemp()\n"
    "block=b'x'*(256*1024)\n"
    "written=0\n"
    "try:\n"
    "    while written < 16*1024*1024:\n"
    "        os.write(fd, block)\n"
    "        written += len(block)\n"
    "except OSError:\n"
    "    sys.stdout.write('DISK_GUARD_TRIGGERED')\n"
    "    sys.exit(8)\n"
    "finally:\n"
    "    os.close(fd); os.unlink(path)\n"
    "sys.exit(0)\n"
)

CHILD_SPIN = "import time\nwhile True:\n    time.sleep(0.05)\n"


def measure_timeout_guard() -> dict[str, object]:
    start = time.perf_counter_ns()
    killed = False
    try:
        subprocess.run([sys.executable, "-c", CHILD_SPIN], timeout=CHILD_TIMEOUT_SECONDS,
                       capture_output=True, check=False)
    except subprocess.TimeoutExpired:
        killed = True
    elapsed_ns = time.perf_counter_ns() - start
    if not killed:
        fail("timeout guard did not stop a deliberately non-terminating child")
    return {"state": "ENFORCED", "threshold_seconds": CHILD_TIMEOUT_SECONDS,
            "observed_ns": elapsed_ns, "evidence": "child exceeded the timeout and was terminated"}


def measure_oom_guard() -> dict[str, object]:
    """Kanitlanan sey sudur: sinirsiz tahsis TAMAMLANAMAZ.

    Sinirin nasil uygulandigi ortama gore degisir -- CPython RLIMIT_AS'e carpinca
    MemoryError yukseltir, cekirdek sureci oldurebilir, ya da yorumlayici bellek
    ayiramadigi icin kendisi durabilir. Ucu de gercek uygulamadir; tek kabul
    edilemez sonuc cocugun 0 ile donmesidir, cunki bu dongünün sonuna kadar
    kostugu, yani hicbir sinirin uygulanmadigi anlamina gelir. Bu ayrim koda
    ortam-ozgu bir kabul gommemek icin boyle yazilmistir.
    """
    result = subprocess.run([sys.executable, "-c", CHILD_OOM], capture_output=True, check=False, timeout=60)
    stdout = result.stdout.decode(errors="replace")
    stderr = result.stderr.decode(errors="replace").strip().splitlines()
    if result.returncode == 0:
        fail("OOM guard did not stop an unbounded allocation; the child ran to completion")
    if result.returncode == 7 and "OOM_GUARD_TRIGGERED" in stdout:
        detail = "child hit RLIMIT_AS and raised MemoryError"
        mechanism = "MEMORY_ERROR"
    elif result.returncode < 0:
        detail = f"child was killed by signal {-result.returncode} at the address-space limit"
        mechanism = "SIGNAL"
    else:
        first = stderr[0][:160] if stderr else ""
        detail = f"interpreter aborted at the address-space limit (rc={result.returncode}): {first}"
        mechanism = "INTERPRETER_ABORT"
    return {"state": "ENFORCED", "threshold_bytes": OOM_LIMIT_BYTES,
            "child_returncode": result.returncode, "mechanism": mechanism, "evidence": detail}


def measure_disk_guard() -> dict[str, object]:
    result = subprocess.run([sys.executable, "-c", CHILD_FSIZE], capture_output=True, check=False, timeout=60)
    stdout = result.stdout.decode(errors="replace")
    if result.returncode == 8 and "DISK_GUARD_TRIGGERED" in stdout:
        detail = "child hit RLIMIT_FSIZE and the write failed"
    elif result.returncode < 0:
        detail = f"child was killed by signal {-result.returncode} at the file-size limit"
    else:
        fail(f"disk guard did not stop an oversized write (rc={result.returncode})")
        raise AssertionError  # unreachable
    return {"state": "ENFORCED", "threshold_bytes": FSIZE_LIMIT_BYTES,
            "child_returncode": result.returncode, "evidence": detail}


# ---------------------------------------------------------------------------

def main() -> None:
    if not sys.platform.startswith("linux"):
        fail(f"this diagnostic is Linux-only; platform is {sys.platform}")

    report = {
        "schema": "ops002-runner-budget-v1",
        "assessment": "OBSERVATION_ONLY_NOT_TARGET_ACCEPTANCE",
        "python": sys.version.split()[0],
        "affinity_cpu_count": len(os.sched_getaffinity(0)),
        "quant_throughput": measure_quant_throughput(),
        "upload_preparation": measure_upload_preparation(),
        "guards": {
            "TIMEOUT": measure_timeout_guard(),
            "OOM": measure_oom_guard(),
            "DISK": measure_disk_guard(),
        },
        "peak_rss_kib": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        "not_measured": [
            "real account quota and entitlement",
            "remote persistent storage and retention recovery",
            "production shared lease across two real bots",
            "real market data throughput or any strategy performance",
            "target host (PC) capacity; this is the CI runner only",
        ],
    }
    print(json.dumps(report, sort_keys=True))
    print("OPS-002 DIAGNOSTIC PASS: quant float throughput, local upload preparation, "
          "and enforced timeout/OOM/disk guards on real child processes.")
    print("Runner measurement only; not target host, not account quota, not production lease.")


if __name__ == "__main__":
    main()
