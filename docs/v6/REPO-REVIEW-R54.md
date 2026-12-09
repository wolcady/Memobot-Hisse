# V6-R54 psutil — AUD-004 decision proposal
09.12.2026 | Plan V1.1 s.20, repo review policy. Status APPROVAL_PENDING. No installation, import, execution, dependency change, Windows service, GPU activation, runtime or broker change. Approval requested only for isolated measurement adapter/benchmark in OPS-001; not production activation.

| Required criterion | Assessment and evidence |
|---|---|
| 1 Purpose/contribution | Python API for process trees, CPU time, working set/RSS, private memory counters, thread count, process I/O, disk free space/system counters. Useful for structured telemetry and CPU/RAM/I/O comparison across Node and Python children, repeated research job observations; no trading alpha. |
| 2 Current comparison | scripts/measure-hisse-resources.ps1 (CIM, Get-Process, TCP port, filesystem) already provides read-only aggregate CPU/RAM/root disk snapshot; remains independent reference. psutil process_iter/oneshot and per-process io_counters, disk_usage/disk_io_counters, virtual_memory/net_io_counters can reduce collector complexity and add process I/O. Overhead reduction is hypothesis, not measured. psutil does not supply API latency, 429, storage logical file total automatically, VRAM, live/research classification or hard quotas. |
| 3 License/security/maintenance | BSD-3-Clause, PyPI 7.2.2 released 28 Jan 2026; x64 Windows ABI3 wheel compatible with CPython 3.12. GitHub tag release-7.2.2 (short commit 9eea97d); release/security policy maintained, observed security page has no published advisories (cached source, not a full scan); Snyk search also no known issue. Full OSV/SBOM/native binary supply chain check UNKNOWN; recheck at install. PyPI wheel reports no trusted publishing provenance, published hash is integrity check not authenticity proof. No dev/test extras; transitive metadata verify in isolated environment. |
| 4 Mathematical/technical | Not financial math. CPU logical equivalents = sum delta(user+system CPU seconds) / monotonic elapsed seconds; machine percent = 100*equivalents/logical CPU count. Use PID+create_time identity, handle NoSuchProcess/AccessDenied/churn; no negative delta silently counted as valid. Windows RSS = working set; private counter semantics compare version-specific Windows API, USS separate (more costly); shared pages can double count. Process I/O bytes include non-disk I/O; no per-process network byte attribution by net_io_counters (system total); short-lived child CPU missing. First sample CPU UNKNOWN; P95 nearest-rank ceil(.95*n), report n/missing/coverage. |
| 5 CPU/RAM/GPU/disk | CPU-only, no GPU needed. Windows x64 compressed wheel 137.7 kB, installed size and collector CPU/RSS/I/O UNKNOWN. Proposed target benchmark (not measured): collector peak RSS <=100 MiB, average <=0.1 logical CPU equivalent, sample p95 <=1 s at 5 s cadence, no meaningful live latency degradation; limits are proposed measurement acceptance criteria, not changes to approved resource budgets. Disk report capped/rotated locally, no raw export. |
| 6 Local/cloud | Windows 11 x64/Python 3.12 compatible package metadata. Test on synthetic Windows CI only after approval; real target PC acceptance OPS-001 after hardware confirmation; CI cannot establish target performance. Linux CPU-only portability optional; no service, paid tool or cloud telemetry. |
| 7 Cross-agent effects | BIST/US/OPT and Watchdog telemetry only; no risk scores, execution, model changes, no new bot port. OPS-001 measurement, OPS-002 resource enforcement, OPS-006 passive observation; SEC-003/OPS-005 dependency checks. Kripto separate repo/process/port; no shared writable database. |
| 8 Risks/alternatives | PID reuse, permissions, child churn, CPU time/commit semantics, resource contention, accidental secret exposure via cmdline/environ; allowlisted aggregate metrics only, no credentials/command lines exported, no escalation. Retain PowerShell fallback; stop collector and remove isolated optional adapter/env on failure, no V5 mutation. Windows Exporter adds service/HTTP scrape surface; not needed for current scoped local collector. pywin32 Job Objects potentially useful for later enforcement, not recommended as extra measurement dependency now; stdlib ctypes/Windows native Job Objects comparison in OPS-002 separately, no adoption. |

