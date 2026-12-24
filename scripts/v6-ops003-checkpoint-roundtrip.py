#!/usr/bin/env python3
"""V6-OPS-003 — checkpoint round-trip: üret, yaz, manifest, digest.

Bu script bir checkpoint'in KALICI DEPOLAMAYA gönderilmeden önceki hâlini üretir:
deterministik parçalar, her parçanın kendi sha256'sı ve bunları bağlayan bir
manifest. Hiçbir şey yüklemez; yüklemeyi ve geri indirmeyi iş akışının kendi
adımları yapar, bu script yalnız üretir ve sonra geri okunanı doğrular.

İki kipte çalışır:

  write  — parçaları ve manifest.json'u üretir.
  verify — geri indirilen dizindeki parçaları manifestteki digest'lere karşı
           bayt bayt doğrular; en küçük uyuşmazlıkta sıfırdan farklı kodla çıkar.

Yalnız Python 3.12 standart kütüphanesi; yeni bağımlılık yoktur.
"""

from __future__ import annotations

import hashlib
import json
import random
import sys
from pathlib import Path

PARTITION_COUNT = 4
PARTITION_BYTES = 256 * 1024
SEED = 20261224


def build_partition(index: int) -> bytes:
    rng = random.Random(SEED + index)
    return bytes(rng.getrandbits(8) for _ in range(PARTITION_BYTES))


def write(target: Path) -> int:
    target.mkdir(parents=True, exist_ok=True)
    partitions = []
    for index in range(PARTITION_COUNT):
        payload = build_partition(index)
        path = target / f"partition-{index}.bin"
        path.write_bytes(payload)
        partitions.append({
            "index": index,
            "sha256": hashlib.sha256(payload).hexdigest(),
            "byteLength": len(payload),
        })
    binding = hashlib.sha256("".join(p["sha256"] for p in partitions).encode()).hexdigest()
    manifest = {
        "runId": "ops003-roundtrip",
        "expectedPartitions": PARTITION_COUNT,
        "partitions": partitions,
        "manifestSha256": binding,
        "committedAt": "WRITTEN",
    }
    (target / "manifest.json").write_text(json.dumps(manifest, sort_keys=True), encoding="utf-8")
    print(f"OPS-003 WRITE: {PARTITION_COUNT} partitions x {PARTITION_BYTES} bytes, manifest {binding[:16]}")
    return 0


def verify(source: Path) -> int:
    manifest_path = source / "manifest.json"
    if not manifest_path.is_file():
        print(f"OPS-003 VERIFY FAIL: no manifest at {manifest_path}", file=sys.stderr)
        return 1
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

    declared = manifest["expectedPartitions"]
    recorded = manifest["partitions"]
    if len(recorded) != declared:
        print(f"OPS-003 VERIFY FAIL: manifest declares {declared} partitions but records {len(recorded)}",
              file=sys.stderr)
        return 1

    binding = hashlib.sha256("".join(p["sha256"] for p in recorded).encode()).hexdigest()
    if binding != manifest["manifestSha256"]:
        print("OPS-003 VERIFY FAIL: manifest binding checksum does not match its own partition digests",
              file=sys.stderr)
        return 1

    restored = []
    for entry in recorded:
        path = source / f"partition-{entry['index']}.bin"
        if not path.is_file():
            print(f"OPS-003 VERIFY FAIL: partition {entry['index']} is missing after round-trip", file=sys.stderr)
            return 1
        payload = path.read_bytes()
        digest = hashlib.sha256(payload).hexdigest()
        if digest != entry["sha256"]:
            print(f"OPS-003 VERIFY FAIL: partition {entry['index']} digest changed in storage", file=sys.stderr)
            return 1
        if len(payload) != entry["byteLength"]:
            print(f"OPS-003 VERIFY FAIL: partition {entry['index']} byte length changed in storage", file=sys.stderr)
            return 1
        # Bağımsız ikinci tanık: baytlar deterministik olarak yeniden üretilip karşılaştırılır.
        if payload != build_partition(entry["index"]):
            print(f"OPS-003 VERIFY FAIL: partition {entry['index']} bytes differ from the deterministic source",
                  file=sys.stderr)
            return 1
        restored.append({"index": entry["index"], "sha256": digest, "byteLength": len(payload)})

    report = {
        "schema": "ops003-checkpoint-roundtrip-v1",
        "assessment": "OBSERVATION_ONLY_NOT_TARGET_ACCEPTANCE",
        "manifestSha256": binding,
        "partitionsVerified": len(restored),
        "bytesVerified": sum(p["byteLength"] for p in restored),
        "restored": restored,
        "not_verified": [
            "retention expiry behaviour beyond the configured window",
            "real account storage quota and entitlement",
            "production shared lease across two real bots",
            "any real market data or model artifact",
        ],
    }
    print(json.dumps(report, sort_keys=True))
    print(f"OPS-003 ROUNDTRIP PASS: {len(restored)} partitions, {report['bytesVerified']} bytes restored "
          "byte-identical from authorized persistent storage.")
    return 0


def main() -> None:
    if len(sys.argv) != 3 or sys.argv[1] not in {"write", "verify"}:
        print("usage: v6-ops003-checkpoint-roundtrip.py <write|verify> <directory>", file=sys.stderr)
        raise SystemExit(2)
    mode, directory = sys.argv[1], Path(sys.argv[2])
    raise SystemExit(write(directory) if mode == "write" else verify(directory))


if __name__ == "__main__":
    main()
