# SEC-003 — Runtime dependency boundary
10.12.2026 | Repository declarations inventoried; installed host closure UNKNOWN
Read-only recursive Git tree at 62be7dbe6f5a12b17dc7bd1e14359ea43648bb1c complete (truncated=false). Seven workflow/manifest files: .github/workflows/ci.yml, package.json, package-lock.json, requirements-borsapy.txt, requirements-us-research.txt, requirements-ci-governance-win-py312.lock.txt, requirements-ci-render-win-py312.lock.txt. No other matching requirements/pyproject/poetry/uv/Pipfile files in that tree.
| Scope | Evidence | Status |
|---|---|---|
| NPM locked package identities | 191 SHA-512 entries, 141 installed on Windows CI, OSV 191/191, native SBOM graph refs | CI scoped VERIFIED |
| CI Python | 9 exact wheels, hashes, license metadata, OSV 9/9, hash-enforced install | CI scoped VERIFIED |
| BIST Python runtime declaration | borsapy==0.11.0; Pillow==13.0.0; openpyxl>=3.1,<4 | DECLARED, not full resolved closure |
| US research Python declaration | openbb-sec==2.0.0; tradingagents==0.7.1 | DECLARED, not full resolved closure |
| Actual target environment | No authorized target host inventory or verified new hardware baseline | UNKNOWN / no activation |
| Main action policy | Existing Main workflow uses v4/v4/v5 tags; V6 pinned exact SHA | Repository-wide enforcement OFF to preserve V5; gate before release |
No runtime package was installed, resolved, upgraded or sent to OSV under ADR-0008 (only approved 200 CI identities). No claim these runtime declarations are vulnerability-free. No private metadata or package list sent outside repo. Actual host inventory must be collected locally, redacted, matched to approved public identity scope and pinned/hash-verified before any new environment activation. License rights review SEC-004, real security/egress/retest OPS-005, Main transition REL-003. XPH-0022 and XPH-0023 are blocking gates on existing downstream tasks, not a deferral or waiver of unknown risk; SEC-003 remains pending until scoped acceptance decision. RISK-0006/0011 and XPH-0001 remain open. No new local component, Main merge, publication, paid resource, or risk-policy change.

## Scope acceptance — ADR-0010
10.12.2026 — kullanıcı: 'Cl tamamönerilerini kabul ediyorum' (SEC-003 repo/CI kapsamı kabulü; gerçek runtime OPS-005/XPH-0022 ve repo geneli SHA REL-003/XPH-0023 engelleyici kapıları korunur).
Repo and CI controls accepted on https://github.com/wolcady/Memobot-Hisse/actions/runs/48422163387. Host and release gates remain OPEN HIGH/blocking; no waiver, runtime clearance or production activation.
