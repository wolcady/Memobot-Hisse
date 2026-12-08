# V5-008: option Greeks
- Alpaca chain model values: Delta, Gamma, Theta, Vega, Rho. Missing is null, never synthesized. All five must be finite for new virtual recommendations. Long-option Delta direction, range, Gamma/Vega non-negativity and model Rho sign are checked; positive Theta is not assumed impossible.
- Snapshot receipt and quote timestamp are checked against the existing feed freshness limits. Alpaca does not provide a separate Greeks calculation timestamp in the chain response; no claim of independently verified Greeks age.
- Delta/Gamma local Taylor scenario: dP ≈ delta*dS + 0.5*gamma*dS², ±1% of closed underlying spot. No contract multiplier; not a forecast or repricing model. Time, IV and rates held constant. Raw Theta, Vega, Rho displayed; no dollar scenario from them until vendor scaling is validated.
- Initial high-Gamma flag when gamma*1% spot > 0.2; bounded ranking penalty max 0.15. This is not optimized; final multidimensional score is a later stage. Historical cohorts segregated by Greeks version.
- No real orders; existing positions remain readable and follow unchanged. Greeks monitoring after entry is a later stage.
- CI mocks provider response; live access/latency and source value quality remain unverified.
- Sources: https://docs.alpaca.markets/us/reference/optionchain ; https://docs.alpaca.markets/us/docs/market-data-faq
