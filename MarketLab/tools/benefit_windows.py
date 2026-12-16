"""Price windows around each selected filing. Same issuer excluded; sector medians on common trading dates."""
from collections import defaultdict
from datetime import date
import numpy as np
def windows(db,rows):
    dates=[d[0] for d in db.execute("""select distinct date from network_daily
         where ticker='MSFT' and date between '2025-08-15' and '2026-12-11' order by date""").fetchall()]
    from bisect import bisect_left
    dmap={v:i for i,v in enumerate(dates)}
    ids={r['ticker']:i for i,r in enumerate(rows)}
    sectors=defaultdict(dict)
    for r in rows:
        if r['sector'] and r['cik']:sectors[r['sector']].setdefault(r['cik'],ids[r['ticker']])
    raw=db.execute("""select ticker,date,close from network_daily where date between '2025-08-15' and '2026-12-11'
         and close>0 and volume>0""")
    price=np.full((len(rows),len(dates)),np.nan)
    while batch:=raw.fetchmany(25000):
        for t,d,x in batch:
            if t in ids and d in dmap:price[ids[t],dmap[d]]=x
    ratio=price[:,1:]/price[:,:-1]
    breaks=np.cumsum(np.column_stack((np.zeros(len(rows)),~((ratio>0.5)&(ratio<2)))),axis=1)
    buckets=defaultdict(list)
    for r in rows:
        r.update(path=[],before_date=None,after_date=None,return_20d=None,excess_20d=None,sector_20d=None,sector_n=None)
        f=r.get('event_date')
        if not f:continue
        day=date.fromisoformat(f)
        k=bisect_left(dates,day)-1
        if k<0 or (day-dates[k]).days>6 or not np.isfinite(price[ids[r['ticker']],k]):continue
        r['before_date']=dates[k].isoformat()
        buckets[k,r['sector']].append(r)
    for (base,sector),targets in buckets.items():
        mask=sectors[sector]
        member=np.array(list(mask.values()),dtype='int32')
        indexes=np.arange(max(0,base-20),min(len(dates),base+21))
        def changes(arr):
            ok=breaks[arr[:,None],indexes]==breaks[arr,base][:,None]
            return np.where(ok,(price[arr[:,None],indexes]/price[arr,base][:,None]-1)*100,np.nan)
        panel=changes(member)
        pops=changes(np.array([ids[r['ticker']] for r in targets]))
        for r,vals in zip(targets,pops):
            peers=panel[member!=mask.get(r['cik'],-1)] if r['cik'] else panel[:0]
            nums=np.sum(np.isfinite(peers),axis=0)
            med=np.full(len(indexes),np.nan)
            if (nums>=10).any():med[nums>=10]=np.nanmedian(peers[:,nums>=10],axis=0)
            for idx,x,m,n in zip(indexes,vals,med,nums):
                if not np.isfinite(x):continue
                dt=dates[idx].isoformat()
                stock=round(float(x),4);other=round(float(m),4) if np.isfinite(m) else None
                r['path'].append([int(idx-base),dt,stock,other,int(n)])
                if idx-base==20:
                    r.update(after_date=dt,return_20d=stock,sector_20d=other,sector_n=int(n),
                             excess_20d=round(stock-other,4) if other is not None else None)
    return rows
