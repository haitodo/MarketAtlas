"""Fetch recent or missing annual SEC Company Facts at <= 3 requests/s. Run with --cache DIR after collecting bulk files."""
import argparse,concurrent.futures,datetime as dt, json, gzip,hashlib,os, time,threading,urllib.request,urllib.error
from pathlib import Path
import duckdb
ROOT=Path(__file__).resolve().parents[1]
if __package__:
    from .fundamentals import ASOF, FIRST_YEAR
else:
    from fundamentals import ASOF, FIRST_YEAR
def candidates(cache):
    db=duckdb.connect()
    db.execute("set threads=3")
    sql=f"""with m as (select unnest(rows,recursive:=true) from read_json_auto(?)),
    z as (select m.ticker,c.cik::int cik,m.cap from m join read_csv_auto(?) c on replace(m.ticker,'.','-')=c.ticker),
    p as(select cik,max(period_end::date) e from read_parquet(?) where form in ('10-K','20-F','40-F') group by 1),
    s as(select cik::int cik,max(period_end) d from read_parquet(?) where period_end<='{ASOF}' group by 1)
    select cik,max(cap) cap from z left join p using(cik) left join s using(cik)
    where e is null or d>e+45 or e<'{FIRST_YEAR}-{ASOF[5:7]}-01'
    group by 1 order by cap desc nulls last,cik"""
    rows=db.execute(sql,[str(ROOT/'data/market.json'),str(cache/'companies.csv'),str(cache/'figfilings.parquet'),str(cache/'annual.parquet')]).fetchall()
    db.close()
    return [r[0] for r in rows]

def reduce_data(raw):
    info=json.loads(raw)
    result=[]
    for ns,concepts in info['facts'].items():
        if ns not in ('us-gaap','ifrs-full','dei'):continue
        for tag,el in concepts.items():
            for uom,items in el.get('units',{}).items():
                if not (len(uom)==3 or uom in ('shares','pure','employees','USD/shares')):continue
                for it in items:
                    if it.get('form') not in ('10-K','20-F','40-F','10-Q','10-K/A','20-F/A','40-F/A','10-Q/A'):continue
                    if it.get('filed','')>ASOF or it.get('end','')<f'{FIRST_YEAR-2}-{ASOF[5:7]}-01' or it['end']>it.get('filed',''):continue
                    if it.get('filed','') < f'{FIRST_YEAR}-01-01':continue
                    day=(dt.date.fromisoformat(it['end'])-dt.date.fromisoformat(it.get('start',it['end']))).days
                    q=0 if 'start' not in it else 4 if 349<=day<=380 else 1 if 74<=day<=105 else None
                    if q is None:continue
                    if it['form'].startswith('10-Q') and q==4:continue
                    result.append([it['accn'],it['form'],it['filed'],it['end'],q,ns,tag,uom,it['val']])
    return dict(cik=info['cik'],name=info.get('entityName'),sha256=hashlib.sha256(raw).hexdigest(),rows=result)
gate=threading.Lock()
next_at=0
cancel=threading.Event()
def download(cik,cache,agent):
    global next_at
    fn=cache/f'{cik:010}.json.gz'
    if fn.exists():return 'cached'
    url=f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010}.json'
    try:
        with gate:
            time.sleep(max(0,next_at-time.monotonic()))
            if cancel.is_set():return 'paused'
            next_at=time.monotonic()+0.37
        with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':agent,'Accept-Encoding':'gzip'}),timeout=35) as r:
            raw=r.read()
            if raw.startswith(b'\x1f\x8b'):raw=gzip.decompress(raw)
        data=reduce_data(raw)
        if int(data['cik'])!=cik:raise ValueError('CIK mismatch')
        tmp=fn.with_suffix('.tmp')
        tmp.write_bytes(gzip.compress(json.dumps(data,separators=(',',':')).encode(),compresslevel=1))
        tmp.replace(fn)
        return 'ok'
    except urllib.error.HTTPError as e:
        if e.code in (403,429):cancel.set()
        return str(e.code)
    except Exception as e:return str(e)[:90]
def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--cache',type=Path,required=True)
    ap.add_argument('--agent',default=os.environ.get('SEC_USER_AGENT','MarketAtlas/1.0 local desktop financial research'))
    args=ap.parse_args()
    cache=args.cache.resolve()
    dest=cache/'issuer'
    dest.mkdir(exist_ok=True)
    ciks=candidates(cache)
    print('Target',len(ciks),flush=True)
    counts={}
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        for i,res in enumerate(pool.map(lambda c:download(c,dest,args.agent),ciks)):
            counts[res]=counts.get(res,0)+1
            if i%30==0 or i==len(ciks)-1:
                (cache/'progress.txt').write_text(f'{i+1}/{len(ciks)} {counts}')
                print(i+1,counts,flush=True)
if __name__=='__main__':main()
