"""Resumable EDGAR checks. The original research database always stays read-only."""
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
from contextlib import closing
import gzip
import hashlib
import json
from pathlib import Path
import sqlite3
import threading
import time
from urllib.error import HTTPError

from .sec_feed import Edgar, Interrupted, Throttled, check, issuers, waiting_for


def universe_key(base, targets):
    names = [(cik, row['symbols']) for cik, row in targets.items()]
    return hashlib.sha256(json.dumps([1, base, names]).encode()).hexdigest()


class Cache:
    def __init__(self, path: Path, key: str):
        self.path, self.key = path, key

    def load(self):
        if not self.path.exists():
            return {}, {}
        with closing(sqlite3.connect(self.path)) as db:
            if not db.execute("select 1 from sqlite_master where type='table' and name='filings'").fetchone():
                return {}, {}
            rows = db.execute('select cik, checked, packet from filings where universe=?', (self.key,))
            data = {cik:(stamp, json.loads(gzip.decompress(blob))) for cik, stamp, blob in rows}
            job = db.execute('select state from jobs where universe=?', (self.key,)).fetchone()
            return data, json.loads(job[0]) if job else {}

    def save(self, records, state):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('create table if not exists filings (universe text, cik text, checked integer, '
                       'packet blob, primary key(universe,cik))')
            db.execute('create table if not exists jobs (universe text primary key, state text)')
            db.executemany('insert or replace into filings values(?,?,?,?)',
                           [(self.key, c, stamp, gzip.compress(json.dumps(p, allow_nan=False).encode(), 2))
                            for c, (stamp, p) in records.items()])
            db.execute('insert or replace into jobs values(?,?)', (self.key, json.dumps(state)))


def scan(client, queue, targets, base, records):
    """Bound the in-flight work so a pause or rate limit really stops new requests."""
    pending = {}
    todo = iter(queue)
    with ThreadPoolExecutor(4, thread_name_prefix='edgar') as pool:
        while True:
            while len(pending) < 4 and not client.stop.is_set():
                cik = next(todo, None)
                if cik is None:
                    break
                before = records.get(cik, (0, {}))[1]
                pending[pool.submit(check, client, cik, targets[cik], base, before)] = cik
            if not pending:
                return
            for future in wait(pending, return_when=FIRST_COMPLETED)[0]:
                cik = pending.pop(future)
                try:
                    packet = future.result()
                except Interrupted:
                    continue
                except Throttled:
                    raise
                except HTTPError as exc:
                    yield cik, None, f'HTTP {exc.code}'
                except (OSError, EOFError, TimeoutError):
                    yield cik, None, '通信エラー'
                except (KeyError, IndexError, TypeError, ValueError, OverflowError, AttributeError):
                    yield cik, None, '書類を照合できません'
                else:
                    yield cik, packet, None


