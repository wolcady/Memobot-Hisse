"""GOV-004: deterministic, read-only phase checkpoint and handoff drafts.
GitHub HEAD/run must be independently verified; no network, no runtime writes.
"""
import argparse
import copy
import hashlib
import json
from pathlib import Path
from jsonschema import Draft202012Validator
from v6_offline_schema import offline_validator
ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs" / "v6"
ACTIVE = {"OPEN", "IN_PROGRESS", "VALIDATING", "REOPENED"}
READ = ["DONANIM.md","AGENTS.md","docs/v6/RESOURCE_BASELINE.md","docs/v6/MASTER_PLAN.md","docs/v6/PLAN_SCOPE.json","docs/v6/PHASE_REGISTER.json","docs/v6/TASK_REGISTER.json","docs/v6/CROSS_PHASE_REGISTER.json","docs/v6/RISK_REGISTER.json","docs/v6/DECISION_LOG.json","docs/v6/CHECKPOINT.json","docs/v6/CROSS_PHASE_PROTOCOL.md","docs/v6/HANDOFF_PROTOCOL.md","docs/v6/CLOUD_BACKTEST_PROTOCOL.md","docs/v6/GOVERNANCE_PROTOCOL.md","docs/v6/CHANGE_LOG.json","docs/v6/TECH_DEBT_REGISTER.json","docs/v6/DEFERRAL_REGISTER.json","docs/v6/TASK_ID_LOCK.json","docs/v6/CI_POLICY.json","docs/v6/CI_EVIDENCE.json","docs/v6/CI_PROTOCOL.md","docs/v6/REPO_REVIEW_PROTOCOL.md","docs/v6/REPO_REGISTER.json","docs/v6/NOTION_TRACKING_PROTOCOL.md"]
def load(name):
    return json.loads((DOCS / name).read_text(encoding="utf-8"))
def need(ok, reason):
    if not ok:
        raise ValueError(reason)
def blob_sha(path):
    # Git stores LF for normalized text; tolerate Windows CRLF checkout.
    data = path.read_bytes().replace(b"\r\n", b"\n")
    return hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data).hexdigest()
def context():
    return (load("TASK_REGISTER.json")["records"],load("PHASE_REGISTER.json")["records"],load("CROSS_PHASE_REGISTER.json")["records"],load("CHECKPOINT.json"))
def verify_checkpoint(cp, tasks, phases, findings):
    schema=load("schemas/checkpoint.schema.json")
    Draft202012Validator.check_schema(schema)
    offline_validator(schema).validate(cp)
    t={x["id"]:x for x in tasks}; p={x["id"]:x for x in phases}
    need(cp["task_id"] in t and cp["phase_id"] in p and t[cp["task_id"]]["phase_id"]==cp["phase_id"],"checkpoint task/phase mismatch")
    need((cp["head_sha"] is None)==(cp["ci_run_id"] is None),"partial verified CI reference")
    if cp["head_sha"]:
        need(any(x["commit_sha"]==cp["head_sha"] and x["ci_run_id"]==cp["ci_run_id"] and x["status"]=="DONE" for x in tasks),"checkpoint lacks accepted task evidence")
    if cp["status"]=="DONE":
        need(t[cp["task_id"]]["status"]=="DONE","checkpoint claims unaccepted task")
    hw=cp["hardware"]; r=cp["resource_effect"]
    need(hw["last_recorded_blob_sha"]==blob_sha(ROOT / hw["reference"]),"hardware document changed: review and refresh checkpoint")
    need((ROOT / hw["resource_baseline"]).is_file(),"missing resource baseline")
    open_ids={x["id"] for x in findings if x["status"] in ACTIVE}
    need(set(hw["blocking_ids"]).issubset(open_ids),"hardware blocker missing or closed: refresh checkpoint")
    if hw["revision_status"]=="PENDING_CONFIRMATION":
        need(bool(hw["blocking_ids"]) and not hw["activation_allowed"],"pending hardware must block activation")
    if hw["activation_allowed"]:
        need(hw["revision_status"]=="CONFIRMED" and not hw["open_measurement_ids"] and not hw["blocking_ids"] and r["measurement"]=="PASS","activation lacks confirmation or measurement")
    if r["runtime_change"] and r["execution"] in ("LOCAL","HYBRID"):
        need(r["measurement"]!="NOT_APPLICABLE","local runtime change cannot waive measurement")
    return True
