"""Strict UTF-8 interchange format, shared by the desktop UI and scheduled imports."""
import csv
from datetime import date, datetime, timezone
import io
import math
import re
from urllib.request import Request, urlopen
from . import estimates
from .config import policy
from .sec_feed import ACCESSION, REGULAR

LIMIT=32_000_000
COLUMNS={
    'directory':'ticker,cik,name,kind,exchange,sector,industry,price,cap,day,country',
    'caps':'ticker,cik,day,currency,cap',
    'quotes':'ticker,cik,day,close,volume,open,high,low',
    'earnings':'ticker,cik,end,filed,form,accession,frequency,currency,sales,op,net,cfo,capex,cash,debt,shares,equity,repurchase,dividend',
    'estimates':'ticker,cik,observed,currency,year_ago,current,next,current_n,next_n,period_end',
}
FIELDS='sales op net cfo capex cash debt shares equity repurchase dividend'.split()


def download(url):
    with urlopen(Request(url,headers={'User-Agent':'MarketAtlas/1.0'}),timeout=45) as r:
        if not r.geturl().startswith('https://'):
            raise ValueError('HTTPSが必要です。')
        return r.read(LIMIT+1)


def number(x,positive=False):
    if not x:
        return None
    v=float(x)
    if not math.isfinite(v) or abs(v)>1e20 or positive and v<=0:
        raise ValueError('金額・数量が不正です。')
    return v


def iso(day,today):
    d=date.fromisoformat(day)
    if d.isoformat()!=day or d>today or d.year<1900:
        raise ValueError('日付が不正です。')
    return day


