"""Hash-locked isolated VectorBT synthetic experiment; fail closed on metadata/advisory/byte gaps."""
import argparse
import email
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import zipfile
from email import policy
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "docs/v6/VAL-001-VECTORBT-WHEEL-CANDIDATES.json"
MAX_BYTES = 512 * 1024 * 1024
ALLOWED = {"MIT", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "ISC", "PSF-2.0",
           "Python-2.0", "0BSD", "Zlib", "CC0-1.0", "MPL-2.0", "Unicode-3.0",
           "Unicode-DFS-2016", "Unlicense", "BSD-3-Clause-Clear"}
CLASSIFIERS = {"MIT License": "MIT", "BSD License": "BSD-family (classifier)",
               "Apache Software License": "Apache-2.0", "Python Software Foundation License": "PSF-2.0",
               "Mozilla Public License 2.0 (MPL 2.0)": "MPL-2.0", "ISC License (ISCL)": "ISC",
               "zlib/libpng License": "Zlib"}
ALIASES = {"MIT License": "MIT", "BSD 3-Clause License": "BSD-3-Clause",
           "BSD-3-Clause License": "BSD-3-Clause", "Apache License 2.0": "Apache-2.0",
           "Apache License, Version 2.0": "Apache-2.0"}
# Exact version and discovered wheel SHA256 only; reviewed public release metadata.
# No broad license whitelist change, waiver, or installation/redistribution authorization.
REVIEWED_LICENSE_CUES = {
    "asttokens": ("3.0.2", "9da13157f5b28becde0bd374fc677dcd3c290614264eff096f167c469cd9f933", "Apache-2.0", ["Apache 2.0","Apache-2.0"]),
    "llvmlite": ("0.50.0", "c20595cc3a76e3c85140fdafbf9246c732ddf8e0e646ba2f4e4881f87567300d", "BSD-2-Clause AND Apache-2.0 WITH LLVM-exception", ["BSD-2-Clause AND Apache-2.0 WITH LLVM-exception"]),
    "pillow": ("13.0.0", "ff3fe9eb621fbb9db4c4be33ab946f6bac5f98ab50ca8d3260503653656c961b", "MIT-CMU", ["MIT-CMU"]),
    "regex": ("2026.12.19", "8c4933dc5f379102be00782062219e1a4529577facc34b232f621d7a1536813f", "Apache-2.0 AND CNRI-Python", ["Apache-2.0 AND CNRI-Python"]),
    "tqdm": ("4.70.2", "5420da0446299e28e4ffacbf567e78f76c304202c830ce2d8333284137ec592e", "MPL-2.0 AND MIT", ["MPL-2.0 AND MIT"]),
}
HEX = re.compile(r"[a-f0-9]{64}")
def norm(name):
    return re.sub(r"[-_.]+", "-", name).lower()

def license_check(name, expression, free, classifiers, pin=None):
    if name in REVIEWED_LICENSE_CUES:
        version, digest, canonical, labels = REVIEWED_LICENSE_CUES[name]
        if not pin or pin["name"] != name or pin["version"] != version or pin["sha256"] != digest:
            raise ValueError("reviewed license pin mismatch")
        actual = " ".join((expression or free or "").split())
        if actual not in labels:
            raise ValueError("reviewed license cue mismatch")
        return canonical
    if name == "vectorbt":
        # Exact wheel hash is independently bound to reviewed Commons Clause source.
        return "Apache-2.0 with Commons Clause (isolated noncommercial only)"
    expr = (expression or "").strip()
    if expr:
        tokens = re.findall(r"[A-Za-z0-9.+-]+", expr)
        licenses = [t for t in tokens if t not in {"AND", "OR"}]
        if licenses and all(t in ALLOWED for t in licenses) and not re.search(r"[^A-Za-z0-9.+()\s-]", expr):
            return expr
        raise ValueError("unreviewed SPDX expression")
    free = (free or "").strip()
    if free in ALLOWED or free in ALIASES:
        return ALIASES.get(free, free)
    cls = [c for c in classifiers if c.startswith("License ::")]
    labels = [c.rsplit(" :: ", 1)[-1] for c in cls if c.count(" :: ") >= 2]
    if labels and all(x in CLASSIFIERS for x in labels):
        return "classifier:" + ",".join(sorted(CLASSIFIERS[x] for x in labels))
    raise ValueError("missing or unreviewed license metadata")

