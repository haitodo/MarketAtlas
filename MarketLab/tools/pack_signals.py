"""Compact and cite short snippets. Run on private extraction scratch, not needed to serve the app."""
from pathlib import Path
import json,gzip,collections,sys,re,html
root=Path(__file__).resolve().parents[1]
labels=dict(metric='効果の記載候補',effect='効果の記載候補',adopt='利用の記載候補',sales='需要の記載候補',demand='需要の記載候補',offer='製品・顧客',mention='言及のみ',plan='計画・検討',risk='リスク・制度',none='関連語なし')
def url(cik,a):return 'https://www.sec.gov/Archives/edgar/data/'+str(int(cik))+'/'+a.replace('-','')+'/'+a+'-index.htm'
def cite(row,text,topic):
    cik,a,day,form,period,n,source=row
    return dict(a=a,d=day,f=form,u=url(cik,a),text=text,tag=topic,via=source)
def excerpt(w,row,term):
    raw=gzip.decompress((w/'doc'/(row[1]+'.gz')).read_bytes()).decode()
    s=' '.join(html.unescape(re.sub(r'<[^<>]{1,100}>',' ',raw.replace('**','').replace('\u00ad','').replace('\u200b','').replace('|',' '))).split())
    ix=s.lower().find(term.lower())
    if ix<0:raise ValueError((row[1],term))
    lo=max(0,ix-72);hi=ix+max(len(term),340)
    return '…'+s[lo:hi]+'…'
def pack(w):
    outputs=w/'project'/'MarketLab'/'data' if (w/'project').exists() else root/'data'
    fin={v['ticker']:v for v in json.loads((w/'fund.json').read_bytes())}
    manual={};group=collections.defaultdict(list)
    for p in sorted((w/'hits').glob('*.json')):
        for row,b,g in json.loads(p.read_bytes()):group[row[0]].append((row,b,g))
    for line in (w/'choices.txt').read_text('utf8').splitlines():
        if not line:continue
        t,k,suffix,term,note,other,tag,orgterm=line.split('|')
        cik=fin[t]['cik']
        rows=[r for r,b,g in group[cik] if r[1].endswith(suffix)]
        if len(rows)!=1:raise ValueError((t,suffix,rows))
        r=rows[0];selected=cite(r,excerpt(w,r,term),'AI')
        sec=cite(r,excerpt(w,r,orgterm),tag) if orgterm else None
        manual[cik]=dict(primary=selected,kind=k,note=note,other=other,flag=tag,secondary=sec)
    (outputs/'reviewed-market.json').write_text(json.dumps(manual,ensure_ascii=False,indent=1),'utf8')
    docs=[]
    for cik,items in sorted(group.items()):
        for row,b,g in items:
            _,a,day,form,period,n,src=row
            # Compact evidence at filing level, preserving the best matching sentence per topic.
            best=max(((score,k,text) for k,(score,text) in b.items()),default=(0,'none',''))
            score,k,text=best
            docs.append([*row,k,score,text,{f:pair for f,pair in g.items() if pair[0]>=2}])
    docs=list({v[1]:v for v in docs}.values())
    out=outputs/'market-passages.json.gz'
    out.write_bytes(gzip.compress(json.dumps(docs,ensure_ascii=False,separators=(',',':')).encode(),compresslevel=6,mtime=0))
    print('checked',len(manual),'firms',len(group),'filings',len(docs),'MB',round(out.stat().st_size/1e6,2))
if __name__=='__main__':pack(Path(sys.argv[1]))
