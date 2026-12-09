# SEC-003 — OSV API alternative review
10.12.2026 | ADR-0008 approved, implementation CI_PENDING
1. Purpose: known advisory lookup for exact public npm/PyPI identities; not secret scan or software execution.
2. Baseline npm audit reported zero within installed scope, PyPI metadata zero in nine checked releases, both limited. R47 binary HOLD because Go toolchain security uncertainty. Direct API reduces additional executable attack surface. No new package or repo candidate ID.
3. API version v1 querybatch, fixed endpoint https://api.osv.dev/v1/querybatch; service is public, zero paid integration, no API key. API is not a pinned executable; response/data provenance and database coverage limited. Official documentation https://google.github.io/osv.dev/api/ and https://google.github.io/osv.dev/post-v1-querybatch/ . Terms/long-term quota still SEC-004/005.
4. Security: fixed public allowlist verified against lock files, fixed host TLS, no redirects/proxy, bounds, no credentials or source upload. Unknown/malformed/paginated response fails closed; findings fail current opt-in step and require triage. Public advisory IDs only, no raw response. No claim zero vulnerabilities.
5. Technical: exactly 200 package/version queries, 50 per batch, all-or-no-clearance. Nine synthetic tests including known synthetic match, missing response, unapproved package, duplicate, pagination, injection. No financial model. Actual result pending.
6. CPU/I/O, GPU NO; existing Windows/Python3.12 CI only, 5 min step cap, measured runtime/RAM pending, no host activation.
7. SEC-003/XPH-0002, future OPS-005; no BIST/US/OPT trading/model/DB impact. Runtime Python closure and Actions/toolchain advisories are separate incomplete scope.
8. Risks: API outage, rate limit, evolving response, advisory gaps, private package disclosure; fail-closed and fixed allowlist; no retries or paid fallback, no automatic update. Reviewed revert only. No weighted score until measured evidence.
Approval: 10.12.2026 — kullanıcı: 'öneri kabul devam edelim' (OSV-Scanner yerine doğrudan ücretsiz OSV API; yalnız public paket isim/sürümleri, mevcut CI, özel veri/kaynak kodu yok, yeni paket yok).

CI 48416419808/job 148705621661 exact HEAD c9392402ab317e43cdac4006b42e70ce1a8aa8c4 SUCCESS; approved OSV API 200/200, 0 affected identities, 9 synthetic checks, NO_KNOWN_ADVISORIES; 329 tests/323 pass/6 skip/0 fail, governance and build PASS. Scope only pinned npm and CI Python, not runtime Python or action internals.
Approved opt-in CI implementation passed; no automatic updates. Future allowlist changes require review; current approval does not expand runtime scope.