def phase_report(phase_id,tasks,phases,findings):
    p={x["id"]:x for x in phases}
    need(phase_id in p,"unknown phase")
    phase=p[phase_id]; by={t["id"]:t for t in tasks}
    own=[by[i] for i in phase["task_ids"]]
    incoming=[f for f in findings if f["target_phase_id"]==phase_id and f["status"] in ACTIVE]
    outgoing=[f for f in findings if by[f["source_task_id"]]["phase_id"]==phase_id and f["status"] in ACTIVE]
    prereq=[i for i in phase["dependencies"] if p[i]["status"]!="DONE"]
    incomplete=[t["id"] for t in own if t["status"]!="DONE"]
    blocked=[f["id"] for f in incoming if f["blocking"] or f["severity"] in ("HIGH","CRITICAL") or f["relation"]=="REQUIRES_RETEST"]
    next_phase=next((x for x in sorted(phases,key=lambda x:x["number"]) if x["number"]>phase["number"] and x["status"]!="DONE"),None)
    # Explicit user-approved return from UXF to the suspended BDA checkpoint.
    if phase_id=="V6-UXF" and p["V6-BDA"]["status"]!="DONE":
        next_phase=p["V6-BDA"]
    return {"phase_id":phase_id,"status":phase["status"],"entry_ready":not prereq,"missing_prerequisites":prereq,"done":len(own)-len(incomplete),"total":len(own),"incomplete":incomplete,"incoming":[f["id"] for f in incoming],"outgoing":[f["id"] for f in outgoing],"blocking":blocked,"closure_ready":not prereq and not incomplete and not incoming,"next_phase":next_phase["id"] if next_phase else None,"next_task":next((i for i in next_phase["task_ids"] if by[i]["status"]!="DONE"),None) if next_phase else None}
