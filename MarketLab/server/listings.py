"""Construct a current universe alongside the immutable research snapshot."""
from collections import Counter, defaultdict
from datetime import datetime, date, timezone
import csv
import io
import hashlib
import json
import os
import re
from urllib.request import Request, urlopen

from tools.collect_market import JST, build, fetch
from .config import endpoint
from .dataset import ROOT, market_projection
from .sec_feed import issuers
from .sec_sync import universe_key


IMPORT = ROOT/'data'/'import'


def issuer_ids(doc):
    by_symbol = defaultdict(set)
    if 'fields' in doc:
        entries = (dict(zip(doc['fields'], v, strict=True)) for v in doc['data'])
    else:
        entries = doc.values()
    for row in entries:
        cik = int(row.get('cik') or row.get('cik_str'))
        if 0 < cik < 10**10:
            by_symbol[row['ticker'].upper().replace('-', '.')].add(f'{cik:010d}')
    return {t:next(iter(ids)) for t,ids in by_symbol.items() if len(ids)==1}


def fetch_ids(provider='issuers'):
    req = Request(endpoint(provider), headers={
        'User-Agent': os.environ.get('SEC_USER_AGENT') or 'MarketAtlas/1.0 (personal investment research)'})
    with urlopen(req, timeout=35) as response:
        ids = issuer_ids(json.loads(response.read(8_000_000)))
        if not ids:
            raise ValueError('SEC 発行体が空です。')
        return ids


def nasdaq_market(traded,today):
    url=endpoint('nasdaq')
    rows=json.loads(fetch(url))['data']['rows']
    out=io.StringIO()
    writer=csv.writer(out)
    writer.writerow('symbol name price market_cap percent_change volume industry sector country ipo_year'.split())
    for r in rows:
        def number(key):
            value=str(r.get(key) or '').strip().strip('$%').replace(',','')
            return value if re.fullmatch(r'[-+]?[0-9]+(?:\.[0-9]+)?',value) else ''
        writer.writerow([r['symbol'],r['name'],number('lastsale'),number('marketCap'),number('pctchange'),
                         number('volume'),r.get('industry'),r.get('sector'),r.get('country'),number('ipoyear')])
    blob=out.getvalue().encode()
    info={'files':{'data/v2/tickers.csv':{'rows':len(rows),'sha256':hashlib.sha256(blob).hexdigest()}},
          'sources':{'nasdaq':{'url':url,'fetchedAt':datetime.now(timezone.utc).isoformat()}}}
    market=build({'traded.txt':traded,'manifest.json':json.dumps(info).encode(),'tickers.csv':blob},today)
    market['meta'].update(source='Nasdaq Trader / Nasdaq Screener',url='https://www.nasdaq.com/market-activity/stocks/screener',
                          notes='Nasdaq の直接配信。市況の日付は取得日であり、価格の基準時刻は不明です。',
                          sources={'traded.txt':endpoint('directory'),'tickers.csv':url})
    return market


def unchanged_ids(previous, stocks):
    # Never attach the previous issuer to an IPO, a renamed company or a
    # reused symbol while the official correspondence table is unavailable.
    ids = {r['ticker']:r['cik'] for r in previous['finance']['rows'] if r.get('cik')}
    known = {identity(s):ids[s['ticker']] for s in previous['market']['rows'] if s['ticker'] in ids}
    return {s['ticker']:known[identity(s)] for s in stocks if identity(s) in known}


def identity(stock):
    return stock['ticker'], stock['name'], stock['kind']


def fetch_directory(previous):
    today = datetime.now(JST).date()
    traded=fetch(endpoint('directory'))
    try:
        files={'traded.txt':traded,'manifest.json':fetch(endpoint('manifest')),'tickers.csv':fetch(endpoint('screener'))}
        market=build(files,today)
        if market['meta'].get('quoteFetchedAt') and (today-date.fromisoformat(market['meta']['quoteFetchedAt'][:10])).days>7:
            raise ValueError('市況の配信遅延')
    except (OSError,ValueError,TypeError,KeyError,AttributeError):
        market=nasdaq_market(traded,today)
    try:
        try:
            market['ciks'] = fetch_ids()
            market['meta']['issuerSource'] = 'SEC'
        except (OSError,ValueError,KeyError,TypeError,AttributeError):
            market['ciks'] = fetch_ids('issuersSimple')
            market['meta']['issuerSource'] = 'SEC company_tickers'
    except (OSError,ValueError,KeyError,TypeError,AttributeError):
        for name in ('company_tickers_exchange.json','company_tickers.json'):
            path = IMPORT/name
            if not path.is_file() or path.is_symlink():
                continue
            stamp = path.stat()
            if not 0 <= (today-datetime.fromtimestamp(stamp.st_mtime,JST).date()).days <= 14:
                continue
            if stamp.st_size > 8_000_000:
                raise ValueError('発行体番号のファイルが大きすぎます。')
            market['ciks'] = issuer_ids(json.loads(path.read_bytes()))
            market['meta']['issuerSource'] = name
            break
        else:
            market['ciks'] = unchanged_ids(previous,market['rows'])
            market['meta']['issuerSource'] = 'previous'
    return market


