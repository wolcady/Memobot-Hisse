"""SEC-003 native npm SBOM comparison; no public artifacts/raw output."""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def npm(*args):
    # Fixed arguments only; Windows .cmd requires shell execution.
    command = subprocess.list2cmdline(["npm", *args])
    proc = subprocess.run(command, shell=True, cwd=ROOT, capture_output=True,
                          text=True, encoding="utf-8", errors="strict", timeout=120)
    if proc.returncode:
        raise ValueError("npm command failed")
    return json.loads(proc.stdout)

def key(name, version):
    if not isinstance(name, str) or not name or not isinstance(version, str) or not version:
        raise ValueError("invalid identity")
    return name, version

def compare(lock, bom, installed):
    packages = lock["packages"]
    all_keys = set()
    required = set()
    for path, obj in packages.items():
        if not path:
            continue
        if obj.get("link") or not re.fullmatch(r"sha512-[A-Za-z0-9+/=]+", obj.get("integrity", "")):
            raise ValueError("unsupported or unhashed lock entry")
        name = obj.get("name") or path.rsplit("node_modules/", 1)[-1]
        ident = key(name, obj["version"])
        all_keys.add(ident)
        if not obj.get("optional") and not obj.get("devOptional") and not obj.get("os") and not obj.get("cpu"):
            required.add(ident)
    def components(value):
        if value.get("bomFormat") != "CycloneDX" or not isinstance(value.get("components"), list):
            raise ValueError("invalid SBOM shape")
        result = set()
        for comp in value["components"]:
            # npm may emit scoped package name as group + unscoped name.
            name = comp.get("name")
            group = comp.get("group")
            if group and isinstance(name, str) and not name.startswith("@"):
                name = group.rstrip("/") + "/" + name
            result.add(key(name, comp.get("version")))
        return result
    locked = components(bom)
    actual = components(installed)
    return {"lock_entries": len(packages)-1, "unique_lock_identities": len(all_keys),
            "lock_sbom_identities": len(locked), "installed_sbom_identities": len(actual),
            "lock_missing_identities": len(all_keys-locked), "lock_extra_identities": len(locked-all_keys),
            "installed_missing_required": len(required-actual), "installed_extra_identities": len(actual-all_keys),
            "installed_platform_or_optional_missing": len((all_keys-required)-actual)}

def self_test():
    lock={"packages":{"":{}, "node_modules/a":{"version":"1", "integrity":"sha512-YQ=="}}}
    bom={"bomFormat":"CycloneDX","components":[{"name":"a","version":"1"}]}
    assert compare(lock,bom,bom)["lock_missing_identities"] == 0
    empty={"bomFormat":"CycloneDX","components":[]}
    assert compare(lock,empty,empty)["installed_missing_required"] == 1
    try:
        compare({"packages":{"":{}, "node_modules/a":{"version":"1"}}},bom,bom)
    except ValueError:
        pass
    else:
        raise AssertionError("missing integrity accepted")
    return 3

def main():
    try:
        checks = self_test()
        lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
        bom = npm("sbom","--sbom-format=cyclonedx","--package-lock-only","--include=dev","--include=optional","--ignore-scripts")
        installed = npm("sbom","--sbom-format=cyclonedx","--include=dev","--include=optional","--ignore-scripts")
        result = compare(lock,bom,installed)
        gaps = ("lock_missing_identities","lock_extra_identities","installed_missing_required","installed_extra_identities")
        result["status"] = "REVIEW_REQUIRED" if any(result[k] for k in gaps) else "IDENTITY_COVERAGE_PASS"
        result["synthetic_checks"] = checks
        # Coverage is a unique package/version check, not schema conformance,
        # dependency graph parity, license clearance or vulnerability clearance.
        print(json.dumps(result,sort_keys=True))
        return 0
    except Exception:
        print('{"status":"UNKNOWN","reason":"native_sbom_execution_failed"}')
        return 2

if __name__ == "__main__":
    raise SystemExit(main())