def verify_registry(pin, data):
    meta = data["info"]
    if norm(meta["name"]) != pin["name"] or meta["version"] != pin["version"]:
        raise ValueError("registry identity")
    vulns = data["vulnerabilities"]
    if not isinstance(vulns, list):
        raise ValueError("missing advisory metadata")
    active = [v for v in vulns if not v.get("withdrawn")]
    if active:
        raise ValueError("active PyPI advisory:" + ",".join(str(v.get("id","UNKNOWN"))[:50] for v in active))
    matches = [x for x in data["urls"] if x["filename"] == pin["wheel"]]
    if len(matches) != 1:
        raise ValueError("wheel identity")
    wheel = matches[0]
    url = urllib.parse.urlsplit(wheel["url"])
    if (wheel["digests"]["sha256"] != pin["sha256"] or wheel.get("yanked") is not False
        or url.scheme != "https" or url.netloc != "files.pythonhosted.org"
        or wheel["packagetype"] != "bdist_wheel"
        or not isinstance(wheel["size"], int) or not 0 < wheel["size"] <= MAX_BYTES):
        raise ValueError("wheel registry hash/size")
    return wheel["url"], wheel["size"], license_check(pin["name"], meta.get("license_expression"),
                                                     meta.get("license"), meta.get("classifiers", []), pin=pin)

def registry(pin, timeout):
    url = "https://pypi.org/pypi/" + urllib.parse.quote(pin["name"], safe="") + "/" + urllib.parse.quote(pin["version"], safe="") + "/json"
    req = urllib.request.Request(url, headers={"User-Agent":"MemoBot-VAL-001-public-metadata/1"})
    with urllib.request.urlopen(req, timeout=timeout) as response:
        if urllib.parse.urlsplit(response.geturl()).netloc != "pypi.org":
            raise ValueError("registry redirect")
        data = response.read(3_000_001)
    if len(data) > 3_000_000:
        raise ValueError("registry bound")
    return verify_registry(pin, json.loads(data))

def wheel_metadata(pin, path, size):
    if path.stat().st_size != size:
        raise ValueError("wheel size")
    with path.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    if digest != pin["sha256"]:
        raise ValueError("wheel bytes")
    with zipfile.ZipFile(path) as z:
        total_uncompressed = sum(i.file_size for i in z.infolist())
        if total_uncompressed > MAX_BYTES:
            raise ValueError("wheel uncompressed size bound")
        names = [i for i in z.infolist() if i.filename.endswith(".dist-info/METADATA")]
        if len(names) != 1 or names[0].file_size > 3_000_000:
            raise ValueError("wheel METADATA identity")
        m = email.message_from_bytes(z.read(names[0]), policy=policy.default)
    if norm(m["Name"]) != pin["name"] or m["Version"] != pin["version"]:
        raise ValueError("wheel METADATA name/version")
    return license_check(pin["name"], m.get("License-Expression"), m.get("License"), m.get_all("Classifier", []), pin=pin), total_uncompressed

def load_manifest():
    m = json.loads(MANIFEST.read_text(encoding="utf8"))
    p = m["identities"]
    if (m["source_ci"] != 50663357223 or len(p) != 67 or len({r["name"] for r in p}) != 67
        or any(not HEX.fullmatch(r["sha256"]) or Path(r["wheel"]).name != r["wheel"] or not r["wheel"].endswith(".whl") for r in p)):
        raise ValueError("manifest identity")
    direct = next(r for r in p if r["name"] == "vectorbt")
    if direct["version"] != "1.2.2" or direct["sha256"] != "baa55ade15769e3cac783f9a53924394c34efd2023b6ee9201efd4b0c8f3f794":
        raise ValueError("direct pin")
    return p

