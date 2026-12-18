"""Run the Windows UI against the real server and DB, with an isolated simulated SEC feed."""
from datetime import date
from pathlib import Path
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import threading
import time
from unittest.mock import patch

import uvicorn

from server.api import create_app
from server.test_earnings import FY, SELECTED, annual, submission
from server.sec_sync import Sync


def updated_directory(previous):
    stocks = previous['market']['rows']
    day = date.today().isoformat()
    meta = dict(previous['market']['meta'],quoteFetchedAt=day+'T23:59:59Z',
                directoryCreated=day+'T23:59',issuerSource='previous')
    ciks = {r['ticker']:r['cik'] for r in previous['finance']['rows'] if r.get('cik')}
    extra = dict(stocks[0],ticker='ATLASIPO',name='Test Issuer',dailyQuote=None)
    return dict(meta=meta,ciks=ciks,rows=[*stocks,extra])


class Feed:
    def __init__(self, stop):
        self.stop = stop

    def get(self, path):
        cik = int(path.split('CIK')[-1].split('.')[0])
        if path.startswith('submissions/'):
            selected = SELECTED if cik == 320193 else {}
            if cik == 723125:
                selected = {FY:['2027-01-28','8-K','2027-01-28']}
            return dict(submission(selected), cik=cik)
        return dict(annual(), cik=cik) if cik == 320193 else dict(cik=cik, facts={})


def main():
    with TemporaryDirectory() as tmp, socket.socket() as sock:
        with patch('server.api.Sync', side_effect=lambda *a:Sync(*a, client_factory=Feed)):
            app = create_app(sec_path=Path(tmp)/'cache.sqlite3')
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level='warning'))
        thread = threading.Thread(target=server.run, kwargs={'sockets':[sock]}, daemon=True)
        thread.start()
        try:
            test = 'operations' if '--operations' in sys.argv else 'earnings'
            def prices(batch,*args):
                return {t:dict(price=120,volume=80,stamp=1797368401,day=date.today().isoformat(),
                               bases={'day':['2026-12-14',110]}) for t in batch}
            with patch('server.listings.fetch_directory',side_effect=updated_directory), \
                 patch('server.operations.fx.refresh',side_effect=lambda rates,*_:(rates,'')), \
                 patch('server.operations.market_caps.collect',side_effect=lambda stocks,ids,caps,*_:(caps,'')), \
                 patch('server.operations.fetch_quotes',side_effect=prices), \
                 patch('server.quotes.chart',side_effect=OSError('offline')), \
                 patch('server.quality.quotes.BATCH',6000):
                subprocess.run([shutil.which('pnpm'),'exec','node',f'tests/{test}.mjs',f'http://127.0.0.1:{port}/'],
                               check=True, timeout=480)
                deadline=time.monotonic()+120
                while app.state.manager.active() and time.monotonic()<deadline:
                    time.sleep(.25)
                if app.state.manager.active():
                    raise TimeoutError('background update has not stopped')
        finally:
            server.should_exit = True
            thread.join(15)


if __name__ == '__main__':
    main()
