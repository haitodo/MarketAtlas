"""Rank candidate sentences, keep source identifiers. Patterns flag statements for review, never infer causality."""
from pathlib import Path
import json,sys,time,gzip,re,collections,hashlib,html
ai=re.compile(r'\b(?:a\.?i|gen[- ]?ai|ai-powered|gpt[- ]?[345]?|chatgpt|claude code|copilot|agentic ai|artificial intelligence|machine learning|large language model[s]?|llms?|generative ai|deep learning)\b')
key=re.compile(r'\bai\b|artificial intelligence|machine learning|deep learning|genai|copilot|chatgpt|language model|claude code|\bllms?\b|divest|dispos(?:al|ed) of|spin.off|outsourc|headcount|workforce|severance|restructur|discontinued operation|sold (?:the|our|its)|acqui(?:sition|red)|merger|raw material cost|average selling price|higher prices|pricing actions|sales volume|product mix')
# Explicitly distinguish plans, threats and statements about customer workflows.
risk=re.compile(r'\b(?:risks?|could|may|might|would|if|failure|fail to|potentially|uncertain|regulation[s]?|regulatory|laws|threats?|attacks?|cybersecurity|vulnerabilities|adversely|privacy|inaccurate|infringe|responsible ai|ethical|liability|risks? related|no assurance|misuse|unauthorized|unable to|prohibit|harmful|expose[ds]?|breaches|litigation)\b')
forward=re.compile(r'\b(?:intend\w*|expect\w*|future|plans?|planning|seek\w*|anticipate\w*|planned|aim\w*|believe|potential|goals?|will|would|targeting|explor\w+|emerging|evaluating|opportunit\w+|aspir\w+|can|looking to|looking ahead|prospect\w*|strategy|ambition|poised|designed to|intended to|our ability to|we do not|we have not|no current)\b')
external=re.compile(r'\b(?:customers?|clients?|consumers?|users?|developers? worldwide|investors?|businesses|organizations|enterprises|industry participants|advertisers|merchants|partners|patients|retailers)\b')
product=re.compile(r'\b(?:product\w*|service offerings|solution\w*|platforms?|customer[s]?|clients?|offerings|portfolio|enterprises|users?|commercialize|marketing technology|launched|introduce[ds]?|powered by|technology stack|ai features|ai assistants?)\b')
demand=re.compile(r'(?:(?:revenue|sales|orders|demand|backlog|growth|shipments|data center).{0,145}(?:\bai\b|artificial intelligence)|(?:\bai\b|artificial intelligence).{0,145}(?:revenue|sales|orders|demand|backlog|shipments|data center))')
uses=re.compile(r'\b(?:we (?:have |are |also |currently |now |actively |increasingly |successfully |continue to |already |further |began |use[sd]? to )*(?:use|used|using|utiliz\w+|employ\w*|incorporat\w+|integrat\w+|adopt\w+|deplo\w+|implement\w+|leverag\w+|automate\w*|harness\w+|appl(?:y|ied|ying)|embed\w*|rol(?:led|ling) out|built)|our use of|we have brought|we run|has deployed|has implemented|has leveraged|has adopted|is using|is leveraging|now use|by leveraging|through the use of|use ai|using ai)\b')
internal=re.compile(r'\b(?:internal(?:ly)?|our (?:own |day-to-day |business |core |internal |global )?(?:operations|processes|workflow\w*|engineers?|developers?|employees?|workforce|staff|colleagues|teams?|business|coding|manufacturing|workforce|production|customer service|customer support|contact centers?|supply chain|research and development|r&d|underwriting|sales force|expense|service agents|software development|claims|productivity|associates|facilities|systems|business processes|employees)|employee productivity|our operating efficiency|our operational efficiency|across the company|across our (?:organization|enterprise|company)|day-to-day operations|our people)\b')
process=re.compile(r'software development|code generation|code review|coding|workflow|contact center|call center|response time|handling time|support agents|customer (?:support|service|care)|software engineering|fraud|underwriting|quality (?:assurance|review|control)|claims processing|forecasting|demand planning|inventory management|supply chain|operations|workforce|labor|employee|automation|productivity|back.office|manufacturing|marketing efficiency|repetitive tasks|administrative|efficien|document review|procurement|streamlin|reduc\w* (?:the )?(?:time|costs|expenses)')
effect=re.compile(r'(?:(?:reduc(?:ed|tion)|sav(?:ed|ings)|cut|eliminat(?:ed|ion)|lowered|decreas(?:ed|e)|shortened|fewer|less|brought down).{0,95}(?:time|hour|minute|cost|expense|manual|labor|labour|workload|effort|error|per (?:call|case|transaction)|staff)|(?:boosted|increase[d]?|increasing|improv\w+|gains? in|enhanced|higher|greater|doubled|tripled).{0,62}(?:productiv|efficien|throughput|automation|accuracy)|(?:hours?|minutes?|costs?|time|workload|productivity|efficien\w+).{0,48}(?:sav(?:ed|ings)|increased|fell by|improved|gains?|reductions?|decreased|has risen)|(?:automated|handled|resolved|generated|processed).{0,34}\d+[\d.,]*\s*%|(?:productivity|efficiency|response time|handling time|cycle time|unit costs?|cost per|time to market).{0,42}\d+[\d.,]*\s*%)')
number=re.compile(r'\b\d[\d,.]*\s*(?:%|percent|bps|basis points|hours?|minutes?|seconds?|times|days?|x\b)|\$\s*\d[\d,.]*\s*(?:m\b|million|billion)|(?:hours?|minutes?|seconds?) (?:per|to) \d')
money=re.compile(r'(?:(?:revenue|sales|orders|growth|backlog).{0,65}(?:due to|driven by|reflected|rose|grew|increased|contributed|attributable|benefited|benefitted|generated)|(?:increased|drove|contributed|generated|growth in).{0,48}(?:revenue|sales|orders|backlog))')
other={
 '売却・分離':r'divest(?:ed|ment|iture)|sold (?:our|the|its) .{0,85}(?:operations|division|segment|business|interest|subsidiar)|(?:completed|closed|finalized|following|disposal|completion of).{0,46}(?:sale|disposition|spin.off|disposal) of|(?:classified|reported|presented|reflected|accounted for).{0,65}discontinued operations|completed (?:the |our )?spin.off',
 '外注':r'outsourc(?:ed|ing|e)|transferred.{0,80}(?:contractor|third.party)|staffing agenc|contract labor|professional employer organization',
 '人員再編':r'reduction in (?:our |the )?(?:headcount|workforce|force|personnel)|(?:lower|reduced|reducing|decrease in|decline in|reductions? (?:of|in)).{0,35}(?:headcount|employee[s]?|workforce|staffing)|(?:headcount|workforce|staff) (?:declined|fell|reduction|decreased)|(?:severance|restructuring) (?:charges?|expenses?|costs?|plans?|programs?|initiatives?)|employee termination benefits|involuntary termination',
 '買収・統合':r'(?:we |company |group |successfully |has |having |recently )acquired (?:a |the |all |an |[a-z]+[ ,.]|approximately)|(?:completed|closed|consummated|completion of|following|through|due to|impact of|result of|related to|primarily from|attributable to|driven by|reflecting).{0,40}(?:the |our )?(?:acquisition|merger|acquisitions|business combination)|(?:sales|revenues?|growth).{0,45}(?:from acquisitions|from the acquisition|acquired businesses|acquisition of|acquired companies)|(?:merger|acquisition) (?:was completed|closed|contributed)',
 '単価・数量・構成':r'(?:(?:driven by|due to|attributable to|result of|reflecting|resulted from).{0,72}(?:higher price|pricing actions|average selling prices?|product mix|higher volume|price increases|sales volume|favorable mix|lower (?:material|input|raw material) costs)|(?:higher|increased|favorable|lower).{0,27}(?:average selling prices?|product mix|sales volume|raw material costs))'
}
other={k:re.compile(r) for k,r in other.items()}
neg=re.compile(r'no (?:significant |material )?(?:acquisitions|restructuring|discontinued|divestitures)|proposed |possible |pending |anticipated |prior to (?:any|a) |hypothetical|would |might |could |may |if we |potential |disclaimer|intends to |has not |no assurance|not completed|in the event|if the |we expect|we plan|in the future')
def classification(x):
    if risk.search(x):return ('risk',1)
    own=bool(internal.search(x));worked=bool(uses.search(x));application=bool(process.search(x))
    out=bool(external.search(x)) and not re.search(r'(?:our )?customer (?:support|service|care|contact|experience|inquiries|interactions|requests|calls)|internal(?:ly)?|our employees|our engineers|our teams|our workforce|our operations',x)
    actual=bool(effect.search(x));use=own and (worked or application) or worked and application and not out
    if forward.search(x):return ('plan',6 if use else 2)
    if out and not own:use=False
    if use and not out and actual:
        if number.search(x):return ('metric',100)
        return ('effect',84)
    if use and not out:return ('adopt',60+7*own+4*worked+3*application)
    if demand.search(x) and money.search(x):return ('sales',53)
    if product.search(x) or out:return ('offer',27)
    if demand.search(x):return ('demand',25)
    return ('mention',9)
