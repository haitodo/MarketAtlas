"""Compressed daily bars per security. The immutable DuckDB is never patched."""
from datetime import date,timedelta
import gzip
import json
from collections import Counter
from tools.collect_prices import indicators, metadata, returns

KEYS=set(metadata())
INDEX='^GSPC'


def unpack(blob):
    return json.loads(gzip.decompress(blob)) if blob else {}


def save(db,t,cik,bars):
    if not bars:
        return
    db.execute('create table if not exists daily(ticker text, cik text, body blob, primary key(ticker,cik))')
    row=db.execute('select body from daily where ticker=? and cik=?',(t,cik)).fetchone()
    history=unpack(row[0]) if row else {}
    for day,b in bars.items():
        old=history.get(day)
        if old and abs(b[3]/old[3]-1)<.0001:
            b=[v if v is not None else prev for v,prev in zip(b,old,strict=True)]
        history[day]=b
    db.execute('insert or replace into daily values(?,?,?)',(t,cik,gzip.compress(
        json.dumps(history,separators=(',',':'),allow_nan=False).encode(),2)))


def calculate(db,ids):
    if not db.execute("select 1 from sqlite_master where name='daily'").fetchone():
        return {}
    bench=db.execute('select body from daily where ticker=? and cik=?',(INDEX,INDEX)).fetchone()
    index=unpack(bench[0]) if bench else {}
    # Use known trading days, not the last N observations of an illiquid company.
    samples={}
    calendar=set(index)
    for ticker,cik,blob in db.execute('select ticker,cik,body from daily'):
        if ids.get(ticker)==cik:
            samples[ticker]=blob
            calendar.update(unpack(blob))
    if not calendar:
        return {}
    days=sorted(calendar)[-253:]
    ref=returns([index[d][3] for d in days]) if len(days)==253 and all(d in index for d in days) else []
    prices={}
    for t,blob in samples.items():
        bars=unpack(blob)
        months={}
        for day,b in sorted(bars.items()):
            months[day[:7]]=[int(day.replace('-','')),b[3]]
        values={}
        if days[-1] in bars:
            window=[bars.get(d) for d in days]
            # A missing week must never be counted as one trading day.
            for i in range(len(days)-2,-1,-1):
                if (date.fromisoformat(days[i+1])-date.fromisoformat(days[i])).days>5:
                    window[i]=None
                    break
            values=indicators(window,ref)
        prices[t]=(values,list(months.values()),blob)
    return dict(day=days[-1],prices=prices,index=max(index,default=None),days=len(calendar))


def apply(data,history,packets):
    if not history:
        return data
    orig=data['finance']
    h=orig['network']['h'].copy()
    profiles=orig['profiles'].copy()
    rows=[]
    day=history['day']
    counts={k:0 for k in KEYS}
    classes=Counter(r.get('cik') for r in orig['rows'])
    for ref in orig['rows']:
        t=ref['ticker']
        values,months,blob=history['prices'].get(t,({},[],None))
        for key in values:
            counts[key]+=1
        r=dict(ref,values={k:v for k,v in ref['values'].items() if k not in KEYS})
        r['values'].update(values)
        rows.append(r)
        if not months:
            continue
        chart=h.get(t,dict(y=[],q=[],p=[]))
        prices={q[0]//100:q for q in chart.get('p',[])}
        for m in months:
            if m[0]>=prices.get(m[0]//100,[0])[0]:
                prices[m[0]//100]=m
        series=[]
        for month in sorted(prices):
            p=prices[month]
            if series and (not .5<p[1]/series[-1][1]<2 or
                    (date.fromisoformat(str(p[0]))-date.fromisoformat(str(series[-1][0]))).days>50):
                p=[*p[:2],1]
            series.append(p)
        h[t]=dict(chart,p=series)
        reports=packets.get(ref.get('cik'),{}).get('reports',[])
        if not reports or classes[ref.get('cik')]!=1 or data['market']['rows'][len(rows)-1]['kind']!='普通株等':
            continue
        bars=unpack(blob)
        caps={p[0]:p for p in profiles[t].get('caps',[])}
        for report in sorted(reports,key=lambda x:x['filed']):
            if report['currency']!='USD' or 'shares' not in report['current']:
                continue
            end=date.fromisoformat(report['end'])
            if report['end']>day or end.isoformat()<min(bars):
                continue
            count=report['current']['shares'][0]/1e6
            current=(r.get('dcf') or {}).get('shares')
            if not current or not .8<=count/current<=1.25:
                continue
            for offset in range(7):
                stamp=(end-timedelta(days=offset)).isoformat()
                if stamp in bars:
                    n=int(report['end'].replace('-',''))
                    caps[n]=[n,round(count*bars[stamp][3],6),int(stamp.replace('-','')),'end']
                    break
        if caps:
            profiles[t]=dict(profiles[t],caps=sorted(caps.values(),reverse=True))
    definitions=metadata()
    axes=[dict(a,count=counts[a['key']],source=f'保存日足 {day} / Yahoo Finance・CSV',
               method=f'{day} までの保存日足。欠測期間や大幅な価格不連続を含む期間は保留。'+
                   definitions[a['key']]['method'].split('。')[1]+'。')
          if a['key'] in KEYS else a for a in orig['axes']]
    live={a['key']:a for a in axes if a['key'] in KEYS}
    metrics=[dict(m,finance_count=a['count'],finance_method=a['method'],finance_source=a['source'])
             if (a:=live.get(m['metric_id'])) else m for m in data['metrics']]
    meta=dict(data['market']['meta'],historyDay=day,historyDays=history['days'],benchmarkDay=history['index'])
    return dict(data,market=dict(data['market'],meta=meta),metrics=metrics,
                finance=dict(orig,profiles=profiles,rows=rows,axes=axes,network=dict(orig['network'],h=h)))
