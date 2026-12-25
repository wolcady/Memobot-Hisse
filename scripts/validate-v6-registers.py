"""Validate V6 governance registers; no runtime or network access."""
import copy
import json
from pathlib import Path
from jsonschema import Draft202012Validator
from v6_offline_schema import offline_validator, self_test as offline_schema_self_test
ROOT = Path(__file__).resolve().parents[1] / "docs" / "v6"
NAMES = {"phase":"PHASE_REGISTER","task":"TASK_REGISTER","repo":"REPO_REGISTER","experiment":"EXPERIMENT_REGISTER","model":"MODEL_REGISTRY","dataset":"DATASET_REGISTER","cross_phase":"CROSS_PHASE_REGISTER","risk":"RISK_REGISTER","decision":"DECISION_LOG","bug":"BUG_REGISTER","dependency":"DEPENDENCY_REGISTER","change":"CHANGE_LOG","source":"SOURCE_REGISTER","debt":"TECH_DEBT_REGISTER","deferral":"DEFERRAL_REGISTER"}
def load(path):
    return json.loads(path.read_text(encoding="utf-8"))
schema = load(ROOT / "schemas/register.schema.json")
Draft202012Validator.check_schema(schema)
validator = offline_validator(schema)
def require(condition, message):
    if not condition:
        raise ValueError(message)
def verify(registers):
    all_ids = {}
    for kind, register in registers.items():
        validator.validate(register)
        require(register["kind"] == kind, "wrong register kind")
        for row in register["records"]:
            require(row["id"] not in all_ids, "duplicate " + row["id"])
            all_ids[row["id"]] = row
    for row in all_ids.values():
        for key in ("phase_id", "source_task_id", "target_task_id", "task_id", "experiment_id", "model_id", "dataset_id", "source_id"):
            if row.get(key) is not None:
                require(row[key] in all_ids, "dangling " + key + ": " + row[key])
        for key in ("dependencies", "task_ids"):
            for ref in row.get(key, []):
                require(ref in all_ids, "dangling " + ref)
    phases = registers["phase"]["records"]
    tasks = registers["task"]["records"]
    require(len(phases) == 24 and len(tasks) == 146, "plan totals")
    require(len(registers["repo"]["records"]) == 56 and len(registers["experiment"]["records"]) == 100, "candidate totals")
    require(sorted(p["number"] for p in phases) == list(range(24)), "phase numbers")
    listed = [t for p in phases for t in p["task_ids"]]
    require(len(listed) == len(set(listed)) and set(listed) == {t["id"] for t in tasks}, "phase task coverage")
    for p in phases:
        require(all(all_ids[t]["phase_id"] == p["id"] and t.startswith(p["id"] + "-") for t in p["task_ids"]), "phase/task mismatch")
        require(all(all_ids[d]["number"] < p["number"] for d in p["dependencies"]), "dependency order")
    for t in tasks:
        if t["status"] == "DONE":
            require(bool(t["evidence"]) and bool(t["acceptance"]), "DONE without acceptance evidence")
    return all_ids
registers = {k: load(ROOT / (name + ".json")) for k, name in NAMES.items()}
ids = verify(registers)
example = load(ROOT / "fixtures/cross_phase.example.json")
validator.validate(example)
for r in example["records"]:
    require(r["source_task_id"] in ids and r["target_task_id"] in ids, "example references")
checkpoint = load(ROOT / "CHECKPOINT.json")
require(checkpoint["task_id"] in ids and checkpoint["phase_id"] == ids[checkpoint["task_id"]]["phase_id"], "handoff mismatch")
require(checkpoint["branch"] == "v6-foundation" and checkpoint["plan_version"] == "1.1", "handoff baseline")
# Negative checks prevent vacuous successful validation.
for label, mutate in (
    ("duplicate", lambda r: r["task"]["records"].append(copy.deepcopy(r["task"]["records"][0]))),
    ("dangling", lambda r: r["task"]["records"][0].update(phase_id="V6-AUD", id="V6-GOV-999")),
    ("bad id", lambda r: r["task"]["records"][0].update(id="invalid")),
    ("unproven DONE", lambda r: r["task"]["records"][1].update(status="DONE", evidence=[])),
):
    bad = copy.deepcopy(registers)
    mutate(bad)
    try:
        verify(bad)
    except (ValueError, __import__("jsonschema").ValidationError):
        pass
    else:
        raise AssertionError("negative check accepted: " + label)
print("V6 register validation PASS: 24 phases, 146 tasks, 56 repo candidates, 100 experiments; example and checkpoint dry-run; four negative checks.")