def env():
    # Candidate subprocesses get only basic OS/tool paths, not CI tokens or secret variables.
    keys = {"SYSTEMROOT","WINDIR","PATH","TEMP","TMP","COMSPEC","PATHEXT","USERPROFILE",
            "LOCALAPPDATA","APPDATA","SYSTEMDRIVE","PROGRAMFILES","PROGRAMFILES(X86)","PROGRAMDATA"}
    x = {k:v for k,v in os.environ.items() if k.upper() in keys}
    x.update({"OMP_NUM_THREADS":"1","OPENBLAS_NUM_THREADS":"1","MKL_NUM_THREADS":"1","NUMBA_NUM_THREADS":"1",
              "PYTHONUTF8":"1","PIP_CONFIG_FILE":os.devnull,"MPLBACKEND":"Agg"})
    return x

def command(args, cwd, timeout, label):
    p = subprocess.run(args, cwd=cwd, env=env(), capture_output=True, text=True,
                       errors="replace", timeout=timeout, check=False)
    if p.returncode:
        # Terminal exception only; scrub paths; input is synthetic and hosted runner has no private data.
        lines = [x for x in p.stderr.splitlines() if x.strip()]
        last = (lines[-1] if lines else "no stderr").replace(str(cwd),"<temp>").replace(str(ROOT),"<repo>")
        print(json.dumps({"stage":label, "exit_code":p.returncode, "last_error":last[:500]}))
        raise RuntimeError(label)
    return p.stdout

def self_test():
    pins=load_manifest()
    p=next(x for x in pins if x["name"]=="vectorbt")
    valid={"info":{"name":"vectorbt","version":"1.2.2"},"vulnerabilities":[],
           "urls":[{"filename":p["wheel"],"url":"https://files.pythonhosted.org/x.whl",
                    "digests":{"sha256":p["sha256"]},"yanked":False,"size":1,"packagetype":"bdist_wheel"}]}
    assert verify_registry(p,valid)[1]==1
    assert license_check("a","MIT AND BSD-3-Clause",None,[])=="MIT AND BSD-3-Clause"
    assert license_check("a",None,None,["License :: OSI Approved :: MIT License"])=="classifier:MIT"
    import copy
    for kind in ["advisory","hash","license","host"]:
        v=copy.deepcopy(valid)
        try:
            if kind=="advisory":
                v["vulnerabilities"]=[{"id":"TEST","withdrawn":None}]
            elif kind=="hash":
                v["urls"][0]["digests"]["sha256"]="0"*64
            elif kind=="host":
                v["urls"][0]["url"]="https://example.invalid/x.whl"
            else:
                license_check("other","UNKNOWN",None,[])
                raise AssertionError("unexpected license acceptance")
            verify_registry(p,v)
        except ValueError:
            continue
        raise AssertionError(kind)
    # Targeted cases: exact five pins/metadata accept; altered digest, version, or cue veto.
    for name, (version, digest, canonical, labels) in REVIEWED_LICENSE_CUES.items():
        pin = next(x for x in pins if x["name"] == name)
        assert license_check(name, labels[0], None, [], pin=pin) == canonical
        assert license_check(name, None, labels[-1], [], pin=pin) == canonical
        for bad_pin, cue in [(dict(pin, sha256="0"*64), labels[0]),
                             (dict(pin, version="0.0.0"), labels[0]), (pin, "UNKNOWN")]:
            try:
                license_check(name, cue, None, [], pin=bad_pin)
            except ValueError:
                continue
            raise AssertionError("reviewed cue/pin mismatch accepted")
    print("VAL-001 isolated gate self-test 32/32 PASS (25 targeted exact license-cue cases; 67 exact candidate identities)")