def validate(market, previous, today):
    meta = market['meta']
    for key in ('quoteFetchedAt','directoryCreated'):
        day = date.fromisoformat(meta[key][:10])
        oldstamp=previous['meta'].get(key) or ''
        if not -1 <= (today-day).days <= 14 or meta[key][:10] < oldstamp[:10] or (
                len(meta[key])>10 and len(oldstamp)>10 and meta[key]<oldstamp):
            raise ValueError('名簿または市況の基準日が古いか、未来日です。')
    tickers = {s['ticker'] for s in market['rows']}
    old = {s['ticker'] for s in previous['rows']}
    quoted=lambda rows:sum(bool(s.get('cap') and s.get('price')) for s in rows)
    if (not tickers or len(tickers)!=len(market['rows']) or
            not all(re.fullmatch(r'[A-Z0-9.-]{1,15}', t) for t in tickers) or
            quoted(market['rows']) < max(.7*len(tickers),.85*quoted(previous['rows'])) or
            len(tickers & market['ciks'].keys()) < len(tickers)*.8 or
            len(tickers & old) < min(len(tickers),len(old))*.65 or
            not .7 <= len(tickers)/max(1,len(old)) <= 1.5):
        raise ValueError('名簿件数・重複・発行体の照合率を確認してください。')


def changes(old, new):
    left = {s['ticker'] for s in old['rows']}
    right = {s['ticker'] for s in new['rows']}
    return dict(added=sorted(right-left), removed=sorted(left-right))


def overlay(base, directory):
    old = base['finance']
    key = universe_key(old['asOf'], issuers(base)[0])
    old_refs = {r['ticker']:r for r in old['rows']}
    old_stocks = {s['ticker']:s for s in base['market']['rows']}
    old_symbols = defaultdict(list)
    for r in old['rows']:
        old_symbols[r['cik']].append(r['ticker'])
    symbols = {s['ticker'] for s in directory['rows']}
    by_cik = Counter(directory['ciks'].get(t) for t in symbols)
    names, stocks, rows, profiles, charts, same = {}, [], [], {}, {}, set()
    for item in directory['rows']:
        t = item['ticker']
        cik = directory['ciks'].get(t)
        stock = dict(item, refreshedListing=True)
        source = None
        if cik and old_refs.get(t,{}).get('cik')==cik:
            source = t
            same.add(t)
        elif (not cik and t in old_refs and not old_refs[t]['cik']
              and identity(stock) == identity(old_stocks[t])):
            # Banks filing with the FDIC may never have an SEC CIK. Keep
            # their own reports, with the SEC/valuation hold still in place.
            source = t
            same.add(t)
        elif cik and len(old_symbols[cik])==by_cik[cik]==1:
            previous = old_symbols[cik][0]
            if previous not in symbols and t not in old_refs and old_stocks[previous]['kind']==stock['kind']=='普通株等':
                source = previous
                names[previous] = t
        if source:
            ref = dict(old_refs[source], ticker=t, values=old_refs[source]['values'].copy())
            profiles[t] = old['profiles'][source]
            charts[t] = old['network']['h'].get(source,dict(y=[],q=[],p=[]))
            if source == t and old_stocks[t].get('dailyQuote'):
                stock['dailyQuote'] = old_stocks[t]['dailyQuote']
        else:
            ref = dict(ticker=t,cik=cik,issuer=stock['name'],end=None,filed=None,form=None,url=None,
                       note='現行名簿から追加。',values={},projection_x=None,projection_y=None,projection_z=None)
            profiles[t], charts[t] = dict(staff=[]), dict(y=[],q=[],p=[])
        if t not in same:
            stock['newIdentity'] = True
        if not cik:
            stock['identityIssue'] = 'SEC発行体番号を確認できません'
        # A listing estimate can be renewed, a filing must keep its own date.
        bridge = ref.get('dcf') or {}
        if (stock.get('cap') and stock.get('price') and cik and by_cik[cik]==1
                and stock['kind']=='普通株等' and bridge.get('shareBasis') in (None,'estimate')):
            ref['dcf'] = dict(bridge, shares=stock['cap']/stock['price']/1e6,
                              shareEnd=directory['meta']['quoteFetchedAt'][:10], shareBasis='estimate')
        rows.append(ref)
        stocks.append(stock)
    meta = dict(directory['meta'], managed=True, originalKey=key, renames=names)
    def retain(items):
        return {t:v for t,v in items.items() if t in same}
    fin = dict(old, rows=rows, profiles=profiles, estimates=retain(old.get('estimates',{})),
               network=dict(old['network'], h=charts, links=[e for e in old['network']['links']
                   if all(t in same or t not in old_refs and t not in symbols for t in e[:2])]))
    for k in ('benefits','reviews'):
        if k in old:
            fin[k] = retain(old[k])
    if 'culture' in old:
        records = retain(old['culture']['rows'])
        for t in symbols-same:
            records[t] = dict(tech=[],dream=[],cik=directory['ciks'].get(t))
        fin['culture'] = dict(old['culture'],rows=records)
    return dict(base,finance=fin,market=dict(meta=meta,rows=stocks,pca=market_projection(stocks)))
