"""SEC-003: bounded local CI SBOM/license evidence, no uploads or new dependencies."""
import hashlib
import importlib.metadata as md
import json
import re
from pathlib import Path
import runpy
from urllib.parse import quote

ROOT=Path(__file__).resolve().parents[1]
npm=runpy.run_path(str(ROOT/"scripts/v6-npm-sbom.py"))["npm"]

def norm(name):
    return re.sub(r"[-_.]+","-",name).lower()

def locks():
    result={}
    for file in ("requirements-ci-governance-win-py312.lock.txt","requirements-ci-render-win-py312.lock.txt"):
        for line in (ROOT/file).read_text(encoding="utf-8").splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            m=re.fullmatch(r"([A-Za-z0-9_.-]+)==([A-Za-z0-9_.+-]+) --hash=sha256:([a-f0-9]{64})",line)
            if not m or norm(m[1]) in result:
                raise ValueError("invalid lock")
            result[norm(m[1])]=(m[2],m[3])
    return result

def safe_label(value):
    # Avoid dumping free-form metadata or license text.
    return value.strip() if isinstance(value,str) and len(value.strip())<=120 and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ._+()/-]*",value.strip()) and value.strip().upper() not in {"UNKNOWN","UNLICENSED","NONE"} else None

def license_claim(meta):
    expression=safe_label(meta.get("License-Expression"))
    if expression:
        return {"expression":expression},"License-Expression"
    label=safe_label(meta.get("License"))
    if label:
        return {"license":{"name":label}},"License"
    labels=[safe_label(c.rsplit(" :: ",1)[-1]) for c in meta.get_all("Classifier",[]) if c.startswith("License ::")]
    labels=sorted({c for c in labels if c and c not in ("OSI Approved","Other/Proprietary License")})
    if len(labels)==1:
        return {"license":{"name":labels[0]}},"Classifier"
    return None,"UNKNOWN"

def python_inventory(expected):
    components=[]
    evidence=[]
    for name,(version,digest) in sorted(expected.items()):
        dist=md.distribution(name)
        if norm(dist.metadata["Name"])!=name or dist.version!=version:
            raise ValueError("installed distribution mismatch")
        claim,source=license_claim(dist.metadata)
        license_files=sum(1 for f in (dist.files or []) if f.name.lower().startswith(("license","copying","notice")) and dist.locate_file(f).is_file())
        ref="pkg:pypi/"+quote(name,safe="")+"@"+quote(version,safe="")
        component={"type":"library","name":name,"version":version,"purl":ref,"bom-ref":ref,
                   "hashes":[{"alg":"SHA-256","content":digest}],
                   "properties":[{"name":"memobot:hash-scope","value":"verified source wheel bytes, not installed files"}]}
        if claim:
            component["licenses"]=[claim]
        # Declared requirement metadata includes conditional/extra requirements;
        # do not misrepresent them as resolved edges.
        requirements=dist.requires or []
        component["properties"] += [{"name":"memobot:declared-requires-dist","value":s} for s in sorted(requirements)]
        components.append(component)
        evidence.append({"name":name,"version":version,"license":claim,"source":source,
                         "license_files":license_files,"declared_requirements":len(requirements)})
    return {"bomFormat":"CycloneDX","specVersion":"1.5","version":1,"components":components},evidence

def check_python(bom,expected):
    actual={}
    for c in bom["components"]:
        n=c["name"]
        if n in actual or not c["purl"].startswith("pkg:pypi/"):
            raise ValueError("duplicate or invalid component")
        actual[n]=(c["version"],c["hashes"][0]["content"])
    if actual!=expected:
        raise ValueError("inventory mismatch")

def graph(bom):
    if bom.get("bomFormat")!="CycloneDX":
        raise ValueError("invalid format")
    root=bom["metadata"]["component"]["bom-ref"]
    comps=bom["components"]
    refs=[c["bom-ref"] for c in comps]
    if len(set(refs))!=len(refs) or root in refs:
        raise ValueError("duplicate refs")
    known=set(refs)|{root}
    sources=set()
    edges=0
    for node in bom["dependencies"]:
        src=node["ref"]
        targets=node.get("dependsOn",[])
        if src not in known or src in sources or not isinstance(targets,list) or not set(targets)<=known:
            raise ValueError("invalid graph reference")
        sources.add(src)
        edges+=len(targets)
    return {"components":len(comps),"graph_nodes":len(sources),"graph_edges":edges,
            "root_present":root in sources,"missing_graph_nodes":len(known-sources),
            "missing_license_metadata":sum(not c.get("licenses") for c in comps)}

def self_test():
    from email.message import Message
    m=Message(); m["License-Expression"]="MIT"
    assert license_claim(m)[1]=="License-Expression"
    assert license_claim(Message())[0] is None
    b={"bomFormat":"CycloneDX","metadata":{"component":{"bom-ref":"root"}},"components":[{"bom-ref":"a","licenses":[{"expression":"MIT"}]}],"dependencies":[{"ref":"root","dependsOn":["a"]},{"ref":"a","dependsOn":[]}]}
    assert graph(b)["graph_edges"]==1
    b["dependencies"][0]["dependsOn"]=["missing"]
    try:
        graph(b)
    except ValueError:
        pass
    else:
        raise AssertionError("dangling edge accepted")
    try:
        check_python({"components":[]},{"a":("1","0"*64)})
    except ValueError:
        pass
    else:
        raise AssertionError("missing Python identity accepted")
    return 5

def main():
    try:
        checks=self_test()
        expected=locks()
        if len(expected)!=9:
            raise ValueError("unexpected scope")
        bom,evidence=python_inventory(expected)
        check_python(bom,expected)
        encoded=json.dumps(bom,sort_keys=True,separators=(",",":")).encode()
        lock_bom=npm("sbom","--sbom-format=cyclonedx","--package-lock-only","--include=dev","--include=optional","--ignore-scripts")
        installed_bom=npm("sbom","--sbom-format=cyclonedx","--include=dev","--include=optional","--ignore-scripts")
        lg,ig=graph(lock_bom),graph(installed_bom)
        gaps=sum(e["license"] is None for e in evidence)
        result={"status":"REVIEW_REQUIRED" if gaps or lg["missing_license_metadata"] or ig["missing_license_metadata"] or not lg["root_present"] or not ig["root_present"] or lg["missing_graph_nodes"] or ig["missing_graph_nodes"] else "INVENTORY_CHECK_PASS",
                "python_components":len(expected),"python_license_unknown":gaps,"python_sbom_sha256":hashlib.sha256(encoded).hexdigest(),
                "python_license_evidence":evidence,"npm_lock_graph":lg,"npm_installed_graph":ig,"synthetic_checks":checks}
        print(json.dumps(result,sort_keys=True))
        # Explicit review required for metadata gaps. No claim of full
        # CycloneDX schema validation, semantic graph parity or legal clearance.
        return 0
    except Exception:
        print('{"status":"UNKNOWN","reason":"sbom_inventory_or_graph_failed"}')
        return 2

if __name__=="__main__":
    raise SystemExit(main())
