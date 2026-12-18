"""Regular-session prices and exact closing prices for comparison dates."""
from datetime import date, datetime, timedelta, timezone
import json
import math
from urllib.request import Request, urlopen
from .config import endpoint
from urllib.parse import quote as escape

RANGES = {"day": "3mo", "week": "3mo", "month": "3mo", "year": "2y",
          "1y": "2y", "3y": "5y", "5y": "10y"}
BATCH = 19


def trading_day(timestamp):
    # US regular session and daily bar stamps always fall on the same UTC date.
    return datetime.fromtimestamp(timestamp, timezone.utc).date()


def comparison_dates(day, sessions):
    boundaries = {"day": day, "week": day - timedelta(days=day.weekday()),
                  "month": day.replace(day=1), "year": day.replace(month=1, day=1)}
    for years in (1, 3, 5):
        try:
            anniversary = day.replace(year=day.year - years)
        except ValueError:  # Feb 29
            anniversary = day.replace(year=day.year - years, day=28)
        boundaries[f"{years}y"] = anniversary + timedelta(days=1)
    return {key: max((s for s in sessions if s < limit), default=None)
            for key, limit in boundaries.items()}


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def quote(day, price, volume, dates, closes, stamp=None):
    bases = {k: [d.isoformat(), closes[d]] for k, d in dates.items()
             if d and positive(closes.get(d))}
    return dict(day=day.isoformat(), price=price, volume=volume, bases=bases, stamp=stamp)


def offline(con, market):
    sessions = [r[0] for r in con.execute(
        "select date from finance_daily where ticker='MSFT' and volume>0 order by date"
    ).fetchall()]
    if not sessions:
        return
    day = sessions[-1]
    dates = comparison_dates(day, sessions)
    history = {}
    for ticker, d, close, volume in con.execute(
        "select ticker,date,close,volume from finance_daily where date in (select unnest(?)) and volume>0",
        [[day, *filter(None, dates.values())]]
    ).fetchall():
        history.setdefault(ticker, {})[d] = (close, volume)
    for row in market["rows"]:
        bars = history.get(row["ticker"], {})
        if day in bars and positive(bars[day][0]):
            row["dailyQuote"] = quote(day, *bars[day], dates, {d: v[0] for d, v in bars.items()})


def bars(row):
    """Persist only completed US sessions. Never treat an intraday tick as a close."""
    now=datetime.now(timezone.utc)
    meta=row["meta"]
    fields=row["indicators"]["quote"][0]
    result={}
    for i,stamp in enumerate(row["timestamp"]):
        d=trading_day(stamp)
        if d>now.date() or d==now.date() and (now.hour,now.minute)<(21,15):
            continue
        def value(key, fallback):
            a=fields.get(key) or []
            v=a[i] if i<len(a) else None
            if v is None and d==trading_day(meta["regularMarketTime"]):
                v=meta.get(fallback)
            return v if positive(v) else None
        close=value("close","regularMarketPrice")
        if not close:
            continue
        op=value("open","regularMarketOpen")
        vol=value("volume","regularMarketVolume")
        hi=value("high","regularMarketDayHigh")
        lo=value("low","regularMarketDayLow")
        if not (op and hi and lo and lo<=min(op,close)<=max(op,close)<=hi):
            op=hi=lo=None
        result[d.isoformat()]=[op,hi,lo,close,vol]
    return result


def parse(payload, symbols, anchors=None):
    series = {r["symbol"]: r["response"][0] for r in payload["spark"]["result"]
              if r.get("response")}
    reference = series["SPY"]
    day = trading_day(reference["meta"]["regularMarketTime"])
    sessions = {trading_day(t) for t in reference["timestamp"]}
    dates = comparison_dates(day, sessions)
    result = {}
    for ticker, symbol in symbols.items():
        try:
            row = series[symbol]
            meta = row["meta"]
            stamp = meta["regularMarketTime"]
            price = meta["regularMarketPrice"]
            if (meta["currency"] != "USD" or meta["symbol"] != symbol
                    or trading_day(stamp) != day or not positive(price)):
                continue
            series_closes = row["indicators"]["quote"][0]["close"]
            closes = {trading_day(t): v for t, v in zip(row["timestamp"], series_closes, strict=True)}
            result[ticker] = dict(quote(day, price, meta.get("regularMarketVolume"), dates, closes, stamp),
                                  bars=bars(row),source="Yahoo Finance")
            anchor = (anchors or {}).get(ticker)
            if anchor and positive(close := closes.get(date.fromisoformat(anchor))):
                result[ticker].update(anchorDay=anchor, anchorClose=close)
        except (KeyError, IndexError, TypeError, ValueError, OverflowError):
            continue
    return result


def fetch_quotes(tickers, period, anchors=None):
    symbols = {t: t.replace(".", "-") for t in tickers}
    url = endpoint("spark",symbols=",".join(symbols.values()),range=RANGES[period])
    req = Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
    with urlopen(req, timeout=15) as response:
        return parse(json.load(response), symbols, anchors)


def chart(symbol, period):
    req=Request(endpoint("chart",symbol=escape(symbol),range=RANGES[period]),headers={"User-Agent":"Mozilla/5.0"})
    with urlopen(req,timeout=15) as r:
        row=json.loads(r.read(8_000_000))["chart"]["result"][0]
    if row["meta"]["symbol"]!=symbol or row["meta"]["currency"]!="USD":
        raise ValueError("株価の通貨または記号が不一致です。")
    return row


def chart_quote(ticker,period,anchors,reference):
    sym=ticker.replace(".","-")
    series=[dict(symbol="SPY",response=[reference]),dict(symbol=sym,response=[chart(sym,period)])]
    data=parse({"spark":{"result":series}},{ticker:sym},anchors)
    return dict(data[ticker],source="Yahoo Chart")
