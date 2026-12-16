"""Extract relevant filings only. Local input directory contains legal public corpus snapshots, never served."""
from pathlib import Path
import duckdb,re,sys,gzip,json,time,datetime,html,os
def read_batches(f,sfd):
    import pyarrow.parquet as pq
    cols=['file_stem','parsed_md'] if sfd else ['accession','form_type','cik','filed_date','period','documents']
    pattern=re.compile(r'TYPE\*\*: (10-K|10-Q|20-F|40-F|8-K|6-K)\s')
    for b in pq.ParquetFile(f).iter_batches(columns=cols,batch_size=36,use_threads=False):
        rows=[]
        for i in range(len(b)):
            if sfd:
                raw=b[1][i].as_py()
                if not raw or not 3600<=len(raw)<=12000000 or not pattern.search(raw[:440]):continue
                rows.append((b[0][i].as_py(),raw))
            else:
                form=b[1][i].as_py()
                if form not in annual|{'10-Q','8-K','6-K'}:continue
                rows.append((b[0][i].as_py(),form,b[2][i].as_py(),str(b[3][i].as_py()),b[4][i].as_py(),b[5][i].as_py()))
        yield rows
root=Path(__file__).resolve().parents[1]
annual={'10-K','20-F','40-F'}
results=re.compile(r'(?i)(?:results of operations and financial condition|(?:announc\w+|report\w+|release\w+|financial).{0,90}(?:quarter|year|financial|operating|business|earnings|annual).{0,80}results|financial statements for the (?:year|quarter)|financial results|income statements|earnings release|earnings call|results for the (?:quarter|year)|quarter.{0,30}earnings)')
clean=re.compile(r'(?is)<(script|style|ix:header|ix:hidden|noscript)\b.*?</\1\s*>')
def plaintext(t):
    t=clean.sub(' ',t)
    t=re.sub(r'</?(?:span|b|strong|i|em|font|ix:[a-z]+)\b[^>]*>','',t,flags=re.I)
    t=re.sub(r'</(?:p|div|tr|h[1-6])\s*>','\n',t,flags=re.I)
    return html.unescape(re.sub(r'<[^>]{1,12000}>',' ',t))
def extract(c,w,f,issuers,acc):
    sfd=f.name.startswith('sfd-')
    files=f.name+'.json'
    out=w/'doc'
    meta=w/'index'/files
    if meta.exists():return
    rows=[]
    for batch in read_batches(f,sfd):
        for row in batch:
            a=row[0]
            if not re.fullmatch(r'\d{10}-\d{2}-\d{6}',a):continue
            if sfd:
                text=row[1];head=text[:3400].replace('*','')
                def get(k):
                    m=re.search(re.escape(k)+r':\s*([^\s]+)',head)
                    return m[1] if m else ''
                if get('ACCESSION NUMBER')!=a:continue
                cik=get('CENTRAL INDEX KEY').zfill(10)
                form=get('CONFORMED SUBMISSION TYPE');day=get('FILED AS OF DATE')
                period=get('CONFORMED PERIOD OF REPORT')
                if len(day)==8:day=day[:4]+'-'+day[4:6]+'-'+day[6:]
            else:
                a,form,cik,day,period,ds=row
                cik=str(cik).zfill(10)
            if a in acc:cik=acc[a]
            if cik not in issuers or not '2025-10-01'<=day<='2026-12-14':continue
            if not sfd:
                parts=[d['text'] for d in ds if d.get('text') and not d.get('is_binary') and (d.get('type')==form or str(d.get('type')).startswith('EX-99'))]
                text=plaintext('\n'.join(parts))
            if len(text)<3600:continue
            if form in ('8-K','6-K') and not results.search(text[:45000]):continue
            if form in annual and len(text)<14000:continue
            if form=='10-Q' and len(text)<17000:continue
            # The header is never used as evidence.
            source='SFD' if sfd else 'FEED'
            path=out/(a+'.gz')
            path.write_bytes(gzip.compress(text.encode('utf8'),compresslevel=1))
            rows.append([cik,a,day,form,str(period or ''),len(text),source])
    meta.write_text(json.dumps(rows),'utf8')
    print(f.name,len(rows),sum(v[3] in annual for v in rows),flush=True)
def run(w,watch):
    for k in ['doc','index']:(w/k).mkdir(exist_ok=True)
    c=duckdb.connect()
    c.execute("set threads=2;set memory_limit='2200MB';set preserve_insertion_order=false")
    d=duckdb.connect(str(root/'data/market_lab.duckdb'),read_only=True)
    pairs=d.execute("select distinct cik,url from finance_security where cik is not null").fetchall()
    d.close()
    issuers={a for a,b in pairs};acc={b.split('/')[-1][:20]:a for a,b in pairs if b}
    while True:
        inputs=sorted(p for p in (w/'raw').glob('*/*.parquet') if (p.stem.startswith('sfd-') and '--feed' not in sys.argv) or (p.stem.isdigit() and '--sfd' not in sys.argv))
        for f in inputs:
            if not (w/'index'/(f.name+'.json')).exists():
                try:extract(c,w,f,issuers,acc)
                except Exception as ex:print('ERROR',f.name,str(ex)[:145],flush=True)
        if not watch or (w/'finish3').exists():break
        time.sleep(4)
if __name__=='__main__':run(Path(sys.argv[1]),'--watch' in sys.argv)
