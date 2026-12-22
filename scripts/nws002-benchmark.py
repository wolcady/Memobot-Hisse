import json, hashlib, statistics, time, os, subprocess
try:
 import resource
except ImportError:
 resource = None
from collections import Counter
import torch
from transformers import AutoTokenizer, AutoModelForSequenceClassification
from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer
from huggingface_hub import hf_hub_download
from importlib.metadata import version
DATA=json.load(open('docs/v6/fixtures/NWS-002-SYNTHETIC.json',encoding='utf-8'))['examples']
LABELS=['negative','neutral','positive']
MODELS={
 'FinTurkBERT':('ff112/FinTurkBERT','68f97fbdb0de043e7eb1f9a31b2f52d59eb64b2e',{'LABEL_0':'negative','LABEL_1':'neutral','LABEL_2':'positive'}),
 'FinBERT':('ProsusAI/finbert','0bc2ac10dda6929bcb1f77ccc43c7ec5c424f031',{'positive':'positive','negative':'negative','neutral':'neutral','LABEL_0':'positive','LABEL_1':'negative','LABEL_2':'neutral'})
}
def f1(gold,pred,label):
 tp=sum(g==label and p==label for g,p in zip(gold,pred)); fp=sum(g!=label and p==label for g,p in zip(gold,pred)); fn=sum(g==label and p!=label for g,p in zip(gold,pred)); return 2*tp/(2*tp+fp+fn) if 2*tp+fp+fn else 0
def metrics(rows,preds,ms):
 gold=[x['gold'] for x in rows]; acc=sum(a==b for a,b in zip(gold,preds))/len(gold)
 return {'n':len(gold),'accuracy':round(acc,4),'macro_f1':round(statistics.mean(f1(gold,preds,l) for l in LABELS),4),'per_label_recall':{l:round(sum(g==l and p==l for g,p in zip(gold,preds))/sum(g==l for g in gold),4) for l in LABELS},'matrix':{l:{p:sum(g==l and y==p for g,y in zip(gold,preds)) for p in LABELS} for l in LABELS},'median_batch_ms':round(statistics.median(ms),2)}

rule_rows=[json.loads(line) for line in subprocess.run(['node','scripts/nws002-rules.mjs'],capture_output=True,text=True,check=True).stdout.splitlines()]
results=[]
runtime={'python':__import__('sys').version.split()[0],'torch':torch.__version__,'transformers':version('transformers'),'vaderSentiment':version('vaderSentiment'),'cuda':torch.cuda.is_available(),'threads':torch.get_num_threads(),'fixture_sha256':hashlib.sha256(open('docs/v6/fixtures/NWS-002-SYNTHETIC.json','rb').read()).hexdigest()}
for lang in ('en','tr'):
 rows=[x for x in DATA if x['language']==lang]; texts=[x['text'] for x in rows]
 rb=next(x for x in rule_rows if x['language']==lang)
 # Existing production fact rules are evaluated by the paired Node helper; the low-coverage summary is reported directly.
 results.append({'model':'Existing fact rules','language':lang,'n':rb['n'],'coverage':rb['coverage'],'coverage_rate':round(rb['coverage_rate'],4),'abstain':rb['abstain'],'accuracy_all_examples':round(rb['accuracy_all_examples'],4),'macro_f1_abstain_as_error':round(rb['macro_f1_abstain_as_error'],4),'scope':'No sentiment classifier; exact factual templates from server/news/normalize.ts.'})
 va=SentimentIntensityAnalyzer(); vp=[]
 for x in texts:
  score=va.polarity_scores(x)['compound']; vp.append('positive' if score>=0.05 else 'negative' if score<=-0.05 else 'neutral')
 results.append({'model':'VADER','language':lang,**metrics(rows,vp,[0]),'caveat':'VADER original language/domain fit is English social text; Turkish row is out-of-domain diagnostic.'})
for name,(model_id,rev,labels) in MODELS.items():
 weight_path=hf_hub_download(model_id,'model.safetensors',revision=rev); weight_hash=hashlib.sha256(open(weight_path,'rb').read()).hexdigest(); weight_bytes=os.path.getsize(weight_path)
 tok=AutoTokenizer.from_pretrained(model_id,revision=rev); model=AutoModelForSequenceClassification.from_pretrained(model_id,revision=rev).eval()
 for lang in (('tr',) if name=='FinTurkBERT' else ('en',)):
  rows=[x for x in DATA if x['language']==lang]; texts=[x['text'] for x in rows]
  def infer():
   pred=[]
   with torch.inference_mode():
    for i in range(0,len(texts),8):
     batch=tok(texts[i:i+8],return_tensors='pt',padding=True,truncation=True,max_length=128)
     z=model(**batch).logits.argmax(-1).tolist()
     for j in z:
      label=model.config.id2label[j].lower(); pred.append(labels.get(label,labels.get(f'LABEL_{j}',label)))
   return pred
  infer(); timings=[]
  for _ in range(3):
   st=time.perf_counter(); preds=infer(); timings.append((time.perf_counter()-st)*1000)
  results.append({'model':name,'language':lang,'revision':rev,'weight_bytes':weight_bytes,'weight_sha256':weight_hash,**metrics(rows,preds,timings)})
 del model,tok
runtime['process_max_rss_mib']=round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,1) if resource else None
print(json.dumps({'runtime':runtime,'results':results},ensure_ascii=False,indent=2))
