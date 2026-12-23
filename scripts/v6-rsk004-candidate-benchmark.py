"""Isolated, exact-wheel-verified Windows benchmark for RSK-004 candidates.

Each package and its closure is installed into a temporary venv only. A pip
dry-run report resolves a Windows/Python 3.12 closure; every wheel URL/hash is
checked against PyPI, then the wheel bytes are checked before offline install.
The committed synthetic fixture set (docs/v6/RSK-004-FIXTURES.json) is run for
minimum variance, ERC, HRP and historical CVaR by every candidate and by the native
TypeScript engine; cvxpy is the independent oracle. No candidate becomes a runtime
dependency.

Security exception (V6-ADR-0050 / V6-RISK-0012): ONLY for candidate riskfolio-lib,
ONLY package pillow==13.0.0, ONLY advisory IDs GHSA-rr9w-vmjp-9cg9 / CVE-2026-137940,
ONLY inside this temporary isolated venv on synthetic numeric fixtures. Any other
finding still blocks before install.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import venv
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from v6_rsk004_compare import max_abs, metrics, verdict  # noqa: E402

PINS = [("cvxpy", "1.10.0"), ("skfolio", "1.18.0"), ("riskfolio-lib", "7.4.1"), ("PyPortfolioOpt", "1.6.0")]
PYPI = "https://pypi.org/pypi/"
ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "docs" / "v6" / "RSK-004-FIXTURES.json"
RUNNER = ROOT / "scripts" / "v6-rsk004-candidate-runner.py"
ADVISORY_EXCEPTIONS = {("riskfolio-lib", "pillow", "13.0.0"): frozenset({"GHSA-rr9w-vmjp-9cg9", "CVE-2026-137940"})}
REFERENCE = {"minimum_variance": "cvxpy", "risk_parity": "cvxpy", "cvar": "cvxpy", "hrp": "riskfolio-lib"}
BENCHMARK_SUPPORT = "packaging==25.0"


def run(args: list[str], timeout: int = 300) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout, check=False)


def checked_json(url: str) -> dict:
    request = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "MemoBot-RSK004-benchmark/1.0"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read(8_000_001))


def query_osv(identities: list[dict]) -> list[dict]:
    findings = []
    for offset in range(0, len(identities), 100):
        batch = identities[offset:offset + 100]
        payload = {"queries": [{"package": {"name": p["name"], "ecosystem": "PyPI"}, "version": p["version"]} for p in batch]}
        request = urllib.request.Request("https://api.osv.dev/v1/querybatch", data=json.dumps(payload).encode("utf-8"),
                                         headers={"Content-Type": "application/json", "Accept": "application/json"})
        with urllib.request.urlopen(request, timeout=60) as response:
            result = json.loads(response.read(8_000_001))
        if len(result.get("results", [])) != len(batch):
            raise RuntimeError("INCOMPLETE_OSV_RESPONSE")
        findings.extend({"package": p["name"], "version": p["version"], "id": vuln.get("id", "UNKNOWN")}
                        for p, item in zip(batch, result.get("results", [])) for vuln in item.get("vulns", []))
    return findings


def resolve_and_download(name: str, version: str, root: Path, python: Path) -> tuple[list[Path], list[dict], list[dict]]:
    report_path = root / "resolve.json"
    resolved = run([str(python), "-m", "pip", "--isolated", "install", "--dry-run", "--report", str(report_path),
                    "--index-url", "https://pypi.org/simple", "--no-cache-dir", "--only-binary=:all:",
                    f"{name}=={version}", BENCHMARK_SUPPORT])
    if resolved.returncode or not report_path.exists():
        raise RuntimeError(f"RESOLUTION_FAILED:{name}:{resolved.stderr[-1600:]}")
    installs = json.loads(report_path.read_text(encoding="utf-8")).get("install", [])
    if not installs or len(installs) > 300:
        raise RuntimeError(f"INVALID_CLOSURE_SIZE:{name}:{len(installs)}")
    wheelhouse = root / "wheelhouse"
    wheelhouse.mkdir()
    checked = []
    seen = set()
    for item in installs:
        metadata = item.get("metadata", {})
        package = metadata.get("name", "")
        release = metadata.get("version", "")
        key = (package.casefold().replace("-", "").replace("_", "").replace(".", ""), release)
        if not package or not release or key in seen:
            raise RuntimeError("INVALID_OR_DUPLICATE_PACKAGE_IDENTITY")
        seen.add(key)
        info = item.get("download_info", {})
        artifact = info.get("archive_info", {})
        digest = artifact.get("hashes", {}).get("sha256")
        parsed = urllib.parse.urlparse(info.get("url", ""))
        filename = Path(parsed.path).name
        if parsed.scheme != "https" or parsed.hostname != "files.pythonhosted.org" or not filename.endswith(".whl") or not digest:
            raise RuntimeError(f"UNTRUSTED_OR_UNPINNED_WHEEL:{package}=={release}")
        metadata_url = PYPI + urllib.parse.quote(package) + "/" + urllib.parse.quote(release) + "/json"
        pypi = checked_json(metadata_url)
        matches = [f for f in pypi.get("urls", []) if f.get("filename") == filename]
        if len(matches) != 1 or matches[0].get("digests", {}).get("sha256") != digest:
            raise RuntimeError(f"PYPI_HASH_MISMATCH:{package}=={release}")
        target = wheelhouse / filename
        req = urllib.request.Request(info["url"], headers={"User-Agent": "MemoBot-RSK004-benchmark/1.0"})
        with urllib.request.urlopen(req, timeout=60) as response, target.open("wb") as output:
            h = hashlib.sha256()
            while block := response.read(1024 * 1024):
                h.update(block)
                output.write(block)
        if h.hexdigest() != digest:
            raise RuntimeError(f"DOWNLOADED_HASH_MISMATCH:{package}=={release}")
        checked.append({"name": package, "version": release, "sha256": digest})
    advisories = query_osv(checked)
    return sorted(wheelhouse.glob("*.whl")), checked, advisories


def split_advisories(name: str, advisories: list[dict]) -> tuple[list[dict], list[dict]]:
    """Return (blocking, excepted). Exceptions are exact (candidate, package, version, id)."""
    blocking, excepted = [], []
    for item in advisories:
        key = (name, item["package"].casefold(), item["version"])
        allowed = ADVISORY_EXCEPTIONS.get(key, frozenset())
        (excepted if item["id"] in allowed else blocking).append(item)
    return blocking, excepted


def benchmark(name: str, version: str, parent: Path) -> dict:
    root = parent / name.replace("/", "_")
    root.mkdir()
    environment = root / "venv"
    venv.EnvBuilder(with_pip=True, clear=True).create(environment)
    python = environment / "Scripts" / "python.exe"
    # Resolve against the fresh candidate environment, not the runner's global
    # site packages; add packaging explicitly because some candidate imports
    # reach it through their API package without declaring the metadata edge.
    wheel_paths, checked, advisories = resolve_and_download(name, version, root, python)
    blocking, excepted = split_advisories(name, advisories)
    base = {"candidate": name, "version": version, "closure_count": len(checked), "wheel_identities": checked,
            "all_wheel_hashes_verified_against_pypi_and_bytes": True, "advisories": advisories,
            "excepted_advisories": excepted}
    if blocking:
        return {**base, "status": "BLOCKED_ADVISORY", "blocking_advisories": blocking, "candidate_package_installed_or_executed": False}
    installed = run([str(python), "-m", "pip", "--isolated", "install", "--no-index", "--no-deps", *map(str, wheel_paths)], timeout=900)
    if installed.returncode:
        raise RuntimeError(f"OFFLINE_INSTALL_FAILED:{name}:{installed.stderr[-2000:]}")
    started = time.perf_counter()
    result = run([str(python), "-I", str(RUNNER), str(FIXTURES), name], timeout=1800)
    wall_ms = (time.perf_counter() - started) * 1000
    if result.returncode:
        raise RuntimeError(f"CANDIDATE_EXECUTION_FAILED:{name}:{result.stderr[-2400:]}{result.stdout[-800:]}")
    measured = json.loads(result.stdout.strip().splitlines()[-1])
    return {**base, **measured, "status": "EXECUTED", "subprocess_wall_ms": wall_ms,
            "candidate_package_installed_or_executed": True}


def native_results(parent: Path) -> dict:
    exported = run(["node", str(ROOT / "scripts" / "v6-rsk004-native-export.ts"), str(FIXTURES)], timeout=900)
    if exported.returncode:
        raise RuntimeError(f"NATIVE_EXPORT_FAILED:{exported.stderr[-2000:]}")
    return json.loads(exported.stdout.strip().splitlines()[-1])


def compare(native: dict, candidates: dict[str, dict]) -> tuple[list[dict], bool]:
    fixtures = json.loads(FIXTURES.read_text(encoding="utf-8"))["fixtures"]
    rows, ok = [], True
    for fx in fixtures:
        nat = native["results"][fx["name"]]
        if fx["expect"] == "REJECT":
            rejected = all(entry["status"] == "REJECTED" for entry in nat.values())
            ok &= rejected
            rows.append({"fixture": fx["name"], "method": "all", "verdict": "PASS" if rejected else "FAIL",
                         "native": {m: e.get("error") for m, e in nat.items()}})
            continue
        for method, ref_name in REFERENCE.items():
            native_w = nat[method].get("weights")
            ref = candidates.get(ref_name, {}).get("results", {}).get(fx["name"], {}).get(method, {})
            row = {"fixture": fx["name"], "method": method, **verdict(method, fx, native_w, ref.get("weights"), ref_name)}
            if native_w is not None:
                row["native_metrics"] = metrics(fx, method, native_w)
                row["native_converged"] = nat[method].get("converged")
                row["native_elapsed_ms"] = nat[method].get("elapsed_ms")
                row["turnover_proxy_vs_equal_weight"] = 0.5 * sum(abs(w - 1 / len(native_w)) for w in native_w)
            libs = {}
            for cname, cres in candidates.items():
                entry = cres.get("results", {}).get(fx["name"], {}).get(method)
                if entry is None:
                    libs[cname] = {"status": cres.get("status")}
                elif "weights" in entry and native_w is not None:
                    libs[cname] = {"status": entry["status"], "max_weight_diff_vs_native": max_abs(entry["weights"], native_w),
                                   "metrics": metrics(fx, method, entry["weights"]), "elapsed_ms": entry["elapsed_ms"]}
                else:
                    libs[cname] = {"status": entry.get("status"), "error": entry.get("error")}
            row["candidates"] = libs
            ok &= row["verdict"] in ("PASS", "NOT_COMPARABLE")
            rows.append(row)
    return rows, ok


def main() -> int:
    if os.name != "nt" or sys.version_info[:2] != (3, 12):
        raise SystemExit("BLOCKED: benchmark requires Windows/Python 3.12 CI")
    candidates: dict[str, dict] = {}
    with tempfile.TemporaryDirectory(prefix="memobot-rsk004-benchmark-") as temp:
        root = Path(temp)
        native = native_results(root)
        for name, version in PINS:
            candidates[name] = benchmark(name, version, root)
    blocked = [c for c, r in candidates.items() if r["status"] == "BLOCKED_ADVISORY"]
    rows, parity = compare(native, candidates)
    passed = parity and not blocked
    summary = {c: {k: r.get(k) for k in ("version", "status", "closure_count", "import_ms", "total_ms", "subprocess_wall_ms",
                                          "peak_process_memory_bytes", "excepted_advisories", "blocking_advisories")}
               for c, r in candidates.items()}
    output = {"task": "V6-RSK-004", "scope": "isolated exact-wheel-verified MV/ERC/HRP/CVaR benchmark on synthetic fixtures",
              "fixtures": str(FIXTURES.relative_to(ROOT)), "native": {k: native[k] for k in ("engine", "node", "peak_rss_bytes")},
              "candidates": summary, "comparisons": rows, "all_native_verdicts_pass": parity, "blocked_candidates": blocked,
              "limitations": ["Synthetic fixtures only; no market-performance claim.",
                              "Timings and memory are GitHub-hosted runner measurements, not target-PC results.",
                              "Peak process memory is Windows PeakWorkingSetSize of each candidate subprocess.",
                              "HRP methodology differs across libraries; reference is Riskfolio-Lib single linkage, leaf_order=False.",
                              "pillow 13.0.0 advisory excepted only for riskfolio-lib inside this isolated venv (V6-RISK-0012).",
                              "vectorbt 1.2.2 Apache-2.0 WITH Commons Clause 1.0 accepted for personal use only (V6-ADR-0051)."]}
    print(json.dumps(output, ensure_ascii=False, indent=1))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as stream:
            stream.write("## RSK-004 extended isolated benchmark\n\n| Candidate | Status | Closure | Import ms | Total ms | Peak WS bytes | Excepted |\n|---|---|---:|---:|---:|---:|---|\n")
            for c, r in summary.items():
                ex = ",".join(f"{a['package']}=={a['version']}:{a['id']}" for a in (r.get("excepted_advisories") or [])) or "-"
                stream.write(f"| {c} | {r['status']} | {r['closure_count']} | {r.get('import_ms') or 0:.0f} | {r.get('total_ms') or 0:.0f} | {r.get('peak_process_memory_bytes')} | {ex} |\n")
            stream.write("\n| Fixture | Method | Verdict | Reference | Max w diff | Objective gap | Native RC residual |\n|---|---|---|---|---:|---:|---:|\n")
            for row in rows:
                stream.write(f"| {row['fixture']} | {row['method']} | {row['verdict']} | {row.get('reference', '-')} | {row.get('max_weight_diff', '-')} | {row.get('objective_rel_gap', '-')} | {row.get('native_rc_residual', '-')} |\n")
    return 0 if passed else 1

if __name__ == "__main__":
    raise SystemExit(main())
