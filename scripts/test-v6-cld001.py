"""Focused tests for the three inert workflow definitions and fixture planner."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("planner", ROOT / "scripts/v6-cld001-plan.py")
planner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(planner)


def expected_workflow(engine):
    return """name: V6 RESEARCH {engine} (disabled)
on:
  workflow_dispatch:
    inputs:
      mode:
        description: Research cadence class (fixture planning only)
        required: true
        type: choice
        options:
          - DAILY_INCREMENTAL
          - WEEKLY_OPTUNA_WF
          - MONTHLY_OR_THRESHOLD_ML
permissions:
  contents: read
concurrency:
  group: v6-research-heavy
  cancel-in-progress: false
jobs:
  research:
    # Hard disabled until CLD-002..007 gates and explicit activation approval.
    if: ${{ false }}
    runs-on: ubuntu-latest
    timeout-minutes: 60
    env:
      OMP_NUM_THREADS: '1'
      OPENBLAS_NUM_THREADS: '1'
      MKL_NUM_THREADS: '1'
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          persist-credentials: false
      - uses: actions/setup-python@a26af69be951a213d495a4c3e4e4022e16d87065 # v5
        with:
          python-version: '3.12'
      - name: Offline fixture plan only
        env:
          RESEARCH_MODE: ${{ inputs.mode }}
        run: python scripts/v6-cld001-plan.py --engine {engine} --mode "$RESEARCH_MODE"
""".replace("{engine}", engine)


class WorkflowTests(unittest.TestCase):
    def test_three_exact_disabled_workflows(self):
        files = sorted((ROOT / ".github/workflows").glob("v6-research-*.yml"))
        self.assertEqual([p.stem for p in files], ["v6-research-bist", "v6-research-opt", "v6-research-us"])
        for p in files:
            self.assertEqual(p.read_text(encoding="utf-8"), expected_workflow(p.stem.split("-")[-1].upper()))

    def test_ci_concurrency_separate(self):
        ci = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        self.assertIn("group: ci-${{ github.ref }}", ci)
        self.assertIn("cancel-in-progress: true", ci)
        self.assertNotIn("v6-research-heavy", ci)


class PlannerTests(unittest.TestCase):
    def run_plan(self, engine="BIST", mode="DAILY_INCREMENTAL", cursor=0,
                 available=65, **overrides):
        state = dict(ci_idle=True, research_idle=True, cadence_due=True)
        state.update(overrides)
        return planner.plan(engine, mode, cursor, available, **state)

    def test_engine_modes_never_authorize(self):
        for engine in planner.ENGINES:
            for mode in planner.MODES:
                with self.subTest(engine=engine, mode=mode):
                    row = self.run_plan(engine, mode)
                    self.assertEqual((row["engine"], row["mode"]), (engine, mode))
                    self.assertEqual(row["status"], "SYNTHETIC_PLAN_ONLY")
                    for key in ("execution_allowed", "data_transfer_allowed",
                                "model_activation_allowed", "paid_fallback", "complete"):
                        self.assertFalse(row[key])
                    self.assertIsNone(row["next_cursor"])

    def test_bounded_delta(self):
        for cursor, stop in [(0, 32), (32, 64), (64, 65)]:
            row = self.run_plan(cursor=cursor)
            self.assertEqual((row["start"], row["stop"]), (cursor, stop))
            self.assertEqual(row["max_workers"], 1)
            self.assertEqual(row["timeout_minutes"], 60)

    def test_empty(self):
        self.assertEqual(self.run_plan(cursor=65)["status"], "NO_NEW_FIXTURE_UNITS")

    def test_ci_priority_and_unknown_queue(self):
        for state in (dict(ci_idle=False), dict(ci_idle=None), dict(research_idle=False), dict(research_idle=None)):
            self.assertEqual(self.run_plan(**state)["reason"], "CI_PRIORITY_OR_QUEUE_UNKNOWN")

    def test_cadence(self):
        self.assertEqual(self.run_plan(cadence_due=False, new_units_threshold_met=True)["reason"], "NOT_DUE")
        self.assertEqual(self.run_plan(mode="WEEKLY_OPTUNA_WF", cadence_due=False)["reason"], "NOT_DUE")
        self.assertEqual(self.run_plan(mode="MONTHLY_OR_THRESHOLD_ML", cadence_due=False, new_units_threshold_met=True)["status"], "SYNTHETIC_PLAN_ONLY")

    def test_invalid_inputs(self):
        for args in (dict(engine="UNKNOWN"), dict(mode="LIVE"), dict(cursor=-1), dict(cursor=True),
                     dict(cursor=66), dict(available=1_000_001), dict(available=65.0)):
            with self.subTest(args=args), self.assertRaises(ValueError):
                self.run_plan(**args)

    def test_repeated_plan_is_idempotent_and_not_checkpoint(self):
        row = self.run_plan(cursor=32)
        self.assertEqual(row, self.run_plan(cursor=32))
        self.assertIsNone(row["next_cursor"])
        self.assertFalse(row["complete"])


if __name__ == "__main__":
    unittest.main()
