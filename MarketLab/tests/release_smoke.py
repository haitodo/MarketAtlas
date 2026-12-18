"""Exercise an actual private release on Windows from an isolated, unpacked copy."""
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from zipfile import ZipFile

from server.storage import Store
from server.config import DEFAULTS, INTERVAL

PROBE="""
import asyncio
from pathlib import Path
from server.api import create_app
from server.maintenance import enable,exclusive
from server.backups import points
async def main():
    with exclusive():
        app=create_app()
        enable(app)
        async with app.router.lifespan_context(app):
            m=app.state.manager
            assert not m.error and '自動復旧' in m.notice, (m.error,m.notice)
            assert m.auto_default and m.store.read('browser')['atlas.v1.pins']=='["us:AAPL"]'
            assert len(m.view.dataset()['market']['rows'])>3500
            assert len(points(m.store))>=3
            assert list(Path('data').glob('corrupt-*.db'))
            print('Release lifespan, isolated corruption recovery, settings and daily/monthly/yearly backups OK')
asyncio.run(main())
"""


def verify(archive):
    with TemporaryDirectory() as tmp:
        with ZipFile(archive) as bundle:
            bundle.extractall(tmp)
        root=Path(tmp)/'MarketAtlas'
        for line in (root/'SHA256SUMS.txt').read_text(encoding='utf8').splitlines():
            digest,relative=line.split('  ',1)
            with (root/relative).open('rb') as f:
                if hashlib.file_digest(f,'sha256').hexdigest()!=digest:
                    raise ValueError(relative)
        env={**os.environ,'UV_OFFLINE':'1','UV_PYTHON_DOWNLOADS':'never','PYTHONUTF8':'1'}
        for key in ('VIRTUAL_ENV','PYTHONHOME','PYTHONPATH','UV_PROJECT_ENVIRONMENT','UV_RUN_RECURSION_DEPTH'):
            env.pop(key,None)
        app=root/'MarketLab'
        database=app/'data/sec-updates.sqlite3'
        store=Store(database)
        store.write(last={k:time.time() for k in INTERVAL},results={},browser={'atlas.v1.pins':'["us:AAPL"]'})
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=str(sock.getsockname()[1])
        # All real provider hostnames are disabled in this temporary installation.
        urls={k:'https://127.0.0.1:'+port+'/'+v.split('/',3)[-1] for k,v in DEFAULTS.items()}
        (app/'data/operations.json').write_text(json.dumps({'urls':urls,'auto':True}),encoding='utf8')
        opts=dict(env=env,timeout=240,check=True,stdin=subprocess.DEVNULL,creationflags=subprocess.CREATE_NO_WINDOW)
        subprocess.run([str(root/'Start.cmd'),'--maintain','--port',port],cwd=root,**opts)
        assert len(list((app/'data/backups').glob('*.sqlite3')))==3
        database.write_bytes(b'damaged test copy')
        env['PYTHONPATH']=str(app/'runtime')
        subprocess.run([str(app/'portable/uv.exe'),'run','--offline','--no-project','--no-config',
                        '--no-python-downloads','--python',str(app/'portable/python/python.exe'),
                        'python','-B','-c',PROBE],cwd=app,**opts)


if __name__=='__main__':
    verify(Path(sys.argv[1]))
