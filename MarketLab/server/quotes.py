"""Regular-session prices and exact closing prices for comparison dates."""
from datetime import date, datetime, timedelta, timezone
import json
import math
from urllib.request import Request, urlopen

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
            bars = row["indicators"]["quote"][0]["close"]
            closes = {trading_day(t): v for t, v in zip(row["timestamp"], bars, strict=True)}
            result[ticker] = quote(day, price, meta.get("regularMarketVolume"), dates, closes, stamp)
            anchor = (anchors or {}).get(ticker)
            if anchor and positive(close := closes.get(date.fromisoformat(anchor))):
                result[ticker].update(anchorDay=anchor, anchorClose=close)
        except (KeyError, IndexError, TypeError, ValueError, OverflowError):
            continue
    return result


def fetch_quotes(tickers, period, anchors=None):
    symbols = {t: t.replace(".", "-") for t in tickers}
    url = ("https://query1.finance.yahoo.com/v7/finance/spark?symbols=SPY,"
           + ",".join(symbols.values()) + "&range=" + RANGES[period] + "&interval=1d")
    req = Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
    with urlopen(req, timeout=15) as response:
        return parse(json.load(response), symbols, anchors)
