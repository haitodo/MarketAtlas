"""Local operational data lives alongside the CIK-keyed SEC cache."""
from contextlib import closing
import gzip
import json
import sqlite3
import threading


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

    def record(self, kind, ids, updates):
        with self.lock, closing(self.connect()) as db, db:
            db.execute('create table if not exists observations(kind text,ticker text,cik text,body text,'
                       'primary key(kind,ticker))')
            for t,v in updates.items():
                if not v or t not in ids:
                    continue
                row = db.execute('select body from observations where kind=? and ticker=? and cik=?',
                                 (kind,t,ids[t])).fetchone()
                if row:
                    old = json.loads(row[0])
                    key = 'stamp' if kind=='quotes' else 'observed'
                    if old[key] > v[key]:
                        continue
                    if kind=='quotes' and v['day']==old['day']:
                        v = dict(v, bases={**old['bases'],**v['bases']})
                db.execute('insert or replace into observations values(?,?,?,?)',
                           (kind,t,ids[t],json.dumps(v,allow_nan=False)))