def run():
    if sys.platform!="win32" or sys.version_info[:2]!=(3,12):
        raise RuntimeError("Windows Python 3.12 only")
    pins=load_manifest()
    registry_rows={}
    deadline=time.monotonic()+110
    blocked=[]
    for p in pins:
        try:
            remaining=deadline-time.monotonic()
            if remaining<=0:
                raise TimeoutError("metadata time budget")
            registry_rows[p["name"]]=registry(p, min(12,remaining))
        except (KeyError,TypeError,ValueError,OSError,TimeoutError) as e:
            blocked.append({"name":p["name"],"version":p["version"],"reason":str(e)[:120] if isinstance(e,ValueError) else type(e).__name__})
    if blocked:
        print(json.dumps({"vectorbt":"BLOCKED_REGISTRY_GATE","verified":len(registry_rows),"blocked":blocked}))
        return
    total=sum(x[1] for x in registry_rows.values())
    if total>MAX_BYTES:
        print(json.dumps({"vectorbt":"BLOCKED_DOWNLOAD_BUDGET","declared_bytes":total}))
        return
    print(json.dumps({"registry":"PASS_SCOPE_ONLY","packages":len(pins),"declared_bytes":total,
                      "licenses":[{"name":p["name"],"license":registry_rows[p["name"]][2]} for p in pins]}))
    with tempfile.TemporaryDirectory(prefix="val001-vectorbt-") as tmp:
        path=Path(tmp); wheels=path/"wheels"; wheels.mkdir()
        if shutil.disk_usage(path).free < 4*1024**3:
            print(json.dumps({"vectorbt":"BLOCKED_DISK_BUDGET"}))
            return
        lock=path/"requirements.lock"
        lock.write_text("".join(p["name"]+"=="+p["version"]+" --hash=sha256:"+p["sha256"]+"\n" for p in pins),encoding="ascii")
        try:
            command([sys.executable,"-m","pip","--isolated","download","--no-deps","--only-binary=:all:",
                     "--require-hashes","--no-cache-dir","--index-url","https://pypi.org/simple",
                     "--timeout","15","--retries","0","--dest",str(wheels),"-r",str(lock)],path,150,"DOWNLOAD")
        except (RuntimeError, subprocess.TimeoutExpired):
            print(json.dumps({"vectorbt":"BLOCKED_DOWNLOAD"}))
            return
        if {p.name for p in wheels.iterdir()}!={p["wheel"] for p in pins}:
            raise RuntimeError("unexpected downloaded wheel identities")
        try:
            uncompressed=0
            for p in pins:
                actual, size=wheel_metadata(p,wheels/p["wheel"],registry_rows[p["name"]][1])
                uncompressed+=size
                if uncompressed>2*1024**3:
                    raise ValueError("total expanded wheel budget")
                if actual != registry_rows[p["name"]][2]:
                    raise ValueError("wheel versus registry license cue")
        except (KeyError,TypeError,ValueError,zipfile.BadZipFile) as e:
            print(json.dumps({"vectorbt":"BLOCKED_WHEEL_GATE","name":p["name"],"reason":str(e)[:120]}))
            return
        print(json.dumps({"wheel_bytes":"PASS","count":len(pins),"total_bytes":total}))
        target=path/"env"
        command([sys.executable,"-m","venv",str(target)],path,60,"VENV")
        python=target/"Scripts"/"python.exe"
        command([str(python),"-m","pip","--isolated","install","--no-index","--find-links",str(wheels),
                 "--no-deps","--require-hashes","-r",str(lock)],path,180,"OFFLINE_INSTALL")
        command([str(python),"-m","pip","check"],path,30,"PIP_CHECK")
        begin=time.monotonic()
        out=command([str(python),str(ROOT/"scripts/v6-val001-vectorbt.py"),"--run-reviewed-environment"],path,120,"VECTORBT")
        print(out.strip())
        print(json.dumps({"fixture_wall_seconds":round(time.monotonic()-begin,6),"scope":"cold import/JIT and tiny fixture only"}))

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--run",action="store_true")
    a=p.parse_args()
    self_test()
    if a.run:
        run()
