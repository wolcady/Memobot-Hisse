import argparse, csv, ctypes, hashlib, importlib.metadata, json, math, os, pathlib, random, shutil, sqlite3, statistics, sys, tempfile, time
from ctypes import wintypes as W

PIN="2.0.1"
N_SYMBOLS=850
COLS="id,symbol,domain,effective,available,observed,revision,price,volume"
SCHEMA="id BIGINT, symbol INTEGER, domain INTEGER, effective BIGINT, available BIGINT, observed BIGINT, revision INTEGER, price BIGINT, volume BIGINT"
Q1="SELECT id,revision,price,volume FROM {table} WHERE symbol=42 AND domain=0 AND effective BETWEEN 0 AND 2000 AND available<=2000 AND observed<=2000 ORDER BY id"
Q2="SELECT symbol,COUNT(*),SUM(price),SUM(volume) FROM {table} WHERE domain=0 AND effective BETWEEN 0 AND 2000 AND available<=2000 AND observed<=2000 GROUP BY symbol ORDER BY symbol"
Q3="SELECT id,symbol,domain,effective,available,observed,revision,price,volume FROM {table} ORDER BY id,revision"
PIT="SELECT id,revision,price FROM (SELECT id,revision,price,ROW_NUMBER() OVER(PARTITION BY id ORDER BY revision DESC) AS rn FROM {table} WHERE available<=500 AND observed<=500) AS r WHERE rn=1 ORDER BY id"
def mem():
    class M(ctypes.Structure):
        _fields_=[("length",W.DWORD),("load",W.DWORD)]+[(k,ctypes.c_ulonglong) for k in ("total","avail","page","apage","virtual","avirtual","ext")]
    m=M();m.length=ctypes.sizeof(m)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)): raise OSError("memory status")
    return m.total,m.avail
def peak():
    class P(ctypes.Structure):
        _fields_=[("cb",W.DWORD),("faults",W.DWORD)]+[(k,ctypes.c_size_t) for k in ("peak","working","qpp","qp","qnp","qn","page","peakpage")]
    p=P();p.cb=ctypes.sizeof(p)
    k=ctypes.windll.kernel32;k.GetCurrentProcess.restype=W.HANDLE
    f=ctypes.windll.psapi.GetProcessMemoryInfo; f.argtypes=[W.HANDLE,ctypes.POINTER(P),W.DWORD]; f.restype=W.BOOL
    if not f(k.GetCurrentProcess(),ctypes.byref(p),p.cb): raise OSError("process memory")
    return p.peak
def guard(root):
    if mem()[1]<4*1024**3: raise RuntimeError("available memory below 4 GiB")
    if shutil.disk_usage(root).free<3*1024**3: raise RuntimeError("available disk below 3 GiB")
    if sum(p.stat().st_size for p in root.rglob("*") if p.is_file())>1024**3: raise RuntimeError("fixture disk budget")
def digest(cursor):
    h=hashlib.sha256(); count=0
    while True:
        rows=cursor.fetchmany(8192)
        if not rows: break
        for r in rows:
            h.update((json.dumps(r,separators=(",",":"),ensure_ascii=True)+"\n").encode());count+=1
    return count,h.hexdigest()
def timed(fn):
    t=time.perf_counter();c=time.process_time();value=fn();return value,{"wall_s":round(time.perf_counter()-t,6),"cpu_s":round(time.process_time()-c,6)}
def queries(con,table):
    out={}
    for name,query in (("symbol",Q1),("cross_section",Q2),("pit",PIT)):
        sql=query.format(table=table)
        first,first_t=timed(lambda:con.execute(sql).fetchall())
        times=[]
        for _ in range(5):
            same,t=timed(lambda:con.execute(sql).fetchall())
            assert same==first
            times.append(t["wall_s"])
        out[name]={"first_s":first_t["wall_s"],"warm_p50_s":statistics.median(times),"warm_p95_s":sorted(times)[math.ceil(.95*len(times))-1],"rows":len(first),"hash":hashlib.sha256(json.dumps(first,separators=(",",":")).encode()).hexdigest()}
    return out
