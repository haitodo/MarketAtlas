"""ローカルの固定スナップショットとビルド済み UI の配信。"""

from pathlib import Path

from fastapi import FastAPI, Response, HTTPException
from fastapi.responses import FileResponse
from urllib.error import HTTPError
from .quotes import fetch_quotes, BATCH, RANGES
from . import estimates
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .dataset import ROOT, build_dataset, database_path, encode, market_dataset


def create_app(dist: Path | None = None) -> FastAPI:
    db = database_path()
    data = build_dataset(db=db) if db else market_dataset()
    body = encode(data)
    counts = {
        "seed": len(data["seed"]),
        "sbi": len(data["sbi"]),
        "metrics": len(data["metrics"]),
        "market": len(data["market"]["rows"]),
        "finance": len(data.get("finance",{}).get("rows",[])),
        "axes": len(data.get("finance",{}).get("axes",[])),
    }
    source = db.relative_to(ROOT.parent).as_posix() if db else None
    issue = data["market"]["meta"].get("financeIssue")
    print(f"Market Atlas - {source or 'market.json'} | market={counts['market']} finance={counts['finance']} axes={counts['axes']}", flush=True)
    if issue:
        print(f"全米財務を利用できません。{issue}", flush=True)
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(GZipMiddleware, minimum_size=2048, compresslevel=3)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    @app.get("/api/health")
    async def health():
        return {"status": "ok", **counts, "database": source, "financeIssue": issue}

    allowed = {r["ticker"] for r in data["market"]["rows"]}

    @app.get("/api/estimates")
    def sales_estimates(symbols: str, response: Response):
        tickers = list(dict.fromkeys(symbols.split(",")))
        if len(tickers)>estimates.LIMIT or not allowed.issuperset(tickers):
            raise HTTPException(400)
        response.headers["Cache-Control"] = "no-store"
        try:
            return estimates.fetch(tickers)
        except HTTPError as e:
            if e.code == 429:
                raise HTTPException(429, headers={'Retry-After': e.headers.get('Retry-After','90')})
            raise HTTPException(502)
        except (OSError, ValueError, KeyError, TypeError, OverflowError):
            raise HTTPException(502)

    @app.get("/api/quotes")
    def quotes(symbols: str, period: str, response: Response):
        tickers = symbols.split(",")
        if period not in RANGES or len(tickers) > BATCH or not allowed.issuperset(tickers):
            raise HTTPException(400)
        response.headers["Cache-Control"] = "no-store"
        try:
            return fetch_quotes(tickers, period)
        except HTTPError as e:
            raise HTTPException(429 if e.code == 429 else 502) from e
        except (OSError, ValueError, KeyError, TypeError, IndexError) as e:
            raise HTTPException(502) from e

    @app.get("/api/dataset")
    async def dataset():
        return Response(
            content=body, media_type="application/json",
            headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
        )

    public = dist if dist is not None else ROOT / "dist"
    index = public / "index.html"
    if index.is_file():
        # Only the entry page has a fixed filename. Vite hashes the JS and CSS.
        @app.get("/")
        @app.get("/index.html")
        async def index_page():
            return FileResponse(index, headers={"Cache-Control": "no-store"})

        app.mount("/", StaticFiles(directory=public, html=True), name="frontend")
    else:
        @app.get("/")
        async def not_built():
            return Response("UIのビルドが必要です。", status_code=503, media_type="text/plain")
    return app