def parse(kind,blob,view,today=None):
    today=today or date.today()
    if not blob or len(blob)>LIMIT or kind not in COLUMNS:
        raise ValueError('CSVの種類・容量を確認してください。上限32MBです。')
    aliases=policy().get('columns',{}).get(kind,{})
    rows=csv.DictReader(io.StringIO(blob.decode('utf-8-sig'),newline=''))
    if not rows.fieldnames or len(set(rows.fieldnames))!=len(rows.fieldnames):
        raise ValueError('列名が空または重複しています。')
    doc={}
    days=set()
    seen=set()
    for i,line in enumerate(rows,2):
        try:
            if None in line or None in line.values():
                raise ValueError('列数が一致しません。')
            r={k:line.get(aliases.get(k,k),'').strip() for k in COLUMNS[kind].split(',')}
            t=r['ticker'].upper()
            if not re.fullmatch(r'[A-Z0-9.-]{1,15}',t) and not (kind=='quotes' and t=='^GSPC'):
                raise ValueError('銘柄記号が不正です。')
            cik=r['cik']
            if cik:
                if not re.fullmatch(r'[0-9]{1,10}',cik) or not int(cik):
                    raise ValueError('CIKが不正です。')
                cik=cik.zfill(10)
            if kind!='directory' and t!='^GSPC' and (not cik or view.ids.get(t)!=cik):
                raise ValueError('名簿にない記号またはCIK不一致です。')
            if kind in ('directory','estimates','caps') and t in doc:
                raise ValueError('銘柄が重複しています。')
            if kind in ('directory','quotes'):
                day=iso(r['day'],today)
                days.add(day)
            if kind=='directory':
                if not r['name'] or r['kind'] not in ('普通株等','ADR等','SPAC候補','区分要確認'):
                    raise ValueError('社名・株式区分を確認してください。')
                row=dict(ticker=t,kind=r['kind'],name=r['name'],price=number(r['price'],True),
                         cap=number(r['cap'],True),volume=None,change=None,ipoYear=None,sp500=None,matched=True)
                row.update({k:r[k] or None for k in ('industry','sector','exchange','country')})
                doc[t]=(row,cik)
            elif kind=='caps':
                from .valuation import MAX_AGE, expired
                day=iso(r['day'],today)
                cap=number(r['cap'],True)
                if (r['currency']!='USD' or not cap or cap>=1e15
                        or expired(day,MAX_AGE['directory'],today)):
                    raise ValueError('参考時価総額の基準日・通貨・金額を確認してください。')
                doc[t]=dict(cik=cik,day=day,cap=cap,source='CSV')
            elif kind=='quotes':
                close=number(r['close'],True)
                vol=number(r['volume'],True)
                op,hi,lo=(number(r[k],True) for k in ('open','high','low'))
                if not close or vol and not vol.is_integer() or date.fromisoformat(day).weekday()>4:
                    raise ValueError('終値、出来高、取引日を確認してください。')
                if any((op,hi,lo)) and not (all((op,hi,lo)) and lo<=min(op,close)<=max(op,close)<=hi):
                    raise ValueError('日足の高値・安値と始値・終値が矛盾しています。')
                if day in doc.setdefault(t,{}):
                    raise ValueError('取引日が重複しています。')
                doc[t][day]=[op,hi,lo,close,vol]
            elif kind=='estimates':
                day=iso(r['observed'],today)
                annual=[]
                for label,key,base in [('0y','current','year_ago'),('+1y','next','current')]:
                    if r[key]:
                        annual.append(dict(period=label,currency=r['currency'],avg=number(r[key],True),
                            yearAgoRevenue=number(r[base],True),numberOfAnalysts=int(r[key+'_n'])))
                if r['period_end']:
                    if date.fromisoformat(r['period_end']).isoformat()!=r['period_end'] or r['period_end']<day:
                        raise ValueError('対象期が不正です。')
                    if annual:
                        annual[0]['endDate']=r['period_end']
                result=estimates.normalize({'revenue':annual},day)
                if not result or not result.get('current') or r['next'] and not result.get('next'):
                    raise ValueError('通貨・予想値・人数を確認してください。')
                doc[t]=dict(result,source='CSV',cik=cik)
            else:
                end,filed=iso(r['end'],today),iso(r['filed'],today)
                acc,form,freq=r['accession'],r['form'],r['frequency']
                if (not ACCESSION.fullmatch(acc) or end>filed or r['currency']!='USD'
                        or form.removesuffix('/A') not in REGULAR|{'6-K','8-K'} or freq not in ('q','y','s')
                        or form.startswith('10-Q') and freq!='q' or (cik,acc,freq) in seen):
                    raise ValueError('提出番号・期末・様式・期間・通貨・重複を確認してください。')
                seen.add((cik,acc,freq))
                raw={k:[number(r[k]),'csv_'+k] for k in FIELDS if r[k]}
                if (not raw.keys() & {'sales','op','net'} or any(raw[k][0]<0 for k in
                        raw.keys() & {'sales','cash','debt','capex','repurchase','dividend'})
                        or raw.get('shares',[1])[0]<=0):
                    raise ValueError('決算数値が不正です。')
                doc.setdefault(cik,[]).append(dict(freq=freq,currency='USD',end=end,filed=filed,acc=acc,
                  form=form,current=raw,prior={},prev=None,priorAcc=None,ifrs=False,source='CSV'))
        except (TypeError,KeyError,ValueError,OverflowError) as exc:
            raise ValueError(f'CSV {i}行目　{exc}') from exc
    if not doc:
        raise ValueError('データ行がありません。')
    if kind=='directory':
        if len(days)!=1:
            raise ValueError('名簿の基準日を統一してください。')
        day=days.pop()
        return dict(rows=[v[0] for v in doc.values()],ciks={t:v[1] for t,v in doc.items() if v[1]},
                    meta=dict(quoteFetchedAt=day,directoryCreated=day,issuerSource='CSV',observed=day,
                              source='CSV',url='',notes='発行体と銘柄を照合したCSV名簿。',asOf=day))
    if kind=='quotes':
        from .quotes import comparison_dates,quote
        result={}
        sessions=set(map(date.fromisoformat,doc.get('^GSPC',days)))
        for t,bars in doc.items():
            d=date.fromisoformat(max(bars))
            bar=bars[d.isoformat()]
            stamp=int(datetime(d.year,d.month,d.day,21,tzinfo=timezone.utc).timestamp())
            record=quote(d,bar[3],bar[4],comparison_dates(d,sessions),
                         {date.fromisoformat(day):b[3] for day,b in bars.items()},stamp)
            result[t]=dict(record,source='CSV',bars=bars)
        return result
    if kind=='earnings':
        for records in doc.values():
            for item in records:
                prior=max((r for r in records if r['freq']==item['freq'] and r['filed']<=item['filed'] and
                    345<=(date.fromisoformat(item['end'])-date.fromisoformat(r['end'])).days<=385),
                    key=lambda r:r['filed'],default=None)
                if prior:
                    item.update(prior=prior['current'],prev=prior['end'],priorAcc=prior['acc'])
    return doc
