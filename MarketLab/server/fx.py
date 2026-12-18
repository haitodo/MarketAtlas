"""USD per reporting-currency unit, for cross-sectional comparisons only."""
from calendar import monthrange
from collections import defaultdict
import csv
from datetime import date
from http.client import HTTPException
import io
import math
import re
from zipfile import BadZipFile, ZipFile
import zlib

from tools.collect_market import fetch

ECB = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip'
BIS = 'https://stats.bis.org/api/v1/data/WS_XRU/D.AR+CL+CO+PE+TW?startPeriod={}-01-01&format=csv'
BIS_CURRENCIES = {'AR':'ARS','CL':'CLP','CO':'COP','PE':'PEN','TW':'TWD'}


def ecb(blob):
    # Both currency columns are quoted per EUR on the same fixing date.
    with ZipFile(io.BytesIO(blob)) as z:
        name = 'eurofxref-hist.csv'
        if z.getinfo(name).file_size > 8_000_000:
            raise ValueError('ECB 配信データの容量超過')
        rows = csv.DictReader(io.StringIO(z.read(name).decode('utf-8-sig')))
    for row in rows:
        day = date.fromisoformat(row['Date'])
        usd = float(row['USD'])
        yield day, 'EUR', usd
        for code, value in row.items():
            if code and re.fullmatch('[A-Z]{3}', code) and code != 'USD' and value not in ('', 'N/A'):
                yield day, code, usd / float(value)


def bis(blob):
    # BIS WS_XRU is domestic currency per US dollar. Some series repeat
    # Friday's fixing over the weekend. Only count weekday observations.
    for row in csv.DictReader(io.StringIO(blob.decode('utf-8-sig'))):
        if (row['FREQ'] != 'D' or row['COLLECTION'] != 'A' or row['UNIT_MULT'] != '0'
                or row['OBS_STATUS'] != 'A' or BIS_CURRENCIES.get(row['REF_AREA']) != row['CURRENCY']):
            continue
        day = date.fromisoformat(row['TIME_PERIOD'])
        if day.weekday() < 5:
            yield day, row['CURRENCY'], 1 / float(row['OBS_VALUE'])


def monthly(samples, today):
    """Keep complete months. Weight each daily observation equally across months."""
    groups = defaultdict(dict)
    for day, code, rate in samples:
        if day >= today.replace(day=1) or day.year < today.year-3:
            continue
        series = groups[code, day.isoformat()[:7]]
        if not 0 < rate < 10000 or day in series:
            raise ValueError('為替レートの異常値・日付重複')
        series[day] = rate
    result = {}
    for (code, month), series in sorted(groups.items()):
        last = max(series)
        if len(series) >= 15 and min(series).day <= 7 and last.day >= monthrange(last.year,last.month)[1]-6:
            result.setdefault(code, {})[month] = [round(math.fsum(series.values()), 12), len(series)]
    return result


def average(rates, currency, end, months):
    if end.day != monthrange(end.year,end.month)[1]:
        return None
    total, count = 0., 0
    for i in range(months):
        year, month = divmod(end.year * 12 + end.month-1-i, 12)
        sample = rates.get(currency, {}).get(f'{year:04}-{month+1:02}')
        if not sample:
            return None
        amount, days = sample
        if not 15 <= days <= 23 or not 0 < amount/days < 10000:
            return None
        total += amount
        count += days
    return total / count


def refresh(saved, today):
    rates = {code: dict(series) for code, series in saved.items()}
    failed = []
    for name, location, parse in [('ECB', ECB, ecb), ('BIS', BIS.format(today.year-3), bis)]:
        try:
            fresh = monthly(parse(fetch(location)), today)
            if not fresh:
                raise ValueError('為替データ未取得')
            for code, records in fresh.items():
                rates.setdefault(code, {}).update(records)
        except (OSError, HTTPException, ValueError, TypeError, KeyError, ArithmeticError,
                BadZipFile, EOFError, csv.Error, zlib.error, RuntimeError):
            failed.append(name)
    return rates, ('・'.join(failed)+' の為替データを取得できず、保存分を使います。' if failed else '')
