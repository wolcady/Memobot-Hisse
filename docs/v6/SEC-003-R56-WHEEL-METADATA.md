# R56 Windows/Python 3.12 wheel metadata — DRAFT, NOT installable
10.12.2026 | Expected SHA-256 from official PyPI version JSON, not downloaded bytes or complete security proof.

| Package | Observed version | Wheel expected SHA-256 | Source |
|---|---|---|---|
| jsonschema | 4.23.0 | fbadb6f8b144a8f8cf9f0b89ba94501d143e50411a1278633f56a7acf7fd5566 | https://pypi.org/pypi/jsonschema/4.23.0/json |
| attrs | 26.1.0 | c647aa4a12dfbad9333ca4e71fe62ddc36f4e63b2d260a37a8b83d2f043ac309 | https://pypi.org/pypi/attrs/26.1.0/json |
| jsonschema-specifications | 2025.9.1 | 98802fee3a11ee76ecaca44429fda8a41bff98b00a0f2838151b113f210cc6fe | https://pypi.org/pypi/jsonschema-specifications/2025.9.1/json |
| referencing | 0.37.0 | 381329a9f99628c9069361716891d34ad94af76e461dcb0335825aecc7692231 | https://pypi.org/pypi/referencing/0.37.0/json |
| typing-extensions | 4.16.0 | 481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8 | https://pypi.org/pypi/typing-extensions/4.16.0/json |
| rpds-py | 2026.9.1 | UNKNOWN — official hash endpoint inaccessible in this session | https://pypi.org/project/rpds-py/2026.9.1/ |

Do not install from draft or accept partial hash lock. PyPI vulnerability metadata observed empty for the five retrieved package versions; cached metadata is not live exhaustive advisory clearance. Obtain official rpds-py Windows cp312 amd64 wheel digest/provenance; all six exact wheels must be verified before `--require-hashes --only-binary=:all:`. Rendering and runtime packages are separate inventory. No downloaded bytes, no installation, no version update in this step.

## Follow-up — direct verification pending
Official PyPI release listing identifies rpds_py-2026.9.1-cp312-cp312-win_amd64.whl; independent public apispec lock lists candidate digest 5ce8943f79c2210f7abcc28e86367b03b28d95027fd01c46d2472373ae70c86f, not accepted as authoritative. Direct official endpoint unavailable to current web session. Recheck all six governance packages, plus three rendering packages, using fixed official PyPI metadata and HTTPS wheel bytes without installing. Do not activate a lock on a mismatch, missing result, yanked artifact, or unreviewed security finding. PyPI vulnerability count is supplemental, not complete OSV/advisory clearance. Sources: https://pypi.org/project/rpds-py/2026.9.1/ ; https://github.com/marshmallow-code/apispec/blob/dev/uv.lock .
