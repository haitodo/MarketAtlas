"""Collect attributed evidence from SHA-verified SEC filings. Run from MarketLab."""
import collections, hashlib, html, json, re, sys
from pathlib import Path
import duckdb

folder=Path(sys.argv[1])
cache=folder/'atlas-evidence'
cache.mkdir(exist_ok=True)
db=duckdb.connect(config={'threads':2,'memory_limit':'3GB'})
base=json.loads(Path('data/leadership.json').read_text(encoding='utf8'))['byCik']
review=json.loads(Path('data/leadership-review.json').read_text(encoding='utf8'))
people={}
for cik,group in base.items():
    if cik in review:continue
    for p in group:
        parts=(p.get('filedName') or '').split()
        if len(parts)>=2:
            last,first=parts[:2]
        else:
            parts=p['name'].split()
            if len(parts)<2:continue
            first,last=parts[0],parts[-1]
        if len(last)<3 or len(first)<2:continue
        full=r'\b'+re.escape(first)+r'(?:\s+[a-z]\.?)?\s+'+re.escape(last)+r'\b'
        people[cik,p['name']]=(full,re.escape(last),p)
def clean(t):
    t=re.sub(r'!\[.*?\]\(.*?\)|<[^>]{1,100}>|[*|#_]+|-{3,}',' ',t)
    return ' '.join(html.unescape(t).split())
def clipped(t,n=440):
    if len(t)<=n:return t
    end=t.rfind('. ',90,n)
    return t[:end+1] if end>=90 else t[:n].rsplit(' ',1)[0]+'…'
def quote(t,full):
    title=r'(?:chief executive officer|CEO)\b'
    who=rf'(?:(?:said|added|commented|noted|stated|explained)\s+(?:Dr\. |Mr\. |Ms\. )?{full}[^.!?]{{0,65}}{title}|{full}.{{0,65}}?{title}.{{0,45}}?(?:said|commented|noted|stated|added))'
    hits=[]
    for m in re.finditer(who,t,re.I):
        left=t[max(0,m.start()-1800):m.start()].rstrip()
        right=t[m.end():m.end()+1800]
        bef=re.search(r'[“"]([^“”"]{55,1700})[”"]\s*,?$',left)
        aft=re.match(r'[^“”".]{0,90}[“"]([^“”"]{55,1700})[”"]',right)
        for q in (bef,aft):
            if not q:continue
            body=q[1].strip().rstrip(',')
            if not re.search(r'\b(we|our|I)\b',body,re.I):continue
            strategy=bool(re.search(r'\b(strategy|priority|priorities|committed to|we focus|our focus|we aim|our mission|we intend|we plan|we believe|our vision|our goal|long.term|we continue to invest)\b',body[:370],re.I))
            hits.append((strategy,clipped(body)))
    return max(hits,default=None)
def proxy(t,full,last):
    matches=list(re.finditer(full,t,re.I))
    if not matches:return {}
    out={}
    for m in re.finditer(rf'\b(?:Mr\. |Ms\. |Mrs\. |Dr\. |{full[:-2][:-len(last)]}){last}\b',t,re.I):
        z=t[m.start():m.start()+660]
        if not re.search(r'\b(?:chief executive officer|CEO|president|chairman|founder)\b',z[:330],re.I):continue
        if re.search(r'^.{0,78}\b(?:has served|has been|served|joined|was appointed|co-founded|founded|became|has held|previously served|was named|began|is our)\b',z,re.I) and re.search(r'(?:19|20)\d\d\b',z[:340]) and not re.search(r'\b(?:compensation|incentive|salary|bonus|PSU|vote|awards?|payout|independent director)\b',z[:300],re.I):
            out.setdefault('bio',clipped(z))
        if re.search(r'brings to (?:our |the )?board|qualified to serve|valuable (?:experience|insight|perspective)|qualif(?:y|ies) (?:him|her)|provides (?:the |our )?board|invaluable|extensive (?:experience|knowledge)|unique (?:insight|perspective)|deep (?:understanding|knowledge)',z[:280],re.I):
            out.setdefault('board',clipped(z))
    return out

