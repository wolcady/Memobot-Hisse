"""SEC-004 offline exact dependency license inventory; no new dependencies/network."""
import copy
import importlib.metadata as md
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
def require(ok, msg):
    if not ok:
        raise ValueError(msg)
def read(path):
    return (ROOT / path).read_text(encoding="utf-8")
def norm(name):
    return re.sub(r"[-_.]+", "-", name).lower()
def actual():
    npm = [{"path": p, "version": v.get("version"), "integrity": v.get("integrity"), "license": v.get("license")} for p,v in sorted(json.loads(read("package-lock.json"))["packages"].items()) if p]
    locks = {}
    for path in ("requirements-ci-governance-win-py312.lock.txt","requirements-ci-render-win-py312.lock.txt"):
        for line in read(path).splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            m = re.fullmatch(r"([A-Za-z0-9_.-]+)==([^ ]+) --hash=sha256:([a-f0-9]{64})", line)
            require(m is not None and norm(m[1]) not in locks, "bad Python lock")
            locks[norm(m[1])] = {"version":m[2],"sha256":m[3],"manifest":path}
    runtime = [{"manifest":path,"requirement":line,"installed_version":None,"resolved_license":None,"status":"UNKNOWN_RUNTIME"} for path in ("requirements-borsapy.txt","requirements-us-research.txt") for line in read(path).splitlines() if line.strip() and not line.startswith("#")]
    return npm,locks,runtime
def verify(inv, npm, locks, runtime):
    require(inv["schema_version"]=="1.0.0" and inv["scope"]=="REPOSITORY_LOCK_AND_CI_METADATA_ONLY","scope")
    require(inv["distribution_authorized"] is False and inv["runtime_activation_authorized"] is False,"authorization")
    require(inv["npm"]==npm and len(npm)==191 and all(r["license"] and r["integrity"] for r in npm),"npm lock/license drift")
    require(len(inv["python_ci"])==len(locks)==9 and {r["name"] for r in inv["python_ci"]}==set(locks),"Python identity drift")
    for row in inv["python_ci"]:
        require(all(row[k]==v for k,v in locks[row["name"]].items()),"Python lock drift")
        require(row["license"] in {"MIT","MIT-CMU","PSF-2.0"} and row["metadata_field"] in {"License","License-Expression"},"unreviewed Python metadata")
    require(inv["runtime_declared"]==runtime and len(runtime)==5,"runtime declaration drift")
def verify_installed(rows):
    for row in rows:
        dist=md.distribution(row["name"])
        require(norm(dist.metadata["Name"])==row["name"] and dist.version==row["version"],"CI version mismatch")
        require((dist.metadata.get(row["metadata_field"]) or "").strip()==row["license"],"CI license metadata mismatch")
def main():
    inv=json.loads(read("docs/v6/SEC-004-DEPENDENCY-LICENSES.json"))
    npm,locks,runtime=actual()
    verify(inv,npm,locks,runtime)
    verify_installed(inv["python_ci"])
    for field in ("npm","python_ci","runtime_declared","distribution_authorized","runtime_activation_authorized"):
        bad=copy.deepcopy(inv)
        if field=="npm":
            bad[field][0]["license"]="UNKNOWN"
        elif field=="python_ci":
            bad[field][0]["sha256"]="0"*64
        elif field=="runtime_declared":
            bad[field][0]["resolved_license"]="MIT"
        else:
            bad[field]=True
        try:
            verify(bad,npm,locks,runtime)
        except ValueError:
            pass
        else:
            raise AssertionError("invalid inventory accepted")
    print("SEC-004 dependency inventory PASS: 191 npm, 9 CI Python, 5 unresolved runtime declarations, five negative checks; no distribution authorization.")
if __name__=="__main__":
    main()
