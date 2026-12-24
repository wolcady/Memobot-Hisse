"""Runtime Python requirement verification and supply-chain lint (V6-XPH-0040 / V6-XPH-0042).

Usage:
  python -I scripts/v6-python-requirements.py <manifest>   # inside a target venv (watchdog)
  python scripts/v6-python-requirements.py --self-test     # governance/CI, no network

Rules:
  * A PyPI requirement is satisfied only by an installed version inside its specifier.
  * A URL requirement is allowed only as an immutable GitHub commit archive
    (https://github.com/<owner>/<repo>/archive/<40-hex>.zip) and is satisfied only when
    the installed distribution's PEP 610 direct_url.json records exactly that URL.
  * Manifests may not change indexes, use editable/VCS/local paths or other URL forms.
  * Repository code must not use Pillow ImageMath evaluation (GHSA-rr9w-vmjp-9cg9 surface).
"""
import importlib.metadata as md
import json
import re
import sys
from pathlib import Path

try:  # Target venvs always ship pip; CI may also have packaging.
    from packaging.requirements import Requirement
except ImportError:  # pragma: no cover
    from pip._vendor.packaging.requirements import Requirement

ROOT = Path(__file__).resolve().parents[1]
RUNTIME_MANIFESTS = ("requirements-borsapy.txt", "requirements-us-research.txt")
# Hash-pinned CI locks. They are not runtime locks, but where they name a package a
# runtime manifest also names, CI must exercise the version the target host runs.
CI_LOCKS = ("requirements-ci-governance-win-py312.lock.txt", "requirements-ci-render-win-py312.lock.txt")
COMMIT_ARCHIVE = re.compile(r"https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/archive/[0-9a-f]{40}\.zip")
# Packages that do not exist on PyPI must never be resolved by name (dependency confusion).
URL_ONLY = {"tradingagents"}
IMAGEMATH = re.compile(r"\bImageMath\b|\blambda_eval\b|\bunsafe_eval\b")


def need(ok, msg):
    if not ok:
        raise ValueError(msg)


def requirements(text):
    rows = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        need(not line.startswith("-"), "pip options are not allowed in runtime manifests: " + line)
        req = Requirement(line)
        need(not req.extras or req.url is None, "URL requirements may not use extras: " + line)
        rows.append(req)
    return rows


def lint(text):
    seen = set()
    for req in requirements(text):
        name = req.name.lower().replace("_", "-")
        need(name not in seen, "duplicate requirement: " + name)
        seen.add(name)
        if req.url is not None:
            need(COMMIT_ARCHIVE.fullmatch(req.url) is not None, "URL requirement must be a GitHub commit archive: " + req.url)
            need(not req.specifier, "URL requirement may not carry a version specifier")
        else:
            need(name not in URL_ONLY, name + " is not published on PyPI and must be commit-pinned by URL")
            need(len(req.specifier) > 0, "unbounded requirement: " + name)
    return len(seen)


def satisfied(req, version_of, direct_url_of):
    if req.marker is not None and not req.marker.evaluate():
        return True
    if req.url is not None:
        need(COMMIT_ARCHIVE.fullmatch(req.url) is not None, "unapproved URL requirement")
        recorded = direct_url_of(req.name)
        return isinstance(recorded, dict) and recorded.get("url") == req.url and "archive_info" in recorded
    return req.specifier.contains(version_of(req.name), prereleases=True)


def installed_direct_url(name):
    text = md.distribution(name).read_text("direct_url.json")
    return json.loads(text) if text else None


def lock_pins(text):
    """Canonical name -> single pinned version, read from a hash-pinned CI lock."""
    pins = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        spec = line.split("--hash", 1)[0].strip().rstrip("\\").strip()
        need(spec, "CI lock row carries no requirement: " + line)
        req = Requirement(spec)
        name = req.name.lower().replace("_", "-")
        need(req.url is None, "CI lock may not use URL requirements: " + line)
        exact = {s.version for s in req.specifier if s.operator == "=="}
        need(len(exact) == 1, "CI lock requirement must pin exactly one version: " + line)
        need(name not in pins, "duplicate requirement in CI lock: " + name)
        pins[name] = exact.pop()
    return pins


def agreement(manifest_text, manifest_name, pins):
    """A package named by both a runtime manifest and a CI lock may not drift apart.

    The runtime manifest governs the target host; the lock governs what CI exercises.
    If they disagree, CI tests a version the bot never runs. Checked in both directions:
    a bump on either side leaves the lock's version outside the manifest's specifier.
    """
    shared = []
    for req in requirements(manifest_text):
        name = req.name.lower().replace("_", "-")
        for lock, version in pins.get(name, ()):
            need(req.url is None, name + " is commit-pinned in " + manifest_name + " but PyPI-pinned in " + lock)
            need(req.specifier.contains(version, prereleases=True),
                 name + " is pinned " + version + " in " + lock + " but " + manifest_name
                 + " requires " + str(req.specifier))
            shared.append((name, manifest_name, lock))
    return shared


