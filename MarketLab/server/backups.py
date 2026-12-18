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

NAME = re.compile(r'[0-9]{8}-[0-9]{6}-[0-9]{6}-(?:auto|manual|before)\.sqlite3')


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


def restore(manager, name, settings):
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
            try:
                create(store, settings, 'before')
            except sqlite3.DatabaseError:
                if not manager.error:
                    raise
                shutil.copyfile(store.path,store.path.with_name('corrupt-'+str(generation)+'.db'))
            os.replace(stage,store.path)
            probe.view.store = store
            probe.view.sync.cache.path = store.path
            manager.view = probe.view
            manager.last,manager.results = probe.last,probe.results
            manager.error,manager.generation = '',generation
            return browser
