"""OPR-002 isolated Windows synthetic Greeks and implied-volatility validation."""
import ctypes,ctypes.wintypes as wt,json,math,os,pathlib,platform,subprocess,sys,tempfile,urllib.parse,urllib.request
PI=math.pi
def run(a,timeout=300):
 p=subprocess.run(a,text=True,capture_output=True,timeout=timeout)
 if p.returncode: raise RuntimeError("command_failed_stdout="+str(p.stdout)[-5000:]+" stderr="+str(p.stderr)[-2000:])
 return p.stdout
def resolve(py,path):
 run([py,"-m","pip","--isolated","install","--dry-run","--report",str(path),"--index-url","https://pypi.org/simple","--no-cache-dir","--only-binary=:all:","QuantLib==1.44.1","vollib==1.0.11"],240)
 rows={}
 for i in json.loads(path.read_text()).get("install",[]):
  m=i.get("metadata",{});d=i.get("download_info",{});h=d.get("archive_info",{}).get("hashes",{});n=m.get("name");v=m.get("version")
  if not n or not v or not h.get("sha256") or urllib.parse.urlparse(d.get("url","")).netloc!="files.pythonhosted.org": raise RuntimeError("invalid_artifact")
  rows[n.lower().replace("_","-").replace(".","-")]={"name":n,"version":v,"sha256":h["sha256"]}
 if rows.get("quantlib",{}).get("version")!="1.44.1" or rows.get("vollib",{}).get("version")!="1.0.11":raise RuntimeError("pin_mismatch")
 return rows
def scan(rows):
 q=[{"package":{"ecosystem":"PyPI","name":x["name"]},"version":x["version"]} for x in rows.values()]
 req=urllib.request.Request("https://api.osv.dev/v1/querybatch",data=json.dumps({"queries":q}).encode(),headers={"Content-Type":"application/json"})
 with urllib.request.urlopen(req,timeout=60) as r: z=json.loads(r.read().decode()).get("results",[])
 if len(z)!=len(q):raise RuntimeError("incomplete_osv")
 f=[(x["name"],x["version"],v.get("vulns",[])) for x,v in zip(rows.values(),z) if v.get("vulns")]
 print(json.dumps({"stage":"OSV","package_count":len(rows),"findings":f}))
 if f:raise RuntimeError("advisory_gate_failed")
def N(x):return .5*math.erfc(-x/math.sqrt(2))
def phi(x):return math.exp(-x*x/2)/math.sqrt(2*PI)
def price(f,s,k,t,r,v,q):
 z=v*math.sqrt(t);a=(math.log(s/k)+(r-q+.5*v*v)*t)/z;b=a-z
 return s*math.exp(-q*t)*N(a)-k*math.exp(-r*t)*N(b) if f=="c" else k*math.exp(-r*t)*N(-b)-s*math.exp(-q*t)*N(-a)
def analytic(f,s,k,t,r,v,q):
 z=v*math.sqrt(t);a=(math.log(s/k)+(r-q+.5*v*v)*t)/z;b=a-z;eq=math.exp(-q*t);er=math.exp(-r*t)
 d=eq*N(a) if f=="c" else eq*(N(a)-1)
 g=eq*phi(a)/(s*z);th=-s*eq*phi(a)*v/(2*math.sqrt(t))
 if f=="c":th+=-r*k*er*N(b)+q*s*eq*N(a);rho=k*t*er*N(b)
 else:th+=r*k*er*N(-b)-q*s*eq*N(-a);rho=-k*t*er*N(-b)
 return dict(delta=d,gamma=g,theta=th/365,vega=s*eq*phi(a)*math.sqrt(t),rho=rho)
def peak():
 if sys.platform!="win32":return None
 class P(ctypes.Structure):_fields_=[("cb",wt.DWORD),("pf",wt.DWORD),("peak",ctypes.c_size_t),("ws",ctypes.c_size_t),("rest",ctypes.c_size_t*6)]
 p=P();p.cb=ctypes.sizeof(P);ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.windll.kernel32.GetCurrentProcess(),ctypes.byref(p),p.cb);return int(p.peak)
