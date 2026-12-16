"""Build the optional SEC sales and historical market-cap supplement, without changing the source DB."""
import argparse
from collections import defaultdict
import csv
from datetime import date, timedelta
import gzip
import json
import math
from pathlib import Path

import duckdb

from collect_company_frames import BANK_TAGS, BASIC, SALES_TAGS, SHARES, requests

ROOT = Path(__file__).resolve().parents[1]
AS_OF = date(2026, 12, 14)
QUOTE_DATE = date(2026, 12, 11)
BANK_INDUSTRIES = {'Major Banks', 'Banks', 'Commercial Banks', 'Savings Institutions',
                   'Investment Bankers/Brokers/Service', 'Finance: Consumer Services', 'Finance Companies'}


def stamp(day):
    return day.year * 10000 + day.month * 100 + day.day


def load_frames(folder, ids):
    sales = defaultdict(dict)
    shares = defaultdict(lambda: defaultdict(dict))
    for tag, unit, frame in requests():
        path = folder / f'{tag}_{frame}.json.gz'
        with gzip.open(path) as stream:
            obj = json.load(stream)
        assert (obj['tag'], obj['uom'], obj['ccp']) == (tag, unit, frame)
        for item in obj['data']:
            cik, amount = item['cik'], item['val']
            if cik not in ids or not math.isfinite(amount):
                continue
            end = date.fromisoformat(item['end'])
            if end > AS_OF:
                continue
            if tag == SHARES:
                if amount > 0:
                    shares[cik][end]['end'] = amount
                continue
            if 'start' not in item:
                continue
            start = date.fromisoformat(item['start'])
            days = (end - start).days
            freq = 'q' if 'Q' in frame else 'y'
            if not (73 <= days <= 104 if freq == 'q' else 348 <= days <= 379):
                continue
            if tag == BASIC:
                if amount > 0:
                    shares[cik][end][freq] = amount
            else:
                sales[cik, freq, end][tag] = (amount, start, item['accn'])
    return sales, shares


def revenue(facts, bank):
    # Use total net revenue or total utility revenue before any contract subtotal.
    for tag, source in zip(SALES_TAGS[:2], ('bank', 'utility')):
        if tag in facts:
            return *facts[tag], source
    if bank and all(tag in facts for tag in BANK_TAGS):
        interest, other = (facts[tag] for tag in BANK_TAGS)
        if interest[1:] == other[1:]:
            return interest[0] + other[0], *interest[1:], 'bankSum'
    if not bank and SALES_TAGS[2] in facts:
        return *facts[SALES_TAGS[2]], 'tax'
    return None


def additional_sales(frames, reported, banks):
    candidates = {}
    for key, facts in frames.items():
        value = revenue(facts, key[0] in banks)
        if value is not None and value[0] >= 0:
            candidates[key] = value
    # No annualisation. Require the same definition and all 3 adjacent standalone quarters.
    for (cik, freq, end), (amount, start, _, kind) in list(candidates.items()):
        if freq != 'y' or (cik, 'q', end) in candidates or (cik, 'y', end) not in reported:
            continue
        if reported[cik, 'y', end][0] != start:
            continue
        remaining = amount
        for _ in range(3):
            parts = [(day, row) for delta in range(73, 105)
                     if (row := candidates.get((cik, 'q', day := start + timedelta(days=delta))))
                     and row[1] == start and row[3] == kind]
            if len(parts) != 1:
                break
            day, row = parts[0]
            remaining -= row[0]
            start = day + timedelta(days=1)
        else:
            if 73 <= (end - start).days <= 104 and remaining >= 0:
                candidates[cik, 'q', end] = remaining, start, None, kind
    result = defaultdict(list)
    for key, (amount, start, accession, kind) in sorted(candidates.items()):
        cik, freq, end = key
        known = reported.get(key)
        if known:
            begin, previous, tag = known
            if start != begin:
                continue
            if previous is not None:
                # A contract tag can be a subtotal. Keep all other reported sales intact.
                if tag != 1 or kind not in ('bank', 'utility', 'bankSum') or not accession:
                    continue
        elif accession:
            # The Frames feed can already contain results filed after this snapshot.
            # Add fields to known periods, not new, otherwise undated filings.
            continue
        elif kind == 'tax':
            # A derived Q4 is only usable when the year's sales definition agrees.
            if reported.get((cik, 'y', end), (None, None))[1] not in (None, candidates[cik, 'y', end][0]):
                continue
        result[cik].append([freq, stamp(end), amount, kind, accession])
    return result


