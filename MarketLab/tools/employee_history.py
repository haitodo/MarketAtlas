"""Personal research. Read public annual employee rows only, cached and rate limited. No account or paywalled data."""
from pathlib import Path
import email.utils
import concurrent.futures,datetime as dt,hashlib,html,json,re,sys,threading,time,urllib.request,urllib.error,urllib.robotparser
cache=Path(sys.argv[1])
out=cache/'headcount'
out.mkdir(parents=True,exist_ok=True)
ua='MarketAtlas/1.0 (AI agent, personal investment research)'
site='https://stockanalysis.com'
stop=threading.Event()
delay=3.0
missing=cache/'unavailable.txt'
skipped=set(missing.read_text('utf8').splitlines()) if missing.exists() else set()
pause=cache/'pause-until.txt'
def wait_for_source():
    if pause.is_file():
        remaining=float(pause.read_text())-time.time()
        if remaining>0:
            print('Backoff',round(remaining),'seconds',flush=True)
            time.sleep(remaining)
def stop_for_limit(error):
    stop.set()
    header=error.headers.get('Retry-After','')
    try:
        retry=time.time()+float(header) if header.isdigit() else email.utils.parsedate_to_datetime(header).timestamp()
    except Exception:retry=0
    resume=max(time.time()+300,retry)
    pause.write_text(str(resume))
    print('Request limit, Retry-After',header,'pause until',dt.datetime.fromtimestamp(resume),flush=True)
gate=threading.Lock()
rules=urllib.robotparser.RobotFileParser()
def fetch(url):
    req=urllib.request.Request(url,headers={'User-Agent':ua})
    with urllib.request.urlopen(req,timeout=22) as r:return r.read(700000)
def parse(raw,ticker,url):
    body=raw.decode('utf-8')
    title=html.unescape(re.search(r'<title>(.*?)</title>',body).group(1))
    m=re.search(r'^(.*?) \(([^)]+)\) Number of Employees',title)
    if not m or m[2].replace('-','.')!=ticker.replace('-','.'):raise ValueError(title)
    table=re.search(r'<tbody\b[^>]*>(.*?)</tbody>',body,re.S)
    if not table:raise ValueError('missing table')
    points={}
    for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>',table[1],re.S):
        tds=[html.unescape(re.sub('<[^>]+>','',v)).strip() for v in re.findall(r'<td\b[^>]*>(.*?)</td>',row,re.S)]
        if len(tds)<2 or not re.fullmatch(r'[\d,]+',tds[1]):continue
        try:date=dt.datetime.strptime(tds[0],'%b %d, %Y').date().isoformat()
        except ValueError:continue
        val=int(tds[1].replace(',',''))
        if '2009-01-01'<=date<='2026-12-14' and 0<val<5_000_000:
            points[date]=val if points.get(date,val)==val else None
    points={d:v for d,v in points.items() if v is not None}
    if not points:raise ValueError('no annual data')
    return dict(ticker=ticker,company=m[1],url=url,sha256=hashlib.sha256(raw).hexdigest(),rows=sorted(points.items()))
def get(t):
    if not re.fullmatch(r'[A-Z0-9.-]+',t) or stop.is_set():return
    name=out/(('_' if re.fullmatch('CON|AUX|PRN|NUL|COM[1-9]|LPT[1-9]',t) else '')+t+'.json')
    if name.is_file() or t in skipped:return
    url=site+'/stocks/'+t.lower().replace('.','-')+'/employees/'
    if not rules.can_fetch(ua,url):return
    try:
        with gate:time.sleep(delay)
        if stop.is_set():return
        local={'AAPL':'stock','NVDA':'nvtest','FN':'fntest'}.get(t)
        raw=(cache/local).read_bytes() if local and (cache/local).exists() else fetch(url)
        obj=parse(raw,t,url)
        name.write_text(json.dumps(obj),'utf8')
        print(t,len(obj['rows']),flush=True)
    except Exception as e:
        print(t,'error',str(e)[:120],flush=True)
        status=getattr(e,'code',None)
        if status==429:stop_for_limit(e)
        elif status==403:stop.set()
        elif status==404 or str(e)=='no annual data':
            with gate:
                with missing.open('a',encoding='utf8') as file:print(t,file=file)
if __name__=='__main__':
    wait_for_source()
    rules.parse(fetch(site+'/robots.txt').decode().splitlines())
    ds=json.loads(Path(sys.argv[2]).read_text('utf8'))
    market=ds['market']['rows']
    core='AAPL NVDA MSFT FN ORCL GOOGL AMZN AMD AVGO META ANET CRWV COHR LITE TSM VRT DELL INTC ASML MU PLTR SMCI ARM CRUS IBM TSLA CRM'.split()
    active={v for e in ds['finance']['network']['links'] if e[9]=='official' for v in e[:2]}
    seed=[s['ticker'] for s in ds['seed']]
    financials={r['ticker']:r['values'] for r in ds['finance']['rows']}
    ranked=sorted(market,key=lambda s:(-(s.get('cap') or 0),
        not any(k in financials.get(s['ticker'],{}) for k in ('employees','revenue','operating_income')),
        'acquisition' in s.get('name','').lower()))
    order=core+seed+[r['ticker'] for r in ranked if r['ticker'] in active or r.get('sp500')]+[r['ticker'] for r in ranked[:500]]
    tickers=set(r['ticker'] for r in market)
    if '--all' in sys.argv:order.extend(r['ticker'] for r in ranked)
    companies=[t for t in dict.fromkeys(order) if t in tickers]
    print(len(companies),'targets',flush=True)
    with concurrent.futures.ThreadPoolExecutor(4) as pool:list(pool.map(get,companies))