def process(x):
    path=folder/('atlas-'+Path(x['path']).name)
    output=cache/(path.name+'.json')
    if output.exists() or not path.exists() or path.stat().st_size!=x['bytes']:return
    assert hashlib.sha256(path.read_bytes()).hexdigest()==x['sha256']
    result=[]
    idx=collections.defaultdict(list)
    for k,v in people.items():idx[k[0]].append((k[1],*v))
    rows=db.execute(r"""select file_stem,parsed_md from read_parquet(?)
        where regexp_matches(left(parsed_md,400),'TYPE..: (DEF 14A|8-K|6-K|10-K|20-F)\s')
        and length(parsed_md)<8000000""",[str(path)])
    while batch:=rows.fetchmany(24):
        for acc,t in batch:
            h=t[:2600].replace('*','')
            def field(key):
                m=re.search(key+r':\s*([^\n\r]+)',h)
                return m[1].strip() if m else ''
            cik=field('CENTRAL INDEX KEY')
            if cik not in idx or field('ACCESSION NUMBER')!=acc:continue
            form=field('CONFORMED SUBMISSION TYPE')
            dt=field('FILED AS OF DATE')
            day=dt[:4]+'-'+dt[4:6]+'-'+dt[6:]
            if not re.fullmatch(r'\d{8}',dt) or day>'2026-12-15':continue
            if form in ('8-K','6-K') and not re.search(r'\b(said|commented|stated|noted|added)\b',t,re.I):continue
            body=clean(t)
            for name,full,last,p in idx[cik]:
                if not re.search(full,body,re.I):continue
                if form in ('8-K','6-K'):
                    if not p.get('filed') or day>p['filed']:continue
                    hit=quote(body,full)
                    data={('policy' if hit[0] else 'speech'):hit[1]} if hit else {}
                else:
                    data=proxy(body,full,last)
                if data:result.append([cik,name,day,form,acc,data])
    output.write_text(json.dumps(result,ensure_ascii=False),encoding='utf8')
    print(path.name,len(result),flush=True)
for x in json.loads(Path('data/market-sources.json').read_text(encoding='utf8'))[8:14]+json.loads(Path('data/market-sources.json').read_text(encoding='utf8'))[28:46]:
    process(x)

# Link historical positions by reporting-owner CIK, and keep the SEC filing for each observation.
def history():
    ids=db.execute("""select distinct accession,lpad(issuer_cik,10,'0'),owner,lpad(owner_cik,10,'0')
        from read_parquet(?) where form='4' and filed>='2026-01-01'""",[str(folder/'marketatlas-form4-20261215.parquet')]).fetchall()
    lookup={(a,c,n):pid for a,c,n,pid in ids}
    linked=collections.defaultdict(list)
    for (c,n),(_,_,p) in people.items():
        pid=lookup.get((p.get('accession'),c,p.get('filedName')))
        if pid:linked[pid].append((c,n,p['filed']))
    db.execute("create temp table ids(pid varchar)")
    db.executemany("insert into ids values (?)",[(i,) for i in linked])
    records=db.execute("""select person_cik,issuer_cik,issuer_ticker,title_class,role_class,filed,accession
        from read_parquet(?) join ids on person_cik=pid
        where filed between '2006-01-01' and '2026-06-30' order by filed,accession""",[str(folder/'atlas-roles.parquet')]).fetchall()
    labels={'CEO':'CEO','CFO':'CFO','CHAIR':'会長','PRESIDENT':'社長','COO':'COO','CTO_CIO':'CTO・CIO','GC_LEGAL':'法務責任者'}
    output=collections.defaultdict(dict)
    for pid,company,ticker,title,roles,date,acc in records:
        label=labels.get(title) if 'OFFICER' in roles else None
        if not label and 'DIRECTOR' in roles:label='取締役'
        if not label or not ticker or not re.fullmatch(r'\d{10}-\d\d-\d{6}',acc):continue
        for c,n,limit in linked[pid]:
            if date>=limit:continue
            key=company,label
            rows=output[c,n]
            if key not in rows:rows[key]=[date,ticker,label,company,acc]
    result=[]
    for (c,n),group in output.items():
        rows=sorted(group.values(),reverse=True)
        if rows:result.append([c,n,rows[:8]])
    (cache/'roles.index').write_text(json.dumps(result,ensure_ascii=False),encoding='utf8')
    print('historical records',len(result))
if not (cache/'roles.index').exists():history()

