"""Dated USD market caps for display. These must never be treated as a share count."""
from datetime import date
from http.client import HTTPException
import re
from time import monotonic
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from urllib.robotparser import RobotFileParser

from .valuation import MAX_AGE, expired, positive


SITE = 'https://stockanalysis.com'
AGENT = 'MarketAtlas/1.0 (AI agent, personal investment research)'


def url(ticker):
    return f'{SITE}/stocks/{ticker.lower()}/'


def parse(page, ticker, cik, today):
    # Read the single stock header, never a related story, a chart value or
    # executable page code. A format change leaves the previous sample intact.
    headers = re.findall(r'info:\{type:"stocks",(.{1,3000}?),features:\{', page)
    if len(headers) != 1:
        return None
    header = headers[0]
    def field(pattern):
        found = re.findall(r'(?:^|,)' + pattern + r'(?=,|$)', header)
        return found[0] if len(found) == 1 else None
    issuer = field(r'cik:"([0-9]{1,10})"')
    amount = field(r'marketCap:([1-9][0-9]{0,14})')
    day = field(r'td:"(\d{4}-\d\d-\d\d)"')
    if (field(r'ticker:"([A-Z0-9.-]+)"') != ticker or not issuer or issuer.zfill(10) != cik
            or 'curr:{main:"USD",price:"USD",' not in header or 'archived:false,' not in header
            or not amount or not day or expired(day, MAX_AGE['directory'], today)
            or day > today.isoformat() or date.fromisoformat(day).weekday() >= 5):
        return None
    return dict(cik=cik, day=day, cap=int(amount))


def read(location):
    with urlopen(Request(location, headers={'User-Agent': AGENT}), timeout=15) as response:
        if response.geturl() != location:
            raise ValueError('銘柄ページが転送されました。')
        return response.read(2_000_000).decode('utf-8')


def collect(stocks, ciks, saved, stop, progress, today):
    """Only query holes in the Nasdaq snapshot. Allow a full week between checks."""
    result, pending = {}, []
    for stock in stocks:
        t = stock['ticker']
        cik = ciks.get(t)
        if positive(stock.get('cap')) or not cik or not re.fullmatch(r'[A-Z0-9.-]{1,15}', t):
            continue
        old = saved.get(t)
        if old and old['cik'] == cik and not expired(old['day'], MAX_AGE['directory'], today):
            result[t] = old
            if not expired(old['day'], 6, today):
                continue
        pending.append(t)
    if not pending:
        return result, ''
    rules = RobotFileParser()
    failures = 0
    errors = (OSError, HTTPException, ValueError)
    try:
        rules.parse(read(SITE+'/robots.txt').splitlines())
    except errors:
        return result, 'Stock Analysis の取得条件を確認できず、時価総額の補充を保留しました。'
    delay = max(1.25, rules.crawl_delay(AGENT) or 0)
    last = monotonic()
    for i, t in enumerate(pending):
        progress.update(total=len(pending), done=i, count=len(result))
        if not rules.can_fetch(AGENT, url(t)):
            continue
        if stop.wait(max(0, last+delay-monotonic())):
            break
        last = monotonic()
        try:
            item = parse(read(url(t)), t, ciks[t], today)
            if item and item['day'] >= result.get(t, {}).get('day', ''):
                result[t] = item
            failures = 0
        except errors as exc:
            if isinstance(exc, HTTPError):
                exc.close()
                if exc.code in (403, 429):
                    return result, f'時価総額の補充を停止しました（Stock Analysis HTTP {exc.code}）。'
                if exc.code == 404:
                    continue
            failures += 1
            if failures >= 4:
                return result, '時価総額の補充で通信エラーが続いたため前回値を維持しました。'
    return result, ''
