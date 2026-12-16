"""Extract votes on individually named director nominees from verified 8-K tables."""
import json, re, sys, html, hashlib, unicodedata
from pathlib import Path
import duckdb

root=Path(__file__).resolve().parents[1]/'data'
tmp=Path(sys.argv[1])
cache=tmp/'atlas-votes-v2'
cache.mkdir(exist_ok=True)
db=duckdb.connect(config={'threads':2,'memory_limit':'3GB'})
bios=json.loads((root/'leadership.json').read_text(encoding='utf8'))['byCik']
manual=json.loads((root/'leadership-review.json').read_text(encoding='utf8'))
names=json.loads((root/'leadership.json').read_text(encoding='utf8'))['bios']
for group in manual.values():
    for entry in group:
        if 'name' not in entry:entry['name']=names[entry['qid']]['name']
def norm(s):
    parts=re.findall('[a-z]+',unicodedata.normalize('NFKD',s.lower()).encode('ascii','ignore').decode())
    return [s for s in parts if s not in {'mr','mrs','ms','dr','phd','md','ceo','president','chairman','chair','jr','sr','iii','ii','iv','the','hon','director'}]
def match(n,people):
    words=norm(n)
    if not 2<=len(words)<=6:return
    names=[]
    for p in people:
        if ';' in p['name']:continue
        given=norm(p['name'])
        if p.get('filedName')==p['name'] and len(given)>=2:given=given[1:]+given[:1]
        if len(given)<2 or min(len(given[0]),len(given[-1]))<2:continue
        if (given[0],given[-1])!=(words[0],words[-1]):continue
        if len(words)>2 and len(given)>2 and words[1][0]!=given[1][0]:continue
        names.append(p['name'])
    return names[0] if len(names)==1 else None
def parse(t,people):
    header=None
    for line in html.unescape(t).splitlines():
        if '|' not in line:
            if len(line)>110:header=None
            continue
        line=re.sub('<[^>]+>|[*_]+',' ',line)
        cells=[' '.join(c.split()) for c in line.split('|') if c.strip()]
        s=' '.join(cells)
        if re.search(r'\bfor\b',s,re.I) and re.search('against|withheld|withhold',s,re.I):
            header=re.search(r'\bfor\b(?:\s+votes?)?\s+(against|withheld|withhold)\b',s,re.I)
            if re.search(r'\bagainst\b.*\bwith(?:held|hold)\b',s,re.I):
                header=None
            continue
        if not header or len(cells)<3:continue
        i=1 if re.fullmatch(r'[\d.()a-zA-Z]{1,4}',cells[0]) else 0
        if len(cells)<i+3 or not all(re.fullmatch('[0-9,]+',x)for x in cells[i+1:i+3]):continue
        name=match(cells[i],people)
        if not name:continue
        yes,no=[int(x.replace(',','')) for x in cells[i+1:i+3]]
        if yes<100 or 1900<=yes<=2100 or yes+no>10**12:continue
        yield name,yes,no,'反対' if header[1].lower()=='against' else '支持保留'
def batch(x):
    path=tmp/('atlas-'+Path(x['path']).name)
    output=cache/(path.name+'.json')
    if output.exists() or not path.exists() or path.stat().st_size!=x['bytes']:return
    assert hashlib.sha256(path.read_bytes()).hexdigest()==x['sha256']
    rows=db.execute("""select file_stem,parsed_md from read_parquet(?) where contains(left(parsed_md,400),'TYPE**: 8-K')
        and contains(parsed_md,'5.07') and length(parsed_md)<3000000""",[str(path)])
    result=[]
    while b:=rows.fetchmany(32):
        for a,t in b:
            h=t[:3000].replace('*','')
            def get(k):
                m=re.search(k+r':\s*(\S+)',h)
                return m[1] if m else ''
            c=get('CENTRAL INDEX KEY')
            if c not in bios or get('ACCESSION NUMBER')!=a:continue
            dt=get('FILED AS OF DATE')
            if not re.fullmatch('20260[456][0-3][0-9]',dt):continue
            dt=dt[:4]+'-'+dt[4:6]+'-'+dt[6:]
            group=manual.get(c,[])+[p for p in bios[c] if c not in manual or (p.get('founder') and p.get('qid') not in {q.get('qid') for q in manual[c]})]
            if not re.search(r'elect.{0,100}director|director.{0,100}elect',t,re.I):continue
            votes=set(parse(t,group))
            for n,y,no,kind in votes:
                if sum(v[0]==n for v in votes)!=1:continue
                result.append([c,n,dt,y,no,kind,a])
    output.write_text(json.dumps(result,ensure_ascii=False),encoding='utf8')
    print(path.name,len(result),flush=True)
for x in json.loads((root/'market-sources.json').read_text(encoding='utf8'))[28:57]:batch(x)
raw=[r for f in sorted(cache.glob('*.json')) for r in json.loads(f.read_text(encoding='utf8'))]
rows=list({(r[0],r[1]):r for r in sorted(raw) if not 1900<=r[3]<=2100}.values())
print('total',len(rows),len(set(x[0] for x in rows)))
(root/'director-votes.json').write_text(json.dumps(sorted(rows),ensure_ascii=False,separators=(',',':')),encoding='utf8')
