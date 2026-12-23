"""SEC-003 bounded OSV advisory query: exact approved public identities only."""
import json
import re
import sys
import urllib.request
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENDPOINT = "https://api.osv.dev/v1/querybatch"
MAX_RESPONSE = 4 * 1024 * 1024
BATCH = 50
EXPECTED = 200
NAME = re.compile(r"(?:@[a-z0-9_.-]+/)?[a-z0-9_.-]+")
VERSION = re.compile(r"[0-9][a-zA-Z0-9.+_-]{0,79}")
ADVISORY = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}")
# Owner-accepted residual risk with no patched release (V6-ADR-0052 / V6-XPH-0040).
# Exact identity and advisory IDs only; any other advisory, package or version stays REVIEW_REQUIRED.
ACCEPTED = {("PyPI","pillow","13.0.0"): frozenset({"GHSA-rr9w-vmjp-9cg9","CVE-2026-137940"})}

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("redirect denied")

def identity(row):
    if set(row) != {"ecosystem","name","version"}:
        raise ValueError("invalid identity shape")
    e,n,v = (row[k] for k in ("ecosystem","name","version"))
    if e not in ("npm","PyPI") or not isinstance(n,str) or not NAME.fullmatch(n) or not isinstance(v,str) or not VERSION.fullmatch(v):
        raise ValueError("invalid identity")
    if e == "PyPI" and ("/" in n or "@" in n):
        raise ValueError("invalid PyPI name")
    return e,n,v

def approved_scope(rows, current, count=EXPECTED):
    a=[identity(r) for r in rows]
    c=[identity(r) for r in current]
    if len(a)!=count or len(set(a))!=count or len(c)!=count or set(a)!=set(c):
        raise ValueError("allowlist mismatch")
    return sorted(a)

def current_scope():
    rows=[]
    lock=json.loads((ROOT/"package-lock.json").read_text(encoding="utf-8"))
    for path,p in lock["packages"].items():
        if not path:
            continue
        url=urllib.parse.urlsplit(p.get("resolved",""))
        if url.scheme!="https" or url.netloc!="registry.npmjs.org" or url.query or url.fragment or not re.fullmatch(r"sha512-[A-Za-z0-9+/=]+",p.get("integrity","")):
            raise ValueError("nonpublic/unhashed npm entry")
        rows.append({"ecosystem":"npm","name":p.get("name") or path.rsplit("node_modules/",1)[-1],"version":p["version"]})
    for file in ("requirements-ci-governance-win-py312.lock.txt","requirements-ci-render-win-py312.lock.txt"):
        for line in (ROOT/file).read_text(encoding="utf-8").splitlines():
            if not line.strip() or line.startswith("#"):
                continue
            m=re.fullmatch(r"([A-Za-z0-9_.-]+)==([A-Za-z0-9_.+-]+) --hash=sha256:[a-f0-9]{64}",line)
            if not m:
                raise ValueError("unexpected Python lock line")
            rows.append({"ecosystem":"PyPI","name":m[1].lower(),"version":m[2]})
    return rows

def payload(batch):
    return {"queries":[{"package":{"ecosystem":e,"name":n},"version":v} for e,n,v in batch]}

def parse_response(value, batch):
    results=value.get("results")
    if not isinstance(results,list) or len(results)!=len(batch):
        raise ValueError("incomplete response")
    findings=[]
    for (e,n,v),r in zip(batch,results):
        if not isinstance(r,dict) or set(r)-{"vulns"}:
            # Includes next_page_token: reject incomplete pagination.
            raise ValueError("unsupported/paginated response")
        vulns=r.get("vulns",[])
        if not isinstance(vulns,list):
            raise ValueError("bad vulnerability list")
        ids=set()
        for item in vulns:
            if not isinstance(item,dict) or not isinstance(item.get("id"),str) or not ADVISORY.fullmatch(item["id"]):
                raise ValueError("invalid advisory ID")
            ids.add(item["id"])
        if ids:
            findings.append({"ecosystem":e,"name":n,"version":v,"advisory_ids":sorted(ids)})
    return findings

