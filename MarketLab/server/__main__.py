"""python -m server --port 8741 --open または python -m server --export PATH"""

import argparse
import asyncio
import hashlib
import http.client
import json
import os
import tempfile
import time
import webbrowser
from pathlib import Path

from .dataset import ROOT, build_dataset, database_paths, encode
from .startup import check_server, prepare_ui


def export(path: Path, *, with_statements=True):
    if path.resolve() in {
        *(db.resolve() for db in database_paths()),
        (ROOT / "data" / "market.json").resolve(),
        (ROOT / "data" / "descriptions.json").resolve(),
        (ROOT / "data" / "leadership.json").resolve(),
        (ROOT / "data" / "leadership-review.json").resolve(),
        (ROOT / "data" / "sales-estimates.json").resolve(),
        (ROOT / "data" / "sales-unavailable.json").resolve(),
        (ROOT / "data" / "growth-balance.json").resolve(),
        (ROOT / "data" / "dcf-filings.json").resolve(),
        (ROOT / "data" / "company-statements.json.gz").resolve(),
        (ROOT / "data" / "company-reports.json").resolve(),
        (ROOT / "data" / "company-zero-sales.json").resolve(),
        (ROOT / "data" / "company-proxy-income.json").resolve(),
    }:
        raise ValueError("入力ファイルへの書き出しはできません。")
    content = encode(build_dataset(with_statements=with_statements))
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    try:
        with temp:
            temp.write(content)
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)
    print(f"{path} ({len(content):,} bytes)")


def request_restart(connection, target):
    """An update can start between the health check and the request."""
    connection.request('POST', '/api/restart', body=json.dumps(target),
                       headers={'X-MarketAtlas': 'restart', 'Content-Type': 'application/json'})
    response = connection.getresponse()
    result = json.loads(response.read(16384))
    if response.status == 200 and result == {'restarting': True}:
        return True
    if response.status == 200 and result == {'busy': True}:
        return False
    raise SystemExit('サーバーを切り替えられませんでした。Start.cmd を開き直してください。')


def running(port: int):
    waiting = False
    while True:
        connection = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
        try:
            connection.request('GET', '/api/health')
            response = connection.getresponse()
            if response.status != 200:
                raise ValueError()
            status = json.loads(response.read(16384))
            target = check_server(status, port, allow_restart=True)
            if target is None:
                return True
            if not isinstance(status.get('busy'), bool):
                raise ValueError()
            if not status['busy'] and request_restart(connection, target):
                print('更新したコードで Market Atlas を再起動します。', flush=True)
                return False
        except ConnectionRefusedError:
            return False
        except (OSError, ValueError, http.client.HTTPException):
            raise SystemExit(f'ポート {port} で Market Atlas の応答を確認できませんでした。')
        finally:
            connection.close()
        if not waiting:
            print('データ更新の完了後に自動で再起動します。このウィンドウは開いたままにしてください。', flush=True)
            waiting = True
        time.sleep(5)


def browser_url(port: int):
    url = f"http://127.0.0.1:{port}/"
    index = ROOT / "dist" / "index.html"
    if index.is_file():
        url += "?ui=" + hashlib.sha256(index.read_bytes()).hexdigest()[:12]
    return url


def run(port: int, open_browser: bool, build_ui: bool):
    reuse = running(port)
    if build_ui:
        prepare_ui()
    if reuse:
        print('Reusing Market Atlas at', port)
        if open_browser:
            webbrowser.open(browser_url(port))
        return
    import uvicorn
    from .api import create_app
    from .maintenance import enable, exclusive

    class LocalServer(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets=sockets)
            if self.started and open_browser:
                asyncio.get_running_loop().run_in_executor(None, webbrowser.open, browser_url(port))

    def restart():
        server.should_exit = True

    with exclusive(wait=True):
        app = create_app(on_restart=restart)
        enable(app)
        server = LocalServer(uvicorn.Config(
            app, host="127.0.0.1", port=port, proxy_headers=False, access_log=False,
        ))
        server.run()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8741)
    parser.add_argument("--open", action="store_true", help="起動後にブラウザーを開く")
    parser.add_argument("--prepare-ui", action="store_true", help="ソース版の画面を必要時に再ビルド")
    parser.add_argument("--export", type=Path, metavar="PATH", help="静的JSONを書き出して終了")
    parser.add_argument("--base", action="store_true", help="決算補足データの再作成用に補足前のJSONを書き出す")
    parser.add_argument("--check", action="store_true", help="配布版を外部通信なしで検証")
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--maintain",action="store_true",help="定期保存と期限到来分の更新を実行して終了")
    args = parser.parse_args()
    if args.check:
        if args.prepare_ui:
            prepare_ui()
        from .api import create_app
        manager = create_app().state.manager
        if manager.error or not manager.view.sync or not (ROOT/'dist/index.html').is_file():
            raise SystemExit('Invalid release or cache')
        data = manager.view.dataset()
        if len(data['finance']['rows']) != len(data['market']['rows']):
            raise SystemExit('Invalid universe')
        print('Market Atlas ready:',len(data['market']['rows']),'stocks',flush=True)
    elif args.maintain:
        from .maintenance import run as maintain
        maintain(args.port)
    elif args.export is not None:
        export(args.export, with_statements=not args.base)
    elif args.base:
        parser.error("--base は --export と一緒に指定してください。")
    elif 1 <= args.port <= 65535:
        run(args.port, args.open and not args.no_browser, args.prepare_ui)
    else:
        parser.error("port must be between 1 and 65535")


if __name__ == "__main__":
    main()
