# Betterleaks v1.10.1 — SEC-001 evaluation and conditional test approval
09.12.2026 | V6-ADR-0004 | BLOCKED before execution
Alternative to V6-R46; preserve original 56 repo IDs and count. No new runtime dependency or workflow. The user approved only an isolated synthetic SEC-001 test conditional on security and hash verification; repository visibility unchanged.

## Review (eight criteria)
1. Purpose: secret detection in Git history/files, complement manual coverage.
2. Existing comparison: manual read-only checks are limited; Gitleaks v8.30.1 rejected for this test due CVE-2026-124039 / GHSA-w4h6-9gpx-7gm5 (report file permissions). Future patched versions may be reconsidered. TruffleHog alternative not selected; credential verification/network features unnecessary for this test.
3. MIT license; upstream stable tag v1.10.1 published 2026-11-12. Release notes state Brotli fix CVE-2026-111497. GHSA-93cv-92xc-php5 published 2026-11-18 concerns repository-local textconv execution; external documentation indicates fix in 1.10.0, but authoritative affected-version details and full dependency clearance UNKNOWN. No claims of zero vulnerabilities.
4. Rule-based scanner, not financial math. Require clean and positive synthetic fixtures, historical deletion detection, failure/exit-code, redaction and incomplete coverage tests. No results yet.
5. CPU-only; no GPU required. Linux x64 compressed 10,305,498 bytes, Windows x64 10,558,604 bytes. CPU/RSS/time/disk peak UNKNOWN, no target-host acceptance.
6. Windows/Linux isolated disposable environment, no bot credentials, no validation against providers, no external egress during scanning. No paid resource or runtime install.
7. SEC-001 audit, later OPS-005 retest; BIST/US/OPT, DB, DPAPI, trading and model behavior unaffected.
8. Risks: supply chain, false negatives, untrusted Git configuration, raw report leakage. Fail closed, no artifact/log upload, no report values in registry, no auto config, no credential validation. Rollback is ordinary reviewed revert. No integration if security gate fails.
Weighted score UNKNOWN, no fabricated benchmark.

## Provenance and execution gate
Release API publishes the following expected SHA-256 values (metadata only, not measured bytes):
- Linux x64 tar.gz: c174b42d7aa60caf58c0c3e555c0e4bed01fe6b0d99a412bce777b5af4ce913e
- Windows x64 zip: 53d4b37635a999992fb8e1d79f8215279315cbb3b4139314289b69407e79143d
- checksums.txt: 8feef090f9f95bb4a44d8f25a720da99b728605872c8dd1fcd4ea15d1b92f3ce
- checksums.txt.sigstore.json: dc5bf31159ef6ed9d502a6ca3518be25afe0934659eccc528b9dbaf2660330bc
Official release asset download unavailable in isolated execution environment (DNS failure; retrieval bridge also unavailable). Actual archive digest, signature/provenance verification, binary build/dependency inventory, direct/transitive vulnerability clearance and isolated test all UNKNOWN/NOT_RUN. No executable was installed or run. No substitution with unpinned package or external scanner.

## Read-only audit scope and next step
Initial current-tree metadata, branch/tag/release/artifact inventory and limited manual config/issue pattern checks are not complete secret coverage. All-history, LFS, prior CI logs and issue-comment coverage remain UNKNOWN. No raw findings or personal content recorded. Before resuming, independently verify HEAD/Main/CI and approved artifact download in an isolated environment; verify archive hash and applicable advisories, then run synthetic tests with no credentials/network, output only sanitized aggregate counts. Full actual repository scan requires controlled scope and separate remediation/visibility approval as applicable. Keep previous accepted task checkpoint, 14 cross-phase records, DPAPI isolation and other open items unchanged. No subsequent SEC task starts until SEC-001 acceptance.

## Sources
- https://github.com/betterleaks/betterleaks/releases/tag/v1.10.1
- https://api.github.com/repos/betterleaks/betterleaks/releases/tags/v1.10.1
- https://github.com/betterleaks/betterleaks/security/advisories/GHSA-93cv-92xc-php5
- https://github.com/advisories/GHSA-w4h6-9gpx-7gm5
- https://devxgroup.io/free-resources/betterleaks-setup-guide
- https://go.dev/security/vuln/database

## 09.12.2026 — security gate FAIL, pin rejected
Upstream open issue #540 (30.11.2026) reports three high findings for the v1.10.1 image binary, based on Trivy. The upstream v1.10.1 go.mod independently confirms klauspost/compress v1.18.6, golang.org/x/crypto v0.53.0, and golang.org/x/text v0.39.0; affected module ranges and fixed versions are documented by the cited advisories. Binary-specific reachability and local bytes remain UNKNOWN. Under the conditional approval/security gate, do not run v1.10.1. Upstream latest release API still returns v1.10.1. A different release or custom patched build needs independent assessment and user approval. Official artifact download still fails DNS in this environment. Prior approval is retained as conditional historical evidence, not blanket approval. No scanner execution or integration. Continue only permitted manual audit using existing Git and Python standard library; no new third-party package.
- https://github.com/betterleaks/betterleaks/issues/540
- https://github.com/betterleaks/betterleaks/blob/v1.10.1/go.mod
- https://github.com/advisories/GHSA-259r-337f-4rfw
- https://pkg.go.dev/vuln/GO-2026-6303
- https://pkg.go.dev/vuln/GO-2026-6629
- docs/v6/SEC-001-AUDIT.md
