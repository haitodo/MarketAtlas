"""python -m server --port 8741 --open または python -m server --export PATH"""

import argparse
import asyncio
import os
import tempfile
import webbrowser
from pathlib import Path

from .dataset import ROOT, build_dataset, database_path, encode


def export(path: Path):
    if path.resolve() in {
        database_path().resolve(), (ROOT / "data" / "market.json").resolve(),
        (ROOT / "data" / "descriptions.json").resolve(),
        (ROOT / "data" / "leadership.json").resolve(),
        (ROOT / "data" / "leadership-review.json").resolve(),
        (ROOT / "data" / "sales-estimates.json").resolve(),
        (ROOT / "data" / "sales-unavailable.json").resolve(),
        (ROOT / "data" / "growth-balance.json").resolve(),
        (ROOT / "data" / "dcf-filings.json").resolve(),
    }:
        raise ValueError("入力ファイルへの書き出しはできません。")
    content = encode(build_dataset())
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
                asyncio.get_running_loop().run_in_executor(None, webbrowser.open, url)

    LocalServer(uvicorn.Config(
        create_app(), host="127.0.0.1", port=port, proxy_headers=False, access_log=False,
    )).run()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8741)
    parser.add_argument("--open", action="store_true", help="起動後にブラウザーを開く")
    parser.add_argument("--export", type=Path, metavar="PATH", help="静的JSONを書き出して終了")
    args = parser.parse_args()
    if args.export is not None:
        export(args.export)
    elif 1 <= args.port <= 65535:
        run(args.port, args.open)
    else:
        parser.error("port must be between 1 and 65535")


if __name__ == "__main__":
    main()
