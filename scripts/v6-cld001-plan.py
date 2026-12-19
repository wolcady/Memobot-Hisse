"""Offline research workflow reference; never accesses data or runs a model."""
import argparse
import json

ENGINES = ("BIST", "US", "OPT")
MODES = ("DAILY_INCREMENTAL", "WEEKLY_OPTUNA_WF", "MONTHLY_OR_THRESHOLD_ML")
MAX_UNITS = 32
MAX_WORKERS = 1
TIMEOUT_MINUTES = 60
MAX_CURSOR = 1_000_000


def plan(engine, mode, cursor, available, *, ci_idle, research_idle,
         cadence_due, new_units_threshold_met=False):
    """Plan a bounded half-open fixture range. All authorization stays false."""
    result = dict(engine=engine, mode=mode, status="BLOCKED",
                  start=None, stop=None, next_cursor=None, complete=False,
                  execution_allowed=False, data_transfer_allowed=False,
                  model_activation_allowed=False, paid_fallback=False,
                  max_workers=MAX_WORKERS, timeout_minutes=TIMEOUT_MINUTES)
    if engine not in ENGINES or mode not in MODES:
        raise ValueError("unknown engine or mode")
    if (type(cursor) is not int or type(available) is not int
            or not 0 <= cursor <= available <= MAX_CURSOR):
        raise ValueError("invalid fixture cursor")
    if ci_idle is not True or research_idle is not True:
        return dict(result, reason="CI_PRIORITY_OR_QUEUE_UNKNOWN")
    if not (cadence_due is True or
            (mode == MODES[2] and new_units_threshold_met is True)):
        return dict(result, reason="NOT_DUE")
    if cursor == available:
        return dict(result, status="NO_NEW_FIXTURE_UNITS", start=cursor,
                    stop=cursor, reason="EMPTY_DELTA")
    stop = min(cursor + MAX_UNITS, available)
    return dict(result, status="SYNTHETIC_PLAN_ONLY", start=cursor,
                stop=stop, reason="NO_EXECUTION_AUTHORIZATION")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--engine", choices=ENGINES, required=True)
    parser.add_argument("--mode", choices=MODES, required=True)
    args = parser.parse_args()
    # No input files, network access, environment secrets, artifacts or model runs.
    print(json.dumps(plan(args.engine, args.mode, 0, 65, ci_idle=True,
                          research_idle=True, cadence_due=True), sort_keys=True))


if __name__ == "__main__":
    main()
