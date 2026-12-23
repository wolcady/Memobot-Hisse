"""Isolated, exact-wheel-verified Windows benchmark for RSK-004 candidates.

Each package and its closure is installed into a temporary venv only. A pip
dry-run report resolves a Windows/Python 3.12 closure; every wheel URL/hash is
checked against PyPI, then the wheel bytes are checked before offline install.
The same deterministic return fixture and long-only minimum-variance problem is
run for each library. No candidate becomes a runtime dependency.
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

PINS = [("skfolio", "1.18.0"), ("riskfolio-lib", "7.4.1"), ("PyPortfolioOpt", "1.6.0")]
PYPI = "https://pypi.org/pypi/"
FIXTURE = {"assets": ["LOW_VOL", "HIGH_VOL"], "covariance": [[0.04, 0.0], [0.0, 0.09]], "rows": 100}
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


def candidate_code(candidate: str, fixture_path: str) -> str:
    return r'''
import json, math, sys, time, tracemalloc
import numpy as np
from pathlib import Path
fixture=json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
cov=np.array(fixture["covariance"], dtype=float)
# Orthogonal, centered vectors with sample covariance exactly equal to cov.
n=fixture["rows"]
t=np.arange(n, dtype=float)
u=np.cos(2*np.pi*t/n); v=np.sin(2*np.pi*t/n)
u=(u-u.mean())/u.std(ddof=1); v=(v-v.mean())/v.std(ddof=1)
X=np.column_stack((u*math.sqrt(cov[0,0]),v*math.sqrt(cov[1,1])))
names=fixture["assets"]
solver="package-default"; tracemalloc.start(); started=time.perf_counter()
candidate=sys.argv[2]
if candidate=="skfolio":
    from skfolio import RiskMeasure
    from skfolio.optimization import MeanRisk
    model=MeanRisk(risk_measure=RiskMeasure.VARIANCE,min_weights=0.0,max_weights=1.0)
    model.fit(X)
    weights=np.asarray(model.weights_,dtype=float).reshape(-1)
    solver=str(getattr(model,"solver", "package-default"))
elif candidate=="riskfolio-lib":
    import pandas as pd, riskfolio as rp
    returns=pd.DataFrame(X,columns=names)
    portfolio=rp.Portfolio(returns=returns)
    portfolio.assets_stats(method_mu="hist",method_cov="hist")
    frame=portfolio.optimization(model="Classic",rm="MV",obj="MinRisk",hist=True)
    if frame is None: raise RuntimeError("RISKFOLIO_NO_SOLUTION")
    weights=frame[names[0]].to_numpy(dtype=float) if len(frame.columns)>1 else frame.iloc[:,0].to_numpy(dtype=float)
    solver="Riskfolio-Lib default"
elif candidate=="PyPortfolioOpt":
    from pypfopt import EfficientFrontier
    optimizer=EfficientFrontier(None,cov,weight_bounds=(0.0,1.0))
    weights=np.asarray(list(optimizer.min_volatility().values()),dtype=float)
    solver=str(getattr(optimizer._opt,"status", "package-default"))
else: raise RuntimeError("UNKNOWN_CANDIDATE")
elapsed=time.perf_counter()-started
_,peak=tracemalloc.get_traced_memory();tracemalloc.stop()
weights=np.asarray(weights,dtype=float).reshape(-1)
if weights.shape!=(2,) or not np.isfinite(weights).all() or (weights < -1e-7).any() or (weights > 1+1e-7).any() or abs(weights.sum()-1)>1e-6:
    raise RuntimeError("WEIGHTS_INFEASIBLE:"+repr(weights.tolist()))
objective=float(weights@cov@weights)
print(json.dumps({"candidate":candidate,"weights":weights.tolist(),"objective_variance":objective,
 "solver_status":solver,"elapsed_ms":elapsed*1000,"python_tracemalloc_peak_bytes":peak,
 "fixture_covariance":cov.tolist()}))
'''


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
    if advisories:
        return {"candidate": name, "version": version, "status": "BLOCKED_ADVISORY",
                "advisories": advisories, "closure_count": len(checked),
                "all_wheel_hashes_verified_against_pypi_and_bytes": True,
                "candidate_package_installed_or_executed": False}
    installed = run([str(python), "-m", "pip", "--isolated", "install", "--no-index", "--no-deps", *map(str, wheel_paths)], timeout=600)
    if installed.returncode:
        raise RuntimeError(f"OFFLINE_INSTALL_FAILED:{name}:{installed.stderr[-2000:]}")
    fixture_path = root / "fixture.json"
    fixture_path.write_text(json.dumps(FIXTURE), encoding="utf-8")
    code_path = root / "run_candidate.py"
    code_path.write_text(candidate_code(name, str(fixture_path)), encoding="utf-8")
    result = run([str(python), str(code_path), str(fixture_path), name], timeout=300)
    if result.returncode:
        raise RuntimeError(f"CANDIDATE_EXECUTION_FAILED:{name}:{result.stderr[-2400:]}")
    measured = json.loads(result.stdout.strip().splitlines()[-1])
    expected = [0.09 / 0.13, 0.04 / 0.13]
    measured["expected_closed_form_weights"] = expected
    measured["max_weight_abs_error"] = max(abs(measured["weights"][i] - expected[i]) for i in range(2))
    measured["closure_count"] = len(checked)
    measured["all_wheel_hashes_verified_against_pypi_and_bytes"] = True
    measured["wheel_identities"] = checked
    if measured["max_weight_abs_error"] > 2e-4 or abs(measured["objective_variance"] - 0.02769230769230769) > 1e-6:
        measured["parity"] = "FAIL"
    else:
        measured["parity"] = "PASS"
    return measured


def main() -> int:
    if os.name != "nt" or sys.version_info[:2] != (3, 12):
        raise SystemExit("BLOCKED: benchmark requires Windows/Python 3.12 CI")
    results = []
    with tempfile.TemporaryDirectory(prefix="memobot-rsk004-benchmark-") as temp:
        root = Path(temp)
        for name, version in PINS:
            results.append(benchmark(name, version, root))
    parity = all(item.get("parity") == "PASS" or item.get("status") == "BLOCKED_ADVISORY" for item in results)
    output = {"task": "V6-RSK-004", "scope": "isolated exact-wheel-verified minimum-variance technical benchmark",
              "fixture": FIXTURE, "package_install_scope": "temporary candidate-specific venvs; offline wheels; deleted after run",
                "results": results, "all_unblocked_candidate_parity_pass": parity,
                "blocked_candidates": [r["candidate"] for r in results if r.get("status") == "BLOCKED_ADVISORY"],
              "limitations": ["Synthetic fixture only; no market-performance claim.",
                              "Peak memory is Python tracemalloc only and excludes native allocations.",
                              "Solver status reporting is package-specific.",
                              "Riskfolio-Lib closure includes vectorbt 1.2.2 under Apache-2.0 WITH Commons Clause 1.0; commercial restriction remains flagged."]}
    print(json.dumps(output, ensure_ascii=False, indent=2))
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as stream:
            stream.write("## RSK-004 isolated candidate benchmark\n\n")
            stream.write("All candidate wheels were hash-checked against PyPI and their downloaded bytes before offline installation in separate temporary venvs.\n\n")
            stream.write("| Candidate | Parity | Max weight error | Time ms | Python heap peak bytes | Closure |\n|---|---:|---:|---:|---:|---:|\n")
            for result in results:
                if result.get("status") == "BLOCKED_ADVISORY":
                    stream.write(f"| {result['candidate']} | BLOCKED_ADVISORY | — | — | — | {result['closure_count']} |\n")
                else:
                    stream.write(f"| {result['candidate']} | {result['parity']} | {result['max_weight_abs_error']:.3g} | {result['elapsed_ms']:.3f} | {result['python_tracemalloc_peak_bytes']} | {result['closure_count']} |\n")
    return 0 if parity else 1


if __name__ == "__main__":
    raise SystemExit(main())
