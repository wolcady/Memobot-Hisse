# V6-PRB-003 — Probability-weighted net expected value

## Scope and calculation

For each explicit scenario, the evaluator computes the mean gross result and subtracts itemized costs. Candidate net EV is

`EV_net = sum_s(probability_s × mean(gross_s − commission_s − exchangeFee_s − tax_s − spread_s − slippage_s − funding_s))`.

Scenario probabilities must be positive, sum to one, and be known by the candidate decision time. Costs and mature historical outcome observations must also be point-in-time available by that decision. Amounts use integer currency minor units; BIST is TRY, US equities and options are USD. Cost terms are nonnegative and applied exactly once.

BIST/US use explicit equity gross-PnL observations and separate cost components. OPT requires a named option contract and its own entry/exit premium observations; gross PnL uses long/short direction, premium difference, contract multiplier and contract count. Underlying-price returns are rejected on the OPT path. Premium marks and explicit costs are not fills; there is no exercise/assignment model or broker-specific fee claim.

## Confidence interval and abstention

A deterministic stratified percentile bootstrap resamples independent mature outcomes inside each scenario while holding the supplied scenario probabilities fixed. The 95% interval therefore describes outcome sampling uncertainty conditional on those weights. It does not include uncertainty in the scenario probabilities. Seed and replicate count are explicit; default 1,000 replicates. Bootstrap workload, scenario count and observation count are bounded.

Fewer than 30 independent mature outcomes in any scenario returns `ABSTAIN_INSUFFICIENT_OUTCOMES`, with no EV or interval. This is a conservative technical gate for this bounded evaluator, not a claim of sufficient statistical power. Independent outcome IDs must be unique. The caller remains responsible for real independence, event-level clustering, overlap and source provenance.

## Evidence and limits

Eleven focused deterministic synthetic tests cover net cost arithmetic, probability weighting, stock and option-contract math, long/short options, currency and engine separation, PIT maturity, scenario/contract identity, abstention, repeatable confidence intervals and resource bounds. Synthetic acceptance establishes implementation behavior only. It does not establish actual market distributions, calibrated probabilities, fill likelihood, realized costs, confidence-interval coverage, profitable EV, or locked-OOS performance.

VAL-003 cost arithmetic and VAL-005 metrics/bootstrap conventions inform this contract; OQT-003 contract-level option arithmetic is reused in spirit. No package or provider is added. There is no connection to the production decision, learner, portfolio or order path. CPU-only; GPU NO for bounded scalar arithmetic; target-PC resource measurement UNKNOWN. Main/V5 untouched; Paper Only, 0 TL.


## Technical acceptance

Implementation `a1612bc4fd4ec56c303aab5d8221ff04741d3a54`; CI #573 / https://github.com/wolcady/Memobot-Hisse/actions/runs/51257202908; job 158330406703. Governance, full npm test and build passed; 11 focused synthetic tests passed. Acceptance is limited to deterministic contract behavior. Real market distributions, calibrated scenario probabilities, fills, realized costs and economic performance remain UNKNOWN.
