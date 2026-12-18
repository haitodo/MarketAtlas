"""Annual analyst revenue estimates from the public Tigzig Yahoo Finance API."""
import json
import math
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen
from .config import endpoint


STORE = Path(__file__).resolve().parents[1] / 'data' / 'sales-estimates.json'
LIMIT = 25


def valid(v):
    return type(v) in (int, float) and math.isfinite(v)


def normalize(item, day):
    """Keep reported means and coverage. Only compare amounts in a single currency."""
    periods = {r.get('period'): r for r in (item.get('revenue') or []) if isinstance(r, dict)}
    result = {'observed': day}
    for key, period in [('current', '0y'), ('next', '+1y')]:
        row = periods.get(period, {})
        avg, base = row.get('avg'), row.get('yearAgoRevenue')
        n = row.get('numberOfAnalysts')
        unit = row.get('currency') or ''
        if not (valid(avg) and avg > 0 and valid(n) and n >= 1 and int(n) == n):
            continue
        if not isinstance(unit, str) or not re.fullmatch(r'[A-Z]{3}', unit):
            continue
        if key == 'next' and 'current' in result:
            prev = result['current']
            if unit != prev['currency'] or valid(base) and base > 0 and abs(prev['avg'] / base - 1) > .01:
                continue
            base = prev['avg']
        rec = {'avg': avg, 'n': int(n), 'currency': unit}
        if valid(base) and base > 0:
            rate = (avg / base - 1) * 100
            reported = row.get('growth')
            if valid(reported) and abs(rate - 100 * reported) > .25:
                continue
            rec.update(base=base, growth=round(rate, 6))
        for name in ('low', 'high'):
            v = row.get(name)
            if valid(v) and v > 0 and (v <= avg if name == 'low' else v >= avg):
                rec[name] = v
        result[key] = rec
        end = row.get('endDate')
        if key == 'current' and isinstance(end,str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',end):
            result['periodEnd'] = end
    return result if 'current' in result or 'next' in result else None


def read_store():
    records = json.loads(STORE.read_text(encoding='utf-8')) if STORE.exists() else {}
    return {t: r for t, r in records.items() if all(r[k].get('currency') for k in ('current', 'next') if k in r)}


def fetch(tickers):
    if not 1 <= len(tickers) <= LIMIT or not all(re.fullmatch(r'[A-Z0-9.-]{1,15}', t) for t in tickers):
        raise ValueError('Unsupported symbol or batch size')
    symbols = {t: t.replace('.', '-') for t in tickers}
    url = endpoint('estimates',symbols=','.join(symbols.values()))
    req = Request(url, headers={'User-Agent': 'MarketAtlas/1.0 (personal financial research)'})
    with urlopen(req, timeout=125) as response:
        data = json.load(response)
        left = int(response.headers.get('X-RateLimit-Remaining', 99))
        reset = int(response.headers.get('X-RateLimit-Reset', 0))
    if not isinstance(data, dict) or not any(k in data for k in symbols.values()):
        raise ValueError('Unrecognized estimates response')
    day = datetime.now(timezone.utc).date().isoformat()
    if left < 4:
        time.sleep(max(0, min(reset - time.time() + 1, 90)))
    return {t: normalize(data[symbol], day) for t, symbol in symbols.items()
            if isinstance(data.get(symbol), dict)}


def trend(ticker):
    url=endpoint('trend',symbol=ticker.replace('.','-'))
    with urlopen(Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=15) as r:
        trends=json.loads(r.read(4_000_000))['quoteSummary']['result'][0]['earningsTrend']['trend']
    rows=[]
    for entry in trends:
        if entry.get('period') not in ('0y','+1y'):
            continue
        raw=entry['revenueEstimate']
        row={k:v.get('raw') if isinstance(v,dict) else v for k,v in raw.items()}
        row.update(period=entry['period'],endDate=entry.get('endDate'),
                   currency=raw.get('currency') or entry.get('revenueEstimateCurrency'))
        rows.append(row)
    return normalize({'revenue':rows}, datetime.now(timezone.utc).date().isoformat())
