# Security remediation — 2026-12-23 (V6-ADR-0052 / V6-CHG-0026)

Owner granted full authority to resolve all security findings without lowering quality or violating the Master Plan. Main/V5 stay protected (Master Plan: Main changes only through REL-003 with explicit approval), so all fixes are on `v6-foundation`. Entry HEAD `f9a7e8a512132d26dd5a833110c7c8670cfa19eb` (RSK closure CI `51362762378` SUCCESS).

## Inventory

| Source | Result |
|---|---|
| Dependabot (default branch) | 7 open: domutils 3.2.2 ×6 (2 HIGH, 4 MEDIUM), Pillow 13.0.0 ×1 |
| npm audit (v6 lock) | 4 HIGH, all the same domutils chain; its proposed "fix" (mailparser 0.6.2 downgrade) rejected |
| PyPI vulnerability data for all pinned Python packages | only Pillow 13.0.0 (also in `requirements-ci-render-win-py312.lock.txt`, not flagged by Dependabot) |
| Supply-chain review | `tradingagents==0.7.1` does not exist on PyPI under any name variant |
| Code scanning / secret scanning API | not accessible from this session (HTTP 403); status UNKNOWN; SEC-001 secret audit remains the last evidence |

## 1. domutils chain (V6-XPH-0039, HIGH)

Chain: mailparser 3.15.0 → html-to-text 10.0.1 → htmlparser2 10.1.0 → domutils 3.2.2. No upstream release moves the chain (mailparser 3.15.9 still pins html-to-text 10.0.1 and htmlparser2 10.1.0; its changes since 3.15.0 contain no security fix).

Three variants were built in isolation: baseline, domutils-only override (A) and a consistent DOM generation (B). A left domhandler 5 and 6 side by side and was rejected. B was adopted:

```
overrides: html-to-text → {htmlparser2 12.0.0, dom-serializer 3.2.0}; domhandler 6.0.1; domutils 4.1.0; domelementtype 3.0.0; dom-serializer 3.2.0
```

Evidence: npm audit 0; `npm ls --all` clean; still 191 packages (7 version changes, licenses unchanged MIT/BSD-2-Clause); Node engine ≥20.19 satisfied by the project's ≥22.18. A 33-case corpus (Turkish text, entities, tables, lists, links, malformed HTML, multipart e-mail) produced byte-identical output on all three trees. Direct advisory checks: `textContent`, `findOne`, `existsOne`, `getElementById` at 20,000–50,000 nesting levels overflow the stack on 3.2.2 and pass on 4.1.0; `compareDocumentPosition` 507 ms → 26 ms and `removeSubsets` 50 ms → 1 ms on 6,000-level chains. mailparser 3.15.0 already rejects HTML above 1,000 nesting levels before html-to-text and keeps the message.

`server/bulletins/mail-html-hardening.test.ts` (5 tests) locks this in: patched version and single domhandler generation, deep-nesting survival, chain timing, golden html-to-text output and hostile e-mail handling. On the old tree it fails 2 of 5.

SEC-004 license inventory and SEC-003 OSV allowlist (200 identities) were regenerated from the lock.

## 2. tradingagents dependency confusion (V6-XPH-0042, HIGH)

`pip install -r requirements-us-research.txt` would either fail or install whatever someone later publishes as `tradingagents` on PyPI. The runtime imports were matched against upstream tag `v0.7.1` → commit `c4544913a14ed3df5f1ed7b9e8483270ce20682a` (version 0.7.1, Apache-2.0, `fundamentals_analyst` and `turn.WRAP_UP` present). The manifest now pins that commit archive.

Watchdog previously rejected every URL requirement. `scripts/v6-python-requirements.py` replaces the inline check: PyPI requirements need an installed version inside the specifier; URL requirements are allowed only as GitHub commit archives and only satisfied when PEP 610 `direct_url.json` records the identical URL. End-to-end in a real venv: correct commit accepted; another archive, the name-only pin and a wrong version rejected; works without `packaging` (pip vendored fallback). Existing environments are never upgraded in place; a mismatch makes watchdog build a new venv from the pinned manifest. Observed archive sha256 `d1fc7f149b0df3bd4f79f91ffd42569fda7555255bbc10eadfe0e508af625745` (not pinned in the URL because GitHub archive bytes are not guaranteed stable; the commit SHA pins content).

## 3. Pillow 13.0.0 (V6-XPH-0040, MEDIUM; V6-RISK-0012 unchanged)

GHSA-rr9w-vmjp-9cg9 / CVE-2026-137940 has no patched release (13.0.0 is the latest). The affected surface is ImageMath expression evaluation. It is not used by repository code, borsapy 0.11.0 or openpyxl 3.1.5; the renderer only draws generated images with a system font. Residual risk accepted by the owner with two guards: the governance CI now runs the verifier self-test, which fails on any ImageMath/`lambda_eval`/`unsafe_eval` use and lints runtime manifests; the OSV audit accepts only `pillow 13.0.0` with exactly those advisory IDs and still fails on anything else. The Dependabot alert is intentionally not dismissed. Adopt a patched Pillow as soon as one exists.

## Not changed and remaining

Main still carries domutils 3.2.2, the name-only tradingagents pin and Pillow 13.0.0; its Dependabot alerts remain until REL-003. Final verification: OPS-005 on the target host, REL-002 e-mail regression, REL-003 Main merge. All three XPH records are VALIDATING / PENDING_VERIFICATION, not closed. No runtime activation, order, model, paid resource or Main/V5 change. Paper Only, 0 TL.

## CI evidence

Remediation commit `f1f04ed8ec9aeba81f725a40c77d21946119244d`, Windows CI [51367390295](https://github.com/wolcady/Memobot-Hisse/actions/runs/51367390295) / job `158703050237` SUCCESS: governance (verifier 13 checks), SEC-003 npm SBOM identity coverage 191/191, real OSV query 200/200 with status `ACCEPTED_RESIDUAL_ONLY` (no open finding; only pillow 13.0.0 GHSA-rr9w-vmjp-9cg9 accepted), SBOM/license evidence with no missing license metadata, npm test 878 total / 872 pass / 6 skip / 0 fail, build.
