"""UXF-002 static design source contract; no browser, runtime or network."""
import copy
import json
import re
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
def require(ok, msg):
    if not ok:
        raise ValueError(msg)
def luminance(h):
    vals=[int(h[i:i+2],16)/255 for i in (1,3,5)]
    vals=[v/12.92 if v<=0.04045 else ((v+0.055)/1.055)**2.4 for v in vals]
    return sum(v*w for v,w in zip(vals,(0.2126,0.7152,0.0722)))
def check(data, html):
    css=html.split("<style>",1)[1].split("</style>",1)[0]
    original={}
    for k,v in re.findall(r"var\(--stc-([a-f0-9]+),\s*(#[a-f0-9]+)\)",css):
        require(k not in original or original[k]==v,"conflicting fallback")
        original[k]=v
    palettes={"original":original}
    for name,body in re.findall(r'\.preview\[data-st-theme="([^"]+)"\]\{([^}]+)\}',css):
        entries=re.findall(r"--stc-([a-f0-9]+):(#[a-f0-9]{6});",body)
        require(len(entries)==808 and len(dict(entries))==808,"theme count")
        palettes[name]=dict(entries)
    require(set(palettes)=={"original","midnight","slate","ocean","light"},"theme identities")
    require(len(original)==808 and all(set(p)==set(original) for p in palettes.values()),"palette coverage")
    require(data["themes"]==palettes,"source palette mismatch")
    require(all(k in original for k in data["aliases"].values()),"semantic alias")
    ids={"card","table","badge","progress","chart","drawer","modal","navigation","market_switch","market_summary","position","empty","toast"}
    require(len(data["components"])==13 and {c["id"] for c in data["components"]}==ids,"component coverage")
    require(all(c["selector"] in css and c["contract"] for c in data["components"]),"source component")
    require(data["status"]=="DESIGN_REFERENCE_ONLY","scope")
    samples=[]
    for theme,p in palettes.items():
        for q in data["contrast_pairs"]:
            fg=q["fg"] if q["fg"].startswith("#") else p[q["fg"]]
            bg=q["bg"] if q["bg"].startswith("#") else p[q["bg"]]
            a,b=luminance(fg),luminance(bg)
            r=(max(a,b)+.05)/(min(a,b)+.05)
            samples.append((theme,q["id"],fg,bg,r,q["min"],"PASS" if r>=q["min"] else "REVIEW"))
    require(len(samples)==45 and len(data["contrast_samples"])==45,"sample coverage")
    for actual,record in zip(samples,data["contrast_samples"]):
        require(actual[:4]==(record["theme"],record["id"],record["fg"],record["bg"]) and abs(actual[4]-record["ratio"])<=0.000051 and actual[5:]==(record["minimum"],record["status"]),"contrast evidence")
    require(data["acceptance"]["computed_browser"]=="UNKNOWN","browser evidence not verified")
def main():
    data=json.loads((ROOT/"docs/v6/UXF-002-TOKENS.json").read_text(encoding="utf-8"))
    html=(ROOT/data["source"]).read_text(encoding="utf-8")
    check(data,html)
    negatives=[]
    bad=copy.deepcopy(data);bad["themes"]["original"]["101114"]="#ffffff";negatives.append(bad)
    bad=copy.deepcopy(data);del bad["themes"]["light"];negatives.append(bad)
    bad=copy.deepcopy(data);bad["components"].pop();negatives.append(bad)
    bad=copy.deepcopy(data);bad["contrast_samples"][0]["ratio"]=99;negatives.append(bad)
    for bad in negatives:
        try:check(bad,html)
        except ValueError:continue
        raise AssertionError("invalid design evidence accepted")
    print("V6 UXF-002 static source parity PASS: 5 themes, 4040 values, 13 components, 45 contrast samples, 4 negatives; browser UNKNOWN.")
if __name__=="__main__":
    main()
