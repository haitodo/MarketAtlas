"""Cache public SEC, Stock Analysis and Yahoo Finance data for an offline gap audit."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from collections import Counter
import gzip
import json
import os
from pathlib import Path
import re
import threading
import time
import urllib.error
import urllib.request
import urllib.robotparser

SITE = 'https://stockanalysis.com'
AGENT = 'MarketAtlas/1.0 (AI agent, personal investment research)'
# Directly listed bank charters. Do not use a subsidiary's call report for its parent.
BANKS = {'ASBH':32526, 'FRBA':58481, 'HIFS':90211, 'NBN':19690,
         'RCBC':18983, 'SSBI':32203, 'TOWN':35095}
# The original market file predates these ticker changes. Require a second
# match against the SEC submissions header before displaying their histories.
NEW_SYMBOLS = {'AOMC':'0000798528', 'AVRX':'0001661059', 'ZYMX':'0001964314'}


def fdic(cert):
    return (f'https://api.fdic.gov/banks/financials?filters=CERT%3A{cert}%20AND%20REPDTE%3A'
            '%5B20090101%20TO%2020261214%5D&fields=CERT,NAME,REPDTE,NETINC,NETINCQ,INTINC,'
            'EINTEXP,NIM,NONII,NONIIQ&sort_by=REPDTE&sort_order=DESC&limit=100&format=json')


def overview(ticker, freq):
    return f"{SITE}/stocks/{ticker.lower().replace('.', '-')}/financials/" + ('?p=quarterly' if freq == 'q' else '')


def yahoo(ticker, operating=False):
    symbol = ticker.replace('.', '-')
    keys = ','.join(period + field for period in ('annual','quarterly','semiAnnual')
                    for field in ('TotalRevenue','OperatingIncome','FreeCashFlow','CapitalExpenditure','NetIncome'))
    if operating:
        keys = 'annualOperatingRevenue,quarterlyOperatingRevenue'
    return (f'https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/{symbol}'
            f'?symbol={symbol}&type={keys}&period1=1230768000&period2=1797292800')


def targets(data, source):
    if source == 'fdic':
        return {t:fdic(cert) for t,cert in BANKS.items()}
    fin = data['finance']
    history = fin['network']['h']
    queue = []
    for stock, ref in zip(data['market']['rows'], fin['rows'], strict=True):
        t = stock['ticker']
        assert t == ref['ticker'] and re.fullmatch(r'[A-Z0-9.-]+', t)
        profile = fin['profiles'][t]
        for freq in ('y', 'q'):
            periods = history.get(t, {}).get(freq, []) + profile.get(freq, {}).get('periods', [])
            last = max((p[0] for p in periods if p[1] is not None), default=0)
            missing = not periods or not last or not any(p[5] is not None for p in periods)
            stale = last < (20250101 if freq == 'y' else 20260601)
            priority = (0 if missing else 1 if stale else 2, -(stock.get('cap') or 0), freq)
            if source in ('sec','submissions'):
                cik = ref['cik'] or NEW_SYMBOLS.get(t)
                if cik and (source == 'sec' or (freq == 'y' and missing)):
                    cik = f"{int(cik):010d}"
                    location = 'api/xbrl/companyfacts' if source == 'sec' else 'submissions'
                    queue.append((priority, cik, f'https://data.sec.gov/{location}/CIK{cik}.json'))
            elif source == 'operating':
                latest = max((p[0] for p in periods), default=0)
                if stale or last<latest:
                    queue.append((priority, 'stock-'+t, yahoo(t, operating=True)))
            elif source == 'yahoo':
                sparse = not all(any(p[i] is not None for p in periods) for i in (2,3,4))
                if missing or stale or sparse or len(periods) < (4 if freq=='y' else 8):
                    queue.append(((bool(periods),*priority), 'stock-'+t, yahoo(t)))
            elif missing or stale:
                # Give listings without any results priority over older data.
                queue.append(((bool(periods), *priority), f'{freq}-{t}', overview(t, freq)))
    return dict((key, url) for _, key, url in sorted(queue))


def collect(snapshot, cache, source):
    folder = cache / source
    folder.mkdir(parents=True, exist_ok=True)
    sec = source in ('sec', 'submissions')
    agent = os.environ.get('SEC_USER_AGENT', AGENT) if sec else AGENT
    interval = {'sec':.26, 'submissions':.32, 'overview':1.25, 'yahoo':.58, 'operating':.65, 'fdic':1.0}[source]
    stop = threading.Event()
    gate = threading.Lock()
    next_request = 0.

    def read(url):
        req = urllib.request.Request(url, headers={'User-Agent': agent, 'Accept-Encoding': 'gzip'})
        with urllib.request.urlopen(req, timeout=40) as response:
            raw = response.read()
        return gzip.decompress(raw) if raw.startswith(b'\x1f\x8b') else raw

    if source=='overview':
        robots = urllib.robotparser.RobotFileParser()
        robots.parse(read(SITE + '/robots.txt').decode().splitlines())

    def download(item):
        nonlocal next_request
        key, url = item
        path = folder / (key + '.gz')
        if path.exists() or path.with_suffix('.404').exists():
            return 'cached'
        if source=='overview' and not robots.can_fetch(agent, url):
            return 'excluded'
        with gate:
            time.sleep(max(0, next_request - time.monotonic()))
            if stop.is_set():
                return 'paused'
            next_request = time.monotonic() + interval
        try:
            raw = read(url)
            if source!='overview' and not raw.startswith(b'{'):
                raise ValueError('unexpected response')
            tmp = path.with_suffix('.tmp')
            tmp.write_bytes(gzip.compress(raw, compresslevel=1, mtime=0))
            tmp.replace(path)
            return 'ok'
        except (ValueError, OSError) as error:
            code = getattr(error, 'code', None)
            if code == 404:
                path.with_suffix('.404').touch()
            else:
                print(key, error, flush=True)
            if code in (403, 429):
                stop.set()
                print('Paused', error.headers.get('Retry-After'), flush=True)
            return str(code or 'error')

    tasks = targets(json.loads(snapshot.read_bytes()), source)
    print(source, len(tasks), flush=True)
    counts = Counter()
    with ThreadPoolExecutor(4 if sec else 2) as workers:
        for i, result in enumerate(workers.map(download, tasks.items()), 1):
            counts[result] += 1
            if i in (1, 10, len(tasks)) or i % 100 == 0:
                print(i, counts, flush=True)
            if stop.is_set():
                break


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('cache', type=Path)
    parser.add_argument('source', choices=['sec', 'submissions', 'overview', 'yahoo', 'operating', 'fdic'])
    args = parser.parse_args()
    collect(args.snapshot, args.cache, args.source)
