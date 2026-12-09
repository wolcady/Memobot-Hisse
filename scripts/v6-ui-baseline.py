"""AUD-003: offline static V5 UI/API/report loss baseline. No runtime/network/browser."""
import copy
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "docs/v6/AUD-003-UI-BASELINE.json"

def need(ok, message):
    if not ok:
        raise ValueError(message)

def check(data, read):
    routes = read("src/main.tsx")
    menu = read("src/components/Shell.tsx")
    for item in data["routes"]:
        path = item["route"]
        prefix = "index" if path == "/" else 'path="' + (path if path == "*" else path[1:]) + '"'
        found = re.search(r"<Route\s+" + re.escape(prefix) + r"\s+element=\{<" + re.escape(item["element"]) + r"\b([^>\n]*)", routes)
        need(found is not None, "missing V5 route/component " + path)
        if "mode" in item:
            need('mode="' + item["mode"] + '"' in found.group(1), "research route mode " + path)
        if "redirect" in item:
            need('to="' + item["redirect"] + '"' in found.group(1) and "replace" in found.group(1), "legacy redirect " + path)
    for item in data["nav"]:
        need(re.search(r"to:\s*['\"]" + re.escape(item["route"]) + r"['\"]\s*,\s*label:\s*['\"]" + re.escape(item["label"]) + r"['\"]", menu) is not None,
             "missing V5 menu " + item["route"])
    for item in data["api"]:
        need(item["anchor"] in read(item["contract"]), "missing endpoint anchor " + item["path"])
        need(bool(read(item["handler"])), "missing endpoint handler " + item["path"])
    for item in data["report_anchors"]:
        for token in item["tokens"]:
            need(token in read(item["file"]), "missing report marker " + token)
    return True

def main():
    data = json.loads(BASE.read_text(encoding="utf-8"))
    need(data["source_sha"] == "d787b3c9808a5fc55255213a3ca35bc1cecc2cf7", "baseline identity changed")
    need(len(data["routes"]) == 32 and len(data["nav"]) == 22 and len(data["api"]) == 28, "baseline coverage")
    for key, identity in (("routes","route"),("nav","route"),("api","path")):
        need(len({x[identity] for x in data[key]}) == len(data[key]), "duplicate " + key)
    def read(path):
        return (ROOT / path).read_text(encoding="utf-8")
    check(data, read)
    for file, marker in (("src/main.tsx",'path="abd-opsiyon"'), ("src/components/Shell.tsx","label: 'ABD Opsiyonları'"), ("server/report/smtp.ts","memobot_hisse_gunluk_")):
        def missing(path):
            text = read(path)
            return text.replace(marker, "REMOVED") if path == file else text
        try:
            check(data, missing)
        except ValueError:
            pass
        else:
            raise AssertionError("loss accepted " + file)
    print("V6 AUD-003 static baseline PASS: 32 routes, 22 menu entries, 28 API paths, report markers; 3 negative loss checks. Browser/live tests pending.")

if __name__ == "__main__":
    main()