class Sync:
    def __init__(self, data, path, publish, client_factory=Edgar):
        self.base = data['finance']['asOf']
        self.targets, self.missing = issuers(data)
        self.universe = universe_key(self.base, self.targets)
        # Packets are CIK keyed. Reuse them across listing revisions of the
        # same research base, but never reuse the old job's completion counts.
        self.cache = Cache(path, data['market']['meta'].get('originalKey', self.universe))
        self.publish, self.client_factory = publish, client_factory
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.thread = None
        self.records, self.state = self.cache.load()
        self.records = {c:r for c,r in self.records.items() if c in self.targets}
        if self.state.get('universe',self.cache.key) != self.universe:
            self.state = {'retryAt':self.state.get('retryAt', 0)}
        for _, packet in self.records.values():
            if packet:
                packet['waiting'] = waiting_for(packet['filings'], packet['reports'])
        self.state.setdefault('phase', 'idle')
        if self.state['phase'] in ('running', 'applying'):
            self.state['phase'] = 'paused'
        self.apply()

    def status(self):
        with self.lock:
            state = dict(self.state)
            applied = {row[0] for row in self.summary.get('applied', [])}
            state['changed'] = sorted(set(state.get('changed', [])) & applied)
            return dict(state, total=len(self.targets), missing=self.missing,
                        securities=sum(len(t['symbols']) for t in self.targets.values()),
                        **self.summary)

    def apply(self):
        packets = {c:p for c, (_, p) in self.records.items() if p}
        summary = self.publish(packets)
        with self.lock:
            self.summary = summary

    def start(self, focus='', resume=True):
        with self.lock:
            if self.thread and self.thread.is_alive():
                return self.status()
            if self.state.get('retryAt', 0) > time.time():
                return self.status()
            now = time.time()
            started = self.state.get('started', 0)
            retry_failed=self.state['phase']=='done' and self.state.get('failed') and now-started<86400
            if not resume or not retry_failed and (self.state['phase'] != 'paused' or now - started > 14400):
                started = now
            queue = [c for c in self.targets if self.records.get(c, (0,))[0] < started]
            queue.sort(key=lambda c:(focus not in self.targets[c]['symbols'], -self.targets[c]['cap']))
            self.stop.clear()
            self.state = dict(phase='running', universe=self.universe, started=started, done=len(self.targets)-len(queue),
                              failed=[], changed=self.state.get('changed', []) if started != now else [])
            self.thread = threading.Thread(target=self.run, args=(queue,), name='sec-sync', daemon=True)
            self.thread.start()
            return self.status()

    def pause(self):
        self.stop.set()
        return self.status()

    def run(self, queue):
        batch, dirty, streak = {}, False, 0
        client = self.client_factory(self.stop)
        last = time.monotonic()
        reason = ''
        try:
            self.cache.save({}, self.state)
            try:
                for cik, packet, error in scan(client, queue, self.targets, self.base, self.records):
                    names = self.targets[cik]['symbols']
                    with self.lock:
                        self.state['done'] += 1
                        if error:
                            self.state['failed'] = [*self.state['failed'], [', '.join(names), error]]
                            streak = streak + 1 if error != 'HTTP 404' else 0
                        else:
                            streak = 0
                            before = self.records.get(cik, (0, {}))[1]
                            batch[cik] = self.records[cik] = time.time(), packet
                            if packet != before:
                                dirty = True
                                if packet.get('reports') != before.get('reports') and packet.get('reports'):
                                    self.state['changed'] = [*self.state['changed'], *names]
                    if streak >= 8:
                        reason = '通信または照合エラーが続いたため停止しました。'
                        self.stop.set()
                    if len(batch) >= 40 and not dirty:
                        self.cache.save(batch, self.state)
                        batch.clear()
                    # Publish useful results early without rebuilding on every response.
                    if dirty and time.monotonic()-last > (120 if self.summary.get('version') else 20):
                        self.apply()
                        self.cache.save(batch, self.state)
                        batch.clear()
                        dirty, last = False, time.monotonic()
            except Throttled as exc:
                code, seconds = exc.args
                self.state['retryAt'] = time.time()+max(60, seconds)
                reason = f'SEC 利用制限（HTTP {code}）。時間をおいて再開してください。'
                self.stop.set()
            self.state['phase'] = 'applying'
            if dirty:
                self.apply()
            self.cache.save(batch, self.state)
            with self.lock:
                self.state.update(phase='paused' if self.stop.is_set() else 'done',
                                  ended=time.time(), message=reason)
                self.cache.save({}, self.state)
        except Exception:
            import traceback
            traceback.print_exc()
            with self.lock:
                # Discard unpublished packets so a bad response cannot poison future retries.
                self.state.update(phase='error', message='決算の保存・反映に失敗しました。前回表示を維持します。')
                try:
                    stored,_=self.cache.load()
                    self.records={c:r for c,r in stored.items() if c in self.targets}
                    self.apply()
                except Exception:
                    traceback.print_exc()
