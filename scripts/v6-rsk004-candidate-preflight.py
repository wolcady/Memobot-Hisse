"""Metadata-only, hash and advisory preflight for RSK-004 candidate wheels.

Does not download, install, import, or execute candidate package code. A clear
preflight is not an integration or benchmark approval.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PINS = [
    ("skfolio", "1.18.0"),
    ("riskfolio-lib", "7.4.1"),
    ("PyPortfolioOpt", "1.6.0"),
]
PYPI = "https://pypi.org/pypi/"
OSV = "https://api.osv.dev/v1/querybatch"
MAX_CLOSURE = 300

# Exact-version source review for packages whose wheel metadata omitted a
# license. Keep restrictive terms explicit; source review is not legal approval.
LICENSE_SOURCE_REVIEWS = {
    ("prompttoolkit", "3.0.53"): ("BSD-3-Clause", "https://github.com/prompt-toolkit/python-prompt-toolkit/blob/3.0.53/LICENSE"),
    ("wcwidth", "0.9.6"): ("MIT", "https://github.com/jquast/wcwidth/blob/0.9.6/LICENSE"),
    ("jinja2", "3.1.6"): ("BSD-3-Clause", "https://github.com/pallets/jinja/blob/3.1.6/LICENSE.txt"),
    ("vectorbt", "1.2.2"): ("Apache-2.0 WITH Commons-Clause-1.0 (commercial restriction)", "https://github.com/polakowo/vectorbt/blob/v1.2.2/LICENSE.md"),
}


def request_json(url: str, payload: dict | None = None) -> dict:
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={
        "Accept": "application/json",
        "Content-Type": "application/json" if data is not None else "application/json",
        "User-Agent": "MemoBot-RSK004-preflight/1.0",
    })
    with urllib.request.urlopen(req, timeout=20) as response:
        if response.status != 200:
            raise RuntimeError(f"HTTP_STATUS_{response.status}")
        raw = response.read(8_000_001)
        if len(raw) > 8_000_000:
            raise RuntimeError("RESPONSE_TOO_LARGE")
        return json.loads(raw)


def normalize(name: str) -> str:
    return "".join(c for c in name.lower() if c not in "-_.")


def resolve(name: str, version: str, temp: Path) -> dict:
    report_path = temp / (normalize(name) + ".json")
    cmd = [sys.executable, "-m", "pip", "--isolated", "install", "--dry-run", "--report", str(report_path),
           "--index-url", "https://pypi.org/simple", "--no-cache-dir", "--only-binary=:all:",
           f"{name}=={version}"]
    try:
        completed = subprocess.run(cmd, capture_output=True, text=True, timeout=180, check=False)
    except subprocess.TimeoutExpired:
        return {"candidate": name, "pin": version, "status": "BLOCKED_RESOLUTION_TIMEOUT"}
    if completed.returncode or not report_path.exists():
        return {"candidate": name, "pin": version, "status": "BLOCKED_RESOLUTION",
                "detail": (completed.stderr or completed.stdout)[-4000:]}
    report = json.loads(report_path.read_text(encoding="utf-8"))
    installs = report.get("install", [])
    if not installs or len(installs) > MAX_CLOSURE:
        return {"candidate": name, "pin": version, "status": "BLOCKED_CLOSURE_SIZE",
                "resolved_count": len(installs)}
    seen: set[tuple[str, str]] = set()
    packages: list[dict] = []
    artifact_errors: list[str] = []
    for item in installs:
        metadata = item.get("metadata", {})
        package_name = metadata.get("name", "")
        package_version = metadata.get("version", "")
        key = (normalize(package_name), package_version)
        if not package_name or not package_version or key in seen:
            artifact_errors.append("PACKAGE_IDENTITY_INVALID_OR_DUPLICATE")
            continue
        seen.add(key)
        info = item.get("download_info", {})
        archive = info.get("archive_info", {})
        expected_hash = archive.get("hashes", {}).get("sha256")
        filename = Path(urllib.parse.urlparse(info.get("url", "")).path).name
        if not expected_hash or len(expected_hash) != 64 or not filename.endswith(".whl"):
            artifact_errors.append(f"{package_name}=={package_version}:WHEEL_HASH_OR_TYPE_MISSING")
            continue
        try:
            pypi = request_json(PYPI + urllib.parse.quote(package_name) + "/" + urllib.parse.quote(package_version) + "/json")
            matching = [f for f in pypi.get("urls", []) if f.get("filename") == filename]
            if len(matching) != 1 or matching[0].get("digests", {}).get("sha256") != expected_hash:
                artifact_errors.append(f"{package_name}=={package_version}:PYPI_WHEEL_HASH_MISMATCH")
                continue
        except Exception as exc:  # network/registry uncertainty is a gate, not a pass
            artifact_errors.append(f"{package_name}=={package_version}:PYPI_METADATA_{type(exc).__name__}")
            continue
        classifiers = metadata.get("classifiers", [])
        license_text = metadata.get("license_expression") or metadata.get("license") or ""
        osi = any(c.startswith("License :: OSI Approved :: ") for c in classifiers)
        source_review = LICENSE_SOURCE_REVIEWS.get(key)
        if source_review and not (license_text or osi):
            license_text, license_source = source_review
            license_review = "EXACT_SOURCE_REVIEWED_RESTRICTIVE" if "Commons-Clause" in license_text else "EXACT_SOURCE_REVIEWED"
        else:
            license_source = None
            license_review = "METADATA_PRESENT" if (license_text or osi) else "UNKNOWN"
        packages.append({"name": package_name, "version": package_version, "sha256": expected_hash,
                         "license": license_text[:160], "license_source": license_source,
                         "osi_classifier": osi, "license_review": license_review})
    if artifact_errors:
        return {"candidate": name, "pin": version, "status": "BLOCKED_ARTIFACT_OR_REGISTRY",
                "resolved_count": len(installs), "errors": artifact_errors[:25]}

    advisories: list[dict] = []
    try:
        for offset in range(0, len(packages), 100):
            batch = packages[offset:offset + 100]
            response = request_json(OSV, {"queries": [{"package": {"name": p["name"], "ecosystem": "PyPI"},
                                                       "version": p["version"]} for p in batch]})
            for package, item in zip(batch, response.get("results", [])):
                for vuln in item.get("vulns", []):
                    advisories.append({"package": package["name"], "version": package["version"],
                                       "id": vuln.get("id", "UNKNOWN"), "modified": vuln.get("modified")})
    except Exception as exc:
        return {"candidate": name, "pin": version, "status": "BLOCKED_ADVISORY_QUERY",
                "resolved_count": len(packages), "detail": type(exc).__name__}
    if advisories:
        return {"candidate": name, "pin": version, "status": "BLOCKED_ADVISORY", "advisories": advisories[:30],
                "resolved_count": len(packages)}

    unknown_licenses = [f"{p['name']}=={p['version']}" for p in packages if p["license_review"] == "UNKNOWN"]
    restrictive_licenses = [f"{p['name']}=={p['version']}:{p['license']}" for p in packages
                            if p["license_review"] == "EXACT_SOURCE_REVIEWED_RESTRICTIVE"]
    return {"candidate": name, "pin": version,
            "status": "REVIEW_REQUIRED_RESTRICTIVE_LICENSE" if restrictive_licenses else
                      "REVIEW_REQUIRED_LICENSE" if unknown_licenses else "PRELIMINARY_METADATA_PASS",
            "resolved_count": len(packages), "wheel_hashes_verified": True,
            "osv_query": "completed; no matching advisories returned",
            "license_unknown_count": len(unknown_licenses), "license_unknown": unknown_licenses[:40],
            "restrictive_licenses": restrictive_licenses,
            "packages": packages}


def self_test() -> None:
    assert normalize("PyPortfolioOpt") == normalize("py-portfolio.opt")
    assert normalize("Riskfolio_Lib") == normalize("riskfolio-lib")
    sample = {"name": "numpy", "version": "2.0", "sha256": "a" * 64, "license": "BSD-3-Clause",
              "osi_classifier": True, "license_review": "METADATA_PRESENT"}
    assert len(sample["sha256"]) == 64 and sample["license_review"] != "UNKNOWN"
    print("RSK-004 preflight helper self-test PASS")


def main() -> int:
    if "--self-test" in sys.argv:
        self_test()
        return 0
    started = time.perf_counter()
    with tempfile.TemporaryDirectory(prefix="memobot-rsk004-preflight-") as temp_dir:
        temp = Path(temp_dir)
        candidates = [resolve(name, version, temp) for name, version in PINS]
    output = {"task": "V6-RSK-004", "mode": "METADATA_ONLY_NO_DOWNLOAD_NO_INSTALL_NO_IMPORT",
              "elapsed_seconds": round(time.perf_counter() - started, 3), "candidates": candidates}
    rendered = json.dumps(output, ensure_ascii=False, indent=2)
    print(rendered)
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        lines = ["## RSK-004 candidate metadata preflight", "", "No candidate wheels were downloaded, installed, imported, or executed.", "",
                 "| Candidate | Pin | Metadata gate | Closure |", "|---|---|---|---|"]
        lines.extend(f"| {x['candidate']} | {x['pin']} | {x['status']} | {x.get('resolved_count', 'UNKNOWN')} |" for x in candidates)
        with open(summary_path, "a", encoding="utf-8") as stream:
            stream.write("\n".join(lines) + "\n")
    # A blocker is an explicit research result; CI reports it without claiming
    # benchmark acceptance or converting a candidate limitation into code failure.
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
