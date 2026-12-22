## OPR-004 isolated synthetic measurement

This implementation is a preregistered measurement harness, not a production module. Its exact frozen dataset, model definitions, alignment, scoring and acceptance gates are in [OPR-004-START.md](OPR-004-START.md). The script resolves and installs the pinned `arch==9.0.0` candidate plus the complete binary wheel closure only in a temporary Windows CPython 3.12 environment, checks every resolved wheel hash and OSV result, then measures synthetic-only P-measure forecasts.

**No measurement result is recorded here yet.** The [opr004-isolated] CI run is the measurement; add exact run/job and output metrics after it completes. CI success alone is not acceptance.