def generate(path,n):
    rng=random.Random(81205)
    with path.open("w",newline="",encoding="ascii") as f:
        w=csv.writer(f);w.writerow(COLS.split(","))
        for i in range(n):
            rev=int(i%20==19); ident=i-1 if rev else i
            symbol=ident%N_SYMBOLS; domain=0 if ident%17 else (ident%5)+1
            effective=ident//N_SYMBOLS
            price=None if ident%101==0 else rng.randint(100,1000000)
            w.writerow((ident,symbol,domain,effective,effective+rev,effective+rev+1,rev,price,ident%100000))
def run_case(root,n,duckdb):
    path=root/str(n);path.mkdir(); src=path/"fixture.csv";db=path/"sqlite.db";pq=path/"data.parquet"
    _,gen=timed(lambda:generate(src,n));guard(root)
    def sqlite_open(): return sqlite3.connect(db)
    s=sqlite_open();s.execute("PRAGMA journal_mode=DELETE");s.execute("PRAGMA synchronous=FULL")
    def swrite():
        with src.open(newline="",encoding="ascii") as f:
            rd=csv.reader(f);next(rd);s.execute("CREATE TABLE records("+SCHEMA+", PRIMARY KEY(id,revision))")
            s.executemany("INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?)",([int(x) if x else None for x in row] for row in rd))
        s.execute("CREATE INDEX records_symbol ON records(symbol,domain,effective,available,observed)");s.commit()
    _,st=timed(swrite)
    s.execute("INSERT INTO records VALUES (?,?,?,?,?,?,?,?,?)",(-1,0,0,0,0,0,0,1,1));s.rollback()
    s.close();s,sopen=timed(sqlite_open)
    assert s.execute("SELECT COUNT(*) FROM records WHERE id=-1").fetchone()==(0,)
    sh,sd=timed(lambda:digest(s.execute(Q3.format(table="records"))))
    sq=queries(s,"records");s.close();guard(root)
    def connect():
        c=duckdb.connect(config={"threads":"2","memory_limit":"512MB","autoload_known_extensions":"false","autoinstall_known_extensions":"false","allow_unsigned_extensions":"false"})
        c.execute("SET allowed_directories = ?",([str(path)],))
        c.execute("SET enable_external_access=false")
        c.execute("SET lock_configuration=true")
        return c
    d=connect()
    # A harmless generated file outside the permitted directory must be denied.
    try: d.execute("SELECT * FROM read_csv(?)",[str(root/"outside.csv")]).fetchall()
    except duckdb.Error as e: assert "permission" in str(e).lower() or "disabled" in str(e).lower() or "access" in str(e).lower(),str(e)
    else: raise RuntimeError("outside-path access allowed")
    try: d.execute("SET enable_external_access=true")
    except duckdb.Error: pass
    else: raise RuntimeError("external access re-enabled")
    # Paths are our own isolated temporary fixtures. Parameterize dynamic strings.
    def dwrite():
        d.execute("CREATE TABLE records ("+SCHEMA+")")
        d.execute("COPY records FROM ? (HEADER true, DELIMITER ',', NULL '')",[str(src)])
        d.execute("COPY (SELECT * FROM records ORDER BY symbol,effective,id,revision) TO ? (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 122880)",[str(pq)])
    _,dt=timed(dwrite);d.close();guard(root)
    def reopen():
        c=connect()
        c.read_parquet(str(pq)).create_view("records")
        return c
    d,dopen=timed(reopen)
    dh,dd=timed(lambda:digest(d.execute(Q3.format(table="records"))))
    dq=queries(d,"records")
    assert sh==dh and sh[0]==n
    assert all(sq[k]["hash"]==dq[k]["hash"] and sq[k]["rows"]==dq[k]["rows"] for k in sq)
    # Explicit six-domain coverage, unique revisions, no missing predecessor,
    # exact PIT chronology and same null and integer precision.
    validation="SELECT COUNT(*),COUNT(DISTINCT domain),COUNT(*)-COUNT(price),SUM(CASE WHEN available<effective OR observed<available THEN 1 ELSE 0 END),COUNT(*)-COUNT(DISTINCT (id,revision)) FROM records"
    check=d.execute(validation).fetchone();assert check[0]==n and check[1]==6 and check[3:]==(0,0)
    def invalid_count():
        return d.execute("SELECT COUNT(*) FROM records r WHERE r.revision=1 AND NOT EXISTS (SELECT 1 FROM records p WHERE p.id=r.id AND p.revision=0)").fetchone()[0]
    assert invalid_count()==0
    # Fail closed on intentionally missing/conflicting fixture variants, no corrupt source persisted.
    d.execute("CREATE TEMP TABLE bad AS SELECT * FROM records WHERE id IN (18,38)")
    d.execute("DELETE FROM bad WHERE id=18 AND revision=0")
    assert d.execute("SELECT COUNT(*) FROM bad r WHERE r.revision=1 AND NOT EXISTS (SELECT 1 FROM bad p WHERE p.id=r.id AND p.revision=0)").fetchone()[0]==1
    d.execute("INSERT INTO bad SELECT * FROM bad WHERE id=38 AND revision=1")
    assert d.execute("SELECT COUNT(*)-COUNT(DISTINCT (id,revision)) FROM bad").fetchone()[0]==1
    d.close()
    result={"rows":n,"source_bytes":src.stat().st_size,"generation":gen,"sqlite":{"write_and_index":st,"reopen":sopen,"digest":sd,"bytes":db.stat().st_size,"queries":sq},"duckdb_parquet":{"write_and_sort_export":dt,"reopen":dopen,"digest":dd,"bytes":pq.stat().st_size,"queries":dq},"parity":{"count_hash":sh,"six_domains_nulls_bad_time_duplicates":check,"missing_predecessor":0,"negative_controls":"PASS","sqlite_rollback":"PASS"}}
    guard(root)
    print(json.dumps(result,sort_keys=True),flush=True)
    return result
