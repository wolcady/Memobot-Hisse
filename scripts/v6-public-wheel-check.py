"""Read-only public PyPI wheel metadata and bytes; never install/import wheels."""
import hashlib
import json
import re
import urllib.request
import urllib.parse

# Fixed, already observed CI dependencies only. No repository or private data sent.
PACKAGES = (
    ("jsonschema", "4.23.0", "jsonschema-4.23.0-py3-none-any.whl", "fbadb6f8b144a8f8cf9f0b89ba94501d143e50411a1278633f56a7acf7fd5566"),
    ("attrs", "26.1.0", "attrs-26.1.0-py3-none-any.whl", "c647aa4a12dfbad9333ca4e71fe62ddc36f4e63b2d260a37a8b83d2f043ac309"),
    ("jsonschema-specifications", "2025.9.1", "jsonschema_specifications-2025.9.1-py3-none-any.whl", "98802fee3a11ee76ecaca44429fda8a41bff98b00a0f2838151b113f210cc6fe"),
    ("referencing", "0.37.0", "referencing-0.37.0-py3-none-any.whl", "381329a9f99628c9069361716891d34ad94af76e461dcb0335825aecc7692231"),
    ("typing-extensions", "4.16.0", "typing_extensions-4.16.0-py3-none-any.whl", "481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8"),
    ("rpds-py", "2026.9.1", "rpds_py-2026.9.1-cp312-cp312-win_amd64.whl", "5ce8943f79c2210f7abcc28e86367b03b28d95027fd01c46d2472373ae70c86f"),
    ("Pillow", "13.0.0", "pillow-13.0.0-cp312-cp312-win_amd64.whl", None),
    ("openpyxl", "3.1.5", "openpyxl-3.1.5-py2.py3-none-any.whl", None),
    ("et-xmlfile", "2.0.0", "et_xmlfile-2.0.0-py3-none-any.whl", None),
)
LIMIT = 32 * 1024 * 1024

def allowed(url, host):
    p = urllib.parse.urlsplit(url)
    return p.scheme == "https" and p.hostname == host and p.netloc == host and not p.fragment and not p.query

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("unexpected redirect")

OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

def read(url, host, cap):
    if not allowed(url, host):
        raise ValueError("unexpected host")
    request = urllib.request.Request(url, headers={"User-Agent":"MemoBot-CI-public-wheel-check/1"})
    with OPENER.open(request, timeout=15) as response:
        if not allowed(response.geturl(), host):
            raise ValueError("unexpected response host")
        data = response.read(cap + 1)
    if len(data) > cap:
        raise ValueError("size limit")
    return data

def select(data, filename):
    rows = [r for r in data["urls"] if r["filename"].lower() == filename.lower()]
    if len(rows) != 1:
        raise ValueError("wheel selection")
    row = rows[0]
    if row.get("yanked") or row.get("packagetype") != "bdist_wheel":
        raise ValueError("yanked or wrong artifact")
    digest = row["digests"]["sha256"]
    if not re.fullmatch("[a-f0-9]{64}", digest) or not 0 < row["size"] <= LIMIT:
        raise ValueError("invalid metadata")
    if not allowed(row["url"], "files.pythonhosted.org"):
        raise ValueError("unexpected artifact host")
    return row, digest

def verify(data, row, digest, prior):
    return (len(data) == row["size"] and hashlib.sha256(data).hexdigest() == digest
            and (prior is None or prior == digest))

def self_test():
    data = b"synthetic"
    digest = hashlib.sha256(data).hexdigest()
    row = {"filename":"synthetic.whl","packagetype":"bdist_wheel","yanked":False,
           "size":len(data),"digests":{"sha256":digest},
           "url":"https://files.pythonhosted.org/synthetic.whl"}
    assert select({"urls":[row]}, "synthetic.whl")[1] == digest
    assert verify(data,row,digest,digest)
    assert not verify(b"modified",row,digest,digest)
    assert not verify(data,row,digest,"0"*64)
    assert not allowed("https://files.pythonhosted.org.evil.invalid/x","files.pythonhosted.org")
    try:
        select({"urls":[dict(row,yanked=True)]}, "synthetic.whl")
    except ValueError:
        pass
    else:
        raise AssertionError("yanked artifact accepted")
    return 6

def main():
    checks = self_test()
    results = []
    for name, version, filename, prior in PACKAGES:
        result = {"package":name,"version":version,"status":"UNKNOWN"}
        try:
            raw = read("https://pypi.org/pypi/"+name+"/"+version+"/json","pypi.org",2*1024*1024)
            meta = json.loads(raw)
            row,digest = select(meta,filename)
            blob = read(row["url"],"files.pythonhosted.org",LIMIT)
            result.update(filename=row["filename"],sha256=digest,bytes=len(blob),
                          pypi_vulnerability_count=len(meta.get("vulnerabilities",[])),
                          prior_hash_match=None if prior is None else prior==digest,
                          status="HASH_MATCH" if verify(blob,row,digest,prior) else "REVIEW_REQUIRED")
            del blob
        except Exception:
            # No server response, URLs, private values or tracebacks in CI.
            result["reason"]="metadata_or_download_unavailable"
        results.append(result)
    matched = sum(r["status"]=="HASH_MATCH" for r in results)
    print(json.dumps({"wheel_verification":"HASH_MATCH" if matched==len(results) else "REVIEW_REQUIRED",
                      "checks":checks,"matched":matched,"total":len(results),"packages":results},sort_keys=True))
    # A research result with unavailable metadata is not a security PASS.
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
