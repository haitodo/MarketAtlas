"""Fetch individual SEC records for large issuers and the AI graph. Keep local cache."""
from pathlib import Path
import concurrent.futures,duckdb,gzip,json,sys,time,urllib.request,threading
cache=Path(sys.argv[1])
folder=cache/'issuers'
folder.mkdir(parents=True,exist_ok=True)
db=duckdb.connect(str(cache/'before.duckdb'),read_only=True)
targets="NVDA MSFT ORCL TSM AVGO AMD AMZN GOOGL META CRWV INTC SNPS ASML LITE COHR GLW AMKR MU TXN ANT SPCX ARM CBRS DELL ANET HPE VRT WDC STX ON MRVL AMAT TER UMC CEG TLN VST SMCI ETN PWR EQIX DLR CRUS PLTR CLS CIEN APH VSH ALAB APLD BE IREN NBIS SNDK KLAC LRCX ADBE CRM NOW ACN IBM NOK AAPL QCOM SBUX WMT"
ciks=db.execute("select distinct cik from finance_security join finance_market using(ticker) where cik is not null and (ticker in (select unnest(?)) or ticker in (select ticker from finance_market order by cap desc nulls last limit 105)) order by 1",[targets.split()]).fetchall()
db.close()
gate=threading.Lock()
stop=threading.Event()
def run(row):
    cik=row[0]
    file=folder/(cik+'.gz')
    if file.exists() or stop.is_set():return
    with gate:time.sleep(.51)
    if stop.is_set():return
    try:
        req=urllib.request.Request(f'https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json',headers={'User-Agent':'MarketAtlas/1.0 personal financial research (local desktop, non-commercial)'})
        with urllib.request.urlopen(req,timeout=55) as r: b=r.read()
        assert int(json.loads(b)['cik'])==int(cik)
        file.write_bytes(gzip.compress(b,compresslevel=2))
        print(cik,len(b),flush=True)
    except Exception as e:
        if getattr(e,'code',0) in (429,403):stop.set()
        print('error',cik,e,flush=True)
with concurrent.futures.ThreadPoolExecutor(3) as p:list(p.map(run,ciks))
