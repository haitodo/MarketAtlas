"""python -m server --port 8741 --open または python -m server --export PATH"""

import argparse
import asyncio
import hashlib
import os
import tempfile
import webbrowser
from pathlib import Path

from .dataset import ROOT, build_dataset, database_paths, encode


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


def run(port: int, open_browser: bool):
    import uvicorn
    from .api import create_app

    class LocalServer(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets=sockets)
            if self.started and open_browser:
                url = f"http://127.0.0.1:{port}/"
                index = ROOT / "dist" / "index.html"
                if index.is_file():
                    url += "?ui=" + hashlib.sha256(index.read_bytes()).hexdigest()[:12]
                asyncio.get_running_loop().run_in_executor(None, webbrowser.open, url)

    LocalServer(uvicorn.Config(
        create_app(), host="127.0.0.1", port=port, proxy_headers=False, access_log=False,
    )).run()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8741)
    parser.add_argument("--open", action="store_true", help="起動後にブラウザーを開く")
    parser.add_argument("--export", type=Path, metavar="PATH", help="静的JSONを書き出して終了")
    parser.add_argument("--base", action="store_true", help="決算補足データの再作成用に補足前のJSONを書き出す")
    args = parser.parse_args()
    if args.export is not None:
        export(args.export, with_statements=not args.base)
    elif args.base:
        parser.error("--base は --export と一緒に指定してください。")
    elif 1 <= args.port <= 65535:
        run(args.port, args.open)
    else:
        parser.error("port must be between 1 and 65535")


if __name__ == "__main__":
    main()
