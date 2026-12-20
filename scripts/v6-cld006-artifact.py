"""CLD-006 bounded synthetic artifact/recovery/shadow reference; never publishes or loads models."""
import hashlib
import json
import re
import runpy
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
M=runpy.run_path(str(ROOT/"scripts/v6-cld004-manifest.py"))
G=runpy.run_path(str(ROOT/"scripts/v6-public-gate.py"))
C,D,need=M["canonical"],M["digest"],M["require"]
Blocked=M["Blocked"]
MAX_BUNDLE=10*1024*1024
META=set("version kind format code_sha dataset_manifest_sha256 expires_at part_ids complete content_class license model_sha256".split())
SURFACES=("LOG","CACHE","CHECKPOINT","ARTIFACT","RELEASE")


def parse(raw,limit):
    need(type(raw) is bytes and 0<len(raw)<=limit,"BLOCKED_SECURITY")
    try:
        value=json.loads(raw)
        need(C(value)==raw,"BLOCKED_SECURITY") # canonical bytes also reject duplicate keys
        return value
    except (ValueError,TypeError,UnicodeError,RecursionError,OverflowError) as exc:
        raise Blocked("BLOCKED_SECURITY") from exc


def small_int(x):
    return type(x) is int and -1000000<=x<=1000000


def check_fixture_bytes(part,raw):
    M["verify_part"](part,raw)
    n=int.from_bytes(raw[:8],"big")
    d=parse(raw[8:8+n],512)
    need(isinstance(d,dict) and set(d)=={"fixture_value"} and small_int(d["fixture_value"]),"BLOCKED_PRIVATE_DATA")
    state=raw[8+n:]
    if state:
        d=parse(state,512)
        need(isinstance(d,dict) and set(d)=={"fixture_state"} and small_int(d["fixture_state"]),"BLOCKED_PRIVATE_DATA")


def check_model(model):
    # Strict toy numeric JSON only. No pickle, deserialization of code, external paths, or inference.
    need(isinstance(model,dict) and set(model)=={"format","coefficients","intercept"} and model["format"]=="SYNTHETIC_LINEAR_JSON_V1","BLOCKED_SECURITY")
    w=model["coefficients"]
    need(isinstance(w,list) and 1<=len(w)<=32 and all(small_int(v) for v in w) and small_int(model["intercept"]),"BLOCKED_SECURITY")


def verify(raw, *, manifest_sha256, payload_sha256, dataset_manifest_sha256, trusted_code_sha, now):
    need(type(raw) is bytes and len(raw)<=MAX_BUNDLE and M["hexdigest"](payload_sha256) and D(raw)==payload_sha256,"BLOCKED_SECURITY")
    obj=parse(raw,MAX_BUNDLE)
    need(isinstance(obj,dict) and set(obj)=={"manifest","dataset","parts","model"},"BLOCKED_SECURITY")
    m,p,parts,model=(obj[k] for k in ("manifest","dataset","parts","model"))
    need(isinstance(m,dict) and set(m)==META and m["version"]=="1.0.0" and m["format"]=="CANONICAL_FIXTURE_JSON_V1","BLOCKED_SECURITY")
    need(m["content_class"]=="SYNTHETIC_RESULT" and m["license"]=="SYNTHETIC_FIXTURE_ONLY","BLOCKED_PRIVATE_DATA")
    need(M["hexdigest"](manifest_sha256) and D(C(m))==manifest_sha256 and m["code_sha"]==trusted_code_sha and M["hexdigest"](trusted_code_sha,40),"BLOCKED_SECURITY")
    need(m["dataset_manifest_sha256"]==dataset_manifest_sha256,"BLOCKED_SECURITY")
    M["validate"](p,dataset_manifest_sha256,now)
    need(p["code_sha"]==trusted_code_sha and m["expires_at"]==p["expires_at"],"BLOCKED_SECURITY")
    need(m["kind"] in ("CHECKPOINT","RESULT","MODEL_CANDIDATE") and type(m["complete"]) is bool,"BLOCKED_SECURITY")
    ids=m["part_ids"]
    need(isinstance(ids,list) and all(type(i) is int and 0<=i<len(p["parts"]) for i in ids) and ids==sorted(set(ids)),"BLOCKED_SECURITY")
    need(isinstance(parts,list) and len(parts)==len(ids),"BLOCKED_SECURITY")
    if p["mode"]=="SEQUENTIAL_REFERENCE": need(ids==list(range(len(ids))),"BLOCKED_SECURITY")
    complete=ids==list(range(len(p["parts"])))
    need(m["complete"] is complete and (m["kind"]=="CHECKPOINT" or complete),"BLOCKED_SECURITY")
    h=hashlib.sha256(); decoded={}
    for i,part in zip(ids,parts):
        need(isinstance(part,dict) and set(part)=={"id","hex"} and type(part["id"]) is int and part["id"]==i,"BLOCKED_SECURITY")
        x=part["hex"]
        need(isinstance(x,str) and len(x)==2*p["parts"][i]["size"] and re.fullmatch(r"[0-9a-f]+",x),"BLOCKED_SECURITY")
        b=bytes.fromhex(x);check_fixture_bytes(p["parts"][i],b);decoded[i]=b
        h.update(len(b).to_bytes(8,"big"));h.update(b)
    if complete: need(h.hexdigest()==p["payload_sha256"],"BLOCKED_SECURITY")
    if m["kind"]=="MODEL_CANDIDATE":
        check_model(model);need(D(C(model))==m["model_sha256"],"BLOCKED_SECURITY")
    else: need(model is None and m["model_sha256"] is None,"BLOCKED_SECURITY")
    return obj,decoded


