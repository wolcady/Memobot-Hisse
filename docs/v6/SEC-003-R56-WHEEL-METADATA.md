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

## Verified wheel evidence
CI 48412087914/job 148690157206 exact HEAD f2b4d6a71cd523d1fea4a9acfb128c19a12875f9 SUCCESS; 9/9 official PyPI wheel metadata/bytes SHA-256 matched, 6 synthetic checks, 0 PyPI version metadata advisories across 9; npm ci installed 141, audited 142, reported 0 vulnerabilities; 329 tests 323 pass 6 skipped 0 fail. No assertion of full advisory coverage.
| Distribution | Version | SHA-256 verified |
|---|---|---|
| jsonschema | 4.23.0 | fbadb6f8b144a8f8cf9f0b89ba94501d143e50411a1278633f56a7acf7fd5566 |
| attrs | 26.1.0 | c647aa4a12dfbad9333ca4e71fe62ddc36f4e63b2d260a37a8b83d2f043ac309 |
| jsonschema-specifications | 2025.9.1 | 98802fee3a11ee76ecaca44429fda8a41bff98b00a0f2838151b113f210cc6fe |
| referencing | 0.37.0 | 381329a9f99628c9069361716891d34ad94af76e461dcb0335825aecc7692231 |
| typing-extensions | 4.16.0 | 481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8 |
| rpds-py | 2026.9.1 | 5ce8943f79c2210f7abcc28e86367b03b28d95027fd01c46d2472373ae70c86f |
| Pillow | 13.0.0 | ff3fe9eb621fbb9db4c4be33ab946f6bac5f98ab50ca8d3260503653656c961b |
| openpyxl | 3.1.5 | 5282c12b107bffeef825f4617dc029afaf41d0ea60823bbb665ef3079dc79de2 |
| et-xmlfile | 2.0.0 | 7a91720bc756843502c3b7504c77b8fe44217c85c537d85037f0f536151b2caa |
All selected Windows amd64 / universal wheels verified against official PyPI metadata and downloaded bytes. Earlier draft superseded, including rpds-py candidate confirmed. New lock files requirements-ci-governance-win-py312.lock.txt and requirements-ci-render-win-py312.lock.txt use identical observed versions; Windows CI execution pending. Hashes do not authenticate author identity or prove vulnerability absence. No runtime lock or new package.
