"""CLD-007 opt-in public standard Linux CI diagnostic. Synthetic only, no upload/network.
Uses only temporary files and own bounded child processes. No research workflow activation.
"""
import hashlib
import json
import os
from pathlib import Path
import resource
import runpy
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import timedelta

HERE=Path(__file__).resolve()
F=runpy.run_path(str(HERE.with_name("test-v6-cld006.py")))
L=runpy.run_path(str(HERE.with_name("test-v6-cld007.py")))
A,M,NOW=F["A"],F["M"],F["NOW"]

def need(condition, message):
    if not condition:
        raise RuntimeError(message)

def checkpoint():
    obj,parts=F["bundle"]("CHECKPOINT",(0,))
    raw,expected=F["binding"](obj)
    return obj,parts,raw,expected

def child(mode, root, run=""):
    if mode=="stage":
        _,_,raw,e=checkpoint()
        A["LocalFixtureVault"](root/"vault").stage(raw,expected=e,now=NOW)
        (root/"ready").write_text("ready",encoding="ascii")
        time.sleep(30) # parent terminates only this disposable process
    elif mode=="resume":
        obj,parts,_,e=checkpoint()
        vault=A["LocalFixtureVault"](root/"vault")
        r=vault.restore_checkpoint(root/"resume",expected=e,now=NOW)
        need(r["status"]=="INCOMPLETE" and r["completed"]==[0],"partial recovery")
        s=M["FixtureStore"](root/"resume",obj["dataset"],e["dataset_manifest_sha256"],NOW)
        r=s.commit_part(1,parts[1],NOW)
        need(r["status"]=="COMPLETE_REFERENCE_ONLY" and r["completed"]==[0,1],"complete recovery")
        need(s.commit_part(1,parts[1],NOW)==r,"non-idempotent retry")
        combined=hashlib.sha256()
        for i in range(2):
            b=(root/"resume"/f"part-{i:04d}.bin").read_bytes()
            combined.update(len(b).to_bytes(8,"big"));combined.update(b)
        need(combined.hexdigest()==obj["dataset"]["payload_sha256"],"actual byte digest")
        print("RESUME_BYTES_PASS")
    elif mode=="reserve":
        start=time.monotonic()
        while not (root/"go").is_file():
            need(time.monotonic()-start<10,"race gate timeout")
            time.sleep(.01)
        print(L["M"]["FixtureLedger"](root/"lease").reserve(*L["inputs"](run=run),NOW)["reason"])
    else:
        raise ValueError("unknown fixture mode")

def proc(mode,root,run=""):
    return subprocess.Popen([sys.executable,str(HERE),mode,str(root),run],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)

def finish(p):
    try:
        out,err=p.communicate(timeout=15)
        need(p.returncode==0,"fixture child failure: "+err[-500:])
        return out.strip()
    finally:
        if p.poll() is None:
            p.kill();p.communicate(timeout=5)

def measure(root):
    # Linux CI host only, no assumed runner SKU capacity or performance SLA.
    info={}
    for line in Path("/proc/meminfo").read_text(encoding="ascii").splitlines():
        k,v=line.split(":",1)
        if k in ("MemTotal","MemAvailable"):
            info[k]=int(v.split()[0])*1024
    cpu=len(os.sched_getaffinity(0))
    disk=shutil.disk_usage(root).free
    need(cpu>=1 and info.get("MemAvailable",0)>0 and disk>1024*1024,"capacity unknown")
    raw=b"\x00"*(256*1024); start=time.perf_counter_ns(); cpu_start=time.process_time_ns()
    sample=root/"bounded.bin";sample.write_bytes(raw)
    expected=hashlib.sha256(raw).digest()
    for _ in range(16):
        need(hashlib.sha256(sample.read_bytes()).digest()==expected,"bounded I/O")
    wall=time.perf_counter_ns()-start
    return dict(scope="LINUX_SYNTHETIC_HASH_IO",affinity_cpu_count=cpu,
        mem_total_bytes=info["MemTotal"],mem_available_bytes=info["MemAvailable"],
        disk_free_bytes=disk,wall_ns=wall,process_cpu_ns=time.process_time_ns()-cpu_start,
        process_peak_rss_kib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
        sample_units=16,bytes_per_unit=len(raw))

def main():
    need(sys.platform=="linux","Linux diagnostic only")
    with tempfile.TemporaryDirectory(prefix="cld007-diag-") as tmp:
        root=Path(tmp)
        for name in ("vault","resume","lease"):
            (root/name).mkdir()
        metrics=measure(root)
        writer=proc("stage",root)
        try:
            deadline=time.monotonic()+12
            while not (root/"ready").is_file():
                need(writer.poll() is None and time.monotonic()<deadline,"writer readiness")
                time.sleep(.02)
            writer.kill();writer.communicate(timeout=5)
            need(writer.returncode!=0,"interruption not observed")
        finally:
            if writer.poll() is None:
                writer.kill();writer.communicate(timeout=5)
        need(finish(proc("resume",root))=="RESUME_BYTES_PASS","restart failed")
        _,_,_,e=checkpoint()
        vault=A["LocalFixtureVault"](root/"vault")
        try:
            vault.pull(expected=e,now=NOW+timedelta(days=1))
        except A["Blocked"]:
            pass
        else:
            raise RuntimeError("expired bytes accepted")
        vault.path(e["payload_sha256"]).write_bytes(b"corrupt")
        try:
            vault.pull(expected=e,now=NOW)
        except A["Blocked"]:
            pass
        else:
            raise RuntimeError("corrupt bytes accepted")
        ledger=L["M"]["FixtureLedger"](root/"lease")
        racers=[]
        try:
            racers=[proc("reserve",root,"fixture-a"),proc("reserve",root,"fixture-b")]
            (root/"go").write_text("go",encoding="ascii")
            outcomes=[finish(p) for p in racers]
            need(sorted(outcomes)==["DEFER_SHARED_LEASE","RESERVED_REFERENCE_ONLY"],"cross-process reservation race")
        finally:
            for p in racers:
                if p.poll() is None:
                    p.kill();p.communicate(timeout=5)
        # Expiry is a synthetic clock advance, never a real one-hour wait.
        later=NOW+timedelta(hours=1)
        need(ledger.reserve(*L["inputs"](later,"fixture-c"),later)["reason"]=="DEFER_RECONCILIATION_REQUIRED","stale reservation takeover")
        print(json.dumps(metrics,sort_keys=True))
        print("CLD-007 DIAGNOSTIC PASS: actual child interruption + restart byte digest; expired/corrupt veto; two independent process race; stale reservation veto.")
        print("No upload, real account quota, remote persistence, production lease or activation verified.")

if __name__=="__main__":
    if len(sys.argv)>1:
        child(sys.argv[1],Path(sys.argv[2]),sys.argv[3])
    else:
        main()
