"""Build a local, provenance-checked Borsapy OHLCV wheel without the external technical scanner.

No market-data calls, no runtime activation, no third-party mirrors. The upstream
wheel is never modified in place. Only the exact reviewed upstream wheel is accepted.
"""
from __future__ import annotations

import argparse
import ast
import base64
import csv
import hashlib
import io
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import zipfile

UPSTREAM = "0.11.0"
LOCAL = "0.11.0+memobot.1"
UPSTREAM_SHA256 = "e54ee46c115dd2dd865e60e854e8d0e2920db00d0c39255b714d16a512876f44"
ORIGINAL_WHEEL = f"borsapy-{UPSTREAM}-py3-none-any.whl"
OUTPUT_WHEEL = f"borsapy-{LOCAL}-py3-none-any.whl"
ORIGINAL_DIST = f"borsapy-{UPSTREAM}.dist-info/"
LOCAL_DIST = f"borsapy-{LOCAL}.dist-info/"
REMOVED = (
    "borsapy/scanner.py",
    "borsapy/_providers/tradingview_screener_native.py",
    "borsapy/cli/commands/scan.py",
)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def replace_once(source, old, new=""):
    require(source.count(old) == 1, f"Unexpected upstream source: {old!r}")
    return source.replace(old, new, 1)


def remove_index_scan(source):
    tree = ast.parse(source)
    index = [n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "Index"]
    require(len(index) == 1, "Expected one Index class")
    methods = [n for n in index[0].body if isinstance(n, ast.FunctionDef) and n.name == "scan"]
    require(len(methods) == 1, "Expected one Index.scan method")
    method = methods[0]
    require(not method.decorator_list, "Unexpected Index.scan decorator")
    lines = source.splitlines(keepends=True)
    del lines[method.lineno - 1:method.end_lineno]
    return "".join(lines)


def transform(entries):
    entries = dict(entries)
    for name in REMOVED:
        require(name in entries, f"Missing expected upstream member: {name}")
        del entries[name]

    def get(name):
        return entries[name].decode("utf-8")

    def put(name, value):
        entries[name] = value.encode("utf-8")

    name = "borsapy/__init__.py"
    source = get(name)
    source = replace_once(source, "from borsapy.scanner import ScanResult, TechnicalScanner, scan\n")
    for line in ('    # Technical Scanner\n', '    "TechnicalScanner",\n',
                 '    "ScanResult",\n', '    "scan",\n'):
        source = replace_once(source, line)
    source = replace_once(source, f'__version__ = "{UPSTREAM}"', f'__version__ = "{LOCAL}"')
    put(name, source)

    name = "borsapy/index.py"
    put(name, remove_index_scan(get(name)))

    name = "borsapy/cli/app.py"
    source = replace_once(get(name), "    scan,\n")
    source = replace_once(source, 'app.command(name="scan")(scan.scan)\n')
    put(name, source)

    # Check all remaining Python modules, not just the edited entry points.
    forbidden = re.compile(r"\b(?:tradingview_screener(?:_native)?|TechnicalScanner|ScanResult)\b|\bborsapy\.scanner\b|\btradingview-screener\b")
    for name, data in entries.items():
        if name.endswith(".py"):
            source = data.decode("utf-8")
            ast.parse(source, filename=name)
            require(not forbidden.search(source), f"Removed technical scanner still referenced: {name}")

    meta_name = ORIGINAL_DIST + "METADATA"
    meta = get(meta_name)
    header, sep, body = meta.partition("\n\n")
    require(bool(sep), "Unexpected METADATA layout")
    header = replace_once(header + "\n", f"Version: {UPSTREAM}\n", f"Version: {LOCAL}\n")
    dependency = re.compile(r"^Requires-Dist: tradingview[-_]screener(?:\s|[<>=!~;]|$)", re.I)
    lines = header.splitlines(keepends=True)
    require(sum(bool(dependency.match(line)) for line in lines) == 1,
            "Expected exactly one upstream scanner dependency")
    lines = [line for line in lines if not dependency.match(line)]
    put(meta_name, "".join(lines) + "\n" +
        "MemoBot local OHLCV build; external technical scanning is not included. "
        "All other upstream dependencies are unchanged.\n\n" + body)

    # Original licence and other metadata are retained, with local version identity.
    result = {}
    for name, data in entries.items():
        if name.startswith(ORIGINAL_DIST):
            name = LOCAL_DIST + name[len(ORIGINAL_DIST):]
        if name in (LOCAL_DIST + "RECORD", LOCAL_DIST + "RECORD.jws", LOCAL_DIST + "RECORD.p7s"):
            continue
        require(name not in result, f"Duplicate member: {name}")
        result[name] = data
    require(LOCAL_DIST + "WHEEL" in result, "Missing WHEEL metadata")
    return result


def record_bytes(entries):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream, lineterminator="\n")
    for name, data in sorted(entries.items()):
        digest = base64.urlsafe_b64encode(hashlib.sha256(data).digest()).decode().rstrip("=")
        writer.writerow((name, f"sha256={digest}", len(data)))
    writer.writerow((LOCAL_DIST + "RECORD", "", ""))
    return stream.getvalue().encode("utf-8")


def build(source, destination):
    require(source.name == ORIGINAL_WHEEL, "Unexpected upstream wheel filename")
    require(hashlib.sha256(source.read_bytes()).hexdigest() == UPSTREAM_SHA256,
            "Upstream wheel hash mismatch; stop, do not install")
    with zipfile.ZipFile(source) as archive:
        names = [n for n in archive.namelist() if not n.endswith("/")]
        require(len(names) == len(set(names)), "Duplicate upstream wheel entries")
        entries = {name: archive.read(name) for name in names}
    entries = transform(entries)
    entries[LOCAL_DIST + "RECORD"] = record_bytes(entries)
    destination.mkdir(parents=True, exist_ok=True)
    target = destination / OUTPUT_WHEEL
    with tempfile.TemporaryDirectory(dir=destination) as tmp:
        candidate = Path(tmp) / OUTPUT_WHEEL
        with zipfile.ZipFile(candidate, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, data in sorted(entries.items()):
                archive.writestr(zipfile.ZipInfo(name, date_time=(2026, 12, 18, 0, 0, 0)), data,
                                 compress_type=zipfile.ZIP_DEFLATED)
        if target.exists():
            require(target.read_bytes() == candidate.read_bytes(), "Existing local wheel does not match rebuilt wheel")
        else:
            candidate.replace(target)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wheelhouse", type=Path, required=True)
    parser.add_argument("--source-wheel", type=Path, help="Already downloaded exact upstream wheel (offline)")
    args = parser.parse_args()
    if args.source_wheel:
        wheel = build(args.source_wheel.resolve(), args.wheelhouse.resolve())
    else:
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run([sys.executable, "-m", "pip", "--isolated", "download",
                            "--disable-pip-version-check", "--no-deps", "--only-binary=:all:",
                            "--index-url", "https://pypi.org/simple", "--dest", tmp,
                            f"borsapy=={UPSTREAM}"], check=True)
            wheel = build(Path(tmp) / ORIGINAL_WHEEL, args.wheelhouse.resolve())
    print(f"LOCAL_WHEEL: {wheel.name}")
    print(f"SHA256: {hashlib.sha256(wheel.read_bytes()).hexdigest()}")
    print("BUILD_PASS; no market-data test or runtime activation")


if __name__ == "__main__":
    main()
