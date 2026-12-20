"""VAL-001 isolated approved LEAN derivative; exact reviewed closure before compilation."""
import argparse
import copy
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
SPEC = importlib.util.spec_from_file_location("lean_preflight", HERE / "v6-val001-lean-preflight.py")
P = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(P)
MANIFEST = REPO / "docs/v6/VAL-001-LEAN-NUGET-CANDIDATES.json"
COMPARATOR = "Comparator/Comparator.csproj"
PROPS = ["-p:ImportDirectoryBuildProps=false", "-p:ImportDirectoryBuildTargets=false", "-p:ImportDirectoryPackagesProps=false"]
PROJECT_XML = '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework></PropertyGroup><ItemGroup><ProjectReference Include="../Common/QuantConnect.csproj" /></ItemGroup></Project>'

def reviewed_records(manifest):
    if (manifest["schema"], manifest["sourcePin"], manifest["sdk"], manifest["sourceCI"]) != (1, P.PIN, P.SDK, "50668895966"):
        raise ValueError("manifest identity")
    rows = manifest["records"]
    if len(rows) != 17 or any(not x["review"]["license"] or not x["review"]["source"] or not x["review"]["basis"] for x in rows):
        raise ValueError("manifest review")
    records = [x["archive"] for x in rows]
    if len({(x["id"].lower(), x["version"]) for x in records}) != 17 or sum(x["size"] for x in records) != 18736121:
        raise ValueError("manifest closure")
    if any(x["id"].lower() == "dotnetzip" for x in records) or not any(x["id"] == "ProDotNetZip" and x["version"] == "1.20.0" for x in records):
        raise ValueError("manifest replacement")
    return records

def verify_closure(actual, expected):
    # Full identity, content and signed archive digests, size and license cue equality.
    key = lambda x: (x["id"].lower(), x["version"].lower())
    if sorted(actual, key=key) != sorted(expected, key=key):
        # Print only public package IDs with changed records, not arbitrary exceptions or paths.
        known = {key(x): x for x in expected}
        received = {key(x): x for x in actual}
        diffs = [k for k in sorted(known.keys() | received.keys()) if known.get(k) != received.get(k)]
        print("VAL001_LEAN_LOCK_MISMATCH " + json.dumps(diffs[:30]))
        raise ValueError("reviewed closure mismatch")

