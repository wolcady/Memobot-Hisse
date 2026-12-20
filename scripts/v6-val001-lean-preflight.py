"""VAL-001: isolated, metadata-only LEAN derivative NuGet discovery; never build/run."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

PIN = "aac96bde548e0a0701dea1303ba5de56ec43834b"
SDK = "10.0.405"
PROJECTS = {
    "Configuration/QuantConnect.Configuration.csproj": "e2b797aee2b459bae530f7bcb9ef4f75c9076be0",
    "Common/QuantConnect.csproj": "0e01933c01af9928fb55b3db22b87e7c07e93241",
    "Logging/QuantConnect.Logging.csproj": "4040ff227d09053339541b3e2fb8f09e8b896fad",
    "Compression/QuantConnect.Compression.csproj": "66a19b888f51364414ef26523e57ecff41c1e7c6"
}
OLD = '<PackageReference Include="DotNetZip" Version="1.16.0" />'
NEW = '<PackageReference Include="ProDotNetZip" Version="[1.20.0]" />'
MAX_PACKAGE_BYTES = 512 * 1024**2
NUGET_SOURCE = "https://api.nuget.org/v3/index.json"
# Official NuGet repository signing certificate pins; historical signatures retain their timestamps.
# https://learn.microsoft.com/en-us/nuget/reference/nuget-config-file
REPOSITORY_CERTIFICATES = (
    "0E5F38F57DC1BCC806D8494F4F90FBCEDD988B46760709CBEEC6F4219AA6157D",
    "5A2901D6ADA3D18260B9C6DFE2133C95D74B9EEF6AE0E5DC334C8454D1477DF4",
    "1F4B311D9ACC115C8DC8018B5A49E00FCE6DA8E2855F9F014CA6F34570BC482D",
)

def nuget_config():
    root = ET.Element("configuration")
    ET.SubElement(ET.SubElement(root, "config"), "add", key="signatureValidationMode", value="require")
    for tag in ("packageSources", "auditSources"):
        group = ET.SubElement(root, tag)
        ET.SubElement(group, "clear")
        ET.SubElement(group, "add", key="nuget.org", value=NUGET_SOURCE)
    signers = ET.SubElement(root, "trustedSigners")
    ET.SubElement(signers, "clear")
    repository = ET.SubElement(signers, "repository", name="nuget.org", serviceIndex=NUGET_SOURCE)
    for fingerprint in REPOSITORY_CERTIFICATES:
        ET.SubElement(repository, "certificate", fingerprint=fingerprint, hashAlgorithm="SHA256", allowUntrustedRoot="false")
    return ET.tostring(root, encoding="unicode")

def git_blob(data):
    return hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest()

def patch_project(data):
    text = data.decode("utf-8")
    if text.count(OLD) != 1:
        raise ValueError("unexpected compression source")
    return text.replace(OLD, NEW).encode()

def path_text(n, tag):
    item = n.find("{*}" + tag)
    return item.text.strip() if item is not None and item.text else ""

def package_record(archive, expected_id, version, expected_hash):
    if archive.stat().st_size > MAX_PACKAGE_BYTES:
        raise ValueError("package exceeds byte budget")
    # NuGet lock contentHash excludes signature metadata; .nupkg.sha512 is the raw archive hash.
    raw_hash = base64.b64encode(hashlib.sha512(archive.read_bytes()).digest()).decode()
    metadata = json.loads((archive.parent / ".nupkg.metadata").read_text(encoding="utf-8-sig"))
    if metadata.get("version") != 2 or metadata.get("source") != NUGET_SOURCE:
        raise ValueError("unexpected NuGet package metadata source")
    if metadata.get("contentHash") != expected_hash:
        raise ValueError("lock/content SHA512 mismatch")
    if archive.with_suffix(".nupkg.sha512").read_text(encoding="utf-8-sig").strip() != raw_hash:
        raise ValueError("raw archive SHA512 mismatch")
    # Restore runs with signatureValidationMode=require in a fresh cache.
    # The signature entry itself is not a cryptographic verification.
    if len(base64.b64decode(expected_hash, validate=True)) != 64:
        raise ValueError("invalid lock SHA512")
    with zipfile.ZipFile(archive) as z:
        if z.namelist().count(".signature.p7s") != 1:
            raise ValueError("missing package signature entry")
        matches = [i for i in z.infolist() if i.filename.lower().endswith(".nuspec") and "/" not in i.filename]
        if len(matches) != 1 or matches[0].file_size > 1024**2:
            raise ValueError("unexpected nuspec")
        metadata = ET.fromstring(z.read(matches[0])).find("{*}metadata")
        if metadata is None or path_text(metadata, "id").lower() != expected_id.lower() or path_text(metadata, "version").lower() != version.lower():
            raise ValueError("package identity mismatch")
        lic = metadata.find("{*}license")
        license_type = lic.get("type", "") if lic is not None else "url"
        license_value = (lic.text or "").strip() if lic is not None else path_text(metadata, "licenseUrl")
        license_digest = ""
        if license_type == "file":
            item = z.getinfo(license_value.replace("\\", "/"))
            if item.file_size > 1024**2:
                raise ValueError("license file too large")
            license_digest = hashlib.sha256(z.read(item)).hexdigest()
        return {"id": expected_id, "version": version, "contentSha512": expected_hash, "archiveSha512": raw_hash,
                "size": archive.stat().st_size, "licenseType": license_type,
                "license": license_value, "licenseFileSha256": license_digest}

def closure(root, packages, projects=PROJECTS):
    all_packages = {}
    for project in projects:
        lock = json.loads((root / project).with_name("packages.lock.json").read_text(encoding="utf-8-sig"))
        for group in lock["dependencies"].values():
            for name, item in group.items():
                if item["type"] == "Project":
                    continue
                key = (name.lower(), item["resolved"].lower())
                digest = item["contentHash"]
                if key in all_packages and all_packages[key][1] != digest:
                    raise ValueError("conflicting lock hashes")
                all_packages[key] = (name, digest)
    if len(all_packages) > 100 or not all_packages:
        raise ValueError("unexpected closure size")
    if any(n == "dotnetzip" for n, _ in all_packages) or ("prodotnetzip", "1.20.0") not in all_packages:
        raise ValueError("forbidden or missing replacement package")
    archives = list(packages.rglob("*.nupkg"))
    size = sum(p.stat().st_size for p in archives)
    print("VAL001_LEAN_CLOSURE " + json.dumps({"lockIdentities": len(all_packages), "archives": len(archives), "bytes": size}))
    if size > MAX_PACKAGE_BYTES or len(archives) != len(all_packages):
        raise ValueError("archive count/size mismatch")
    records = []
    for (name, version), (display, digest) in sorted(all_packages.items()):
        archive = packages / name / version / f"{name}.{version}.nupkg"
        records.append(package_record(archive, display, version, digest))
    return records

def env_for(root):
    allowed = {"PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "PROGRAMFILES",
               "PROGRAMFILES(X86)", "PROGRAMDATA", "PROCESSOR_ARCHITECTURE", "SYSTEMDRIVE", "NUMBER_OF_PROCESSORS"}
    env = {k: v for k, v in os.environ.items() if k.upper() in allowed}
    home = root / "home"
    home.mkdir()
    env.update({"TEMP": str(root), "TMP": str(root), "USERPROFILE": str(home),
                "HOME": str(home), "APPDATA": str(home), "LOCALAPPDATA": str(home),
                "DOTNET_CLI_HOME": str(home), "DOTNET_CLI_TELEMETRY_OPTOUT": "1",
                "DOTNET_SKIP_FIRST_TIME_EXPERIENCE": "1", "DOTNET_NOLOGO": "1",
                "NUGET_PACKAGES": str(root / "packages"), "NUGET_HTTP_CACHE_PATH": str(root / "http-cache"),
                "NUGET_CERT_REVOCATION_MODE": "online", "MSBUILDDISABLENODEREUSE": "1"})
    return env

def discover():
    with tempfile.TemporaryDirectory(prefix="val001-lean-") as temp:
        root = Path(temp)
        if shutil.disk_usage(root).free < 4 * 1024**3:
            raise ValueError("insufficient free disk")
        env = env_for(root)
        (root / "global.json").write_text(json.dumps({"sdk": {"version": SDK, "rollForward": "disable"}}), encoding="utf-8")
        for name, digest in PROJECTS.items():
            url = f"https://raw.githubusercontent.com/QuantConnect/Lean/{PIN}/{name}"
            with urllib.request.urlopen(url, timeout=20) as response:
                if response.geturl() != url:
                    raise ValueError("unexpected source redirect")
                data = response.read(128 * 1024 + 1)
            if len(data) > 128 * 1024 or git_blob(data) != digest:
                raise ValueError("source blob mismatch")
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if name.startswith("Compression/"):
                data = patch_project(data)
            target.write_bytes(data)
            for entry in ET.fromstring(data).iter("PackageReference"):
                if entry.get("Include", "").lower() == "dotnetzip":
                    raise ValueError("unsafe original dependency")
        config = root / "NuGet.Config"
        config.write_text(nuget_config(), encoding="utf-8")
        version = subprocess.run(["dotnet", "--version"], cwd=root, env=env, capture_output=True, text=True, timeout=30)
        if version.returncode or version.stdout.strip() != SDK:
            raise ValueError("exact SDK unavailable")
        packages = root / "packages"
        result = subprocess.run(["dotnet", "restore", "Common/QuantConnect.csproj",
            "--use-lock-file", "--configfile", str(config), "--packages", str(packages),
            "--disable-parallel", "--no-http-cache", "-p:NuGetAudit=true",
            "-p:NuGetAuditMode=all", "-p:NuGetAuditLevel=low",
            "-p:ImportDirectoryBuildProps=false", "-p:ImportDirectoryBuildTargets=false",
            "-p:ImportDirectoryPackagesProps=false", "-p:RestoreIgnoreFailedSources=false",
            "-p:RestoreFallbackFolders=", "-p:NuGetAuditSuppress="],
            cwd=root, env=env, capture_output=True, text=True, timeout=210)
        # Only public NuGet diagnostic codes and official advisory URLs; no environment or raw logs.
        diagnostics = sorted(set(re.findall(r"\bNU\d{4}\b", result.stdout + result.stderr)))
        advisories = sorted(set(re.findall(r"https://github\.com/advisories/GHSA-[a-z0-9-]+", result.stdout + result.stderr)))
        print(json.dumps({"sdk": SDK, "sourcePin": PIN, "sourceBlobs": PROJECTS,
              "restoreExit": result.returncode, "diagnosticCodes": diagnostics, "advisories": advisories, "repositorySignerPins": REPOSITORY_CERTIFICATES}))
        if result.returncode or any(x.startswith("NU3") for x in diagnostics):
            print("VAL001_LEAN BLOCKED_RESTORE")
            return
        records = closure(root, packages)
        for item in records:
            print("VAL001_NUGET_CANDIDATE " + json.dumps(item, ensure_ascii=True))
        print("VAL001_LEAN " + json.dumps({"status": "BLOCKED_NUGET_AUDIT" if any(x.startswith("NU19") for x in diagnostics) else "LOCK_DISCOVERED_REVIEW_REQUIRED",
              "packages": len(records), "bytes": sum(x["size"] for x in records), "compiled": False, "executed": False}))

def self_test():
    assert git_blob(b"test\n") == "9daeafb9864cf43055ae93beb0afd6c7d144bfa4"
    assert patch_project(OLD.encode()) == NEW.encode()
    for data in [b"", (OLD + OLD).encode()]:
        try:
            patch_project(data)
        except ValueError:
            pass
        else:
            raise AssertionError("patch must reject unexpected source")
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / "a.nupkg"
        with zipfile.ZipFile(p, "w") as z:
            z.writestr("a.nuspec", '<package><metadata><id>A</id><version>1.0.0</version><license type="expression">MIT</license></metadata></package>')
            z.writestr(".signature.p7s", b"synthetic placeholder; NOT cryptographic evidence")
        raw = base64.b64encode(hashlib.sha512(p.read_bytes()).digest()).decode()
        content = base64.b64encode(hashlib.sha512(b"distinct synthetic unsigned content").digest()).decode()
        def write_metadata(source=NUGET_SOURCE, content_hash=content):
            (p.parent / ".nupkg.metadata").write_text(json.dumps({"version": 2, "source": source, "contentHash": content_hash}), encoding="utf-8")
        write_metadata()
        p.with_suffix(".nupkg.sha512").write_text(raw, encoding="utf-8")
        record = package_record(p, "A", "1.0.0", content)
        assert record["license"] == "MIT" and record["archiveSha512"] == raw and record["contentSha512"] == content and raw != content
        for name, version, h in [("B", "1.0.0", content), ("A", "2.0.0", content), ("A", "1.0.0", raw)]:
            try:
                package_record(p, name, version, h)
            except ValueError:
                pass
            else:
                raise AssertionError("identity/hash accepted")
        for source, metadata_hash, archive_hash in [("https://invalid.example", content, raw),
                (NUGET_SOURCE, raw, raw), (NUGET_SOURCE, content, content)]:
            write_metadata(source, metadata_hash)
            p.with_suffix(".nupkg.sha512").write_text(archive_hash, encoding="utf-8")
            try:
                package_record(p, "A", "1.0.0", content)
            except ValueError:
                pass
            else:
                raise AssertionError("metadata/source/raw archive mismatch accepted")
        write_metadata()
        with zipfile.ZipFile(p, "w") as z:
            z.writestr("a.nuspec", '<package><metadata><id>A</id><version>1.0.0</version></metadata></package>')
        p.with_suffix(".nupkg.sha512").write_text(base64.b64encode(hashlib.sha512(p.read_bytes()).digest()).decode(), encoding="utf-8")
        try:
            package_record(p, "A", "1.0.0", content)
        except ValueError:
            pass
        else:
            raise AssertionError("unsigned package accepted")
    config = ET.fromstring(nuget_config())
    assert config.find("./config/add").attrib == {"key": "signatureValidationMode", "value": "require"}
    assert all(config.find(f"./{tag}/add").attrib == {"key": "nuget.org", "value": NUGET_SOURCE} and config.find(f"./{tag}/clear") is not None for tag in ("packageSources", "auditSources"))
    repo = config.find("./trustedSigners/repository")
    assert repo.attrib == {"name": "nuget.org", "serviceIndex": NUGET_SOURCE} and config.find("./trustedSigners/clear") is not None and config.find("./trustedSigners/author") is None
    assert tuple(c.attrib["fingerprint"] for c in repo.findall("certificate")) == REPOSITORY_CERTIFICATES and all(c.attrib["hashAlgorithm"] == "SHA256" and c.attrib["allowUntrustedRoot"] == "false" and re.fullmatch(r"[0-9A-F]{64}", c.attrib["fingerprint"]) for c in repo.findall("certificate"))
    print("VAL001_LEAN preflight self-test 16/16 PASS")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--discover", action="store_true")
    args = parser.parse_args()
    self_test()
    if args.discover:
        try:
            discover()
        except (OSError, ValueError, KeyError, subprocess.SubprocessError, zipfile.BadZipFile) as exc:
            # Emit only fixed, code-owned failure labels; never external exception text or paths.
            safe_reasons = {"unexpected compression source", "package exceeds byte budget",
                "unexpected NuGet package metadata source", "lock/content SHA512 mismatch",
                "raw archive SHA512 mismatch", "invalid lock SHA512", "missing package signature entry",
                "unexpected nuspec", "package identity mismatch", "license file too large",
                "conflicting lock hashes", "unexpected closure size", "forbidden or missing replacement package",
                "archive count/size mismatch", "insufficient free disk", "unexpected source redirect",
                "source blob mismatch", "unsafe original dependency", "exact SDK unavailable"}
            reason = str(exc) if type(exc) is ValueError and str(exc) in safe_reasons else type(exc).__name__
            print("VAL001_LEAN BLOCKED_DISCOVERY " + reason)
