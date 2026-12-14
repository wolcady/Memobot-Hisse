"""UXF-001 design mapping only: no runtime, browser or data acquisition."""
import copy
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
def load(name):
    return json.loads((ROOT / "docs/v6" / name).read_text(encoding="utf-8"))

def check(base, mapped, html):
    for key, identity, count in (("routes","route",32),("nav","route",22),("api","path",28)):
        expected = {x[identity]: x for x in base[key]}
        actual = {x[identity]: x for x in mapped[key]}
        if len(mapped[key]) != count or len(actual) != count or set(expected) != set(actual):
            raise ValueError("missing/duplicate mapping: " + key)
        for ident, old in expected.items():
            new = actual[ident]
            if any(new.get(k) != v for k, v in old.items()):
                raise ValueError("changed V5 contract: " + ident)
            view = new.get("design_view")
            if not view and not (key == "routes" and ident == "*"):
                raise ValueError("missing design target: " + ident)
            if view and view not in html:
                raise ValueError("unknown design target: " + ident)
            if key != "api" and new.get("legacy_url") != "PRESERVE":
                raise ValueError("legacy URL not preserved: " + ident)
            if key == "api" and (new.get("contract_status") != "PRESERVE" or new.get("authorization") != "SERVER_UNCHANGED"):
                raise ValueError("API authority not preserved: " + ident)
    if base["report_anchors"] != mapped["report_anchors"]:
        raise ValueError("report anchor loss")
    if mapped["status"] != "DESIGN_MAPPING_ONLY":
        raise ValueError("technical acceptance cannot be inferred")
def main():
    base = load("AUD-003-UI-BASELINE.json")
    mapped = load("UXF-001-ROUTE-MAP.json")
    html = (ROOT / mapped["design_ref"]).read_text(encoding="utf-8")
    check(base,mapped,html)
    negatives = []
    for key in ("routes","nav","api"):
        bad = copy.deepcopy(mapped)
        bad[key].pop()
        negatives.append(bad)
    bad=copy.deepcopy(mapped);bad["routes"][0]["design_view"]="NONEXISTENT_UXF_SCREEN";negatives.append(bad)
    bad=copy.deepcopy(mapped);bad["api"][0]["authorization"]="UI_ONLY";negatives.append(bad)
    bad=copy.deepcopy(mapped);bad["report_anchors"].pop();negatives.append(bad)
    for bad in negatives:
        try:
            check(base,bad,html)
        except ValueError:
            continue
        raise AssertionError("invalid mapping accepted")
    print("V6 UXF-001 static design mapping PASS: 32 routes, 22 menu items, 28 API paths; 6 negative controls. Browser/backend parity pending.")
if __name__ == "__main__":
    main()
