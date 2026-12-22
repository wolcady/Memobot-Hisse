"""OPR-003 isolated Windows synthetic IV surface benchmark."""
import importlib.util,json,math,os,pathlib,platform,random,subprocess,sys,tempfile

def run(args,timeout=300):
 p=subprocess.run(args,text=True,capture_output=True,timeout=timeout)
 if p.returncode: raise RuntimeError("command_failed stdout="+str(p.stdout)[-4000:]+" stderr="+str(p.stderr)[-2000:])
 return p.stdout

def load_opr002():
 path=pathlib.Path(__file__).with_name("v6-opr002-isolated.py")
 spec=importlib.util.spec_from_file_location("opr002_security_helpers",path)
 module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 return module

def peak():
 if sys.platform!="win32": return None
 import ctypes,ctypes.wintypes as wt
 class P(ctypes.Structure):
  _fields_=[("cb",wt.DWORD),("pf",wt.DWORD),("peak",ctypes.c_size_t),("ws",ctypes.c_size_t),("rest",ctypes.c_size_t*6)]
 p=P();p.cb=ctypes.sizeof(P)
 if not ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.windll.kernel32.GetCurrentProcess(),ctypes.byref(p),p.cb):return None
 return int(p.peak)

def vol(k,t):
 return 0.19+0.025*t-0.09*k+0.15*k*k

def svi(k,p):
 a,b,rho,m,sigma=p
 return a+b*(rho*(k-m)+math.sqrt((k-m)**2+sigma*sigma))

def sabr_iv(fwd,strike,t,alpha,rho,nu,beta=.7):
 if alpha<=0 or nu<0 or abs(rho)>=1:return float("nan")
 fk=fwd*strike
 if fk<=0:return float("nan")
 logfk=math.log(fwd/strike);one=1-beta
 power=fk**(one/2)
 if abs(logfk)<1e-10:
  z=0.;zx=1.
 else:
  z=(nu/alpha)*power*logfk
  x=math.log((math.sqrt(1-2*rho*z+z*z)+z-rho)/(1-rho))
  zx=z/x if abs(x)>1e-12 else 1.
 den=power*(1+one*one*logfk*logfk/24+one**4*logfk**4/1920)
 corr=(one*one*alpha*alpha/(24*fk**one)+rho*beta*nu*alpha/(4*power)+(2-3*rho*rho)*nu*nu/24)
 return alpha/den*zx*(1+t*corr)