def lock_agreement(root=ROOT):
    pins = {}
    for lock in CI_LOCKS:
        for name, version in lock_pins((root / lock).read_text(encoding="utf-8")).items():
            pins.setdefault(name, []).append((lock, version))
    shared = []
    for manifest in RUNTIME_MANIFESTS:
        shared += agreement((root / manifest).read_text(encoding="utf-8"), manifest, pins)
    return shared


def verify_manifest(path):
    text = Path(path).read_text(encoding="utf-8")
    lint(text)
    bad = [str(r) for r in requirements(text) if not satisfied(r, md.version, installed_direct_url)]
    need(not bad, "Installed versions do not match requirements: " + ", ".join(bad))


def scan_imagemath(root=ROOT):
    hits = []
    skip = {Path(__file__).resolve()}
    for path in root.rglob("*"):
        if path.suffix not in (".py", ".ts", ".mjs") or "node_modules" in path.parts or ".git" in path.parts or path.resolve() in skip:
            continue
        if path.name.endswith(".test.ts"):
            continue
        if IMAGEMATH.search(path.read_text(encoding="utf-8", errors="ignore")):
            hits.append(str(path.relative_to(root)))
    return hits


def self_test():
    url = "https://github.com/TauricResearch/TradingAgents/archive/c4544913a14ed3df5f1ed7b9e8483270ce20682a.zip"
    good = "# comment\nopenbb-sec==2.0.0\ntradingagents @ " + url + "\n"
    need(lint(good) == 2, "valid manifest rejected")

    def reject(fn):
        try:
            fn()
        except Exception:
            return
        raise AssertionError("unsafe manifest accepted")

    reject(lambda: lint("tradingagents==0.7.1\n"))                               # dependency confusion
    reject(lambda: lint("x @ https://github.com/o/r/archive/main.zip\n"))          # mutable ref
    reject(lambda: lint("x @ https://example.com/o/r/archive/" + "a" * 40 + ".zip\n"))
    reject(lambda: lint("x @ git+https://github.com/o/r@" + "a" * 40 + "\n"))       # VCS form
    reject(lambda: lint("--extra-index-url https://evil.example/simple\nx==1\n"))
    reject(lambda: lint("-e .\n"))
    reject(lambda: lint("x\n"))                                                   # unbounded
    reject(lambda: lint("x==1\nX==1\n"))

    reqs = requirements(good)
    versions = {"openbb-sec": "2.0.0"}
    ok_url = {"url": url, "archive_info": {"hashes": {"sha256": "0" * 64}}}
    need(all(satisfied(r, versions.__getitem__, lambda n: ok_url) for r in reqs), "matching install rejected")
    need(not satisfied(reqs[1], versions.__getitem__, lambda n: None), "PyPI-installed URL package accepted")
    need(not satisfied(reqs[1], versions.__getitem__, lambda n: {"url": url.replace("c454", "d454")}), "different archive accepted")
    need(not satisfied(Requirement("openbb-sec==2.0.0"), {"openbb-sec": "2.0.1"}.__getitem__, lambda n: None), "wrong version accepted")
    need(satisfied(Requirement("pywin32==1; sys_platform == 'never'"), versions.__getitem__, lambda n: None), "marker not honored")

    for name in RUNTIME_MANIFESTS:
        lint((ROOT / name).read_text(encoding="utf-8"))
    hits = scan_imagemath()
    need(not hits, "Pillow ImageMath evaluation used in: " + ", ".join(hits))

    lock = "# comment\nPillow==13.0.0 --hash=sha256:" + "f" * 64 + "\n"
    need(lock_pins(lock) == {"pillow": "13.0.0"}, "valid CI lock row rejected")
    reject(lambda: lock_pins("pillow>=13 --hash=sha256:" + "f" * 64 + "\n"))        # not pinned
    reject(lambda: lock_pins("x @ " + url + "\n"))                                  # URL in lock
    reject(lambda: lock_pins("pillow==13.0.0\nPILLOW==13.0.0\n"))                   # duplicate

    pins = {"pillow": [("lock", "13.0.0")], "openpyxl": [("lock", "3.1.5")]}
    need(len(agreement("Pillow==13.0.0\nopenpyxl>=3.1,<4\n", "m", pins)) == 2, "agreeing pins rejected")
    reject(lambda: agreement("Pillow==13.0.1\n", "m", pins))                        # manifest ahead of lock
    reject(lambda: agreement("openpyxl>=3.2\n", "m", pins))                         # lock below manifest floor
    reject(lambda: agreement("pillow @ " + url + "\n", "m", pins))                  # commit-pinned vs PyPI-pinned

    # The rule must not be vacuous: the real files have to share something for it to govern.
    covered = {name for name, _, _ in lock_agreement()}
    need({"pillow", "openpyxl"} <= covered, "CI lock agreement covers nothing: " + ", ".join(sorted(covered)))
    return 22


def main(argv):
    if argv == ["--self-test"]:
        checks = self_test()
        print(f"Python runtime requirement verifier PASS: {checks} checks; runtime manifests linted; no ImageMath evaluation in repository code.")
        return 0
    if len(argv) == 1:
        verify_manifest(argv[0])
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
