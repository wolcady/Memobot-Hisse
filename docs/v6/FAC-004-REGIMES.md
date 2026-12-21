# V6-FAC-004 — causal regime reference v1

21.12.2026 — fixed-parameter, dependency-free, synthetic/offline reference. State parameters are supplied explicitly; there is no fitting, selecting, training, or activation. Components use separate engine, market, symbol, feed, currency, interval and price-basis identity. Only eligible completed bars known by the requested as-of snapshot enter.

## Methods

- GMM: one-snapshot mixture posterior from frozen bivariate Gaussian component parameters over close-to-close log return and trailing realized volatility. Component IDs are labels in the supplied fixture, not learned economic meanings.
- HMM and Markov switching: forward-only filtered state probabilities. At each observed bar, transition probabilities predict the current state and the current emission updates the posterior. No Viterbi path, backward recursion, Kim smoothing, or future-based relabeling is used. Probabilities below the configured confidence floor become UNKNOWN.
- Trend regime: Wilder smoothed +DM/-DM and true range, +DI/-DI, DX, and ADX; ADX threshold sets trend-strength versus range, and DI ordering supplies direction. ADX itself measures strength, not direction.
- Volatility regime: 22-bar realized volatility from squared log returns and trailing-only 1/3 and 2/3 empirical cutoffs over at most 252 available volatility observations. Fewer than 30 eligible observations yields UNKNOWN. Cutoffs are per symbol/feed/market snapshot; this is a descriptive rule, not a fitted hidden state.

Missing/late bars interrupt the contiguous suffix; the code never interpolates across gaps. Model identity and source hash are returned with the current snapshot. Past state probabilities are not rewritten when later data arrives.

## Evidence and limits

Tests cover normalized causal probabilities, future-data invariance, confidence-to-UNKNOWN behavior, ADX direction, trailing volatility classification, short/gapped histories, invalid covariance/transition matrices and market/feed isolation. No real source, trained parameters, state-label stability, statistical significance, regime-dependent returns, predictive/economic benefit, survivorship, actual data rights, target-host throughput or operation readiness is proven. State models are formula fixtures, not trained models. HMM/GMM parameter estimation and rolling OOS validation remain for FAC-006/LRN-004. XPH-0008 stays active; real-data/model verification is mandatory. No dependencies, model activation, orders, Main/V5 change, or cost; Paper Only, 0 TL.

## Method references

- statsmodels Markov-switching docs describe Hamilton filtering and filtered versus smoothed state probabilities: https://www.statsmodels.org/stable/examples/notebooks/generated/markov_autoregression.html
- scikit-learn GaussianMixture docs describe component probability evaluation: https://scikit-learn.org/stable/modules/generated/sklearn.mixture.GaussianMixture.html
- hmmlearn documents HMM emissions and state inference: https://hmmlearn.readthedocs.io/en/stable/tutorial.html
- MetaTrader 5 help describes Wilder ADX as a trend-strength indicator: https://www.metatrader5.com/en/terminal/help/indicators/trend_indicators/admiw