def result(reason, **kw):
    return dict(reason=reason, publication_allowed=False, upload_allowed=False, model_activation_allowed=False,
                runtime_swap_allowed=False, dispatch_allowed=False, **kw)


def egress_reference(raw, request, *, expected, policy, approvals, source_rows, cost_policy, cost_job, snapshot, now):
    """Exact artifact bytes and exact surface gate; only inert synthetic result may qualify."""
    try:
        obj,_=verify(raw,now=now,**expected)
    except Blocked as exc:
        return result("BLOCKED_PRIVATE_DATA" if str(exc)=="BLOCKED_PRIVATE_DATA" else "BLOCKED_SECURITY")
    except (TypeError,KeyError,ValueError):
        return result("BLOCKED_SECURITY")
    m=obj["manifest"]
    if not isinstance(request,dict) or request.get("surface") not in SURFACES:
        return result("BLOCKED_SECURITY")
    if request.get("contains_private") is not False or request.get("contains_secret") is not False or request.get("content_class")!="SYNTHETIC_RESULT":
        return result("BLOCKED_PRIVATE_DATA")
    if not m["complete"] or m["kind"]=="MODEL_CANDIDATE":
        return result("BLOCKED_SECURITY") # model publication requires separate real source/training review
    expected_fields=dict(code_sha=m["code_sha"],manifest_sha256=D(C(m)),payload_sha256=D(raw),source_ids=[],source_scope="synthetic-only",training_used=False,complete=True)
    if any(request.get(k)!=v for k,v in expected_fields.items()) or request.get("manifest_verified") is not True:
        return result("BLOCKED_SECURITY")
    decision=G["evaluate"](policy,request,approvals,source_rows,cost_policy,cost_job,snapshot,now)
    return result(decision,reference_eligible=decision=="ELIGIBLE_REFERENCE_ONLY")


class LocalFixtureVault:
    """Single-writer disposable local fixture store; target PC and remote storage are not accessed."""
    def __init__(self,root):
        self.root=Path(root)
        need(self.root.is_dir() and not self.root.is_symlink(),"BLOCKED_SECURITY")

    def path(self,payload_sha256):
        need(M["hexdigest"](payload_sha256),"BLOCKED_SECURITY")
        return self.root/(payload_sha256+".json")

    def read(self,p,limit):
        need(p.is_file() and not p.is_symlink() and p.stat().st_size<=limit,"BLOCKED_SECURITY")
        with p.open("rb") as f: raw=f.read(limit+1)
        need(len(raw)<=limit,"BLOCKED_SECURITY")
        return raw

    def stage(self,raw,*,expected,now):
        verify(raw,now=now,**expected)
        p=self.path(expected["payload_sha256"])
        need(not p.is_symlink(),"BLOCKED_SECURITY")
        if p.exists(): need(self.read(p,MAX_BUNDLE)==raw,"BLOCKED_SECURITY")
        else: M["atomic_write"](p,raw)
        return result("STAGED_REFERENCE_ONLY")

    def pull(self,*,expected,now):
        b=self.read(self.path(expected["payload_sha256"]),MAX_BUNDLE)
        obj,parts=verify(b,now=now,**expected)
        return obj,parts

    def restore_checkpoint(self, destination, *, expected, now):
        obj,parts=self.pull(expected=expected,now=now)
        need(obj["manifest"]["kind"]=="CHECKPOINT","BLOCKED_SECURITY")
        s=M["FixtureStore"](destination,obj["dataset"],expected["dataset_manifest_sha256"],now)
        for i,b in parts.items(): s.commit_part(i,b,now)
        return s.resume(now)

    def shadow_swap(self,*,expected,now,shadow_evidence):
        obj,_=self.pull(expected=expected,now=now)
        m=obj["manifest"]
        need(m["kind"]=="MODEL_CANDIDATE" and m["complete"],"BLOCKED_SECURITY")
        need(isinstance(shadow_evidence,dict) and set(shadow_evidence)=={"fixture_only","status","payload_sha256","manifest_sha256"} and shadow_evidence["fixture_only"] is True and shadow_evidence["status"]=="PASS" and shadow_evidence["payload_sha256"]==expected["payload_sha256"] and shadow_evidence["manifest_sha256"]==expected["manifest_sha256"],"BLOCKED_SECURITY")
        p=self.root/"shadow-pointer.fixture.json"
        need(not p.is_symlink(),"BLOCKED_SECURITY")
        previous=None
        if p.exists():
            prev=parse(self.read(p,1024),1024)
            need(isinstance(prev,dict) and set(prev)=={"fixture_only","current","previous"} and prev["fixture_only"] is True and M["hexdigest"](prev["current"]) and (prev["previous"] is None or M["hexdigest"](prev["previous"])),"BLOCKED_SECURITY")
            if prev["current"]==expected["payload_sha256"]: return result("SHADOW_REFERENCE_ONLY",previous=prev["previous"])
            previous=prev["current"]
        M["atomic_write"](p,C(dict(fixture_only=True,current=expected["payload_sha256"],previous=previous)))
        return result("SHADOW_REFERENCE_ONLY",previous=previous)