def archived():
    from datetime import datetime
    with duckdb.connect('data/market_lab.duckdb',read_only=True) as atlas:
        symbols=dict(atlas.execute("select ticker,cik from finance_security").fetchall())
    idx=collections.defaultdict(list)
    for (cik,n),(full,last,p) in people.items():
        if p.get('filed'):idx[cik].append((n,full))
    releases=db.execute("""select episode_id,left(press_release_8k_body,900),left(press_release_ex991,9500)
        from read_parquet(?) where press_release_ex991 is not null and press_release_8k_body is not null""",[str(folder/'atlas-press.parquet')])
    data=[]
    while batch:=releases.fetchmany(150):
        for episode,header,t in batch:
            symbol=episode.split('_')[0]
            cik=symbols.get(symbol)
            if cik not in idx:continue
            date=re.search(r'Date of report.{0,95}?([a-z]{3,9} \d{1,2}, \d{4})',header,re.I)
            if not date or date[1] not in t[:2700]:continue
            try:day=datetime.strptime(date[1],'%B %d, %Y').date().isoformat()
            except ValueError:continue
            if not '2016'<=day<'2026':continue
            for n,full in idx[cik]:
                if not re.search(full,t,re.I):continue
                hit=quote(clean(t),full)
                if hit:data.append([cik,n,day,'8-K',None,{('policy' if hit[0] else 'speech'):hit[1]}])
    (cache/'archive.index').write_text(json.dumps(data,ensure_ascii=False),encoding='utf8')
    print('archive',len(data))
if not (cache/'archive.index').exists():archived()

def pack():
    from datetime import date,timedelta
    result={}
    def link(c,a):
        return f"https://www.sec.gov/Archives/edgar/data/{int(c)}/{a.replace('-','')}/{a}-index.htm"
    def add(c,n,key,item):
        if (c,n) not in people or c in review:return
        row=result.setdefault(c,{}).setdefault(n,{}).setdefault(key,[])
        if not any(e[2]==item[2] for e in row):row.append(item)
    for c,n,records in json.loads((cache/'roles.index').read_text(encoding='utf8')):
        for dt,symbol,title,issuer,a in records:
            if not re.fullmatch(r'[A-Z0-9.:-]{1,12}',symbol) or symbol in ('NONE','N/A','NA','NULL','TBD'):continue
            add(c,n,'history',[dt,'SEC · '+symbol,('当社' if c==issuer else '他社')+' · '+title+'の記録',link(issuer,a)])
    rows=json.loads((cache/'archive.index').read_text(encoding='utf8'))
    for file in sorted(cache.glob('atlas-sfd*.json')):
        rows.extend(json.loads(file.read_text(encoding='utf8')))
    surnames=collections.Counter(v[1].lower() for v in people.values())
    for c,n,dt,form,a,items in sorted(rows,key=lambda row:row[2],reverse=True):
        if (c,n) not in people:continue
        full,last,p=people[c,n]
        if a:
            url=link(c,a)
            label=form+' · 提出日'
        else:
            day=date.fromisoformat(dt)
            url=f'https://www.sec.gov/edgar/search/#/dateRange=custom&ciks={c}&startdt={day-timedelta(days=2)}&enddt={day+timedelta(days=7)}&forms=8-K'
            label='SEC検索 · 報告日'
        for k,t in items.items():
            if k in ('bio','board'):
                if surnames[last.lower()]>1 and not re.search(full,t,re.I):continue
                t=re.split(r'\s*(?: : | \\ | \| | Professional highlights| [A-Z][a-z]+ [A-Z][a-z]+ has served| [A-Z][a-z]+ [A-Z]\. [A-Z][a-z]+, )',t)[0]
                t=re.sub(r'\s+(?:Mr|Dr|Mrs|Ms)\.$','',t)
                if len(t)<85 or re.search(r'\b(?:NEO|CAP|PSUs?|payout|compensation|pay ratio|incentive|awards?|nominees? for election)\b',t,re.I):continue
                if k=='board' and not re.search(r'qualified|qualifies|qualify|experience|expertise|insights?|knowledge|understanding|perspective|invaluable',t,re.I):continue
                if k=='bio' and not re.search(r'\b(?:19|20)\d\d\b',t):continue
            if k=='policy' and not re.search(r'priorit|strateg|committed to|focus|we aim|mission|we intend|we plan|our vision|our goal|continue to invest|long.term (?:growth|value|objective)',t,re.I):k='speech'
            if k in ('policy','speech') and len(t)<50:continue
            add(c,n,k,[dt,label,t,url])
    for g in result.values():
        for items in g.values():
            for k,v in items.items():
                v.sort(reverse=True)
                del v[{'history':8,'speech':3,'policy':3,'board':1,'bio':1}[k]:]
    out=Path('data/leadership-evidence.json')
    out.write_text(json.dumps(dict(asOf='2026-12-15',byCik=result),ensure_ascii=False,separators=(',',':')),encoding='utf8')
    print('issuers',len(result))
    for k in ('history','bio','board','policy','speech'):
        print(k,sum(any(k in p for p in g.values())for g in result.values()),sum(len(p.get(k,[]))for g in result.values()for p in g.values()))
pack()
