"""Validation and bounded failover. Never publish a severely degraded bulk response."""
from datetime import date
import math
from urllib.error import HTTPError
from . import estimates,quotes

ERRORS=(OSError,ValueError,TypeError,KeyError,IndexError,AttributeError,OverflowError)


def valid(kind,rec,old,today):
    try:
        day=rec['day' if kind=='quotes' else 'observed']
        age=(today-date.fromisoformat(day)).days
        if not -1<=age<=(7 if kind=='quotes' else 45):
            return False
        if kind=='quotes':
            if not quotes.positive(rec['price']) or rec['price']>1e9 or not quotes.positive(rec['stamp']):
                return False
            if rec.get('volume') is not None and (not math.isfinite(rec['volume']) or not 0<=rec['volume']<=1e16):
                return False
            if old and (old['stamp']>rec['stamp'] or day<old['day']):
                return False
            for d,bar in rec.get('bars',{}).items():
                if (d>day or len(bar)!=5 or not quotes.positive(bar[3]) or bar[3]>1e9
                        or any(x is not None and (not quotes.positive(x) or x>1e16) for x in bar)):
                    return False
            return not old or .1<rec['price']/old['price']<10
        return (not old or old['observed']<=day) and any(
            quotes.positive(rec.get(k,{}).get('avg')) and quotes.positive(rec[k].get('n'))
            and rec[k].get('currency') for k in ('current','next'))
    except ERRORS:
        return False


def assess(kind,valid_count,total,previous,transport_errors):
    bad=total-valid_count
    # Analyst forecasts legitimately do not exist for many securities.
    floor=max(total*(.85 if kind=='quotes' else .15),previous*.85)
    if not valid_count or valid_count<floor:
        return dict(error=f'取得率が低下（{valid_count:,} / {total:,}）。前回値を維持しました。',
                    status='failed',failed=bad)
    missing=bad if kind=='quotes' else transport_errors
    return dict(error='',status='partial' if missing else 'ok',failed=missing,
                uncovered=bad if kind=='estimates' else 0)


def collect(owner,kind,focus,period,primary):
    view=owner.view
    symbols=sorted(view.allowed,key=lambda t:(t!=focus,t))
    prices=kind=='quotes'
    previous=view.store.observations(view.ids)[kind]
    if not prices:
        previous={**view.current[0]['finance'].get('estimates',{}),**previous}
    size=quotes.BATCH if prices else 12
    good={}
    checked=set()
    halt=''
    streak=0
    alternate=0
    reference=None
    today=date.today()
    def check(batch,records):
        for t in batch:
            if t not in records:
                continue
            v=records[t]
            if not prices and v is None:
                checked.add(t)
            elif valid(kind,v,previous.get(t),today):
                good[t]=v
                checked.add(t)
    # Only unconfirmed symbols are retried. Explicit access restrictions stop the feed.
    for attempt in range(2):
        pending=[t for t in symbols if t not in checked]
        if not pending or halt:
            break
        streak=0
        for i in range(0,len(pending),size):
            if owner.stop.is_set():
                return {},dict(error='停止しました。',status='failed')
            batch=pending[i:i+size]
            before=len(checked)
            try:
                result=primary(batch,period,view.anchors) if prices else primary(batch)
                check(batch,result)
            except HTTPError as exc:
                if exc.code in (403,429):
                    halt=f'配信制限 HTTP {exc.code}'
                    break
            except ERRORS:
                pass
            streak=0 if len(checked)>before else streak+1
            owner.progress=dict(done=i+len(batch),count=len(good),total=len(pending),retry=bool(attempt))
            if streak>=4:
                break
            owner.stop.wait(.2)
    if not halt and not owner.stop.is_set():
        streak=0
        for t in symbols:
            if t in checked or owner.stop.is_set():
                continue
            try:
                if prices:
                    if reference is None:
                        reference=quotes.chart('SPY',period)
                    rec=quotes.chart_quote(t,period,view.anchors,reference)
                else:
                    rec=estimates.trend(t)
                check([t],{t:rec})
                alternate+=int(t in good)
            except HTTPError as exc:
                if exc.code in (401,403,429):
                    halt=f'代替配信の利用制限 HTTP {exc.code}'
                    break
            except ERRORS:
                pass
            streak=0 if t in checked else streak+1
            if streak>=4:
                break
            owner.progress=dict(done=len(checked),count=len(good),total=len(symbols),retry=True)
            owner.stop.wait(.25)
    result=assess(kind,len(good),len(symbols),len(previous),len(symbols)-len(checked))
    result.update(count=len(good),done=len(checked),alternate=alternate,
                  missing=[t for t in symbols if t not in checked])
    if halt:
        result['warning']=halt
    if prices and not result['error'] and any(v.get('bars') for v in good.values()) and not halt:
        try:
            good['^GSPC']={'bars':quotes.bars(quotes.chart('^GSPC','1y'))}
        except ERRORS:
            result['warning']='S&P 500 を取得できないため不足期間のβは保留'
    return good,result
