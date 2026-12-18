"""Single-writer refresh coordinator and immutable dataset publications."""
from datetime import date
import hashlib
import json
import threading
import time
import traceback
from urllib.error import HTTPError

from . import estimates, listings, backups, imports, quality, history, comparison, fx, market_caps
from .config import INTERVAL, policy
from .sec_feed import waiting_for
from .dataset import encode
from .quotes import RANGES, fetch_quotes
from .sec_model import snapshot
from .sec_patch import earnings_patch
from .storage import Store
from .valuation import reference_cap



class View:
    def __init__(self, data, db, store, sync_factory, supplement=None):
        self.base, self.db, self.store = data, db, store
        self.current = data, None
        self.allowed = {s['ticker'] for s in data['market']['rows']}
        self.supplement = (supplement or store.read('supplement') or comparison.bundled()) if store else None
        self.revision = hashlib.sha256(json.dumps([data['market']['meta'].get('quoteFetchedAt'), self.supplement,
                          [(r['ticker'],r.get('cik')) for r in data.get('finance',{}).get('rows',[])]],
                          sort_keys=True).encode()).hexdigest()[:16]
        self.ids = {r['ticker']:r['cik'] or 'name:'+(r.get('issuer') or '')
                    for r in data.get('finance',{}).get('rows',[])}
        self.anchors = {s['ticker']:s['dailyQuote']['day'] for s in data['market']['rows'] if s.get('dailyQuote')}
        self.timeline = store.history(self.ids) if store else {}
        self.packets = {}
        self.sync = None
        if store and data.get('finance',{}).get('profiles'):
            self.sync = sync_factory(data, store.path, self.publish)

    def prepare(self, packets, timeline):
        updated=self.base
        summary=dict(version='',applied=[],waiting=[],skipped=[])
        if packets:
            revision=hashlib.sha256(json.dumps(packets,sort_keys=True).encode()).hexdigest()[:20]
            updated,summary=snapshot(self.base,packets,revision,self.db)
        updated=history.apply(updated,timeline,packets)
        updated=comparison.apply(updated,self.supplement)
        return (updated,encode(earnings_patch(updated)) if packets else None),summary

    def publish(self, packets):
        self.current,summary=self.prepare(packets,self.timeline)
        self.packets=packets
        return summary

    def update_prices(self,records):
        def prepare(timeline):
            current,_=self.prepare(self.packets,timeline)
            return timeline,current
        self.timeline,self.current=self.store.record('quotes',self.ids,records,prepare=prepare)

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
        # The local valuation request may be pending or rejected after a
        # directory update. Include the dated reference for that tab too.
        day = (meta.get('quoteFetchedAt') or meta.get('observed',''))[:10]
        today = date.today()
        stocks = [dict(s, referenceCap=reference_cap(s,r,meta,day,today))
                  for s,r in zip(data['market']['rows'],data['finance']['rows'],strict=True)]
        return dict(data, market=dict(data['market'],meta=meta,rows=stocks),finance=dict(data['finance'],estimates=sales))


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
        self.notice = ''
        self.config_error = ''
        self.intervals = dict(INTERVAL)
        self.auto_default=False
        self.period = 'day'
        self.csv = None
        try:
            self.intervals.update(policy().get('intervalDays',{}))
        except (OSError,ValueError,TypeError) as exc:
            self.config_error = '配信設定を確認してください。'+str(exc)[:100]
        try:
            self.view = self.load()
            if self.store:
                self.view.dataset()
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

    def deadline(self,key):
        result=self.results.get(key,{})
        if result.get('error'):
            return result.get('finished',0)+3600
        if result.get('status')=='partial':
            return result.get('finished',0)+min(self.intervals[key]*86400,21600)
        return self.last.get(key,0)+self.intervals[key]*86400

    def status(self):
        view = self.view
        sync = view.sync
        stats = sync.status() if sync else {}
        return dict(stage=self.stage, progress=self.progress, results=self.results, last=self.last,
                    busy=self.active(), error=self.error, generation=self.generation,
                    total=len(view.allowed), revision=view.revision, stopping=self.stop.is_set() and bool(self.stage),
                    backups=[p.name for p in backups.points(self.store)] if self.store else [],
                    due={k:self.deadline(k) for k in INTERVAL},
                    diagnostics=self.diagnostics(),
                    sec=dict(total=stats.get('total',0),done=stats.get('done',0),phase=stats.get('phase'),
                             ended=stats.get('ended'),waiting=len(stats.get('waiting',[])),
                             failed=len(stats.get('failed',[])),skipped=len(stats.get('skipped',[])),
                             applied=len(stats.get('applied',[])),retryAt=stats.get('retryAt')))

    def diagnostics(self):
        meta=self.view.current[0]['market']['meta']
        day=(meta.get('quoteFetchedAt') or '')[:10]
        warnings=[x for x in (self.notice,self.config_error) if x]
        if day and (date.today()-date.fromisoformat(day)).days>=10:
            warnings.append('名簿の市況が取得から10日以上経過。14日を超えると自動評価を保留します。')
        for k,result in self.results.items():
            if result.get('warning'):
                warnings.append(result['warning'])
        if self.store:
            warnings.extend(backups.warnings(self.store))
        return dict(warnings=warnings,quoteDate=day,historyDay=meta.get('historyDay'),
                    historyDays=meta.get('historyDays',0),benchmarkDay=meta.get('benchmarkDay'),
                    size=self.store.path.stat().st_size if self.store and self.store.path.exists() else 0)

    def start(self, action, focus='', settings=None, period='day', csv=None):
        with self.lock:
            if action=='stop':
                self.stop.set()
                if self.view.sync:
                    self.view.sync.pause()
                return
            if action not in (('all','due',*INTERVAL) if csv is None else imports.COLUMNS):
                raise ValueError('対象外のデータです。')
            if self.error or not self.view.sync:
                raise ValueError(self.error or '全米財務DBが必要です。')
            if self.active():
                raise ValueError('更新中です。終了するまでお待ちください。')
            if self.config_error or period not in RANGES:
                raise ValueError(self.config_error or '更新設定が不正です。')
            if action=='due' and not any(self.deadline(k)<=time.time() for k in INTERVAL):
                return
            backups.automatic(self.store,settings)
            self.period,self.csv=period,csv
            self.stop.clear()
            self.stage = 'preparing'
            self.progress = {}
            self.worker=threading.Thread(target=self.run,args=(action,focus),daemon=True,name='atlas-update')
            self.worker.start()

    def run(self, action, focus):
        started=time.time()
        try:
            for stage in (INTERVAL if action in ('all','due') else (action,)):
                if action=='due' and self.deadline(stage)>time.time():
                    continue
                if self.stop.is_set():
                    break
                self.stage, self.progress = stage, {}
                try:
                    if self.csv is not None:
                        result=self.ingest(stage,self.csv,manual=True)
                    else:
                        try:
                            if stage=='directory':
                                result = self.directory()
                            elif stage=='earnings':
                                result = self.earnings(focus)
                            else:
                                result = self.download(stage,focus)
                        except (OSError,ValueError,KeyError,TypeError,IndexError) as e:
                            result=dict(error=f'取得・照合エラー　{str(e)[:100]}')
                        if result.get('error') and not self.stop.is_set():
                            fallback=policy().get('csv',{}).get(stage)
                            local=self.store.path.parent/'import'/(stage+'.csv')
                            if fallback:
                                try:
                                    result=self.ingest(stage,imports.download(fallback))
                                except (OSError,ValueError,KeyError,TypeError):
                                    if not local.is_file():
                                        raise
                            if result.get('error') and local.is_file() and not local.is_symlink():
                                if local.stat().st_size>imports.LIMIT:
                                    raise ValueError('CSVが大きすぎます。')
                                result=self.ingest(stage,local.read_bytes())
                except HTTPError as exc:
                    result = dict(error=f'HTTP {exc.code}。前回値を保持しました。')
                except Exception as exc:
                    traceback.print_exc()
                    result = dict(error='取得・照合に失敗しました。'+str(exc)[:110])
                if self.stop.is_set():
                    result['error'] = '停止しました。保存済みの結果は維持します。'
                if result.get('error'):
                    result['status']='failed'
                result.setdefault('status','ok')
                if result['status']=='ok' and stage in INTERVAL:
                    self.last = {**self.last,stage:time.time()}
                self.results = {**self.results,stage:dict(result,finished=time.time())}
                self.generation = time.time_ns()//1_000_000
                self.store.write(last=self.last,results=self.results,generation=self.generation)
            if self.store and not self.stop.is_set() and any(
                    not self.results.get(k,{}).get('error') and self.results.get(k,{}).get('finished',0)>=started
                    for k in ('quotes','earnings')):
                self.store.save_metrics(self.view.dataset(),self.view.ids)
            if self.store:
                backups.calendar(self.store)
        except Exception:
            traceback.print_exc()
            self.error = '更新の保存に失敗しました。空き容量・アクセス権を確認してください。'
        finally:
            self.progress = {}
            self.csv,self.period=None,'day'
            self.stage = ''

    def directory(self,directory=None):
        online = directory is None
        directory = directory or listings.fetch_directory(self.view.base)
        previous = self.view.base['market']
        listings.validate(directory,previous,date.today())
        delta = listings.changes(previous, directory)
        data = listings.overlay(self.original,directory)
        supplement = self.view.supplement
        warnings = []
        if online and not self.stop.is_set():
            rates, warning = fx.refresh(supplement['rates'], date.today())
            warnings.append(warning)
            caps, warning = market_caps.collect(directory['rows'], directory['ciks'], supplement['caps'],
                                                self.stop, self.progress, date.today())
            warnings.append(warning)
            supplement = dict(rates=rates, caps=caps)
        candidate = View(data,self.db,self.store,self.sync_factory,supplement)
        if self.stop.is_set():
            return {}
        # Validate the entire result before replacing the last usable universe.
        encode(candidate.current[0])
        previous_ids=self.view.ids
        self.store.write(directory=directory,supplement=supplement)
        self.view = candidate
        self.last={k:v for k,v in self.last.items() if k=='directory' or not (delta['added'] or candidate.ids!=previous_ids)}
        return dict(delta,renames=data['market']['meta']['renames'],count=len(candidate.allowed),
                    warning=' '.join(filter(None,warnings)),
                    issuerSource=directory['meta'].get('issuerSource'),unchecked=len(candidate.sync.missing))

    def earnings(self, focus):
        sync = self.view.sync
        sync.start(focus)
        while sync.thread and sync.thread.is_alive():
            if self.stop.is_set():
                sync.pause()
            sync.thread.join(.5)
        state = sync.status()
        failed=len(state.get('failed',[]))
        count=state.get('done',0)-failed
        total=len(sync.targets)
        error='' if state['phase']=='done' else state.get('message') or '一時停止中'
        if not error and (not total or count<.85*total):
            error='SECの取得率が低下しています。未取得の発行体は前回値を保持しました。'
        return dict(count=count,failed=failed,status='partial' if failed else 'ok',error=error)

    def download(self,kind,focus):
        view=self.view
        period=self.period
        if kind=='quotes' and period in ('day','week','month') and not view.timeline:
            period='1y'
        records,result=quality.collect(self,kind,focus,period,fetch_quotes if kind=='quotes' else estimates.fetch)
        if not result.get('error') and not self.stop.is_set():
            if kind=='quotes':
                view.update_prices(records)
            else:
                self.store.record(kind,view.ids,records)
        return result

    def ingest(self,kind,blob,manual=False):
        view=self.view
        records=imports.parse(kind,blob,view)
        if self.stop.is_set():
            return dict(error='停止しました。')
        if kind=='directory':
            return dict(self.directory(records),source='CSV')
        if kind=='caps':
            meta = view.base['market']['meta']
            day = (meta.get('quoteFetchedAt') or meta.get('observed',''))[:10]
            for stock, ref in zip(view.current[0]['market']['rows'], view.current[0]['finance']['rows'], strict=True):
                t = stock['ticker']
                if t in records:
                    old = reference_cap(stock,ref,meta,day,date.today())
                    if old and (stock.get('cap') or old['day'] > records[t]['day']):
                        raise ValueError(f'{t} は名簿に時価総額があるか、新しい参考値が保存済みです。')
            supplement = dict(view.supplement, caps={**view.supplement['caps'], **records})
            candidate = View(view.base,self.db,self.store,self.sync_factory,supplement)
            self.store.write(supplement=supplement)
            self.view = candidate
            return dict(count=len(records),source='CSV')
        if kind=='earnings':
            sync=view.sync
            changes={}
            for cik,reports in records.items():
                packet=sync.records.get(cik,(0,{}))[1]
                merged={(r['acc'],r['freq']):r for r in packet.get('reports',[])}
                filings=dict(packet.get('filings',{}))
                for r in reports:
                    key=r['acc'],r['freq']
                    if key in merged and merged[key].get('source')!='CSV':
                        raise ValueError('取得済みのSEC提出書類と重複しています。')
                    merged[key]=r
                    filings[r['acc']]=[r['filed'],r['form'],r['end']]
                rows=list(merged.values())
                changes[cik]=(0,dict(filings=filings,reports=rows,waiting=waiting_for(filings,rows)))
            packets={**view.packets,**{c:p for c,(_,p) in changes.items()}}
            current,summary=view.prepare(packets,view.timeline)
            if any(t in summary['skipped'] for cik in changes for t in sync.targets[cik]['symbols']):
                raise ValueError('決算期・通貨を照合できません。')
            sync.cache.save(changes,sync.state)
            sync.records.update(changes)
            view.current,view.packets,sync.summary=current,packets,summary
            return dict(count=len(changes),status='partial',source='CSV')
        old=self.store.observations(view.ids)[kind]
        prices=kind=='quotes'
        total=len(view.allowed)
        good={t:r for t,r in records.items() if t in view.allowed and
              quality.valid(kind,r,old.get(t),date.today())}
        if manual:
            backfill=False
            if prices:
                # A historical backfill can extend the chart without replacing today's quote.
                for t,r in records.items():
                    if t in view.ids and t not in good and (
                            t in old and r['day']<old[t]['day'] or (date.today()-date.fromisoformat(r['day'])).days>7):
                        backfill=True
                        good[t]=dict(historyOnly=True,bars=r['bars'])
            if set(records)-{'^GSPC'}!=set(good) or not good:
                raise ValueError('期限切れ・異常値・古い予想があります。前回値を維持しました。')
            result=dict(count=len(good),status='partial' if backfill or len(good)<total else 'ok')
        else:
            result=quality.assess(kind,len(good),total,len(old),total-len(good))
            if result['error']:
                return result
        result.update(count=len(good),source='CSV')
        if prices:
            if '^GSPC' in records:
                good['^GSPC']=records['^GSPC']
            view.update_prices(good)
        else:
            self.store.record(kind,view.ids,good)
        return result