def checked(command, cwd, env, timeout, label):
    result = subprocess.run(command, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        # Compiler diagnostics from publicly pinned source and our adapter; bounded, scrub temp paths.
        lines = []
        for line in (result.stdout + "\n" + result.stderr).splitlines():
            if re.search(r"\b(?:error|warning) (?:CS|MSB|NU|NETSDK)\d+", line):
                lines.append(line.replace(str(cwd), "<SOURCE>")[:300])
        print("VAL001_LEAN_DIAGNOSTIC " + json.dumps({"stage": label, "exit": result.returncode, "compiler": lines[:15]}))
        raise ValueError(label)
    return result

def exact_project_blob(raw, worktree, digest):
    # Git hashes stored blob bytes, not a platform-normalized checkout file.
    if P.git_blob(raw) != digest:
        raise ValueError("source project object hash")
    if raw.replace(b"\r\n", b"\n") != worktree.replace(b"\r\n", b"\n"):
        raise ValueError("source project checkout content")
    return raw

def checkout(root, env):
    source = root / "source"
    source.mkdir()
    env.update({"GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": str(root / "empty-gitconfig"),
                "GIT_TERMINAL_PROMPT": "0", "GIT_LFS_SKIP_SMUDGE": "1"})
    for cmd in (
        ["init", "--quiet"],
        ["config", "core.autocrlf", "false"],
        ["config", "core.eol", "lf"],
        ["config", "core.longpaths", "true"],
        ["remote", "add", "origin", "https://github.com/QuantConnect/Lean.git"],
        ["config", "remote.origin.promisor", "true"],
        ["config", "remote.origin.partialclonefilter", "blob:none"],
        ["-c", "protocol.version=2", "fetch", "--quiet", "--depth=1", "--filter=blob:none", "origin", P.PIN],
        ["sparse-checkout", "init", "--no-cone"],
        ["sparse-checkout", "set", "--no-cone", "/Common/", "/Compression/", "/Configuration/", "/Logging/", "/LICENSE"],
        ["checkout", "--quiet", "--detach", "FETCH_HEAD"],
    ):
        checked(["git", *cmd], source, env, 150 if "fetch" in cmd or "checkout" in cmd else 30, "source checkout")
    if checked(["git", "rev-parse", "HEAD"], source, env, 15, "source identity").stdout.strip() != P.PIN:
        raise ValueError("source identity")
    if (source / "Data").exists() or (source / "Launcher").exists():
        raise ValueError("source scope")
    if sum(f.stat().st_size for f in source.rglob("*") if f.is_file()) > 512 * 1024**2:
        raise ValueError("source bound")
    for name, digest in P.PROJECTS.items():
        target = source / name
        # Read the commit object in binary mode: text=True would itself normalize CRLF.
        blob = subprocess.run(["git", "cat-file", "blob", P.PIN + ":" + name],
                              cwd=source, env=env, capture_output=True, timeout=30)
        if blob.returncode or len(blob.stdout) > 128 * 1024:
            raise ValueError("source project object read")
        worktree = target.read_bytes()
        data = exact_project_blob(blob.stdout, worktree, digest)
        print("VAL001_LEAN_PROJECT_BLOB " + json.dumps({"project": name, "sha": digest,
              "checkoutBytesEqual": worktree == data}))
        if name.startswith("Compression/"):
            data = P.patch_project(data)
        target.write_bytes(data)
        for item in ET.fromstring(data).iter("PackageReference"):
            if item.get("Include", "").lower() == "dotnetzip":
                raise ValueError("unsafe original dependency")
    return source

def run(expected):
    with tempfile.TemporaryDirectory(prefix="v6-lean-run-") as tmp:
        root = Path(tmp)
        if shutil.disk_usage(root).free < 4 * 1024**3:
            raise ValueError("disk bound")
        env = P.env_for(root)
        env.update({"DOTNET_PROCESSOR_COUNT": "1", "OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"})
        (root / "global.json").write_text(json.dumps({"sdk": {"version": P.SDK, "rollForward": "disable"}}), encoding="utf-8")
        config = root / "NuGet.Config"
        config.write_text(P.nuget_config(), encoding="utf-8")
        if checked(["dotnet", "--version"], root, env, 30, "sdk").stdout.strip() != P.SDK:
            raise ValueError("sdk")
        source = checkout(root, env)
        (source / "Comparator").mkdir()
        (source / COMPARATOR).write_text(PROJECT_XML, encoding="utf-8")
        shutil.copyfile(HERE / "v6-val001-lean-comparator.cs", source / "Comparator/Program.cs")
        packages = root / "packages"
        result = subprocess.run(["dotnet", "restore", COMPARATOR, "--use-lock-file", "--configfile", str(config),
            "--packages", str(packages), "--disable-parallel", "--no-http-cache",
            "-p:NuGetAudit=true", "-p:NuGetAuditMode=all", "-p:NuGetAuditLevel=low",
            "-p:RestoreIgnoreFailedSources=false", "-p:RestoreFallbackFolders=", "-p:NuGetAuditSuppress=", *PROPS],
            cwd=source, env=env, capture_output=True, text=True, timeout=210)
        diagnostics = sorted(set(re.findall(r"\bNU\d{4}\b", result.stdout + result.stderr)))
        print("VAL001_LEAN_RESTORE " + json.dumps({"exit": result.returncode, "diagnosticCodes": diagnostics}))
        if result.returncode or diagnostics:
            raise ValueError("restore or advisory gate")
        actual = P.closure(source, packages, [*P.PROJECTS, COMPARATOR])
        verify_closure(actual, expected)
        print("VAL001_LEAN_LOCK PASS 17/17 exact reviewed archives/content/license")
        # No restore, runtime integration, or package execution prior to the reviewed closure gate.
        start = time.perf_counter()
        checked(["dotnet", "build", COMPARATOR, "--no-restore", "-c", "Release", "-m:1",
                 "-p:BuildInParallel=false", "-p:UseSharedCompilation=false", "-p:RunAnalyzers=false", *PROPS],
                source, env, 300, "build")
        print("VAL001_LEAN_BUILD PASS seconds=" + str(round(time.perf_counter() - start, 3)))
        fixture = root / "fixture.json"
        exported = checked(["node", str(HERE / "v6-val001-export.mjs")], REPO, env, 30, "fixture").stdout
        if len(exported) > 65536:
            raise ValueError("fixture bound")
        fixture.write_text(exported, encoding="utf-8")
        start = time.perf_counter()
        run_result = subprocess.run(["dotnet", str(source / "Comparator/bin/Release/net10.0/Comparator.dll"), str(fixture)],
                                   cwd=source, env=env, capture_output=True, text=True, timeout=60)
        lines = run_result.stdout.splitlines()
        marker = [line for line in lines if line.startswith("VAL001_LEAN_RESULT ")]
        if run_result.returncode or len(marker) != 1:
            failure = [line[:250] for line in lines if line.startswith("VAL001_LEAN_COMPARATOR_FAIL ")]
            print("VAL001_LEAN_COMPARATOR_BLOCK " + json.dumps({"exit": run_result.returncode, "failure": failure[:1]}))
            raise ValueError("comparison")
        metrics = json.loads(marker[0].removeprefix("VAL001_LEAN_RESULT "))
        if metrics.get("status") != "PASS" or metrics.get("fills") != 6 or metrics.get("points") != 12:
            raise ValueError("comparison result")
        print(marker[0])
        print("VAL001_LEAN_EXECUTION PASS seconds=" + str(round(time.perf_counter() - start, 3)))

def source_self_test():
    raw = b"<Project>\n</Project>\n"
    sha = P.git_blob(raw)
    assert exact_project_blob(raw, raw, sha) == raw
    assert exact_project_blob(raw, raw.replace(b"\n", b"\r\n"), sha) == raw
    for blob, checked_out, digest in ((raw+b"x", raw, sha), (raw, raw.replace(b"Project", b"Other"), sha)):
        try:
            exact_project_blob(blob, checked_out, digest)
        except ValueError:
            pass
        else:
            raise AssertionError("unexpected source modification accepted")
    print("VAL001_LEAN_SOURCE self-test 4/4 PASS")

def self_test(manifest):
    expected = reviewed_records(manifest)
    verify_closure(list(reversed(expected)), expected)
    for mutate in (lambda a: a.pop(), lambda a: a[0].update(archiveSha512="invalid"),
                   lambda a: a[0].update(contentSha512="invalid"), lambda a: a[0].update(license="different"),
                   lambda a: a[0].update(version="0.0.0")):
        actual = copy.deepcopy(expected)
        mutate(actual)
        try:
            verify_closure(actual, expected)
        except ValueError:
            pass
        else:
            raise AssertionError("closure mismatch passed")
    bad = copy.deepcopy(manifest)
    bad["records"][0]["review"]["license"] = ""
    try:
        reviewed_records(bad)
    except ValueError:
        pass
    else:
        raise AssertionError("missing review passed")
    assert ET.fromstring(PROJECT_XML).find("./ItemGroup/ProjectReference").get("Include") == "../Common/QuantConnect.csproj"
    print("VAL001_LEAN_RUN self-test 8/8 PASS")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", action="store_true")
    args = parser.parse_args()
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    source_self_test()
    self_test(manifest)
    if args.run:
        run(reviewed_records(manifest))
