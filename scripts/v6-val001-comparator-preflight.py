"""VAL-001 public package discovery only; never installs or imports candidate code."""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit, unquote

PIN = "1.2.2"
SHA256 = "baa55ade15769e3cac783f9a53924394c34efd2023b6ee9201efd4b0c8f3f794"
HEX = re.compile(r"[a-f0-9]{64}")
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,119}")
VER = re.compile(r"[A-Za-z0-9][A-Za-z0-9.+!_-]{0,79}")


def verify_report(report):
    entries = report.get("install")
    if not isinstance(entries, list) or not 1 <= len(entries) <= 100:
        raise ValueError("invalid report count")
    pins = {}
    for row in entries:
        meta = row["metadata"]
        name, version = meta["name"], meta["version"]
        if not NAME.fullmatch(name) or not VER.fullmatch(version):
            raise ValueError("invalid identity")
        norm = re.sub(r"[-_.]+", "-", name).lower()
        url = urlsplit(row["download_info"]["url"])
        file = unquote(url.path.rsplit("/", 1)[-1])
        digest = row["download_info"]["archive_info"]["hashes"]["sha256"]
        if (url.scheme != "https" or url.netloc != "files.pythonhosted.org"
                or not file.endswith(".whl") or not HEX.fullmatch(digest)
                or row.get("is_direct") is not False or row.get("is_yanked") is not False
                or norm in pins):
            raise ValueError("untrusted wheel or duplicate")
        pins[norm] = {"name": norm, "version": version, "sha256": digest, "wheel": file}
    direct = pins.get("vectorbt")
    if not direct or direct["version"] != PIN or direct["sha256"] != SHA256:
        raise ValueError("direct publisher digest mismatch")
    return list(sorted(pins.values(), key=lambda p: p["name"]))


def self_test():
    row = {"metadata": {"name": "vectorbt", "version": PIN},
           "download_info": {"url": "https://files.pythonhosted.org/packages/vectorbt-1.2.2-py3-none-any.whl",
                             "archive_info": {"hashes": {"sha256": SHA256}}},
           "is_direct": False, "is_yanked": False}
    assert len(verify_report({"install": [row]})) == 1
    import copy
    for change in ("digest", "url", "yanked", "duplicate", "missing"):
        obj = copy.deepcopy({"install": [row]})
        r = obj["install"][0]
        if change == "digest":
            r["download_info"]["archive_info"]["hashes"]["sha256"] = "a" * 64
        elif change == "url":
            r["download_info"]["url"] = "https://example.invalid/vectorbt.whl"
        elif change == "yanked":
            r["is_yanked"] = True
        elif change == "duplicate":
            obj["install"].append(r)
        else:
            r["metadata"]["name"] = "other"
        try:
            verify_report(obj)
        except ValueError:
            continue
        raise AssertionError(change)
    print("VAL-001 preflight validation self-test 6/6 PASS")


def discover():
    # Standard CI process only, no private paths, no extras, no package execution.
    env = dict(os.environ)
    env.update(PIP_CONFIG_FILE=os.devnull, OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1",
               MKL_NUM_THREADS="1", NUMBA_NUM_THREADS="1")
    with tempfile.TemporaryDirectory(prefix="val001-discovery-") as tmp:
        report = Path(tmp) / "report.json"
        args = [sys.executable, "-m", "pip", "--isolated", "install", "--dry-run", "--ignore-installed",
                "--only-binary=:all:", "--no-cache-dir", "--disable-pip-version-check",
                "--index-url", "https://pypi.org/simple", "--timeout", "12", "--retries", "0",
                "--report", str(report), "vectorbt==" + PIN]
        try:
            result = subprocess.run(args, cwd=tmp, env=env, stdout=subprocess.DEVNULL,
                                    stderr=subprocess.DEVNULL, timeout=150, check=False)
            if result.returncode or not report.is_file():
                print(json.dumps({"vectorbt": "BLOCKED_RESOLUTION", "exit_code": result.returncode}))
            elif report.stat().st_size > 3_000_000:
                print(json.dumps({"vectorbt": "BLOCKED_REPORT_BOUND"}))
            else:
                try:
                    candidates = verify_report(json.loads(report.read_text(encoding="utf8")))
                except (KeyError, TypeError, ValueError):
                    print(json.dumps({"vectorbt": "BLOCKED_UNVERIFIED_REPORT"}))
                else:
                    print(json.dumps({"vectorbt": "CANDIDATE_LOCK_NOT_APPROVED", "count": len(candidates),
                                      "identities": candidates}, separators=(",", ":")))
        except subprocess.TimeoutExpired:
            print(json.dumps({"vectorbt": "BLOCKED_TIMEOUT"}))
    try:
        p = subprocess.run(["dotnet", "--list-sdks"], capture_output=True, text=True, timeout=15,
                           check=False)
        versions = [line.split()[0] for line in p.stdout.splitlines()
                    if re.match(r"^\d+\.\d+\.\d+\s+\[", line)]
        print(json.dumps({"lean": "SDK10_AVAILABLE" if p.returncode == 0 and any(v.startswith("10.") for v in versions)
                          else "SDK10_UNAVAILABLE", "sdk_versions": versions}))
    except (FileNotFoundError, subprocess.TimeoutExpired):
        print(json.dumps({"lean": "SDK10_UNKNOWN"}))
    print("Discovery only; no execution, dependency clearance, benchmark, or acceptance.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--discover", action="store_true")
    args = parser.parse_args()
    self_test()
    if args.discover:
        discover()