## Proposed exact test pin (not installed)
psutil==7.2.2; wheel psutil-7.2.2-cp37-abi3-win_amd64.whl, SHA256 eb7e81434c8d223ec4a219b5fc1c47d0417b12be7ea866e24fb5ad6e84b3d988 (PyPI published hash, bytes not downloaded/verified). Confirm package metadata and advisory freshness before execution. Use binary-only hashed install in isolated Python 3.12 environment only after explicit approval; do not install in existing V5 venv or invoke production services. Windows CI fixture and target measurement are separate gates.

## Test plan
- Synthetic known root and children, unrelated process excluded, PID reuse, child exits between samples, AccessDenied/NoSuchProcess, zero valid CPU pair, monotonic time and delta formulas, missing I/O, partial snapshot fail closed; fixtures no broker data.
- Same process and controlled CPU/memory/file-write workload measured side by side with PowerShell, comparable time windows and counters; confirm units and precision, compare CPU/RSS P95 and peak, I/O counters versus known written bytes with caveats. No fabricated tolerance or parity PASS; agree tolerances before measurement, document actual differences.
- Capture collector overhead separately, sample count, sample age, missed process counters, no secrets. Check no change to live decision latency, disk writes/lease and worker budgets on confirmed target; no special two-bot stress test. Native worker limits, VRAM and app latency need separate mechanisms. Any missing evidence UNKNOWN and activation blocked.
- If user approves, record exact scope and pin in register before isolated test, report CI and benchmark results; if rejected or no incremental benefit, record reason and retain PowerShell. No forced integration before AUD continuation.

## Additional repo alternatives — research-only disposition
- https://github.com/prometheus-community/windows_exporter — MIT (LICENSE), Windows process/system collector, ongoing releases; separate exporter/service and HTTP metrics, permissions and egress review needed. Reject for current narrowly scoped AUD/OPS local measurement because extra operational surface and no demonstrated benefit over direct collectors; no install, no new registry ID (baseline 56 preserved). Revisit only if user later needs central Prometheus monitoring.
- https://github.com/mhammond/pywin32 — PSF license metadata (PyPI; individual notices review pending), Windows API bindings, Python 3.12 x64 wheel available, 312 release June 2026. Job Objects potentially useful for actual enforcement, but broader Windows-specific native API surface, no demonstrated advantage over existing PowerShell for measurement. Not recommended for AUD measurement; OPS-002 may separately compare native ctypes and pywin32 with new user approval. No package test or resource measurement, no new dependency. No claim this is an approved enforcement solution.

## Public sources (reviewed 09.12.2026)
https://pypi.org/project/psutil/7.2.2/ (release/license/wheel/hash)
https://github.com/giampaolo/psutil/releases/tag/release-7.2.2
https://psutil.readthedocs.io/stable/ (7.2.2 API)
https://github.com/giampaolo/psutil/security
https://security.snyk.io/package/pip/psutil
https://github.com/prometheus-community/windows_exporter
https://github.com/prometheus-community/windows_exporter/blob/main/docs/collector.process.md
https://github.com/prometheus-community/windows_exporter/blob/main/LICENSE
https://github.com/mhammond/pywin32
https://pypi.org/project/pywin32/312/
Master Plan weighted total UNKNOWN (actual overhead, project parity, full security checks missing); no unsupported score. Explicit approval requested for test/optional implementation, not runtime activation.

## Kullanıcı onayı — V6-ADR-0003
09.12.2026 — kullanıcı sohbetindeki açık onay: V6-R54 psutil 7.2.2 için önerilen izole entegrasyon ve OPS-001 benchmark kapsamını onaylıyorum. Onayı sicile kaydet.

Onay yalnız psutil==7.2.2 için ayrı test ortamında ölçüm adaptörü, sentetik Windows CI testi ve OPS-001 benchmark kapsamındadır. PowerShell bağımsız referans olarak kalır. Paket hash/metadata ve güvenlik doğrulaması kurulumdan önce gerekir. V5 venv, canlı aktivasyon, risk/emir/model yetkisi, ücretli kaynak veya kaynak bütçesi değişikliği kapsam dışıdır. Gerçek hedef donanım ve kaynak kabulü UNKNOWN. Bu commit yalnız onay kaydıdır; kurulum/benchmark yapılmadı.

Sicil durumu REGISTERED = onay kaydedildi; CI_PASSED/ACTIVE değildir. OPS-001 görevi PLANNED; onaylı test tamamlandığında kanıt, ölçüm ve karar sicile eklenir. Entegrasyon fayda sağlamazsa PowerShell korunur.
