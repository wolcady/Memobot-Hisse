"""Offline regression for local wheel transformation; synthetic, not provider evidence."""
import ast
import base64
import csv
import hashlib
import io
from pathlib import Path
import runpy
import tempfile
import unittest

mod = runpy.run_path(str(Path(__file__).with_name("v6-bda-build-borsapy.py")))


class TestDerivedWheel(unittest.TestCase):
    def fixture(self):
        orig = mod["ORIGINAL_DIST"]
        return {
            "borsapy/__init__.py": b'from borsapy.scanner import ScanResult, TechnicalScanner, scan\n__version__ = "0.11.0"\n__all__ = [\n    # Technical Scanner\n    "TechnicalScanner",\n    "ScanResult",\n    "scan",\n    "Ticker",\n]\n',
            "borsapy/index.py": b'class Index:\n    def scan(self):\n        from borsapy.scanner import scan\n        return scan(self)\n    def history(self):\n        return 1\n',
            "borsapy/cli/app.py": b'from x import (\n    scan,\n    history,\n)\napp.command(name="scan")(scan.scan)\napp.command(name="history")(history.history)\n',
            "borsapy/scanner.py": b"from tradingview_screener import Query\n",
            "borsapy/_providers/tradingview_screener_native.py": b"from tradingview_screener import Query\n",
            "borsapy/cli/commands/scan.py": b"from borsapy.scanner import scan\n",
            "borsapy/ticker.py": b"class Ticker:\n    def history(self):\n        return 1\n",
            orig + "METADATA": b"Metadata-Version: 2.4\nName: borsapy\nVersion: 0.11.0\nRequires-Dist: pandas>=2.0.0\nRequires-Dist: tradingview-screener>=3.0.0\nRequires-Dist: pymupdf4llm>=0.2.9\n\nOriginal description.\n",
            orig + "WHEEL": b"Wheel-Version: 1.0\nTag: py3-none-any\n",
            orig + "licenses/LICENSE": b"fixture licence",
            orig + "RECORD": b"old",
        }

    def test_removed_and_preserved(self):
        entries = self.fixture()
        result = mod["transform"](entries)
        dist = mod["LOCAL_DIST"]
        self.assertFalse(any(name in result for name in mod["REMOVED"]))
        self.assertEqual(result["borsapy/ticker.py"], entries["borsapy/ticker.py"])
        self.assertEqual(result[dist + "licenses/LICENSE"], b"fixture licence")
        meta = result[dist + "METADATA"].decode()
        self.assertIn("Version: 0.11.0+memobot.1", meta)
        self.assertNotIn("Requires-Dist: tradingview-screener", meta)
        self.assertIn("Requires-Dist: pandas>=2.0.0", meta)
        self.assertIn("Requires-Dist: pymupdf4llm>=0.2.9", meta)
        index = ast.parse(result["borsapy/index.py"])
        methods = [n.name for n in index.body[0].body]
        self.assertEqual(methods, ["history"])
        self.assertNotIn(b'name="scan"', result["borsapy/cli/app.py"])
        self.assertIn(b'name="history"', result["borsapy/cli/app.py"])

    def test_record(self):
        result = mod["transform"](self.fixture())
        rows = list(csv.reader(io.StringIO(mod["record_bytes"](result).decode())))
        self.assertEqual(len(rows), len(result) + 1)
        for name, digest, size in rows[:-1]:
            self.assertEqual(size, str(len(result[name])))
            expected = base64.urlsafe_b64encode(hashlib.sha256(result[name]).digest()).decode().rstrip("=")
            self.assertEqual(digest, "sha256=" + expected)
        self.assertEqual(rows[-1], [mod["LOCAL_DIST"] + "RECORD", "", ""])

    def test_rejects_unexpected_import(self):
        entries = self.fixture()
        entries["borsapy/ticker.py"] += b"\nfrom tradingview_screener import Query\n"
        with self.assertRaisesRegex(ValueError, "still referenced"):
            mod["transform"](entries)

    def test_rejects_drift(self):
        entries = self.fixture()
        del entries["borsapy/scanner.py"]
        with self.assertRaisesRegex(ValueError, "Missing expected"):
            mod["transform"](entries)

    def test_rejects_wrong_hash(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / mod["ORIGINAL_WHEEL"]
            source.write_bytes(b"not the official wheel")
            with self.assertRaisesRegex(ValueError, "hash mismatch"):
                mod["build"](source, Path(tmp) / "output")
            self.assertFalse((Path(tmp) / "output").exists())


if __name__ == "__main__":
    unittest.main()
