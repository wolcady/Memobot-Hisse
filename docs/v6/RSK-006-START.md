# V6-RSK-006 START — Kill switch ve mutabakat

2026-12-23 | Master Plan V1.1 p.35 | Branch `v6-foundation`.

## Verified entry and scope

- Entry HEAD `8fba2eaf2318599d7ba315e42e7bd39496738fe7` (local = remote, clean). Protected Main `d787b3c9808a5fc55255213a3ca35bc1cecc2cf7` unchanged.
- RSK-005 acceptance-record CI `51358959957` SUCCESS; no active CI. RSK 5/6.
- Scope (verbatim): "Risk veri eksikliği, kill switch, günlük kayıp latch, drift ve account reconciliation; broker bilgisi bilinmiyorsa yeni risk yok."
- Existing V5 references: option daily-loss lock (`server/us/options-ledger.ts`), equity PAPER day-loss check without latch (`server/us/paper-risk.ts`), single-order PAPER reconciliation (`server/us/paper-orders.ts`). No unified kill switch exists. These stay authoritative and unchanged.
- Incoming V6-XPH-0003 stays OPEN: this task adds the shared US pool guard contract but no consumer preflight/EXE regression.

## Security review at entry (owner request)

Seven open Dependabot alerts on the default branch, also present on `v6-foundation`: six `domutils` 3.2.2 (2 HIGH, 4 MEDIUM; mailparser → html-to-text → htmlparser2 chain; no upstream release of the chain yet) and Pillow 13.0.0 in `requirements-borsapy.txt` (no patched release). A scratch-only `domutils` 4.1.0 override passed the full suite but mixes domhandler 5/6; not applied because a dependency/security change needs owner approval and belongs to OPS-005. Recorded as V6-XPH-0039 (HIGH) and V6-XPH-0040 (MEDIUM) → V6-OPS-005. Riskfolio-only exception (V6-RISK-0012) does not cover the borsapy file.

## Frozen contract

`shared/risk-guard.ts` `evaluateRiskGuard` returns per-engine `ALLOW` / `NO_NEW_RISK` / `HALT` plus records the caller persists (daily latch, mismatch start, kill-switch state). Unknown/stale broker, equity or mark data → no new risk. Shared US pool aggregates equity and options. Daily loss latch persists for the caller's trading day. Kill threshold and persistent reconciliation mismatch auto-trip engine kill switches; manual global switch halts all. Resets only by a named operator with reason, fresh request and clear conditions; never automatic. Exposure drift vs approved targets stops new risk. BIST recommendation-only; broker reconciliation NOT_APPLICABLE.

## Repo-candidate scope review

R16, R26–R29, R31 reviewed; none applies to deterministic guard/reconciliation logic. Native TypeScript retained.

## Limits and controls

Synthetic only; no broker, account, database or order call; not wired to runtime (V6-XPH-0041 → ORC-003/EXE). No dependency, UI, order, model, Main/V5 or cost change. CPU-only; GPU NO; target-PC resources UNKNOWN. One task, one implementation CI; Notion task/phase/dashboard synchronized.