def measure():
 if sys.platform!="win32" or sys.version_info[:2]!=(3,12):raise RuntimeError("Windows CPython 3.12 required")
 import QuantLib as ql
 from vollib.black_scholes_merton.greeks.analytical import delta as vd,gamma as vg,theta as vt,vega as vv,rho as vr
 from vollib.black_scholes_merton.implied_volatility import implied_volatility as iv
 today=ql.Date(2,1,2026);ql.Settings.instance().evaluationDate=today;dc=ql.Actual365Fixed();cal=ql.NullCalendar()
 cases=[(f,s,s*m,t,r,q,v) for f in ("c","p") for s in (50.,100.,200.) for m in (.7,.9,1.,1.1,1.3) for t in (1/365,7/365,30/365,.5,2.) for r in (-.05,0.,.05) for q in (0.,.03) for v in (.05,.2,.8)]
 abs_t=dict(delta=2e-7,gamma=2e-8,theta=2e-7,vega=2e-6,rho=2e-6);rel_t=dict(delta=2e-6,gamma=2e-5,theta=2e-5,vega=2e-5,rho=2e-5)
 stats={k:{"max_abs":0.,"over":0} for k in abs_t};qstats={k:{"max_abs":0.,"over":0} for k in abs_t}
 fd_over=0;fd_examples=[];iv_over=0;ql_iv_over=0;ql_iv_unsupported=0;ql_iv_examples=[];resid=0.;ql_resid=0.;bands=0;ql_bands=0;band_examples=[];bounds=0;unsupported=0;iv_unsupported=0;boundary_unsupported=0;iv_examples=[];iv_fail_examples=[];unsupported_examples=[]
 for f,s,k,t,r,q,v in cases:
  try:
   ref=analytic(f,s,k,t,r,v,q);got={"delta":vd(f,s,k,t,r,v,q),"gamma":vg(f,s,k,t,r,v,q),"theta":vt(f,s,k,t,r,v,q),"vega":vv(f,s,k,t,r,v,q)*100,"rho":vr(f,s,k,t,r,v,q)*100}
   calc=ql.BlackCalculator(ql.PlainVanillaPayoff(ql.Option.Call if f=="c" else ql.Option.Put,k),s*math.exp((r-q)*t),v*math.sqrt(t),math.exp(-r*t))
   qg={"delta":calc.delta(s),"gamma":calc.gamma(s),"theta":calc.theta(s,t)/365,"vega":calc.vega(t),"rho":calc.rho(t)}
   h=min(s*1e-3,.02*s*v*math.sqrt(t));ht=min(1e-5,t/8);hv=hr=1e-3
   P=lambda ss=s,tt=t,vv_=v,rr=r:price(f,ss,k,tt,rr,vv_,q)
   d1=lambda fn,x,step:(fn(x-2*step)-8*fn(x-step)+8*fn(x+step)-fn(x+2*step))/(12*step);d2=lambda fn,x,step:(-fn(x+2*step)+16*fn(x+step)-30*fn(x)+16*fn(x-step)-fn(x-2*step))/(12*step**2)
   fd={"delta":d1(lambda ss:P(ss=ss),s,h),"gamma":d2(lambda ss:P(ss=ss),s,h),"theta":-d1(lambda tt:P(tt=tt),t,ht)/365,"vega":d1(lambda xx:P(vv_=xx),v,hv),"rho":d1(lambda xx:P(rr=xx),r,hr)}
   for key in abs_t:
    for val,out,st in ((got[key],stats[key],stats),(qg[key],qstats[key],qstats)):
     e=abs(val-ref[key]);out["max_abs"]=max(out["max_abs"],e)
     if e>abs_t[key]+rel_t[key]*abs(ref[key]):out["over"]+=1
    if abs(fd[key]-ref[key])>abs_t[key]+rel_t[key]*abs(ref[key]):
     fd_over+=1
     if len(fd_examples)<10:fd_examples.append({"case":[f,s,k,t,r,q,v],"greek":key,"fd":fd[key],"analytic":ref[key],"abs_error":abs(fd[key]-ref[key])})
   p=price(f,s,k,t,r,v,q);lo=max(0,s*math.exp(-q*t)-k*math.exp(-r*t)) if f=="c" else max(0,k*math.exp(-r*t)-s*math.exp(-q*t));hi=s*math.exp(-q*t) if f=="c" else k*math.exp(-r*t)
   if p<lo-1e-10 or p>hi+1e-10:bounds+=1
   vega=analytic(f,s,k,t,r,v,q)["vega"]
   if min(p-lo,hi-p)<=1e-8 or abs(vega)<1e-4:
    boundary_unsupported+=1
   else:
    try:
     z=iv(p,s,k,t,r,q,f);err=abs(float(z)-v);iv_over+=int(err>1e-8);resid=max(resid,abs(price(f,s,k,t,r,float(z),q)-p))
     forward=s*math.exp((r-q)*t);discount=math.exp(-r*t);qz=float(ql.blackFormulaImpliedStdDev(ql.Option.Call if f=="c" else ql.Option.Put,k,forward,p,discount,0.0,v*math.sqrt(t),1e-12,200))/math.sqrt(t);qerr=abs(qz-v);ql_iv_over+=int(qerr>1e-8);ql_resid=max(ql_resid,abs(price(f,s,k,t,r,qz,q)-p))
     if qerr>1e-8 and len(ql_iv_examples)<10:ql_iv_examples.append({"case":[f,s,k,t,r,q,v],"iv":qz,"abs_error":qerr})
     if err>1e-8 and len(iv_fail_examples)<10:iv_fail_examples.append({"case":[f,s,k,t,r,q,v],"iv":float(z),"abs_error":err})
     vl=max(.02,.8*v);vh=min(1.2,1.2*v);bp=price(f,s,k,t,r,vl,q);ap=price(f,s,k,t,r,vh,q)
     if min(bp-lo,hi-bp)<=1e-8 or min(ap-lo,hi-ap)<=1e-8 or analytic(f,s,k,t,r,vl,q)["vega"]<1e-4 or analytic(f,s,k,t,r,vh,q)["vega"]<1e-4:boundary_unsupported+=1
     else:
      il=iv(bp,s,k,t,r,q,f);ih=iv(ap,s,k,t,r,q,f);qlil=float(ql.blackFormulaImpliedStdDev(ql.Option.Call if f=="c" else ql.Option.Put,k,forward,bp,discount,0.0,vl*math.sqrt(t),1e-12,200))/math.sqrt(t);qlia=float(ql.blackFormulaImpliedStdDev(ql.Option.Call if f=="c" else ql.Option.Put,k,forward,ap,discount,0.0,vh*math.sqrt(t),1e-12,200))/math.sqrt(t)
      if il>ih+1e-10 or abs(il-vl)>1e-8 or abs(ih-vh)>1e-8 or qlil>qlia+1e-10 or abs(qlil-vl)>1e-8 or abs(qlia-vh)>1e-8:
       bands+=1
       if len(band_examples)<10:band_examples.append({"case":[f,s,k,t,r,q,v],"vollib":[float(il),float(ih)],"quantlib":[qlil,qlia],"expected":[vl,vh]})
    except Exception as exc:
     iv_unsupported+=1
     if len(iv_examples)<10:iv_examples.append({"case":[f,s,k,t,r,q,v],"error":type(exc).__name__+":"+str(exc)[:180]})
  except Exception as exc:
   unsupported+=1
   if len(unsupported_examples)<10:unsupported_examples.append(type(exc).__name__+':'+str(exc)[:180])
 invalid=[]
 for f,p in (("c",-1.),("c",101.),("p",-1.)):
  try:iv(p,100.,100.,1.,.02,0.,f);invalid.append("ACCEPTED")
  except Exception:invalid.append("REJECTED")
 out={"stage":"OPR002_MEASUREMENT","environment":{"python":sys.version,"os":platform.platform(),"cpu_count":os.cpu_count(),"peak_working_set_bytes":peak() or None,"market_data":"NONE","orders":"NONE"},"cases":len(cases),"vollib":stats,"quantlib":qstats,"finite_difference_failures":fd_over,"finite_difference_examples":fd_examples,"unsupported":unsupported,"unsupported_examples":unsupported_examples,"no_arbitrage_violations":bounds,"iv_roundtrip_failures":iv_over,"iv_unsupported":iv_unsupported,"quantlib_iv_unsupported":ql_iv_unsupported,"quantlib_iv_failures":ql_iv_over,"quantlib_iv_examples":ql_iv_examples,"quantlib_price_residual":ql_resid,"iv_error_examples":iv_examples,"iv_roundtrip_examples":iv_fail_examples,"boundary_low_vega_unsupported":boundary_unsupported,"max_price_residual_usd_share":resid,"synthetic_bid_ask_band_failures":bands,"bid_ask_examples":band_examples,"invalid_price_results":invalid,"tolerances":{"abs":abs_t,"rel":rel_t,"iv":1e-8,"price_residual":1e-8,"bounds":1e-10,"iv_vega_floor":1e-4}}
 out["gate_pass"]=unsupported==0 and fd_over==0 and bounds==0 and iv_over==0 and iv_unsupported==0 and ql_iv_unsupported==0 and ql_iv_over==0 and bands==0 and resid<=1e-8 and ql_resid<=1e-8 and all(x["over"]==0 for x in stats.values()) and all(x["over"]==0 for x in qstats.values()) and all(x=="REJECTED" for x in invalid)
 print(json.dumps(out,sort_keys=True,default=str))
 if not out["gate_pass"]:raise RuntimeError("OPR002_TECHNICAL_GATE_FAILED")
