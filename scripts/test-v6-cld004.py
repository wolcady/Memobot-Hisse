import copy
import hashlib
import runpy
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

G = runpy.run_path(str(Path(__file__).with_name("v6-cld004-manifest.py")))
NOW = datetime(2026, 12, 20, 12, tzinfo=timezone.utc)
STORE, BLOCKED = G["FixtureStore"], G["Blocked"]
D, C, F = G["digest"], G["canonical"], G["frame"]


def fixture(sequential=False):
    parts, raws = [], []
    prev = D(b"state0") if sequential else None
    for i in range(3):
        state = (f"state{i+1}".encode() if sequential else b"")
        raw = F(f"fixture-{i}".encode(), state)
        after = D(state) if sequential else None
        parts.append(dict(id=i, start=f"2026-12-1{5+i}T00:00:00Z", end=f"2026-12-1{6+i}T00:00:00Z",
                          size=len(raw), sha256=D(raw), input_state_sha256=prev, output_state_sha256=after))
        raws.append(raw)
        prev = after
    h = hashlib.sha256()
    for raw in raws:
        h.update(len(raw).to_bytes(8,"big")); h.update(raw)
    plan = dict(version="1.0.0", engine="BIST", experiment_id="fixture-exp", run_id="fixture-run", dataset_id="fixture-dataset",
                source_id="SYNTHETIC_FIXTURE", feed="SYNTHETIC_FIXTURE", as_of="2026-12-19T00:00:00Z",
                range_start="2026-12-15T00:00:00Z", range_end="2026-12-18T00:00:00Z", schema_version="1", model_version="1",
                license="SYNTHETIC_FIXTURE_ONLY", status="SYNTHETIC_REFERENCE", missing_ranges=[], data_revision="r1", code_sha="a"*40,
                config_sha256="b"*64, cost_model_sha256="c"*64, seed=42, mode="SEQUENTIAL_REFERENCE" if sequential else "INDEPENDENT",
                initial_state_sha256=D(b"state0") if sequential else None, parts=parts, expected_part_count=3,
                payload_sha256=h.hexdigest(), expires_at="2026-12-21T00:00:00Z")
    return plan, raws