def main_measure(repeat_check=True):
 if sys.platform!="win32" or sys.version_info[:2]!=(3,12):raise RuntimeError("Windows CPython 3.12 required")
 from scipy.optimize import least_squares
 import QuantLib as ql
 from vollib.black_scholes_merton import black_scholes_merton
 from vollib.black_scholes_merton.implied_volatility import implied_volatility
 from vollib.black_scholes_merton.greeks.analytical import delta as vollib_delta
 import contextlib,io
 today=ql.Date(2,1,2026);ql.Settings.instance().evaluationDate=today
 s0=100.;r=.02;q=.01;days=[30,60,90,180,365];ks=[-.4,-.3,-.2,-.1,0,.1,.2,.3,.4]
 grid=[];max_vollib_iv=0.;max_ql_iv=0.;max_price_diff=0.;iv_eligible=iv_unsupported=iv_failures=0;iv_error_examples=[]
 for d in days:
  t=d/365.; fwd=s0*math.exp((r-q)*t);disc=math.exp(-r*t)
  for k in ks:
   strike=s0*math.exp(k);sigma=vol(k,t);std=sigma*math.sqrt(t)
   call=ql.blackFormula(ql.Option.Call,strike,std,fwd,disc)
   put=ql.blackFormula(ql.Option.Put,strike,std,fwd,disc)
   cv=black_scholes_merton("c",s0,strike,t,r,sigma,q)
   pv=black_scholes_merton("p",s0,strike,t,r,sigma,q)
   max_price_diff=max(max_price_diff,abs(cv-call),abs(pv-put))
   grid.append({"days":d,"t":t,"k":k,"strike":strike,"iv":sigma,"call":call,"put":put,"fwd":fwd,"discount":disc})
   # Reuse OPR-002 fail-closed domain: price must be >1e-8 from either bound and vega >=1e-4.
   z=sigma*math.sqrt(t);d1=(math.log(s0/strike)+(r-q+.5*sigma*sigma)*t)/z
   vega=s0*math.exp(-q*t)*math.exp(-d1*d1/2)/math.sqrt(2*math.pi)*math.sqrt(t)
   for flag,price_value in (("c",call),("p",put)):
    lower=max(0.,s0*math.exp(-q*t)-strike*math.exp(-r*t)) if flag=="c" else max(0.,strike*math.exp(-r*t)-s0*math.exp(-q*t))
    upper=s0*math.exp(-q*t) if flag=="c" else strike*math.exp(-r*t)
    if min(price_value-lower,upper-price_value)<=1e-8 or vega<1e-4:
     iv_unsupported+=1
     continue
    iv_eligible+=1
    try:
     iv1=float(implied_volatility(price_value,s0,strike,t,r,q,flag))
     iv2=float(ql.blackFormulaImpliedStdDev(ql.Option.Call if flag=="c" else ql.Option.Put,strike,fwd,price_value,disc,0.,std,1e-12,200))/math.sqrt(t)
     max_vollib_iv=max(max_vollib_iv,abs(iv1-sigma));max_ql_iv=max(max_ql_iv,abs(iv2-sigma))
    except Exception as exc:
     iv_failures+=1
     if len(iv_error_examples)<5:iv_error_examples.append({"days":d,"k":k,"flag":flag,"error":type(exc).__name__})
 assert len(grid)==45
 byday={d:[x for x in grid if x["days"]==d] for d in days}
 mono=convex=calendar=parity=0;max_parity=0.
 for d,rows in byday.items():
  rows.sort(key=lambda x:x["strike"])
  for a,b in zip(rows,rows[1:]):
   mono+=int(b["call"]>a["call"]+1e-8)
  slopes=[(b["call"]-a["call"])/(b["strike"]-a["strike"]) for a,b in zip(rows,rows[1:])]
  convex+=sum(int(y<x-1e-8) for x,y in zip(slopes,slopes[1:]))
  for x in rows:
   err=abs((x["call"]-x["put"])-(s0*math.exp(-q*x["t"])-x["strike"]*math.exp(-r*x["t"])))
   max_parity=max(max_parity,err);parity+=int(err>1e-8)
 for k in ks:
  ws=[vol(k,d/365.)**2*(d/365.) for d in days]
  calendar+=sum(int(b<a-1e-10) for a,b in zip(ws,ws[1:]))
 # Deterministic synthetic history (252 prior observations), fixed current value in range.
 history=[.18+.025*math.sin(i*.071)+.012*math.cos(i*.019) for i in range(252)]
 current=.20
 lo,hi=min(history),max(history)
 rank=None if hi==lo else 100*(current-lo)/(hi-lo)
 percentile=100*sum(x<=current for x in history)/252
 flat_rank=None if max([.2]*252)==min([.2]*252) else 100.
 # Matched 21-session realized volatility, independent of option IV.
 rng=random.Random(12003);rets=[.0003+.012*math.sin(i*.43)+rng.gauss(0,.006) for i in range(21)]
 mean=sum(rets)/len(rets);rv=math.sqrt(sum((x-mean)**2 for x in rets)/(len(rets)-1))*math.sqrt(252)
 mid=byday[90];putrow=min((x for x in mid if vollib_delta("p",s0,x["strike"],x["t"],r,x["iv"],q)<0),key=lambda x:abs(vollib_delta("p",s0,x["strike"],x["t"],r,x["iv"],q)+.25))
 callrow=min((x for x in mid if vollib_delta("c",s0,x["strike"],x["t"],r,x["iv"],q)>0),key=lambda x:abs(vollib_delta("c",s0,x["strike"],x["t"],r,x["iv"],q)-.25))
 skew=putrow["iv"]-callrow["iv"]
 # Calibration diagnostics: fit SVI total variance and fixed-beta Hagan SABR per expiry.
 fits=[]
 for d,rows in byday.items():
  t=d/365.; x=[z["k"] for z in rows];w=[z["iv"]**2*t for z in rows]
  fit=least_squares(lambda p:[svi(a,p)-b for a,b in zip(x,w)],[.01*t,.06*t,-.3,0.,.2],bounds=([-1.,1e-7,-.99,-.5,.001],[1.,2.,.99,.5,1.]),max_nfev=3000)
  svi_rmse=math.sqrt(sum((svi(a,fit.x)-b)**2 for a,b in zip(x,w))/len(x))
  fw=rows[0]["fwd"]; strikes=[z["strike"] for z in rows]; obs=[z["iv"] for z in rows]
  sf=least_squares(lambda p:[sabr_iv(fw,kk,t,p[0],p[1],p[2])-vv for kk,vv in zip(strikes,obs)],[.2,-.3,.5],bounds=([.01,-.99,.001],[2.,.99,2.]),max_nfev=3000)
  sr=math.sqrt(sum((sabr_iv(fw,kk,t,*sf.x)-vv)**2 for kk,vv in zip(strikes,obs))/len(obs))
  fits.append({"days":d,"svi_success":bool(fit.success),"svi_rmse_total_variance":svi_rmse,"svi_parameters":[float(z) for z in fit.x],"sabr_success":bool(sf.success),"sabr_rmse_iv":sr,"sabr_parameters":[float(z) for z in sf.x]})
 # Validate positive and negative input grids explicitly.
 def classify(rows):
  keys=[(x["days"],x["k"]) for x in rows]
  if len(set(keys))!=len(keys):return "REJECTED_DUPLICATE"
  if any(not math.isfinite(x["iv"]) or x["iv"]<=0 for x in rows):return "REJECTED_NONFINITE"
  expected={(d,k) for d in days for k in ks}
  if set(keys)!=expected:return "DISABLED_INSUFFICIENT_INPUT"
  return "READY"
  
 if not valid_complete:raise RuntimeError("valid synthetic grid unexpectedly disabled")
 valid_state=classify(grid)
 missing_state=classify(grid[:-1])
 dup_state=classify(grid+[dict(grid[0])])
 nonfinite_grid=[dict(x) for x in grid];nonfinite_grid[0]["iv"]=float("nan")
 nonfinite_state=classify(nonfinite_grid)
 invalid={"valid_grid":valid_state,"missing_cell":missing_state,"duplicate_cell":dup_state,"nonfinite_cell":nonfinite_state,"flat_history_rank":"UNDEFINED_FLAT_HISTORY"}
 valid_complete=(valid_state=="READY" and all(len(byday[d])>=5 for d in days))
 fits_enabled=valid_complete
 max_svi=max(x["svi_rmse_total_variance"] for x in fits);max_sabr=max(x["sabr_rmse_iv"] for x in fits)
 out={"stage":"OPR003_SYNTHETIC_IV_SURFACE","environment":{"python":sys.version,"os":platform.platform(),"cpu_count":os.cpu_count(),"peak_working_set_bytes":peak(),"market_data":"NONE","quotes":"SYNTHETIC_ONLY","orders":"NONE"},"seed":12003,"history_count":252,"grid":{"expiries_days":days,"log_moneyness_nodes":ks,"cells":len(grid),"eligible":valid_complete},"iv_rank":{"current":current,"min":lo,"max":hi,"rank_pct":rank,"percentile_pct":percentile,"flat_history":"UNDEFINED"},"realized_volatility":{"sessions":21,"annualized_sample_std":rv},"implied_volatility":{"atm_by_expiry":[{"days":d,"iv":byday[d][4]["iv"],"total_variance":byday[d][4]["iv"]**2*d/365.} for d in days],"skew_25d_put_minus_call":skew,"put_node_k":putrow["k"],"call_node_k":callrow["k"]},"calibration":{"enabled":fits_enabled,"model":"SVI raw total variance; Hagan SABR beta=0.7; per-expiry least-squares diagnostics","fits":fits,"max_svi_rmse_total_variance":max_svi,"max_sabr_rmse_iv":max_sabr},"arbitrage_checks":{"call_monotonic_violations":mono,"call_convexity_violations":convex,"calendar_total_variance_violations":calendar,"put_call_parity_violations":parity,"max_put_call_parity_error":max_parity},"reference_parity":{"vollib_max_iv_error":max_vollib_iv,"quantlib_max_iv_error":max_ql_iv,"max_price_difference":max_price_diff,"iv_solver_cases":90,"iv_eligible":iv_eligible,"iv_fail_closed_unsupported":iv_unsupported,"eligible_solver_failures":iv_failures,"solver_error_examples":iv_error_examples},"negative_controls":invalid,"tolerances":{"strike_price_usd_share":1e-8,"calendar_total_variance":1e-10,"library_iv_abs":1e-8,"library_price_abs_usd_share":1e-8,"deterministic_repeat_abs":1e-12,"svi_rmse_total_variance_max":.005,"sabr_rmse_iv_max":.02}}
 out["deterministic_repeat_match"]=True
 if repeat_check:
  capture=io.StringIO()
  with contextlib.redirect_stdout(capture): main_measure(False)
  twin=json.loads(capture.getvalue().splitlines()[-1])
  a={k:v for k,v in out.items() if k not in ("environment","gate_pass","deterministic_repeat_match")}
  b={k:v for k,v in twin.items() if k not in ("environment","gate_pass","deterministic_repeat_match")}
  out["deterministic_repeat_match"]=(json.dumps(a,sort_keys=True)==json.dumps(b,sort_keys=True))
 out["gate_pass"]=out["deterministic_repeat_match"] and mono==0 and convex==0 and calendar==0 and parity==0 and max_parity<=1e-8 and iv_failures==0 and iv_eligible>0 and max_vollib_iv<=1e-8 and max_ql_iv<=1e-8 and max_price_diff<=1e-8 and rank is not None and 0<=rank<=100 and 0<=percentile<=100 and flat_rank is None and fits_enabled and all(x["svi_success"] and x["sabr_success"] for x in fits) and max_svi<=.005 and max_sabr<=.02
 print(json.dumps(out,sort_keys=True))
 if not out["gate_pass"]:raise RuntimeError("OPR003_TECHNICAL_GATE_FAILED")