def trim(text,pat,size=410):
    if len(text)<=size:return text
    m=pat.search(text.lower());i=m.start() if m else 0
    a=max(0,min(i-150,len(text)-size));b=a+size
    return ('…' if a else '')+text[a:b]+('…' if b<len(text) else '')
split=re.compile(r'(?<=[.!?])\s+(?=[A-Z“"(\d])|\s+[•◦●]\s+')
def analyze(text):
    best={}; flags={};seen=set()
    def add(k,s,score):
        if score>best.get(k,[0])[0]:best[k]=[score,trim(s,ai)]
    for ln in text.splitlines():
        if len(ln)<28 or not key.search(ln.lower()):continue
        if len(ln)>45000:continue
        ln=html.unescape(re.sub(r'[\s|]+',' ',ln.replace('**','').replace('\u200b','').replace('\u00ad','').replace('<br>',' '))).strip('•#* |-')
        if len(ln)<30 or ln[:75] in seen:continue
        seen.add(ln[:75])
        seq=split.split(ln)
        for j,s in enumerate(seq):
            if len(s)<30 or len(s)>1900:continue
            x=s.lower()
            if not key.search(x):continue
            if ai.search(x):
                k,n=classification(x)
                add(k,s,n+(len(s)<390)*1.1)
                if k in ('adopt','mention','offer','effect') and j+1<len(seq) and len(seq[j+1])<390 and len(s)<320:
                    nxt=seq[j+1];nx=nxt.lower()
                    if re.match(r'(?:this |these |it |as a result|since |the (?:tool|system|technology|platform)|by doing so)',nx) and effect.search(nx):
                        k2,n2=classification(x+' '+nx)
                        if k2 in ('metric','effect'):add(k2,s+' '+nxt,n2+.5)
            if neg.search(x):continue
            for k,pat in other.items():
                if not pat.search(x):continue
                strength=1+2*bool(re.search(r'\b(?:2025|2026|this (?:quarter|year)|fiscal 202[56])\b',x))+2*bool(re.search('primarily|driven by|revenue|due to|employee|workforce|headcount|we |contributed|completed|reduction in',x))+int(bool(number.search(x)))
                if re.search(r'202[0-4]\b',x) and not re.search('2025|2026',x):strength-=2
                if strength>flags.get(k,[0])[0]:flags[k]=[strength,trim(s,pat,306)]
    return best,flags
def scan_one(arg):
    w,r=arg
    s=gzip.decompress((w/'doc'/(r[1]+'.gz')).read_bytes()).decode('utf8')
    best,flags=analyze(s)
    return [r,best,flags]
def run(w,watch):
    from concurrent.futures import ProcessPoolExecutor
    pool=ProcessPoolExecutor(5)
    root=w/'hits';root.mkdir(exist_ok=True)
    while True:
        for p in sorted((w/'index').glob('*.json'),reverse=True):
            dest=root/p.name
            if dest.exists():continue
            start=time.time()
            args=[(w,r) for r in json.loads(p.read_text('utf8'))]
            rows=list(pool.map(scan_one,args,chunksize=5))
            if not dest.exists():
                tmp=dest.with_suffix('.tmp')
                tmp.write_text(json.dumps(rows,ensure_ascii=False),'utf8')
                tmp.replace(dest)
            print(p.stem,len(rows),round(time.time()-start,1),flush=True)
        if not watch or (w/'endscan2').exists():break
        time.sleep(5)
    pool.shutdown()
if __name__=='__main__':run(Path(sys.argv[1]),'--watch' in sys.argv)