def main():
 if sys.platform!="win32" or sys.version_info[:2]!=(3,12):raise RuntimeError("Windows CPython 3.12 required")
 with tempfile.TemporaryDirectory(prefix="opr002-") as td:
  d=pathlib.Path(td);rows=resolve(sys.executable,d/"resolution.json");scan(rows);venv=d/"venv";run([sys.executable,"-m","venv",str(venv)],120);py=str(venv/"Scripts"/"python.exe")
  lock=d/"resolved.lock";lock.write_text("".join(f'{x["name"]}=={x["version"]} --hash=sha256:{x["sha256"]}\n' for x in rows.values()),encoding="ascii")
  wheels=d/"wheels";wheels.mkdir();run([sys.executable,"-m","pip","--isolated","download","--index-url","https://pypi.org/simple","--no-cache-dir","--only-binary=:all:","--no-deps","--require-hashes","--dest",str(wheels),"-r",str(lock)],300)
  run([py,"-m","pip","--isolated","install","--no-index","--find-links",str(wheels),"--no-cache-dir","--only-binary=:all:","--no-deps","--require-hashes","-r",str(lock)],300);run([py,"-m","pip","check"],60)
  print(json.dumps({"stage":"INSTALL","count":len(rows),"pip_check":"PASS","resolved":rows},sort_keys=True));print(run([py,str(pathlib.Path(__file__).resolve()),"--measure"],600))
if __name__=="__main__":measure() if "--measure" in sys.argv else main()
