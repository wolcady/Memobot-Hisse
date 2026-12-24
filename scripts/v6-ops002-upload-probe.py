#!/usr/bin/env python3
"""V6-OPS-002 — upload rezervi olcumu icin sabit boyutlu sonda dosyasi.

Tek isi, bir sonraki is akisi adiminin (actions/upload-artifact) gercek ag
uzerinden yukleme suresini olcebilmesi icin deterministik, sabit boyutlu bir
yuk uretmektir. Hicbir sey yuklemez, hicbir kota tuketmez, hicbir seyi aktive
etmez.

Yuk bilerek sikistirilamaz rastgele bayttir ve upload adimi
`compression-level: 0` ile calisir: amac, 4 MiB'lik gercek bir aktarimin
suresini olcmektir, gzip'in ne kadar kucultebildigini degil. Boylece olculen
sure, rezerv boyutlandirmasi icin en kotu haldir.
"""

from __future__ import annotations

import os
import random
import sys
from pathlib import Path

PROBE_BYTES = 4 * 1024 * 1024
PROBE_PATH = Path("ops002-upload-probe.bin")
BLOCK_BYTES = 64 * 1024


def main() -> None:
    rng = random.Random(777)
    block = bytes(rng.getrandbits(8) for _ in range(BLOCK_BYTES))
    with PROBE_PATH.open("wb") as handle:
        for _ in range(PROBE_BYTES // BLOCK_BYTES):
            handle.write(block)
        handle.flush()
        os.fsync(handle.fileno())

    size = PROBE_PATH.stat().st_size
    if size != PROBE_BYTES:
        print(f"OPS-002 PROBE FAIL: expected {PROBE_BYTES} bytes, wrote {size}", file=sys.stderr)
        raise SystemExit(1)
    print(f"OPS-002 UPLOAD PROBE: {size} bytes written (incompressible, compression-level 0 on upload)")
    print("The next workflow step uploads this file; its step duration is the measured upload reserve.")


if __name__ == "__main__":
    main()
