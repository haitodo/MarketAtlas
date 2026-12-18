"""ローカルの財務データ、SEC決算更新とビルド済み UI の配信。"""

from datetime import date
import math
from pathlib import Path
from threading import Lock
from urllib.error import HTTPError

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import backups, estimates, imports, quality
from .dataset import ROOT, build_dataset, database_path, encode, market_dataset
from .operations import Manager
from .quotes import BATCH, RANGES, fetch_quotes
from .sec_sync import Sync
from .startup import server_identity
from .valuation import reprice


def create_app(dist: Path | None = None, *, sec_path=ROOT / "data" / "sec-updates.sqlite3",
               on_restart=None) -> FastAPI:
    # Report the version loaded at startup even if a pull changes files on disk.
    identity = server_identity()
    db = database_path()
    data = build_dataset(db=db) if db else market_dataset()
    manager = Manager(data, db, sec_path, Sync)
    pricing = Lock()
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
        view = manager.view
        diagnostic=manager.diagnostics()
        return {**identity, **counts, "market": len(view.allowed), "finance": len(view.ids),
                "canRestart": on_restart is not None, "busy": manager.active(),
                "status": "degraded" if manager.error or issue or manager.config_error or
                      any(r.get('error') for r in manager.results.values()) else "ok",
                "diagnostics":diagnostic,
                "database": source, "financeIssue": issue, "updateIssue":manager.error or None}

    app.state.manager = manager

    @app.post('/api/restart')
    def restart(request: Request, target: dict):
        # The launcher must know the new code on disk. Never accept a browser request
        # or let a delayed request shut down the replacement server.
        if (on_restart is None or request.headers.get('X-MarketAtlas') != 'restart'
                or 'origin' in request.headers or target == identity or target != server_identity()):
            raise HTTPException(403)
        with manager.lock:
            if manager.active():
                return {'busy': True}
            # Reserve the writer until Uvicorn has drained its outstanding requests.
            manager.stage = 'restarting'
            on_restart()
            return {'restarting': True}

    def requested_view(request):
        view = manager.view
        revision = request.headers.get('X-MarketAtlas-Revision')
        if revision and revision != view.revision:
            raise HTTPException(409, '名簿が変わりました。データ管理で最新の保存分を開いてください。')
        return view

    @app.get('/api/history')
    def history(request: Request, ticker: str):
        view=requested_view(request)
        if not view.sync or ticker not in view.ids:
            raise HTTPException(400)
        bars,sales=view.store.series(ticker,view.ids[ticker])
        packet=view.sync.records.get(view.ids[ticker],(0,{}))[1]
        return Response(content=encode(dict(ticker=ticker,cik=view.ids[ticker],bars=bars,metrics=view.store.metrics(ticker,view.ids[ticker]),
            estimates=sales,reports=packet.get('reports',[]))),media_type='application/json',
            headers={'Cache-Control':'no-store'})

    @app.get('/api/template')
    def template(kind: str):
        if kind not in imports.COLUMNS:
            raise HTTPException(400)
        return Response(content=('\ufeff'+imports.COLUMNS[kind]+'\r\n').encode(),media_type='text/csv',
                        headers={'Content-Disposition':f'attachment; filename="{kind}.csv"'})

    @app.post('/api/import')
    async def import_data(request: Request, kind: str):
        if request.headers.get('X-MarketAtlas')!='import' or kind not in imports.COLUMNS:
            raise HTTPException(403)
        body=bytearray()
        async for part in request.stream():
            if len(body)+len(part)>imports.LIMIT:
                raise HTTPException(413,'CSVは32MBまでです。')
            body.extend(part)
        import asyncio
        def start():
            with manager.lock:
                requested_view(request)
                manager.start(kind,csv=bytes(body))
                return manager.status()
        try:
            return await asyncio.to_thread(start)
        except (ValueError,OSError) as exc:
            raise HTTPException(409,str(exc))

    @app.post('/api/settings')
    def settings(request: Request, changes: dict, replace: bool=False):
        if request.headers.get('X-MarketAtlas')!='settings':
            raise HTTPException(403)
        with manager.lock:
            if manager.error or not manager.store:
                raise HTTPException(409,'更新ファイルを確認してください。')
            try:
                values={} if replace else manager.store.read('browser',{})
                values.update(changes)
                manager.store.write(browser=backups.validate_settings(values))
            except (ValueError,TypeError) as e:
                raise HTTPException(400,str(e))
        return {'saved':True}

    @app.get('/api/operations')
    def operations(response: Response):
        response.headers['Cache-Control'] = 'no-store'
        return manager.status()

    @app.post('/api/operations')
    def update_all(request: Request, action: str, focus: str='', settings: dict | None=None, period: str='day'):
        if request.headers.get('X-MarketAtlas')!='operations':
            raise HTTPException(403)
        try:
            with manager.lock:
                requested_view(request)
                manager.start(action, focus, settings,period)
        except (ValueError,OSError) as exc:
            raise HTTPException(409, str(exc))
        return manager.status()

    @app.post('/api/backups')
    def backup(request: Request, action: str, settings: dict, name: str=''):
        if request.headers.get('X-MarketAtlas')!='backups':
            raise HTTPException(403)
        if not manager.store or action not in ('manual','auto','restore'):
            raise HTTPException(400)
        try:
            with manager.lock:
                if action=='restore':
                    return dict(settings=backups.restore(manager,name,settings))
                if manager.error:
                    raise ValueError(manager.error)
                name=backups.create(manager.store,settings,action)
                if action=='manual':
                    try:
                        backups.replicate(manager.store,manager.store.path.parent/'backups'/name)
                    except (OSError,ValueError):
                        manager.store.backup_error='本体に保存しましたが複製に失敗しました。'
                return dict(name=name)
        except (ValueError,OSError) as exc:
            raise HTTPException(409,str(exc))

    @app.get("/api/original")
    def original():
        return Response(content=encode(data), media_type="application/json", headers={"Cache-Control":"no-store"})

    @app.post("/api/valuation")
    def valuation(request: Request, prices: dict[str, dict], version: str = '', revision: str = ''):
        if request.headers.get('X-MarketAtlas') != 'valuation':
            raise HTTPException(403)
        view = manager.view
        current = view.current[0]
        if not current.get('finance') or current['finance'].get('secVersion','') != version or revision!=view.revision:
            raise HTTPException(409)
        if not view.allowed.issuperset(prices):
            raise HTTPException(400)
        try:
            for q in prices.values():
                date.fromisoformat(q['day'])
                for key in ('price','volume','change','anchorClose'):
                    n = q.get(key)
                    if n is not None and (type(n) not in (float,int) or not math.isfinite(n) or abs(n)>1e20):
                        raise ValueError()
                if not q.get('price') or q['price'] <= 0:
                    raise ValueError()
        except (KeyError, ValueError, TypeError, OverflowError):
            raise HTTPException(400)
        with pricing:
            result = reprice(current, prices)
        return Response(content=encode(result), media_type="application/json", headers={"Cache-Control":"no-store"})

    @app.get("/api/earnings")
    def earnings_status(response: Response):
        response.headers["Cache-Control"] = "no-store"
        view = manager.view
        sync = view.sync
        if sync is None:
            raise HTTPException(503, '財務DBまたはSEC更新ファイルを読み込めません。')
        return dict(sync.status(),revision=view.revision)

    @app.get("/api/earnings/results")
    async def earnings_results(request: Request):
        patch = requested_view(request).current[1]
        if patch is None:
            raise HTTPException(404)
        return Response(content=patch, media_type="application/json", headers={"Cache-Control": "no-store"})

    @app.post("/api/earnings")
    def earnings(request: Request, response: Response, action: str, focus: str = '', settings: dict | None=None):
        # Only the local app can send this custom header. No CORS is enabled.
        if request.headers.get("X-MarketAtlas") != 'earnings':
            raise HTTPException(403)
        if action not in ('start', 'resume', 'pause') or focus and focus not in manager.view.allowed:
            raise HTTPException(400)
        response.headers["Cache-Control"] = "no-store"
        with manager.lock:
            view = requested_view(request)
            sync = view.sync
            if sync is None:
                raise HTTPException(503, '財務DBまたはSEC更新ファイルを読み込めません。')
            if manager.stage and action != 'pause':
                raise HTTPException(409,'一括更新中です。')
            try:
                if action=='pause':
                    manager.start('stop')
                elif not manager.active():
                    manager.start('earnings',focus,settings)
            except (OSError,ValueError) as exc:
                raise HTTPException(409,str(exc))
            return dict(sync.status(),revision=view.revision)

    @app.get("/api/estimates")
    def sales_estimates(symbols: str, response: Response, request: Request):
        tickers = list(dict.fromkeys(symbols.split(",")))
        view = requested_view(request)
        if len(tickers)>estimates.LIMIT or not view.allowed.issuperset(tickers):
            raise HTTPException(400)
        response.headers["Cache-Control"] = "no-store"
        try:
            result = estimates.fetch(tickers)
            with manager.lock:
                if view.sync and view is manager.view and request.headers.get('X-MarketAtlas')=='save':
                    old=manager.store.observations(view.ids)['estimates']
                    result={t:r for t,r in result.items() if quality.valid('estimates',r,old.get(t),date.today())}
                    manager.store.record('estimates',view.ids,result)
            return result
        except HTTPError as e:
            if e.code == 429:
                raise HTTPException(429, headers={'Retry-After': e.headers.get('Retry-After','90')})
            raise HTTPException(502)
        except (OSError, ValueError, KeyError, TypeError, OverflowError):
            raise HTTPException(502)

    @app.get("/api/quotes")
    def quotes(symbols: str, period: str, response: Response, request: Request):
        tickers = symbols.split(",")
        view = requested_view(request)
        if period not in RANGES or len(tickers) > BATCH or not view.allowed.issuperset(tickers):
            raise HTTPException(400)
        response.headers["Cache-Control"] = "no-store"
        try:
            anchors = view.anchors
            result = fetch_quotes(tickers, period, anchors)
            return {t:{k:v for k,v in q.items() if k!='bars'} for t,q in result.items()}
        except HTTPError as e:
            raise HTTPException(429 if e.code == 429 else 502) from e
        except (OSError, ValueError, KeyError, TypeError, IndexError) as e:
            raise HTTPException(502) from e

    @app.get("/api/dataset")
    def dataset():
        view = manager.view
        current = view.dataset()
        if sec_path is not None:
            meta = dict(current['market']['meta'],generation=manager.generation, updateIssue=manager.error)
            if not manager.error and manager.store:
                meta.update(browser=manager.store.read('browser'),coordinated=bool(view.sync),autoDefault=manager.auto_default)
            if manager.error and current.get('finance'):
                meta.update(managed=True,revision=view.revision)
            current = dict(current, market=dict(current['market'],meta=meta))
        return Response(
            content=encode(current), media_type="application/json",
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