def adjusted_shares(observations, latest, events):
    """Check each share basis against the next one, allowing only documented splits.

    Comparative statements can already reflect a later split. Consider both the original
    and restated basis. Never extrapolate a current share count to a past date.
    """
    reference, next_day = latest, QUOTE_DATE
    for day, counts in sorted(observations.items(), reverse=True):
        if (next_day - day).days > 400:
            break
        factors = [1.]
        for split_day, factor in sorted(events, reverse=True):
            if day < split_day <= QUOTE_DATE:
                factors.append(factors[-1] * factor)
        for basis in ('end', 'q', 'y'):
            if basis not in counts:
                continue
            options = [counts[basis] * f for f in factors]
            best = min(options, key=lambda n: abs(math.log(n / reference)))
            if .75 <= best / reference <= 1 / .75:
                yield day, best, basis
                reference, next_day = best, day
                break


def close_prices(db):
    # Only trade dates on or before the exact fiscal end. Limit the join to seven days.
    sql = """
        with dates as (
          select distinct s.ticker,t.end_on from network_trends t
          join finance_security s on t.cik=s.cik::int
          where t.end_on >= '2013-01-01' and s.ticker <> 'UPC'
        ), days as (
          select ticker,end_on,end_on-r.i::int as date from dates cross join range(7) r(i)
        )
        select ticker,end_on,max(date),arg_max(close,date)
        from days join network_daily using(ticker,date)
        where volume>0 and close>0 and date <= '2026-12-11'
        group by ticker,end_on
    """
    return {(t, day): (d, p) for t, day, d, p in db.execute(sql).fetchall()}


def build(folder):
    db = duckdb.connect(str(ROOT / 'data/market_lab.duckdb'), read_only=True,
                        config={'threads': 4, 'memory_limit': '2GB'})
    asof, digest = db.execute('select snapshot_date,market_sha256 from finance_build').fetchone()
    assert asof == AS_OF
    stocks = db.execute("""select s.cik::int, ticker,industry,cap,price from finance_security s
        join finance_market using(ticker) where cik is not null and ticker != 'UPC' order by ticker""").fetchall()
    banks = {c for c, _, industry, *_ in stocks if industry in BANK_INDUSTRIES}
    frames, shares = load_frames(folder, {r[0] for r in stocks})
    reported = {(c, f.lower(), d): (start, v, tag) for c, f, d, start, v, tag in db.execute(
        'select cik,freq,end_on,begin_on,sales,sales_tag from network_series').fetchall()}
    sales = additional_sales(frames, reported, banks)
    split_events = defaultdict(list)
    issuers = {t: c for c, t, *_ in stocks}
    with (ROOT / 'data/company-splits.csv').open(encoding='utf8', newline='') as stream:
        for r in csv.DictReader(stream):
            if r['ticker'] in issuers:
                split_events[issuers[r['ticker']]].append((date.fromisoformat(r['date']),
                    float(r['numerator']) / float(r['denominator'])))
    prices = close_prices(db)
    db.close()
    caps = defaultdict(list)
    for cik, ticker, _, cap, price in stocks:
        if not cap or not price or min(cap, price) <= 0:
            continue
        for d, count, basis in adjusted_shares(shares[cik], cap / price, split_events[cik]):
            if (ticker, d) in prices:
                traded, close = prices[ticker, d]
                caps[ticker].append([stamp(d), round(close * count / 1e6, 6), stamp(traded), basis])
    data = dict(market=digest, asOf=asof.isoformat(), sales=sales, caps=caps)
    raw = json.dumps(data, allow_nan=False, separators=(',', ':')).encode()
    target = ROOT / 'data/company-charts.json.gz'
    temp = target.with_suffix('.tmp')
    temp.write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))
    temp.replace(target)
    for key in ('sales', 'caps'):
        print(key, len(data[key]), sum(map(len, data[key].values())))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    build(parser.parse_args().folder)