def split_accepted(findings, accepted=ACCEPTED):
    open_rows,accepted_rows=[],[]
    for f in findings:
        allowed=accepted.get((f["ecosystem"],f["name"],f["version"]),frozenset())
        (accepted_rows if set(f["advisory_ids"])<=allowed else open_rows).append(f)
    return open_rows,accepted_rows

def query(batch):
    body=json.dumps(payload(batch),separators=(",",":")).encode("utf-8")
    req=urllib.request.Request(ENDPOINT,data=body,headers={"Content-Type":"application/json","User-Agent":"MemoBot-CI-public-advisory-check/1"},method="POST")
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    with opener.open(req,timeout=30) as r:
        if r.geturl()!=ENDPOINT or r.status!=200:
            raise ValueError("unexpected HTTP response")
        data=r.read(MAX_RESPONSE+1)
    if len(data)>MAX_RESPONSE:
        raise ValueError("response too large")
    return parse_response(json.loads(data),batch)

def self_test():
    row={"ecosystem":"npm","name":"synthetic","version":"1.0.0"}
    a=approved_scope([row],[row],1)
    assert payload(a)=={"queries":[{"package":{"ecosystem":"npm","name":"synthetic"},"version":"1.0.0"}]}
    assert parse_response({"results":[{}]},a)==[]
    assert parse_response({"results":[{"vulns":[{"id":"OSV-SYNTHETIC-1"}]}]},a)[0]["advisory_ids"]==["OSV-SYNTHETIC-1"]
    def reject(fn):
        try:
            fn()
        except ValueError:
            return
        raise AssertionError("unsafe case accepted")
    reject(lambda:approved_scope([row],[dict(row,name="unapproved")],1))
    reject(lambda:parse_response({"results":[]},a))
    reject(lambda:parse_response({"results":[{"next_page_token":"synthetic"}]},a))
    reject(lambda:parse_response({"results":[{"vulns":[{"id":"invalid\nvalue"}]}]},a))
    reject(lambda:identity(dict(row,source="private")))
    reject(lambda:approved_scope([row,row],[row,row],2))
    pil={"ecosystem":"PyPI","name":"pillow","version":"13.0.0","advisory_ids":["GHSA-rr9w-vmjp-9cg9"]}
    assert split_accepted([pil])==([],[pil])
    assert split_accepted([dict(pil,advisory_ids=["GHSA-rr9w-vmjp-9cg9","GHSA-other"])])[0]
    assert split_accepted([dict(pil,version="12.2.0")])[0]
    assert split_accepted([dict(pil,ecosystem="npm")])[0]
    return 13

def main():
    try:
        checks=self_test()
        manifest=json.loads((ROOT/"docs/v6/SEC-003-OSV-ALLOWLIST.json").read_text(encoding="utf-8"))
        scope=approved_scope(manifest["identities"],current_scope())
    except Exception:
        print('{"status":"UNKNOWN","reason":"scope_or_self_test_failed","queried":0}')
        return 2
    checked=0
    findings=[]
    for i in range(0,len(scope),BATCH):
        try:
            batch=scope[i:i+BATCH]
            findings.extend(query(batch))
            checked+=len(batch)
        except Exception:
            print(json.dumps({"status":"UNKNOWN","reason":"api_or_response_unavailable","queried":checked,"expected":len(scope),"synthetic_checks":checks},sort_keys=True))
            return 2
    open_rows,accepted_rows=split_accepted(findings)
    status="REVIEW_REQUIRED" if open_rows else ("ACCEPTED_RESIDUAL_ONLY" if accepted_rows else "NO_KNOWN_ADVISORIES")
    print(json.dumps({"status":status,"queried":checked,"expected":len(scope),
                      "synthetic_checks":checks,"affected_identities":len(findings),
                      "findings":open_rows,"accepted_residual":accepted_rows,"acceptance_ref":"V6-ADR-0052"},sort_keys=True))
    return 1 if open_rows else 0

if __name__=="__main__":
    raise SystemExit(main())
