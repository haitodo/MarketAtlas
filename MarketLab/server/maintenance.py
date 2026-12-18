"""Only one process owns the live database. The scheduler cooperates with an open UI."""
from contextlib import contextmanager
from datetime import date
import hashlib
import http.client
import json
import logging
import threading
import time

from . import backups
from .config import policy,INTERVAL
from .dataset import ROOT


@contextmanager
def exclusive():
    import msvcrt
    with (ROOT/'data'/'maintenance.lock').open('a+b') as handle:
        handle.seek(0)
        try:
            msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
        except OSError as exc:
            raise SystemExit('同じフォルダーで更新または起動処理が進行中です。') from exc
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1)


def tick(manager,force=False):
    with manager.lock:
        if manager.active() or manager.error or manager.config_error or not manager.view.sync:
            return False
        if getattr(manager,'backup_day',None)!=date.today():
            backups.calendar(manager.store)
            if not getattr(manager.store,'backup_error',''):
                manager.backup_day=date.today()
        settings=manager.store.read('browser',{})
        auto=settings.get('atlas.v1.autoUpdate')
        enabled=manager.auto_default if auto is None else json.loads(auto) is True
        if force or enabled:
            manager.start('due')
        return True


def background(manager,stop):
    # The browser can finish its first settings migration before the first run.
    while not stop.wait(60):
        try:
            tick(manager)
        except Exception:
            manager.notice='自動点検に失敗しました。設定と保存先を確認してください。'
            logging.exception('Maintenance failed')
        if stop.wait(240):
            break


def enable(app):
    manager=app.state.manager
    if not manager.config_error:
        manager.auto_default=policy().get('auto',True)
    backups.recover(manager)
    stop=threading.Event()
    def start():
        threading.Thread(target=background,args=(manager,stop),name='atlas-check',daemon=True).start()
    def shutdown():
        stop.set()
        with manager.lock:
            manager.start('stop')
            worker=getattr(manager,'worker',None)
            sync=manager.view.sync
        for thread in (worker,sync.thread if sync else None):
            if thread and thread.is_alive():
                thread.join(30)
    app.router.add_event_handler('startup',start)
    app.router.add_event_handler('shutdown',shutdown)


def remote(port):
    conn=http.client.HTTPConnection('127.0.0.1',port,timeout=120)
    try:
        conn.request('GET','/api/health')
        response=conn.getresponse()
        status=json.loads(response.read(16384))
        key=hashlib.sha256(str(ROOT.resolve()).casefold().encode()).hexdigest()[:16]
        if status.get('app')!='MarketAtlas' or status.get('root')!=key:
            raise SystemExit('別のアプリまたは別の版が起動しています。')
        conn.request('POST','/api/operations?action=due',headers={'X-MarketAtlas':'operations'})
        response=conn.getresponse()
        state=json.loads(response.read())
        if response.status!=200:
            raise SystemExit(state.get('detail','更新を開始できません。'))
        while state['busy']:
            time.sleep(5)
            conn.request('GET','/api/operations')
            state=json.loads(conn.getresponse().read())
        return state
    except ConnectionRefusedError:
        return None
    finally:
        conn.close()


def run(port):
    status=remote(port)
    if status is None:
        from .api import create_app
        with exclusive():
            manager=create_app().state.manager
            backups.recover(manager)
            if not tick(manager,True):
                raise SystemExit(manager.error or manager.config_error or '財務DBを確認してください。')
            while manager.active():
                time.sleep(.5)
            status=manager.status()
    print(json.dumps({k:r.get('status') for k,r in status['results'].items()}))
    if status['error'] or any(r.get('error') for r in status['results'].values()):
        raise SystemExit(1)