def main():
    p=argparse.ArgumentParser();p.add_argument("--work-dir",required=True);p.add_argument("--output",required=True);p.add_argument("--rows",nargs="+",type=int,default=[100000,1000000]);a=p.parse_args()
    assert a.rows in ([100000],[1000000],[100000,1000000])
    root=pathlib.Path(a.work_dir).resolve();root.mkdir(exist_ok=False,parents=False)
    k=ctypes.windll.kernel32;k.GetCurrentProcess.restype=W.HANDLE
    k.SetPriorityClass.argtypes=[W.HANDLE,W.DWORD]; k.SetPriorityClass.restype=W.BOOL
    if not k.SetPriorityClass(k.GetCurrentProcess(),0x00004000): raise OSError("below normal priority")
    guard(root);before=mem();assert importlib.metadata.version("duckdb")==PIN
    import duckdb
    assert duckdb.__version__==PIN
    (root/"outside.csv").write_text("synthetic\n1\n",encoding="ascii")
    cases=[run_case(root,n,duckdb) for n in a.rows]
    out={"python":sys.version.split()[0],"duckdb":duckdb.__version__,"sqlite":sqlite3.sqlite_version,"ram_total_bytes":before[0],"ram_available_start_bytes":before[1],"ram_available_end_bytes":mem()[1],"peak_working_set_bytes":peak(),"priority":"below_normal","duck_threads":2,"duck_memory_limit":"512MB","cpu_only":True,"cases":cases,"limits":"single process peak; OS cache not cleared; representative Python SQLite (not exact TS archive); single Parquet sorted file; no live data/host acceptance"}
    pathlib.Path(a.output).write_text(json.dumps(out,indent=2)+"\n",encoding="utf-8");print("PASS",flush=True)
if __name__=="__main__":main()