def render(phase_id,tasks,phases,findings,cp):
    report=phase_report(phase_id,tasks,phases,findings)
    p=next(x for x in phases if x["id"]==phase_id)
    own=[t for t in tasks if t["phase_id"]==phase_id]
    hw=cp["hardware"]; r=cp["resource_effect"]
    fmt=lambda a:", ".join(a) or "Yok"
    sha=cp["head_sha"] or "UNKNOWN"
    ci=str(cp["ci_run_id"]) if cp["ci_run_id"] else "UNKNOWN"
    ready=report["closure_ready"] and p["status"]=="DONE"
    target=report["next_phase"] or "Yok"
    first=report["next_task"] or "Yok"
    target_report=phase_report(target,tasks,phases,findings) if target!="Yok" else None
    state="DEVIR HAZIR (HEAD/CI tekrar teyit)" if ready else "TASLAK / KAPANIS ONAYLANMADI"
    lines=[f"# PHASE-{p['number']:02d}-CLOSE / HANDOFF — {state}",
    f"Plan: V1.1 | Faz: {phase_id} | Durum: {p['status']}",
    f"Base: {cp['base_sha']} | Main: {cp['main_sha'] or 'UNKNOWN'}",
    f"Son kabul edilmiş HEAD: {sha} | CI: {ci} | Deployed: {cp['deployed_sha'] or 'UNKNOWN'}",
    "HEAD/CI bu kayıt anındaki son kabul kanıtıdır; canlı repo doğrulaması değildir.",
    f"Giriş ön koşulları: {fmt(report['missing_prerequisites'])}",
    f"Tamamlanan: {report['done']}/{report['total']}; açık görev: {fmt(report['incomplete'])}",
    "## Görev kanıtları"]
    for t in own:
        lines.append(f"- {t['id']} {t['status']} | commit {t['commit_sha'] or 'UNKNOWN'} | CI {t['ci_run_id'] or 'UNKNOWN'} | kanıt: {fmt(t['evidence'])}")
    lines.extend(["## Çapraz faz",f"Incoming: {fmt(report['incoming'])}",f"Outgoing: {fmt(report['outgoing'])}",f"Blocker: {fmt(report['blocking'])}",
      "## Donanım ve kaynak",f"Donanım revizyonu: {hw['revision_status']} / {hw['last_recorded_blob_sha']}",f"Ölçüm blokları: {fmt(hw['open_measurement_ids'])}; donanım bulguları: {fmt(hw['blocking_ids'])}",f"Yerel aktivasyon: {hw['activation_allowed']}; çalışma yeri: {r['execution']}; kaynak ölçümü: {r['measurement']}; gerekçe: {r['reason']}; iki bot takvimi: {r['shared_schedule']}",
      "DONANIM.md: SSD/arşiv, Python 3.12, GPU/CPU fallback, ortak lease ve kaynak bütçeleri; değişiklikte yeniden doğrula. Laptop/özel çift bot testi WAIVED; hedef ölçüm kapısı korunur.",
      "## Operasyon / onay","Rollback referansı: son kabul edilmiş HEAD; gerçek restore/host kanıtı UNKNOWN, ayrıca doğrula. Ücret/entitlement kanıtı ilgili fazda. Main/deploy/public/risk/emir/model aktivasyonu ayrı açık onay.",
      "## Sonraki sohbet promptu",f"Hedef {target}; ilk görev {first}. {'Önce gerçek HEAD/main/CI ve kapanış kanıtını doğrula.' if ready else 'Bu taslakla sonraki fazı başlatma; önce mevcut fazı tamamla ve kabul et.'}",
      "Oku: "+fmt(READ)+"; önceki CLOSE/HANDOFF ve ilgili repo/deney/model/veri sicilleri.",
      "Model: varsayılan GPT-6.2 Sol Instant; rutin koordinasyon, kod/test, kayıt ve CI için Sol Medium kullanma veya önerme. Yalnız gerçekten gerekli karmaşık/kritik işte Instant yetersizse gerekçeli manuel Sol Medium öner; iş bitince Instant. Otomatik model geçişi varsayılmaz. V6-ADR-0019. Gerekliyse tek net komut: Şimdi GPT-6.2 Sol — Medium. Kritik iş bitince: Şimdi GPT-6.2 Sol — Instant. Kullanıcı manuel değiştirir. Devam = sıradaki somut işlem; aynı durum/özür tekrar edilmez; engel varsa nedeni ve gerekli eylemi bir kez belirt; tamamlanmış işi kanıt/commit/CI ile bildir. V6-ADR-0021.",
      "Haftalık kullanım bütçesi V6-ADR-0024: Instant varsayılan; kabul edilmiş işi tekrar inceleme/test etme. Zorunlu güncel kapılar korunarak doğrulanmış değişmemiş bağlamı yeniden kullan, ilgili ID/özet/hata satırlarını filtrele, araç ve kayıtları birleştir; gereksiz ayrı CI, sürekli polling veya alt-ajan yok. Kullanıcı bildirdiği kalan %50 altında kritik Medium için açık onay, %20 altında yeni yoğun iş için sor; otomatik kredi/yenileme yok, 0 TL. AGENTS.md protokolü bağlayıcı.",
      "Notion: görev öncesi mevcut kayıtları oku; her görev/durum/CI değişiminde mevcut görev, faz ve panoyu güncelle. GitHub doğrulanmış sicilleri otorite; erişim/yazma hatasını checkpoint ve devirde açık senkronizasyon olarak kaydet. START/CLOSE/HANDOFF ve yeni sohbet promptunda zorunlu. Hassas veri aktarma.",
      "CLOUD_BACKTEST_PROTOCOL.md: 6 saat hosted job hard limit, 60–120 dk hedef, kapasite, bounded partition/checkpoint/resume, tek-parça parite ve incomplete veto; GPU/CPU/cloud ve mevcut sınırlar; dinamik VRAM ayrı onay.",
      f"Hedef faz açık incoming: {fmt(target_report['incoming']) if target_report else 'Yok'}; ön koşullar: {fmt(target_report['missing_prerequisites']) if target_report else 'Yok'}.",
      "Her fazın Master Plan repo adaylarını incele ve yeni alternatifleri araştır. Yeni repo önerisinde amaç/katkı, mevcut çözüm, lisans/güvenlik/bakım, matematik/teknik, CPU/RAM/GPU/disk, yerel/bulut, diğer ajan/motor/faz etkisi, risk/alternatifleri sun; açık kullanıcı onayından önce entegrasyon yok. Onaylı adayları hedef görevde test et; REPO_REGISTER.json ve ilgili sicillere kanıt/ret gerekçesi yaz. Faz kapanışında tüm aday kararları ve açık onayları devret. REPO_REVIEW_PROTOCOL.md bağlayıcı.",
      "Sadece hedef görev. Blokeri çözmeden kapanış yok; CI fail/UNKNOWN ise yeni göreve geçme. Donanım teyitsizse yeni yerel aktivasyon yok. Kod repoda; kısa Türkçe commit/CI/kısıt/ilerleme raporu."])
    lines.extend(["## Açık yönetim kayıtları"] + [name+": "+fmt([r["id"] for r in load(name+".json")["records"] if r["status"] not in ("DONE","CLOSED","REJECTED","SUPERSEDED","ROLLED_BACK","WAIVED")]) for name in ("DECISION_LOG","RISK_REGISTER","BUG_REGISTER","CHANGE_LOG","TECH_DEBT_REGISTER","DEFERRAL_REGISTER")])
    return "\n".join(lines)+"\n"
