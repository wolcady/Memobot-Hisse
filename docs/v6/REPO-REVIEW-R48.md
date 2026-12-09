# V6-R48 CycloneDX Node npm — v7.0.1
10.12.2026 | CANDIDATE, native npm baseline preferred
1. Purpose: generate CycloneDX SBOM for npm dependencies, not vulnerability scanner itself.
2. Comparison: npm 10.9.9 already in existing CI, native npm sbom supports CycloneDX/SPDX and package-lock-only. Compare installed and lock inventories before adding a package. Alternative Syft v1.57.2 multi-ecosystem SBOM candidate, larger new binary (Windows zip ~30.3MB), no benchmark or approval; not preferred now. R48 specialized output may be useful if native coverage inadequate.
3. Pin/license: v7.0.1 released 13.11.2026, Apache-2.0, Node >=20.18, npm >=9; 5 declared direct dependencies. Package hash and transitive lock/security UNKNOWN. Historical high CVE-2026-55849 affects >=2.1.0 <5.0.0, fixed 5.0.0, not this known range; no full security clearance.
4. Technical acceptance: lock/installed component name/version/purl/integrity/dependency graph, dev/optional/platform scope, schema validation, no omitted or duplicate expected components; malformed or missing data fails closed. No benchmark/test yet.
5. CPU/IO, GPU NO; actual memory/time/disk UNKNOWN; compatible with existing Node22/npm10 by declared engines, CI verification pending.
6. Free standard CI only, no new package installation or runtime effects.
7. SEC-003 and OPS-005 evidence; no BIST/US/OPT, DB, trading/model impacts.
8. Risks: extra dependency supply chain, install scripts, incorrect SBOM scope, license omissions, private package disclosure; no untrusted workspace or runtime scan, no public artifact by default. Prefer native baseline; new external tool only after explicit approval and security/hash gate. Weighted total UNKNOWN.
Sources: https://github.com/CycloneDX/cyclonedx-node-npm/releases/tag/v7.0.1 ; https://github.com/CycloneDX/cyclonedx-node-npm/blob/v7.0.1/package.json ; https://github.com/advisories/GHSA-v75r-vx73-82pj ; https://docs.npmjs.com/cli/commands/npm-sbom/ ; https://github.com/anchore/syft/releases/tag/v1.57.2

Native baseline CI 48409733636/job 148681725951 SUCCESS: 191/191 unique lock identities, installed 141, optional/platform absent 50, zero missing required/extra identities; 3 synthetic checks. No external package. Full dependency graph/schema/license comparison remains pending; candidate decision not final.

Native npm graph reference integrity and license field coverage under review; no new tool installed. No full schema/semantic graph parity or license clearance asserted.

## SEC-003 decision
CI 48417543891/job 148709635885 exact HEAD fb2feecd6b5725d1d85939fecdc33d01e675830e SUCCESS; governance, npm test (329 total, 323 pass, 6 PostgreSQL skip, 0 fail), build PASS. Local Python inventory 9/9, license claims 9/9, R56 six all have license file metadata/presence; 7 MIT, 1 MIT-CMU, 1 PSF-2.0 total; et-xmlfile/openpyxl no separately detected license files, metadata MIT. Python inventory SHA256 c8510378c2ad6b389c0dc1d69a550601a6e3ef2fa53619d2aba0fb0f18992b38. npm lock 191 components, 192 graph nodes, 269 edges, 0 missing graph nodes/licenses; installed 141 components, 142 nodes, 218 edges, 0 missing graph nodes/licenses. Five synthetic checks PASS, INVENTORY_CHECK_PASS. Metadata and graph reference coverage, not full CycloneDX schema/semantic edge parity or legal clearance.
REJECTED for additional integration in this task: native npm met identity, graph reference and license metadata coverage. No demonstrated incremental value sufficient to add a new dependency. Full schema/semantic parity and license clearance not proved; reevaluate if OPS-005 requires them. No external package was installed.
