"""Build a relocatable, private Windows folder with its own tested interpreter and data."""
import hashlib
from importlib import metadata
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from zipfile import ZipFile, ZIP_DEFLATED

from server.dataset import ROOT, database_path
from server.backups import checksum

RELEASE = ROOT.parent/'releases'
TOOLS = ('collect_market','collect_prices','compute_finance','fundamentals','peer_valuation','statement_facts')


def copy(src,dest):
    dest.parent.mkdir(parents=True,exist_ok=True)
    shutil.copy2(src,dest)


def copy_tree(src,dest):
    shutil.copytree(src,dest,ignore=shutil.ignore_patterns(
        '__pycache__','*.pyc','*.pyo','*.pdb','site-packages','test','tests','idlelib','turtledemo'))


def build(target):
    folder=target/'MarketLab'
    for key in ('Start.cmd','requirements.txt','ai-outlook.csv','OPERATIONS.md','Schedule.ps1','operations.example.json'):
        copy(ROOT/key,folder/key)
    copy(ROOT.parent/'Start.cmd',target/'Start.cmd')
    copy(ROOT/'OPERATIONS.md',target/'README.md')
    copy_tree(ROOT/'dist',folder/'dist')
    for src in (ROOT/'server').glob('*.py'):
        if not src.name.startswith('test_'):
            copy(src,folder/'server'/src.name)
    for key in TOOLS:
        copy(ROOT/'tools'/(key+'.py'),folder/'tools'/(key+'.py'))
    for src in (ROOT/'data').iterdir():
        if src.is_file() and src.name!='operations.json' and src.suffix in ('.csv','.json','.gz','.psv','.tsv'):
            copy(src,folder/'data'/src.name)
    copy(database_path(),folder/'data'/'market_lab.duckdb')
    state=ROOT/'data'/'sec-updates.sqlite3'
    if state.is_file():
        with closing(sqlite3.connect(state.as_uri()+'?mode=ro',uri=True)) as db, \
             closing(sqlite3.connect(folder/'data'/state.name)) as snapshot:
            db.backup(snapshot)
            if snapshot.execute("select 1 from sqlite_master where name='atlas'").fetchone():
                snapshot.execute("delete from atlas where name='browser'")
                snapshot.commit()
    portable=folder/'portable'
    copy(Path(shutil.which('uv')).resolve(),portable/'uv.exe')
    base=Path(sys.base_prefix)
    for name in ('python.exe','python3.dll','python314.dll','vcruntime140.dll','vcruntime140_1.dll','LICENSE.txt'):
        copy(base/name,portable/'python'/name)
    for name in ('Lib','DLLs'):
        copy_tree(base/name,portable/'python'/name)
    # Use only pinned dependencies. Do not ship a user environment or tools for package installation.
    paths=set()
    for item in (ROOT/'requirements.txt').read_text().splitlines():
        name,version=item.split('==')
        dist=metadata.distribution(name)
        if dist.version!=version:
            raise ValueError(item)
        for entry in dist.files or []:
            if '..' in entry.parts or entry.is_absolute() or '__pycache__' in entry.parts or entry.suffix=='.pyc':
                continue
            path=Path(dist.locate_file(entry))
            if path.is_file() and entry not in paths:
                copy(path,folder/'runtime'/entry)
                paths.add(entry)
    versions=dict(python=sys.version.split()[0],uv=subprocess.check_output(['uv','--version'],text=True).strip())
    (target/'versions.json').write_text(json.dumps(versions,indent=2),encoding='utf8')


def main():
    if sys.platform!='win32' or sys.version_info[:3]!=(3,14,7):
        raise SystemExit('Use Windows and uv --python 3.14.7')
    RELEASE.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=RELEASE) as tmp:
        dest=Path(tmp)/'MarketAtlas'
        build(dest)
        env={**os.environ,'UV_OFFLINE':'1','UV_PYTHON_DOWNLOADS':'never'}
        for key in ('VIRTUAL_ENV','PYTHONHOME','PYTHONPATH','UV_PROJECT_ENVIRONMENT','UV_RUN_RECURSION_DEPTH'):
            env.pop(key,None)
        subprocess.run([str(dest/'Start.cmd'),'--check'],cwd=dest,env=env,
                       check=True,stdin=subprocess.DEVNULL,timeout=240)
        files=sorted(p for p in dest.rglob('*') if p.is_file())
        manifest=''.join(checksum(p)+'  '+p.relative_to(dest).as_posix()+'\n' for p in files)
        (dest/'SHA256SUMS.txt').write_text(manifest,encoding='utf8')
        name='MarketAtlas-Windows-x64-'+hashlib.sha256(manifest.encode()).hexdigest()[:10]
        archive=Path(tmp)/(name+'.zip')
        with ZipFile(archive,'w',compression=ZIP_DEFLATED,compresslevel=2,strict_timestamps=False) as package:
            for p in [*files,dest/'SHA256SUMS.txt']:
                package.write(p,p.relative_to(dest.parent))
        with ZipFile(archive) as package:
            if package.testzip() is not None:
                raise ValueError('ZIP validation failed')
        final=RELEASE/archive.name
        if not final.exists():
            os.replace(archive,final)
        if not (RELEASE/name).exists():
            os.rename(dest,RELEASE/name)
        print('READY',final,checksum(final),flush=True)


if __name__=='__main__':
    main()
