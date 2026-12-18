"""Local operational data lives alongside the CIK-keyed SEC cache."""
from contextlib import closing
import gzip
import json
import sqlite3
import threading
from . import history


class Store:
    def __init__(self, path):
        self.path = path
        self.lock = threading.RLock()

    def connect(self):
        return sqlite3.connect(self.path, timeout=15)

    def read(self, key, default=None):
        if not self.path.is_file():
            return default
        with self.lock, closing(self.connect()) as db:
            if not db.execute("select 1 from sqlite_master where name='atlas'").fetchone():
                return default
            row = db.execute('select body from atlas where name=?', (key,)).fetchone()
            return json.loads(gzip.decompress(row[0])) if row else default

    def write(self, **items):
        with self.lock, closing(self.connect()) as db, db:
            db.execute('create table if not exists atlas(name text primary key, body blob not null)')
            for name, value in items.items():
                db.execute('insert or replace into atlas values(?,?)',
                           (name, gzip.compress(json.dumps(value,allow_nan=False).encode(), 2)))

    def observations(self, ids):
        results = {'quotes':{},'estimates':{}}
        if not self.path.exists():
            return results
        with self.lock, closing(self.connect()) as db:
            if not db.execute("select 1 from sqlite_master where name='observations'").fetchone():
                return results
            for kind,t,cik,raw in db.execute('select kind,ticker,cik,body from observations'):
                if t in ids and ids[t] == cik:
                    results[kind][t] = json.loads(raw)
        return results

    def history(self,ids):
        if not self.path.exists():
            return {}
        with self.lock, closing(self.connect()) as db:
            return history.calculate(db,ids)

    def record(self, kind, ids, updates, *, prepare=None):
        with self.lock, closing(self.connect()) as db, db:
            db.execute('begin immediate')
            db.execute('create table if not exists observations(kind text,ticker text,cik text,body text,'
                       'primary key(kind,ticker))')
            db.execute('create table if not exists vintages(kind text,ticker text,cik text,day text,body text,'
                       'primary key(kind,ticker,cik,day))')
            for t,v in updates.items():
                if kind=='quotes' and v and (t in ids or t==history.INDEX):
                    history.save(db,t,ids.get(t,history.INDEX),v.get('bars'))
                    v={k:x for k,x in v.items() if k!='bars'}
                if not v or t not in ids or v.get('historyOnly'):
                    continue
                key = 'stamp' if kind=='quotes' else 'observed'
                if kind=='estimates':
                    db.execute('insert or replace into vintages values(?,?,?,?,?)',
                               (kind,t,ids[t],v[key],json.dumps(v,allow_nan=False)))
                row = db.execute('select body from observations where kind=? and ticker=? and cik=?',
                                 (kind,t,ids[t])).fetchone()
                if row:
                    old = json.loads(row[0])
                    if old[key] > v[key]:
                        continue
                    if kind=='quotes' and v['day']==old['day']:
                        v = dict(v, bases={**old['bases'],**v['bases']})
                db.execute('insert or replace into observations values(?,?,?,?)',
                           (kind,t,ids[t],json.dumps(v,allow_nan=False)))
            if prepare:
                return prepare(history.calculate(db,ids))

    def series(self,t,cik):
        if not self.path.exists():
            return {},{}
        with self.lock, closing(self.connect()) as db:
            tables={r[0] for r in db.execute("select name from sqlite_master where type='table'")}
            row=db.execute('select body from daily where ticker=? and cik=?',(t,cik)).fetchone() if 'daily' in tables else None
            forecasts={d:json.loads(raw) for d,raw in db.execute(
                "select day,body from vintages where ticker=? and cik=? and kind='estimates' order by day",
                (t,cik))} if 'vintages' in tables else {}
            return history.unpack(row[0]) if row else {},forecasts

    def save_metrics(self,data,ids):
        """Last valid observation per month. No reruns of a model on earlier dates."""
        from .valuation import reprice
        from datetime import date
        prices=data['market']['meta']['cachedQuotes']
        if not prices:
            return
        result=reprice(data,prices)
        day=date.today().isoformat()
        fin=data['finance']
        rows=[]
        for ref in fin['rows']:
            t=ref['ticker']
            item=result['rows'][t]
            if t not in prices or not item.get('cap'):
                continue
            fields={k:v for k,v in ref['values'].items() if k in history.KEYS or k in
                    ('revenue_yoy_pct','q_yoy','operating_margin_pct','roe_pct','roic_pct','fcf_margin_pct_derived')}
            item['basis'].update(risk=data['market']['meta'].get('historyDay'),
                                 quarter=ref.get('sec',{}).get('q',{}).get('end'),
                                 priceSource=prices[t].get('source','Yahoo Finance'))
            value=dict(checked=day,price=prices[t]['price'],basis=item['basis'],values={**fields,**item['values']})
            rows.append((t,ids[t],day[:7],gzip.compress(json.dumps(value,allow_nan=False,
                         separators=(',',':')).encode(),2)))
        with self.lock,closing(self.connect()) as db,db:
            db.execute('create table if not exists monthly(ticker text,cik text,month text,body blob,'
                       'primary key(ticker,cik,month))')
            db.executemany('insert or replace into monthly values(?,?,?,?)',rows)

    def metrics(self,t,cik):
        if not self.path.exists():
            return {}
        with self.lock,closing(self.connect()) as db:
            if not db.execute("select 1 from sqlite_master where name='monthly'").fetchone():
                return {}
            return {m:history.unpack(b) for m,b in db.execute(
                'select month,body from monthly where ticker=? and cik=? order by month',(t,cik))}
