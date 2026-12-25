#!/usr/bin/env python3
"""V6-XPH-0023 ön denetimi: her workflow'daki GitHub Action pin'i tam SHA olmalı.

Neden var: 25.12.2026'da üç araştırma workflow'u `actions/setup-python`'ı **36 karakterlik** bir
dizgeye pinliyordu — gerçek v5 SHA'sının ortasından dört karakter düşmüş hâli. Geçerli bir commit
SHA'sı olmadığı için GitHub onu çözemez ve adım hata verir. Bu workflow'lar main'de bulunmadığından
hiç koşmamışlardı, yani hata ilk dispatch'te ya da tam olarak **Main geçişinde** ortaya çıkacaktı.
V6-XPH-0023'ün ("Main geçişinde repo geneli SHA ve CI politika kapısı") var olma nedeni budur.

Denetim ağdan bağımsızdır ve bilerek öyledir: CI'da dış servise bağlı bir kontrol, servis
erişilemediğinde ya yanlış PASS verir ya da ilgisiz bir nedenle kırmızı olur. Burada yapısal olarak
doğrulanabilen şey kontrol edilir — pin biçimi ve beklenen sürüm yorumunun varlığı. SHA'nın gerçekten
hangi tag'e karşılık geldiği ayrı ve açık bir adımda, `--verify-remote` ile doğrulanır.

Kurallar:
  1. Her `uses:` ya tam 40 hex karakterlik bir SHA'ya pinlenir ya da yerel bir yola/`docker://`ya
     işaret eder. Tag veya dal ile pinleme kabul edilmez (hareketli referans).
  2. Pinli her satır beklenen sürümü yorum olarak taşır (`# v4`), yoksa hangi sürüme pinlendiği
     okunamaz ve yükseltme sessizce yanlış SHA'ya kayabilir.
  3. Aynı action repo geneli boyunca tek bir SHA'ya pinlenir. İki farklı SHA, biri bozuksa kimsenin
     fark etmemesinin tam yoludur.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / ".github" / "workflows"
USES = re.compile(r"^\s*-?\s*uses:\s*(?P<ref>\S+)(?:\s*#\s*(?P<comment>.*))?$")
SHA = re.compile(r"^[0-9a-f]{40}$")
LOCAL = ("./", "../", "docker://")


def collect() -> list[tuple[Path, int, str, str | None]]:
    rows: list[tuple[Path, int, str, str | None]] = []
    for path in sorted(WORKFLOWS.glob("*.yml")) + sorted(WORKFLOWS.glob("*.yaml")):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            match = USES.match(line)
            if match:
                rows.append((path, number, match.group("ref"), match.group("comment")))
    return rows


def check() -> list[str]:
    problems: list[str] = []
    rows = collect()
    if not rows:
        return ["no `uses:` reference found; the audit would pass vacuously"]

    pins: dict[str, dict[str, list[str]]] = {}
    for path, number, ref, comment in rows:
        where = f"{path.relative_to(ROOT)}:{number}"
        if ref.startswith(LOCAL):
            continue
        if "@" not in ref:
            problems.append(f"{where}: `{ref}` is not pinned at all")
            continue
        action, _, pin = ref.partition("@")
        if not SHA.match(pin):
            reason = f"{len(pin)} characters" if re.fullmatch(r"[0-9a-f]*", pin) else "not a hex SHA"
            problems.append(f"{where}: `{action}` pinned to `{pin}` ({reason}); a full 40-hex SHA is required")
            continue
        if not (comment or "").strip():
            problems.append(f"{where}: `{action}` carries no version comment, so the intended release is unreadable")
        pins.setdefault(action, {}).setdefault(pin, []).append(where)

    for action, by_sha in pins.items():
        if len(by_sha) > 1:
            detail = "; ".join(f"{sha[:12]}… at {', '.join(places)}" for sha, places in sorted(by_sha.items()))
            problems.append(f"`{action}` is pinned to {len(by_sha)} different SHAs: {detail}")
    return problems


def verify_remote() -> list[str]:
    """Her pin'in iddia ettiği tag'e gerçekten çözüldüğünü uzaktan doğrular. Ağ gerektirir."""
    problems: list[str] = []
    seen: set[tuple[str, str, str]] = set()
    for path, number, ref, comment in collect():
        if ref.startswith(LOCAL) or "@" not in ref:
            continue
        action, _, pin = ref.partition("@")
        tag = (comment or "").strip().split()[0] if (comment or "").strip() else ""
        if not SHA.match(pin) or not tag:
            continue
        if (action, pin, tag) in seen:
            continue
        seen.add((action, pin, tag))
        result = subprocess.run(
            ["git", "ls-remote", f"https://github.com/{action}", f"refs/tags/{tag}"],
            capture_output=True, text=True, timeout=120,
        )
        if result.returncode != 0:
            problems.append(f"{action}: could not reach the remote to verify {tag}")
            continue
        remote = result.stdout.split("\t")[0].strip() if result.stdout.strip() else ""
        if remote != pin:
            problems.append(f"{action} {tag}: pinned {pin} but the tag resolves to {remote or '(nothing)'}")
    return problems


def self_test() -> None:
    """Denetimin gerçekten yakaladığını kanıtlar: geçen hâl yetmez, kırılan hâl de gösterilmeli."""
    assert SHA.match("a" * 40)
    assert not SHA.match("a" * 36), "kisa SHA kabul edilmemeli"
    assert not SHA.match("g" * 40), "hex olmayan kabul edilmemeli"
    assert not SHA.match("a" * 41)
    # 25.12.2026'da gercekten bulunan hata: dogru SHA'nin ortasindan dort karakter dusmus hali.
    real = "a26af69be951a213d495a4c3e4e4022e16d87065"
    broken = "a26af69be951a213d495a4e4022e16d87065"
    assert SHA.match(real) and not SHA.match(broken)
    assert len(broken) == 36 and broken != real[: len(broken)], "bozulma sondan kesilme degil, ortadan dusme"
    print("V6-XPH-0023 self-test PASS: 6 checks")


def main() -> int:
    if "--self-test" in sys.argv:
        self_test()
    problems = check()
    if "--verify-remote" in sys.argv:
        problems += verify_remote()
    if problems:
        for problem in problems:
            print("FAIL:", problem)
        return 1
    rows = [r for r in collect() if not r[2].startswith(LOCAL)]
    print(f"V6-XPH-0023 action pins PASS: {len(rows)} references, all full-SHA pinned with version comments")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