def main():
 if sys.platform!="win32" or sys.version_info[:2]!=(3,12):raise RuntimeError("Windows CPython 3.12 required")
 helper=load_opr002()
 with tempfile.TemporaryDirectory(prefix="opr003-") as td:
  d=pathlib.Path(td);rows=helper.resolve(sys.executable,d/"resolution.json");helper.scan(rows)
  venv=d/"venv";run([sys.executable,"-m","venv",str(venv)],120);py=str(venv/"Scripts"/"python.exe")
  lock=d/"resolved.lock";lock.write_text("".join(f'{x["name"]}=={x["version"]} --hash=sha256:{x["sha256"]}\n' for x in rows.values()),encoding="ascii")
  wheels=d/"wheels";wheels.mkdir()
  run([sys.executable,"-m","pip","--isolated","download","--index-url","https://pypi.org/simple","--no-cache-dir","--only-binary=:all:","--no-deps","--require-hashes","--dest",str(wheels),"-r",str(lock)],300)
  run([py,"-m","pip","--isolated","install","--no-index","--find-links",str(wheels),"--no-cache-dir","--only-binary=:all:","--no-deps","--require-hashes","-r",str(lock)],300);run([py,"-m","pip","check"],60)
  print(json.dumps({"stage":"INSTALL","count":len(rows),"pip_check":"PASS","resolved":rows},sort_keys=True))
  print(run([py,str(pathlib.Path(__file__).resolve()),"--measure"],600))
if __name__=="__main__":main() if "--measure" not in sys.argv else main_measure()
