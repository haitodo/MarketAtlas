"""Single-writer refresh coordinator and immutable dataset publications."""
from datetime import date
import hashlib
import json
import threading
import time
import traceback
from urllib.error import HTTPError

from . import estimates, listings, backups
from .dataset import encode
from .quotes import BATCH, fetch_quotes
from .sec_model import snapshot
from .sec_patch import earnings_patch
from .storage import Store

INTERVAL = {'directory':7,'quotes':1,'earnings':1,'estimates':7}


class View:
    def __init__(self, data, db, store, sync_factory):
        self.base, self.db, self.store = data, db, store
        self.current = data, None
        self.allowed = {s['ticker'] for s in data['market']['rows']}
        self.revision = hashlib.sha256(json.dumps([data['market']['meta'].get('quoteFetchedAt'),
                          [(r['ticker'],r.get('cik')) for r in data.get('finance',{}).get('rows',[])]],
                          sort_keys=True).encode()).hexdigest()[:16]
        self.ids = {r['ticker']:r['cik'] or 'name:'+(r.get('issuer') or '')
                    for r in data.get('finance',{}).get('rows',[])}
        self.anchors = {s['ticker']:s['dailyQuote']['day'] for s in data['market']['rows'] if s.get('dailyQuote')}
        self.sync = None
        if store and data.get('finance',{}).get('profiles'):
            self.sync = sync_factory(data, store.path, self.publish)

    def publish(self, packets):
        if not packets:
            return dict(version='', applied=[], waiting=[], skipped=[])
        revision = hashlib.sha256(json.dumps(packets,sort_keys=True).encode()).hexdigest()[:20]
        updated, summary = snapshot(self.base, packets, revision, self.db)
        self.current = updated, encode(earnings_patch(updated))
        return summary

    def dataset(self):
        data = self.current[0]
        if not self.store or not self.sync:
            return data
        saved = self.store.observations(self.ids)
        sales = dict(data['finance'].get('estimates',{}))
        for t,r in saved['estimates'].items():
            if r['observed'] >= sales.get(t,{}).get('observed',''):
                sales[t] = r
        meta = dict(data['market']['meta'], managed=True, cachedQuotes=saved['quotes'], revision=self.revision)
        return dict(data, market=dict(data['market'],meta=meta),finance=dict(data['finance'],estimates=sales))


