# V6-R47 OSV-Scanner — v2.7.1
10.12.2026 | CANDIDATE / security HOLD, not installed
1. Purpose: known vulnerabilities in npm/PyPI and other lockfiles/SBOM via OSV; no financial computation.
2. Comparison: native npm audit covers npm; OSV expands cross-ecosystem advisory coverage. Manual inventory and official advisory lookup retained. Alternative direct OSV API package/version lookup with controlled stdlib client, no scanner binary; research only, approval for new integration as applicable.
3. Pin/license: v2.7.1 released 09.11.2026, Apache-2.0. Official API expected Windows amd64 exe SHA-256 7121dcf420aefbbf89a7f0050c4d3094e079ff93afd334dfc96f16b02ec85800 (59,462,656 bytes); SHA256SUMS expected f7d6b86d974ad856e2e944e3556d58033d76b7bb7126c76731129f1f1a12fd89. Metadata only, actual hash/provenance not verified.
4. Security/maintenance: source go.mod Go 1.27.3, release notes update Go to 1.27.3; Go 1.27.4 released 10.11.2026 with security fixes including net/http, later release exists. Actual compiled binary version, advisory applicability/reachability and full transitive audit UNKNOWN. Source versions compress 1.20.2, x/crypto 0.58.0, x/net 0.62.0, x/sys 0.49.0, x/text 0.43.0 not complete clearance. HOLD, no run before safe pin, digest/provenance and security verification. No claims zero CVEs.
5. Technical acceptance: synthetic vulnerable/clean/unknown manifests, expected advisory IDs, timeout/network failure, exit codes, no implicit resolution/install, redacted output; no execution yet.
6. Resource: CPU/IO, GPU NO, binary size only, peak RAM/CPU/disk/time UNKNOWN; free standard CI only after approval, no target host installation.
7. Scope SEC-003/OPS-005, no trade/model/DB changes.
8. Risks: scanner supply chain, untrusted manifests/config, package metadata disclosure, network unavailability, stale DB. Only approved public package metadata egress, no private source/logs/secrets or uploads; fail closed. No third-party integration before explicit approval; reviewed revert. Weighted score UNKNOWN.
Sources: https://github.com/google/osv-scanner/releases/tag/v2.7.1 ; https://github.com/google/osv-scanner/blob/v2.7.1/go.mod ; https://go.dev/doc/devel/release ; https://google.github.io/osv-scanner/

10.12.2026: ADR-0008 explicit user approval of direct public OSV API alternative only (see docs/v6/REPO-REVIEW-OSV-API.md). R47 binary remains HOLD, not installed or approved; no candidate ID change. API CI pending.

REJECTED for this task at v2.7.1 only: binary gate remains unresolved, approved direct API returned 200/200 and zero known advisories CI 48416419808. Future safe pin may be reconsidered. No executable installed.
