# V6-UXF-002 — V0.31 design tokens and component contracts
14.12.2026 | Master Plan V1.1 p.27 | entry 969aeafd503f7493d186d69509b5892163fc7129, CI 49295954715 / job 151675286474 SUCCESS; UXF-001 DONE. Main unchanged. No UIX implementation.
## Source identity
Approved immutable design/v6/v0.31/prototype.html. 808 distinct stc fallback keys + four 808-key overrides, 5 palettes, 4040 values. Original Graphite; Midnight, Slate, Ocean, Daylight. UXF-002-TOKENS.json is extracted reference, not CSS runtime or redesign. Literal chart/status colors, gradients, opacity, cascading overrides, e.g. light .card white and dark chart islands, remain in HTML; aliases are a proposed reusable semantic mapping, not pixel-equivalence claims.
## Layout and components
Source: Inter/system body 13px/1.5; monospace metric 23px/600; heading 19px/500; section label 10px/650; source label 9–12px. Rail 64/248, preview 390/820/1440, container 730 mobile, 8 other breakpoint values in JSON, 10px card gap and 13×14px padding, 9px card radius, modal 10px, transitions .18s, reduced motion. All exact source values, not new universal minimums. Maintain original responsive behavior, avoid hidden essential information. Tables use scroll or labeled mobile cards; chart units/timezone, missing values, tooltips and accessible alternative. Components: card, table, badge, progress, chart, drawer, modal, navigation, market_switch, market_summary, position, empty, toast. JSON documents shared variants and state semantics.
## Accessibility and states
Design acceptance target: WCAG AA text 4.5:1 (large text 3:1), necessary non-text controls/focus 3:1; keyboard navigation and focus visibility, accessible names, modal/drawer focus management, reduced motion, screen reader announcement, no color-only signal. At 320 CSS px content reflow (intentional data tables/charts may scroll); test 390/820/1440, zoom and theme persistence; minimum target 24 CSS px with WCAG exceptions, prefer 44 touch. These are proposed implementation acceptance constraints, not claims about prototype compliance. UIX retains source design and requires explicit review of visual corrections. State semantics: LOADING is transient, EMPTY means verified no items, UNKNOWN missing/rights/telemetry, STALE timestamp/age and reason, ERROR recoverable message, DISABLED reason, DEMO conspicuous; no stale values treated as live. BIST advice only, US PAPER distinct, OPT PAPER disabled, remote read-only target, server authority unchanged. No fabricated progress or values.
## Contrast samples (not computed DOM)
45 static opaque foreground/background samples using source palettes (including fixed literal colors), 6 REVIEW. Ratios are candidate semantic pairings, not measured rendered pairs; CSS cascade/gradient/opacity and actual backgrounds must be tested in UXF-006/UIX-007. No source palette modifications. Review:
| Theme | Pair | Ratio | Minimum |
|---|---|---:|---:|
| Slate | muted_on_panel | 4.03 | 4.5 |
| Slate | quant_bad_on_panel | 3.95 | 4.5 |
| Daylight | focus_on_canvas | 2.13 | 3 |
| Daylight | quant_good_on_panel | 1.77 | 4.5 |
| Daylight | quant_warn_on_panel | 1.75 | 4.5 |
| Daylight | quant_bad_on_panel | 2.23 | 4.5 |
XPH-0031 tracks actual contrast and accessible state acceptance; no visual correction without explicit review. All 5 themes and 13 component contracts to be tested in UXF-006/UIX-007; real browser and host UNKNOWN. Existing XPH-0030 preserved.
## Test and resource
Offline Python source parity, palette coverage, semantic aliases, source component markers and numerical contrast sample reproducibility; negative fixtures reject token mutation, missing theme, missing component and falsified contrast. Existing governance CI, no new workflow/dependency. CPU-only, GPU NO, CI_ONLY, host UNKNOWN; no runtime/shared-host impact, no cost, DPAPI unchanged. 19/146, UXF 1/6 until CI acceptance. BDA-001 BLOCKED_LICENSE, BDA-002 PLANNED. R43/R44/R45 still CANDIDATE.

## CI correction — 14.12.2026
CI 49297389855 failed governance because XPH-0031 targeted its own phase. Corrected cross-phase target to UIX-007 (HIGH OPEN, blocking); UXF-006 mandatory prototype contrast and accessibility acceptance remains in TASK_REGISTER evidence. No deferral, no weakened validator, no change to token source or actual browser status. Retry CI pending.

## Verified scoped acceptance — 14.12.2026
Exact development SHA 7c67a1ff26dbcbf152f502530146b725a8bfbe62, [CI 49297881089](https://github.com/wolcady/Memobot-Hisse/actions/runs/49297881089) / job 151682020200 SUCCESS. Static parity 5 themes / 4040 values / 13 components / 45 contrast samples / 4 negatives PASS. 329 npm tests / 323 passed / 6 PostgreSQL skipped / 0 failed; DPAPI isolated 3/3; build PASS. UXF-002 scoped DONE, UXF 2/6, 20/146, 3/24. Six sample REVIEW unchanged; UXF-006 mandatory actual browser acceptance, XPH-0031 HIGH OPEN UIX-007. No WCAG compliance or runtime claim. Acceptance record CI separate mandatory gate before UXF-003.
