"""Checked SQLite restore points. The read-only research base stays separate."""
from contextlib import closing
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import tempfile
import time

from .storage import Store
from .config import policy

NAME = re.compile(r'[0-9]{8}-[0-9]{6}-[0-9]{6}-(?:auto|manual|before|daily|monthly|yearly)\.sqlite3')


def validate_settings(settings):
    if (not isinstance(settings,dict) or len(settings)>30000 or
            len(json.dumps(settings,ensure_ascii=False).encode())>12_000_000):
        raise ValueError('設定データが大きすぎます。')
    for k,v in settings.items():
        if not k.startswith('atlas.v1.') or len(k)>180 or not isinstance(v,str):
            raise ValueError('MarketAtlasの設定ではありません。')
        json.loads(v)
    return settings


def check(db):
    if db.execute('pragma quick_check').fetchone()!=('ok',):
        raise ValueError('バックアップの整合性検査に失敗しました。')


def checksum(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()


def points(store):
    folder = store.path.parent/'backups'
    return sorted((p for p in folder.glob('*.sqlite3') if NAME.fullmatch(p.name)
                   and not p.is_symlink() and p.is_file()), reverse=True)


def create(store, settings, kind='auto'):
    validate_settings(settings)
    folder = store.path.parent/'backups'
    folder.mkdir(exist_ok=True)
    path = folder/(datetime.now().strftime('%Y%m%d-%H%M%S-%f-')+kind+'.sqlite3')
    with store.lock, tempfile.TemporaryDirectory(dir=folder) as tmp:
        temp = Path(tmp)/'copy.db'
        with closing(sqlite3.connect(temp)) as target:
            if store.path.exists():
                with closing(store.connect()) as source:
                    source.backup(target)
            check(target)
        Store(temp).write(browser=settings, formatVersion=1)
        path.with_suffix('.sha256').write_text(checksum(temp),encoding='ascii')
        os.replace(temp,path)
        if kind=='auto':
            for old in [p for p in points(store) if p.name.endswith('-auto.sqlite3')][14:]:
                old.unlink(missing_ok=True)
                old.with_suffix('.sha256').unlink(missing_ok=True)
    return path.name


def warnings(store):
    result=[]
    try:
        cfg=policy()
        size=store.path.stat().st_size if store.path.exists() else 0
        if shutil.disk_usage(store.path.parent).free < max(cfg.get('minFreeMB',256)*1024**2,size*3):
            result.append('空き容量が不足しています。バックアップと更新を停止します。')
        if not cfg.get('backupFolder'):
            result.append('別媒体への複製先が未設定です。')
    except (OSError,ValueError,TypeError):
        result.append('保存先または設定を確認してください。')
    if getattr(store,'backup_error',''):
        result.append(store.backup_error)
    return result


def automatic(store,settings=None):
    if any('空き容量' in w for w in warnings(store)):
        raise ValueError('空き容量を確保してから再試行してください。')
    return create(store,store.read('browser',{}) if settings is None else settings)


def replicate(store,point):
    root=policy().get('backupFolder')
    if not root:
        return
    dest=Path(root)/'MarketAtlas-backups'
    dest.mkdir(parents=True,exist_ok=True)
    if dest.resolve()==point.parent.resolve():
        raise ValueError('別の保存先を指定してください。')
    target=dest/point.name
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        stage=Path(tmp)/'copy.db'
        digest=point.with_suffix('.sha256').read_text(encoding='ascii')
        shutil.copyfile(point,stage)
        if checksum(stage)!=digest:
            raise ValueError('複製の検証に失敗しました。')
        os.replace(stage,target)
        target.with_suffix('.sha256').write_text(digest,encoding='ascii')


def calendar(store,now=None):
    """One checked snapshot per day, month and year. Independent of pre-update rotation."""
    stamp=(now or datetime.now()).strftime('%Y%m%d')
    with store.lock:
        store.backup_error=''
        try:
            if any('空き容量' in w for w in warnings(store)):
                raise ValueError('空き容量不足')
            for kind,width,keep in [('daily',8,14),('monthly',6,12),('yearly',4,None)]:
                items=[p for p in points(store) if p.name.endswith('-'+kind+'.sqlite3')]
                current=next((p for p in items if p.name[:width]==stamp[:width]),None)
                if current is None:
                    current=store.path.parent/'backups'/create(store,store.read('browser',{}),kind)
                    items.insert(0,current)
                root=policy().get('backupFolder')
                if root and not (Path(root)/'MarketAtlas-backups'/current.with_suffix('.sha256').name).is_file():
                    replicate(store,current)
                if keep:
                    for old in items[keep:]:
                        old.unlink(missing_ok=True)
                        old.with_suffix('.sha256').unlink(missing_ok=True)
        except (OSError,ValueError,sqlite3.Error,TypeError):
            store.backup_error='定期保存または別媒体への複製に失敗しました。空き容量と設定を確認してください。'


def recover(manager):
    """Only run during server startup. Preserve the damaged file, even if SQLite cannot open it."""
    store=manager.store
    if not store:
        return
    if not manager.error and store.path.is_file():
        try:
            with closing(store.connect()) as db:
                check(db)
            validate_settings(store.read('browser',{}))
        except (ValueError,sqlite3.Error,OSError,EOFError):
            manager.error='更新ファイルの整合性エラー'
    if not manager.error and (store.path.exists() or not points(store)):
        return
    manager.error='更新ファイルが破損または見つかりません。バックアップを確認してください。'
    for p in points(store):
        try:
            restore(manager,p.name,{},recovery=True)
        except (OSError,ValueError,sqlite3.Error,EOFError,KeyError,TypeError):
            continue
        manager.notice='自動復旧しました。復元時点　'+p.name
        return


def restore(manager, name, settings, recovery=False):
    store = manager.store
    with manager.lock,store.lock:
        if manager.active():
            raise ValueError('更新中は復元できません。')
        path = next((p for p in points(store) if p.name==name),None)
        if path is None or checksum(path)!=path.with_suffix('.sha256').read_text(encoding='ascii'):
            raise ValueError('バックアップのファイルまたはハッシュを確認してください。')
        with tempfile.TemporaryDirectory(dir=store.path.parent) as tmp:
            stage = Path(tmp)/'restore.db'
            shutil.copyfile(path,stage)
            candidate = Store(stage)
            with closing(candidate.connect()) as db:
                check(db)
            if candidate.read('formatVersion')!=1:
                raise ValueError('未対応の保存形式です。')
            browser = validate_settings(candidate.read('browser'))
            generation = time.time_ns()//1_000_000
            candidate.write(generation=generation)
            # Build and validate a complete replacement before touching the live file.
            from .operations import Manager
            probe = Manager(manager.original,manager.db,stage,manager.sync_factory)
            if probe.error or not probe.view.sync:
                raise ValueError('この版では復元できません。')
            probe.view.dataset()
            if recovery or manager.error:
                if store.path.exists():
                    shutil.copyfile(store.path,store.path.with_name('corrupt-'+str(generation)+'.db'))
            else:
                create(store,settings,'before')
            os.replace(stage,store.path)
            probe.view.store = store
            probe.view.sync.cache.path = store.path
            manager.view = probe.view
            manager.last,manager.results = probe.last,probe.results
            manager.error,manager.generation = '',generation
            return browser
