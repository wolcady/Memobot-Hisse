# BDA-001 — Borsapy 0.11.0 price-only local build (18.12.2026)

Owner instruction: “Screener çıkart hiç bir yerde olmasın”. Remove the external TradingView technical scanner dependency and corresponding Borsapy scanner modules/entry points from the active V6 installation. MemoBot's own strategies/scans, TradingView historical-price transport, existing İş Yatırım fundamental screener, Bürküt secondary role, Yahoo comparison candidate and Main/V5 remain unchanged. Historical audit references are not deleted; the removal guard necessarily names the forbidden package. No change to task IDs, status or phase scope.

## Root cause
The user reported an empty runtime venv, system Borsapy 0.6.0, and repeated resolver failure for tradingview-screener>=3.0.0. Upstream v0.11.0 pyproject requires it; package init imports TechnicalScanner, which imports the external package eagerly. Official upstream package repository for the scanner returned 404, PyPI was unavailable; independent archive index records removal on 02.12.2026. Deletion cause unknown; do not restore from mirrors. Both Borsapy 0.6.0 and 0.11.0 Ticker.history call the separate TradingView history provider; 0.11.0 remains the upstream baseline.

- Upstream source https://github.com/saidsurucu/borsapy/tree/v0.11.0 (official source, 88 Python package files reviewed for scanner references).
- https://github.com/saidsurucu/borsapy/blob/v0.11.0/pyproject.toml ; https://github.com/saidsurucu/borsapy/blob/v0.11.0/borsapy/ticker.py ; https://github.com/saidsurucu/borsapy/blob/v0.11.0/borsapy/__init__.py
- Upstream wheel pin SHA256 e54ee46c115dd2dd865e60e854e8d0e2920db00d0c39255b714d16a512876f44 from R01 recorded release metadata; actual bytes must match before transformation.
- https://dashboard.stablebuild.com/pypi-deleted-packages/ (independent removal record only; no archive acquisition).

## Build and verification
The stdlib builder downloads only the exact original wheel from official PyPI or consumes a pre-existing matching original wheel. It refuses a hash mismatch, deletes the three external technical-scan modules, removes package exports, Index.scan and CLI registration; AST-validates all retained Python modules and rejects surviving external-dependency references. It changes version to 0.11.0+memobot.1, removes exactly the matching dependency declaration, retains all other upstream requirements and license files, rebuilds RECORD and deterministically writes a local wheel. No source data, credentials, or third-party mirror. Local wheel is ignored under runtime, not published. Requirements and future V6 Bekçi bootstrap use only the derived local version; builder bytes are part of Borsapy environment identity, and import validation denies the removed dependency. Existing venv is not upgraded in place by Bekçi. Historical 0.11.0 runtime status remains unknown.

Local offline synthetic regression 5/5 and 6 exact upstream source-file transformation fixture PASS on Python 3.12.16 Linux; actual upstream wheel build, Windows installation, remaining dependencies (including previously observed pymupdf4llm issue), pip check, Borsapy import, OHLCV real matched benchmark, entitlement and target CPU/RAM/latency UNKNOWN. CI_PENDING for repository tests. No live provider requests. BDA-001 BLOCKED_LICENSE, BDA-002 PLANNED. 24/146 and 4/24 unchanged. No deploy, Main/V5 untouched. GPU NO; tiny CPU-only packaging check, unchanged budgets. Rollback: reviewed V6 revert only, no production change.

Windows isolated test (do not launch the bot):
```powershell
Set-Location F:\Bots\Memobot-Hisse
$p = ".\runtime\borsapy-venv\Scripts\python.exe"
& $p .\scripts\v6-bda-build-borsapy.py --wheelhouse .\runtime\bda-wheelhouse
if ($LASTEXITCODE -ne 0) { throw "Build failed; stop" }
& $p -m pip install ".\runtime\bda-wheelhouse\borsapy-0.11.0+memobot.1-py3-none-any.whl" -r .\requirements-borsapy.txt
if ($LASTEXITCODE -ne 0) { throw "Installation failed; stop" }
& $p -m pip check
if ($LASTEXITCODE -ne 0) { throw "Dependency check failed; stop" }
& $p -c "import borsapy, importlib.util; assert borsapy.__version__ == '0.11.0+memobot.1'; assert importlib.util.find_spec('tradingview_screener') is None; assert importlib.util.find_spec('borsapy.scanner') is None; print('IMPORT_PASS')"
```
This command is for the previously confirmed empty environment only; do not overwrite a running environment. Provider acceptance separate.
