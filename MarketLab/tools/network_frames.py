"""Acquire US GAAP SEC XBRL frames, with rate limiting and restart support."""
from pathlib import Path
import time,urllib.request,urllib.error,concurrent.futures,threading,json,gzip,sys
cache=Path(sys.argv[1])/'frames'
cache.mkdir(parents=True,exist_ok=True)
tags=['RevenueFromContractWithCustomerExcludingAssessedTax','Revenues','OperatingIncomeLoss','NetIncomeLoss','PaymentsToAcquirePropertyPlantAndEquipment','NetCashProvidedByUsedInOperatingActivities','SalesRevenueNet','GrossProfit']
tags+=['PaymentsToAcquireProductiveAssets']
frames=[f'CY{y}' for y in range(2026,2008,-1)]+[f'CY{y}Q{q}' for y in range(2026,2013,-1) for q in range(4,0,-1)]
if '--extra' in sys.argv:
    frames=['CY2026Q4']+frames[:18]+frames[19:31]
taxonomy='us-gaap'
if '--ifrs' in sys.argv:
    taxonomy='ifrs-full'
    tags=['Revenue','ProfitLossFromOperatingActivities','ProfitLoss','PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities','CashFlowsFromUsedInOperatingActivities','GrossProfit']
    frames=[f'CY{y}' for y in range(2026,2016,-1)]
    cache=cache.parent/'ifrs'
    cache.mkdir(exist_ok=True)
lock=threading.Lock()
stop=threading.Event()
def get(pair):
    tag,frame=pair
    dst=cache/(tag+'_'+frame+'.json.gz')
    if dst.exists() or stop.is_set():return
    with lock:time.sleep(.37)
    if stop.is_set():return
    try:
        req=urllib.request.Request(f'https://data.sec.gov/api/xbrl/frames/{taxonomy}/{tag}/USD/{frame}.json',headers={'User-Agent':'MarketAtlas/1.0 personal financial research (local desktop, non-commercial)'})
        with urllib.request.urlopen(req,timeout=40) as r:b=r.read()
        data=json.loads(b)
        assert data['data']
        dst.write_bytes(gzip.compress(b,compresslevel=2))
        print(frame,tag,len(data['data']),flush=True)
    except Exception as e:
        print('error',tag,frame,e,flush=True)
        if getattr(e,'code',None) in (429,403):stop.set()
with concurrent.futures.ThreadPoolExecutor(4) as pool:
    list(pool.map(get,[(tag,f) for f in frames for tag in tags if ('--extra' not in sys.argv or tag==tags[-1] or f=='CY2026Q4') and ('Q' not in f or tag not in tags[4:6]+tags[8:] or f>='CY2019')]))