def self_test():
    tasks,phases,findings,cp=context()
    verify_checkpoint(cp,tasks,phases,findings)
    # Synthetic fixture isolates future actual statuses.
    ts=copy.deepcopy(tasks); ps=copy.deepcopy(phases)
    for t in ts:
        if t["phase_id"]=="V6-GOV":
            t["status"]="DONE" if t["id"].endswith(("001","002","003")) else "PLANNED"
        elif t["phase_id"]=="V6-AUD":
            t["status"]="PLANNED"
    next(x for x in ps if x["id"]=="V6-AUD")["status"]="PLANNED"
    next(x for x in ps if x["id"]=="V6-GOV")["status"]="IN_PROGRESS"
    report=phase_report("V6-GOV",ts,ps,findings)
    need(report["done"]==3 and not report["closure_ready"] and report["next_phase"]=="V6-AUD","open GOV draft")
    need("TASLAK" in render("V6-GOV",ts,ps,findings,cp),"draft guard")
    for t in ts:
        if t["phase_id"]=="V6-GOV":
            t["status"]="DONE"
    next(x for x in ps if x["id"]=="V6-GOV")["status"]="DONE"
    need(phase_report("V6-GOV",ts,ps,findings)["closure_ready"],"closed GOV fixture")
    need(phase_report("V6-AUD",ts,ps,findings)["entry_ready"],"AUD dry-run")
    text=render("V6-GOV",ts,ps,findings,cp)
    need("DEVIR HAZIR" in text and "V6-AUD-001" in text and hw_text(cp) in text,"handoff content")
    need("REPO_REVIEW_PROTOCOL.md" in text and "REPO_REGISTER.json" in text and "açık kullanıcı onayından önce entegrasyon yok" in text,"repo review handoff missing")
    need("NOTION_TRACKING_PROTOCOL.md" in text and "Notion: görev öncesi" in text and "her görev/durum/CI" in text,"Notion handoff rule missing")
    need("V6-ADR-0024" in text and "kalan %50" in text and "%20 altında" in text,"usage conservation handoff rule missing")
    need("GPT-6.2 Sol Instant" in text and "Sol Medium kullanma" in text and "V6-ADR-0019" in text and "V6-ADR-0021" in text and "Şimdi GPT-6.2 Sol — Medium" in text and "Şimdi GPT-6.2 Sol — Instant" in text and "Devam = sıradaki somut işlem" in text,"adaptive model handoff rule missing")
    if next(x for x in ps if x["id"]=="V6-BDA")["status"]!="DONE":
        need(phase_report("V6-UXF",ts,ps,findings)["next_phase"]=="V6-BDA","UXF must return to unfinished BDA")
    def reject(v):
        try:
            verify_checkpoint(v,tasks,phases,findings)
        except (ValueError,__import__("jsonschema").ValidationError):
            return
        raise AssertionError("invalid checkpoint accepted")
    for change in (
        lambda v:v.update(phase_id="V6-GOV" if v["phase_id"]!="V6-GOV" else "V6-AUD"),
        lambda v:v.update(ci_run_id=None),
        lambda v:v.update(head_sha="f"*40),
        lambda v:v["hardware"].update(last_recorded_blob_sha="0"*40),
        lambda v:v["hardware"].update(activation_allowed=True,revision_status="PENDING_CONFIRMATION"),
        lambda v:v["hardware"].update(blocking_ids=["V6-XPH-9999"]),
    ):
        bad=copy.deepcopy(cp); change(bad); reject(bad)
    print("V6 GOV-004 PASS: checkpoint, open/closed phase dry-run, AUD entry, hardware gate; six negative checks.")
def hw_text(cp):
    return cp["hardware"]["last_recorded_blob_sha"]
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("command",choices=["verify","checkpoint","report","handoff","self-test"])
    parser.add_argument("--phase")
    args=parser.parse_args()
    if args.command=="self-test":
        self_test(); return
    tasks,phases,findings,cp=context()
    verify_checkpoint(cp,tasks,phases,findings)
    phase=args.phase or cp["phase_id"]
    if args.command=="verify":
        print("Checkpoint valid; external HEAD/CI verification still required.")
    elif args.command=="checkpoint":
        print(json.dumps(cp,ensure_ascii=True,indent=2))
    elif args.command=="report":
        print(json.dumps(phase_report(phase,tasks,phases,findings),ensure_ascii=True,indent=2))
    else:
        print(render(phase,tasks,phases,findings,cp))
if __name__=="__main__":
    import sys
    if hasattr(sys.stdout,"reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    main()