class Manager:
    def __init__(self, base, db, path, sync_factory):
        self.original, self.db, self.sync_factory = base, db, sync_factory
        self.store = Store(path) if path else None
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.stage = ''
        self.progress = {}
        self.results = {}
        self.error = ''
        self.generation = 0
        self.last = {}
        try:
            self.view = self.load()
        except Exception:
            traceback.print_exc()
            self.error = '更新ファイルを読み込めないため、原版で開きました。バックアップから復元してください。'
            self.view = View(base, db, None, sync_factory)

    def load(self):
        data = self.original
        if self.store:
            directory = self.store.read('directory')
            if directory and data.get('finance',{}).get('profiles'):
                data = listings.overlay(data, directory)
            self.last = self.store.read('last', {})
            self.results = self.store.read('results', {})
            self.generation = self.store.read('generation', 0)
        return View(data, self.db, self.store, self.sync_factory)

    def active(self):
        sync = self.view.sync
        return bool(self.stage or (sync and sync.thread and sync.thread.is_alive()))

    def status(self):
        view = self.view
        sync = view.sync
        stats = sync.status() if sync else {}
        return dict(stage=self.stage, progress=self.progress, results=self.results, last=self.last,
                    busy=self.active(), error=self.error, generation=self.generation,
                    total=len(view.allowed), revision=view.revision, stopping=self.stop.is_set() and bool(self.stage),
                    backups=[p.name for p in backups.points(self.store)] if self.store else [],
                    due={k:self.last.get(k,0)+v*86400 for k,v in INTERVAL.items()},
                    sec=dict(total=stats.get('total',0),done=stats.get('done',0),phase=stats.get('phase'),
                             ended=stats.get('ended'),waiting=len(stats.get('waiting',[])),
                             failed=len(stats.get('failed',[])),skipped=len(stats.get('skipped',[])),
                             applied=len(stats.get('applied',[])),retryAt=stats.get('retryAt')))

    def start(self, action, focus='', settings=None):
        with self.lock:
            if action=='stop':
                self.stop.set()
                if self.view.sync:
                    self.view.sync.pause()
                return
            if action not in ('all','due','directory','quotes','earnings','estimates'):
                raise ValueError('対象外のデータです。')
            if not self.view.sync:
                raise ValueError(self.error or '全米財務DBが必要です。')
            if self.active():
                raise ValueError('更新中です。終了するまでお待ちください。')
            backups.create(self.store, settings or {})
            self.stop.clear()
            self.stage = 'preparing'
            self.progress = {}
            threading.Thread(target=self.run,args=(action,focus),daemon=True,name='atlas-update').start()

    def run(self, action, focus):
        try:
            for stage in (INTERVAL if action in ('all','due') else (action,)):
                if action=='due' and self.last.get(stage,0)+INTERVAL[stage]*86400>time.time():
                    continue
                if self.stop.is_set():
                    break
                self.stage, self.progress = stage, {}
                try:
                    if stage=='directory':
                        result = self.directory()
                    elif stage=='earnings':
                        result = self.earnings(focus)
                    else:
                        result = self.download(stage,focus)
                except HTTPError as exc:
                    result = dict(error=f'HTTP {exc.code}。前回値を保持しました。')
                except Exception as exc:
                    traceback.print_exc()
                    result = dict(error='取得・照合に失敗しました。'+str(exc)[:110])
                if self.stop.is_set():
                    result['error'] = '停止しました。保存済みの結果は維持します。'
                if not result.get('error'):
                    self.last = {**self.last,stage:time.time()}
                self.results = {**self.results,stage:dict(result,finished=time.time())}
                self.generation = time.time_ns()//1_000_000
                self.store.write(last=self.last,results=self.results,generation=self.generation)
        except Exception:
            traceback.print_exc()
            self.error = '更新の保存に失敗しました。空き容量・アクセス権を確認してください。'
        finally:
            self.progress = {}
            self.stage = ''

    def directory(self):
        directory = listings.fetch_directory(self.view.base)
        previous = self.view.base['market']
        listings.validate(directory,previous,date.today())
        delta = listings.changes(previous, directory)
        data = listings.overlay(self.original,directory)
        candidate = View(data,self.db,self.store,self.sync_factory)
        if self.stop.is_set():
            return {}
        # Validate the entire result before replacing the last usable universe.
        encode(candidate.current[0])
        self.store.write(directory=directory)
        self.view = candidate
        return dict(delta,renames=data['market']['meta']['renames'],count=len(candidate.allowed),
                    issuerSource=directory['meta'].get('issuerSource'),unchecked=len(candidate.sync.missing))

    def earnings(self, focus):
        sync = self.view.sync
        sync.start(focus)
        while sync.thread and sync.thread.is_alive():
            if self.stop.is_set():
                sync.pause()
            sync.thread.join(.5)
        state = sync.status()
        return dict(count=state.get('done',0),failed=len(state.get('failed',[])),
                    error='' if state['phase']=='done' else state.get('message') or '一時停止中')

    def download(self, kind, focus):
        view = self.view
        symbols = sorted(view.allowed,key=lambda t:(t!=focus,t))
        prices = kind=='quotes'
        size = BATCH if prices else 12
        count = done = errors = 0
        error = ''
        for i in range(0,len(symbols),size):
            if self.stop.is_set():
                break
            batch = symbols[i:i+size]
            try:
                records = fetch_quotes(batch,'day',view.anchors) if prices else estimates.fetch(batch)
            except HTTPError as exc:
                if exc.code in (403,429):
                    error = f'配信制限 HTTP {exc.code}。時間をおいて再試行してください。'
                    break
                records = {}
            except (OSError,ValueError,KeyError,IndexError,TypeError,OverflowError):
                records = {}
            if records:
                self.store.record(kind,view.ids,records)
                count += sum(bool(v) for v in records.values())
                errors = 0
            else:
                errors += 1
            done += len(batch)
            self.progress = dict(done=done,count=count,total=len(symbols))
            if errors>=4:
                error = '連続して取得に失敗しました。'
                break
            self.stop.wait(.2)
        return dict(count=count,done=done,failed=len(symbols)-count,
                    error=error or ('' if count else '取得できるデータがありません。'))