# GOV-002: immutable plan scope and issue mapping (no GitHub API in CI).
plan = load(ROOT / "PLAN_SCOPE.json")
plan_schema = load(ROOT / "schemas/plan-scope.schema.json")
Draft202012Validator.check_schema(plan_schema)
def verify_plan(value):
    offline_validator(plan_schema).validate(value)
    expected_phases = {p["id"]: p for p in registers["phase"]["records"]}
    expected_tasks = {t["id"]: t for t in registers["task"]["records"]}
    require(len({p["id"] for p in value["phases"]}) == 24, "duplicate plan phase")
    require(len({t["id"] for t in value["tasks"]}) == 146, "duplicate plan task")
    require({p["id"] for p in value["phases"]} == set(expected_phases), "phase scope coverage")
    require({t["id"] for t in value["tasks"]} == set(expected_tasks), "task scope coverage")
    require(value["issue_url"].endswith("/" + str(value["issue_number"])), "issue URL mismatch")
    for p in value["phases"]:
        require(p["plan_page"] == expected_phases[p["id"]]["plan_page"], "phase page mismatch")
        require(all(r in ids for r in p["repo_ids"]), "repo reference")
    for t in value["tasks"]:
        original = expected_tasks[t["id"]]
        require(t["phase_id"] == original["phase_id"] and t["plan_page"] == original["plan_page"], "scope phase/page mismatch")
        require(t["issue_number"] == value["issue_number"], "task issue mismatch")
        require(t["id"] in (ROOT / "MASTER_PLAN.md").read_text(encoding="utf-8"), "master plan task missing")
verify_plan(plan)
for mutate in (
    lambda p: p["tasks"][1].update(issue_number=999),
    lambda p: p["tasks"][1].update(scope=""),
    lambda p: p["phases"][0]["repo_ids"].append("V6-R99"),
):
    bad = copy.deepcopy(plan)
    mutate(bad)
    try:
        verify_plan(bad)
    except (ValueError, __import__("jsonschema").ValidationError):
        pass
    else:
        raise AssertionError("invalid plan accepted")
print("V6 GOV-002 PASS: 24 phase gates, 146 detailed task scopes, repo references, issue mapping; three negative checks.")

# GOV-003: cross-phase lifecycle and gates, same CI job.
import subprocess
import sys
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-cross-phase.py'), 'self-test'], check=True)

# GOV-004: same CI job, no additional workflow.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-handoff.py'), 'self-test'], check=True)

# GOV-005: same CI job; governance contracts and task identity lock.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-governance.py'), 'self-test'], check=True)

# GOV-006: CI evidence and progress, in the same validation job.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-ci-gate.py'), 'self-test'], check=True)

# AUD-003: static V5 UI/API/report contract loss check in same CI.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-ui-baseline.py')], check=True)
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-uxf-navigation.py')], check=True)
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-uxf-tokens.py')], check=True)
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-uxf-control.py')], check=True)
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-uxf-quant.py')], check=True)
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-uxf-manual.py')], check=True)
# UXF-006: isolated preinstalled-browser diagnostic, scoped by task status; no new packages.
subprocess.run(['node', str(ROOT.parents[1] / 'scripts' / 'v6-uxf-browser.mjs')], check=True)
subprocess.run(['node', str(ROOT.parents[1] / 'scripts' / 'v6-uxf-browser.mjs'), '--candidate'], check=True)
subprocess.run(['node', str(ROOT.parents[1] / 'scripts' / 'v6-uxf-r43-preflight.mjs')], check=True)
# User-requested stock detail design revision: offline build and focused fixtures only.
subprocess.run(['node', str(ROOT.parents[1] / 'scripts' / 'v6-uxf-build-superboard.mjs'), '--check'], check=True)

# SEC-003: existing local schema reference policy; no external retrieval.
offline_schema_self_test()

# SEC-004: offline new-source rights contract; no runtime authorization.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-source-rights.py')], check=True)

# SEC-004: exact offline dependency license inventory.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-dependency-licenses.py')], check=True)

# V6-ADR-0052: runtime manifest supply-chain lint and Pillow expression-evaluation surface guard.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-python-requirements.py'), '--self-test'], check=True)

# V6-XPH-0023: her Action pin'i tam SHA olmali. 25.12.2026'da uc arastirma workflow'u
# setup-python'i 36 karakterlik bozuk bir dizgeye pinliyordu; bu workflow'lar main'de bulunmadigi
# icin hic kosmamislardi ve hata tam olarak Main gecisinde ortaya cikacakti. Uzaktan tag dogrulamasi
# bilerek burada degil: dis servise bagli bir CI kontrolu, servis erisilemedigi an yaniltir.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-action-pins.py'), '--self-test'], check=True)

# SEC-005: offline zero-cost reference preflight.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-zero-cost.py')], check=True)

# SEC-006: offline public approval and egress reference gate.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-public-gate.py')], check=True)

# BDA-001: offline source eligibility preflight, same CI, no provider requests.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-bda-provider-preflight.py')], check=True)

# BDA-001: matched synthetic EOD comparison, no live source or provider dependency.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-bda-eod-comparison.py')], check=True)

# BDA-001: derived price wheel transformation; offline synthetic regression only.
subprocess.run([sys.executable, str(ROOT.parents[1] / 'scripts' / 'v6-bda-build-borsapy-test.py')], check=True)
