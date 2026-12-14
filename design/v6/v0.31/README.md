# MemoBot Hisse V6 — V0.31 approved design reference

Visual approval: 14 December 2026. Owner explicitly approved transferring V0.31 to the existing public repository, branch v6-foundation. This is a frozen design artifact, not production software or technical UXF acceptance.

Open `prototype.html` locally in a browser to inspect the self-contained design. No installation or backend required. All example transactions, charts, metrics and states are synthetic. Do not enter real credentials or private trades. The demo password is a UI exercise, not authentication. Browser storage is prototype-only. The file has no live API integration or execution authority.

- `MANIFEST.json`: integrity, scope, preflight and limitations
- `SCREEN-MAP.md`: 26 logical screens / 20 views
- `DESIGN-DECISIONS.md`: binding design intent; Master Plan and real safety gates prevail
- `ACCEPTANCE-GAPS.md`: outstanding UXF/UIX acceptance
- `REVISION-NOTES.md`: historical design decisions; later revisions supersede earlier ones
- `PUBLICATION-REVIEW.md`: scoped approval, inspection and boundaries

Verify original SHA-256: `285abe95b5dbdd3b4d8e4dac68a34fd2cbf430a8a84202105227896bb07fff76` (691291 UTF-8 bytes). PowerShell: `Get-FileHash -Algorithm SHA256 .\prototype.html`. Python: `python -c "import hashlib; print(hashlib.sha256(open('prototype.html','rb').read()).hexdigest())"`.

No changes to V5/main, runtime, risk limits, model activation, source rights or dependencies. See docs/v6/PHASE-08-START.md and docs/v6/AUD-003-UI-INVENTORY.md. UXF technical progress remains 0/6, project 18/146; next technical task V6-UXF-001 after this commit's CI.