class Manifest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.plan, self.raw = fixture()

    def store(self, plan=None, expected=None, now=NOW):
        p = self.plan if plan is None else plan
        return STORE(self.root, p, expected or D(C(p)), now)

    def test_complete_and_all_operational_flags_false(self):
        s = self.store()
        for i in (2, 0, 1): result = s.commit_part(i, self.raw[i], NOW)
        self.assertEqual(result["status"], "COMPLETE_REFERENCE_ONLY")
        self.assertEqual(result["missing"], [])
        self.assertTrue(all(v is False for k,v in result.items() if k.endswith("_allowed")))

    def test_restart_idempotent_and_missing_veto(self):
        s = self.store(); s.commit_part(1,self.raw[1],NOW)
        r = self.store().resume(NOW)
        self.assertEqual((r["status"],r["missing"]),("INCOMPLETE",[0,2]))
        before = (self.root/"checkpoint.json").read_bytes()
        self.store().commit_part(1,self.raw[1],NOW)
        self.assertEqual((self.root/"checkpoint.json").read_bytes(),before)

    def test_interruption_between_part_and_checkpoint(self):
        s = self.store(); s.resume(NOW)
        # Simulate only the part having reached disk; stale checkpoint must not lose it.
        G["atomic_write"](self.root/"part-0000.bin",self.raw[0])
        self.assertEqual(self.store().resume(NOW)["completed"],[0])

    def test_atomic_failure_keeps_previous_checkpoint(self):
        s = self.store(); s.resume(NOW)
        p = self.root/"checkpoint.json"; previous = p.read_bytes()
        with patch.object(G["os"],"replace",side_effect=OSError("fixture disk error")):
            with self.assertRaises(OSError): G["atomic_write"](p,b"other")
        self.assertEqual(p.read_bytes(),previous)
        self.assertFalse(list(self.root.glob(".cld-tmp-*")))

    def test_corrupt_part_and_conflicting_retry(self):
        s = self.store(); s.commit_part(0,self.raw[0],NOW)
        with self.assertRaises(BLOCKED): s.commit_part(0,b"wrong",NOW)
        (self.root/"part-0000.bin").write_bytes(b"wrong")
        with self.assertRaises(BLOCKED): self.store().resume(NOW)

    def test_deleted_part_referenced_by_checkpoint(self):
        s = self.store(); s.commit_part(0,self.raw[0],NOW)
        (self.root/"part-0000.bin").unlink()
        with self.assertRaises(BLOCKED): self.store().resume(NOW)

    def test_corrupt_checkpoint(self):
        s = self.store(); s.resume(NOW)
        (self.root/"checkpoint.json").write_bytes(b'{"wrong":true}')
        with self.assertRaises(BLOCKED): self.store().resume(NOW)

    def test_expired_and_future(self):
        s = self.store(); s.resume(NOW)
        with self.assertRaises(BLOCKED): s.resume(datetime(2026,12,21,tzinfo=timezone.utc))
        self.plan["as_of"] = "2026-12-21T00:00:00Z"
        with self.assertRaises(BLOCKED): self.store()

    def test_manifest_hash_and_identity_mismatch(self):
        with self.assertRaises(BLOCKED): self.store(expected="f"*64)
        s = self.store(); s.resume(NOW)
        self.plan["seed"] = 43
        with self.assertRaises(BLOCKED): self.store().resume(NOW)

    def test_duplicate_gap_overlap_and_missing_ranges(self):
        for field,value in (("id",0),("start","2026-12-17T00:00:00Z"),("start","2026-12-15T00:00:00Z")):
            p = copy.deepcopy(self.plan); p["parts"][1][field] = value
            with self.subTest(field=field,value=value), self.assertRaises(BLOCKED): self.store(p)
        self.plan["missing_ranges"] = ["fixture-gap"]
        with self.assertRaises(BLOCKED): self.store()

    def test_payload_hash_mismatch_veto(self):
        self.plan["payload_sha256"] = "f"*64
        s = self.store(); s.commit_part(0,self.raw[0],NOW); s.commit_part(1,self.raw[1],NOW)
        with self.assertRaises(BLOCKED): s.commit_part(2,self.raw[2],NOW)
        with self.assertRaises(BLOCKED): self.store().resume(NOW)

    def test_sequential_state_and_replay_boundary(self):
        plan,raw = fixture(True); s = self.store(plan)
        with self.assertRaises(BLOCKED): s.commit_part(1,raw[1],NOW)
        s.commit_part(0,raw[0],NOW)
        self.assertEqual(self.store(plan).resume(NOW)["completed"],[0])
        self.store(plan).commit_part(1,raw[1],NOW)
        self.assertEqual(self.store(plan).commit_part(2,raw[2],NOW)["status"],"COMPLETE_REFERENCE_ONLY")
        bad = copy.deepcopy(plan); bad["parts"][1]["input_state_sha256"] = "f"*64
        with self.assertRaises(BLOCKED): self.store(bad)

    def test_budget_real_source_and_unknown_fields(self):
        for field,value in (("source_id","V6-SRC-0001"),("license","UNKNOWN"),("provider_url","fixture.invalid"),("expected_part_count",True)):
            p=copy.deepcopy(self.plan); p[field]=value
            with self.subTest(field=field),self.assertRaises(BLOCKED): self.store(p)
        self.plan["parts"][0]["size"] = G["MAX_PART_BYTES"]+1
        with self.assertRaises(BLOCKED): self.store()

    def test_unexpected_file_and_unknown_partition(self):
        s = self.store()
        with self.assertRaises(BLOCKED): s.commit_part(3,self.raw[0],NOW)
        (self.root/"part-0003.bin").write_bytes(self.raw[0])
        with self.assertRaises(BLOCKED): s.resume(NOW)


if __name__ == "__main__":
    unittest.main(verbosity=2)
