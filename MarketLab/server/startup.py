"""Validate the running server and the local Vite build before opening a tab."""
import hashlib
import shutil
import subprocess

from .dataset import ROOT


def fingerprint(*patterns):
    digest = hashlib.sha256()
    for pattern in patterns:
        for path in sorted(ROOT.glob(pattern)):
            if path.is_file():
                digest.update(path.relative_to(ROOT).as_posix().encode() + b'\0')
                with path.open('rb') as file:
                    digest.update(hashlib.file_digest(file, 'sha256').digest())
    return digest.hexdigest()


def server_identity():
    return {
        'app': 'MarketAtlas',
        'root': hashlib.sha256(str(ROOT.resolve()).casefold().encode()).hexdigest()[:16],
        'serverVersion': fingerprint('server/*.py', 'tools/*.py', 'requirements.txt'),
    }


def check_server(status, port, *, allow_restart=False):
    """Only an interactive launcher may ask a compatible old server to exit."""
    expected = server_identity()
    if not isinstance(status, dict) or any(status.get(k) != expected[k] for k in ('app', 'root')):
        raise SystemExit(f'ポート {port} は別のアプリまたは別のフォルダーのサーバーが使用中です。')
    if status.get('serverVersion') == expected['serverVersion']:
        return
    if allow_restart and status.get('canRestart') is True and status.get('serverVersion'):
        return expected
    raise SystemExit('起動中のサーバーとコードが異なります。データ更新の完了後、'
                     '元のウィンドウで Ctrl+C を押して停止し、Start.cmd を開き直してください。')


def prepare_ui():
    # Git does not sync dist. Include the data imported by Vite and detect
    # deleted or replaced assets even when index.html is still present.
    index = ROOT / 'dist/index.html'
    stamp = ROOT / 'node_modules/.market-atlas-ui'
    inputs = fingerprint('src/**/*', 'public/**/*', 'data/*.json', 'index.html',
                         'package.json', 'pnpm-*.yaml', 'tsconfig*.json', 'vite.config.*')
    if index.is_file() and stamp.is_file() and stamp.read_bytes() == (inputs + fingerprint('dist/**/*')).encode():
        return

    pnpm = shutil.which('pnpm')
    if not pnpm:
        raise SystemExit('画面の再ビルドには pnpm が必要です。Node.js と pnpm を確認してください。')
    print('Market Atlas の画面をビルドしています…', flush=True)
    try:
        subprocess.run([pnpm, 'install', '--frozen-lockfile'], cwd=ROOT, check=True)
        subprocess.run([pnpm, 'run', 'build'], cwd=ROOT, check=True)
    except subprocess.CalledProcessError as exc:
        raise SystemExit('画面のビルドに失敗しました。上のエラーを確認してください。') from exc
    if not index.is_file():
        raise SystemExit('ビルド後に dist/index.html が見つかりません。')
    stamp.write_bytes((inputs + fingerprint('dist/**/*')).encode())
