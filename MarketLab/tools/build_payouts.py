"""Pack annual SEC cash distributions for the existing USD fiscal periods."""
import argparse
from collections import defaultdict
from datetime import date
import gzip
import json
import math
from pathlib import Path

import duckdb

from collect_company_frames import IFRS_PAYOUT_TAGS, PAYOUT_TAGS, payout_requests

ROOT = Path(__file__).resolve().parents[1]


def build(folder):
    with duckdb.connect(str(ROOT / 'data/market_lab.duckdb'), read_only=True) as db:
        as_of, digest = db.execute('select snapshot_date,market_sha256 from finance_build').fetchone()
        # Frames contain the accession but no filing date.
        filed = dict(db.execute("""
            select accession, max(filed) from (
                select accession, filed from network_reports
                union all select accession, filed from finance_statements
                union all select accession, filed from network_xbrl where freq='Y'
            ) group by accession
        """).fetchall())
        periods = {(cik, start.isoformat(), end.isoformat(), origin)
                   for cik, start, end, origin in db.execute("""
                       select cik::int, begin_on, end_on, origin from network_trends
                       where freq='Y' and end_on - begin_on between 348 and 379
                   """).fetchall()}

    observations = defaultdict(dict)
    for tag, unit, frame in payout_requests():
        path = folder / f'{tag}_{frame}.json.gz'
        with gzip.open(path) as stream:
            data = json.load(stream)
        if (data['tag'], data['uom'], data['ccp']) != (tag, unit, frame):
            raise ValueError(path)
        if tag in IFRS_PAYOUT_TAGS:
            origin, field, rank = 'IFRS', IFRS_PAYOUT_TAGS.index(tag), 0
        else:
            # The two alternative tags describe overlapping amounts. Never add them.
            origin = 'US-GAAP'
            field, rank = divmod(PAYOUT_TAGS.index(tag), 2)
        for item in data['data']:
            cik, end, accession = item['cik'], item['end'], item['accn']
            if (cik, item.get('start'), end, origin) not in periods:
                continue
            # The middle two digits of the SEC accession give the submission
            # year. In the snapshot year require an independently dated filing.
            year = 2000 + int(accession.split('-')[1])
            day = filed.get(accession)
            period_end = date.fromisoformat(end)
            in_snapshot = (period_end <= day <= as_of if day else period_end.year <= year < as_of.year)
            if not in_snapshot or not math.isfinite(item['val']):
                continue
            row = observations[cik, end]
            priority = year, -rank, day or date.min, accession
            if field not in row or priority > row[field][0]:
                row[field] = priority, abs(item['val']) / 1e6, accession

    rows = defaultdict(dict)
    for (cik, end), fields in sorted(observations.items()):
        dividend, buyback = (fields.get(i, (None, None, None)) for i in range(2))
        rows[cik][end.replace('-', '')] = [dividend[1], buyback[1], dividend[2], buyback[2]]
    raw = json.dumps(dict(asOf=as_of.isoformat(), market=digest, rows=rows),
                     allow_nan=False, separators=(',', ':')).encode()
    target = ROOT / 'data/company-payouts.json.gz'
    temp = target.with_suffix('.tmp')
    temp.write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))
    temp.replace(target)
    print('SEC payout history:', len(rows), 'issuers,', len(observations), 'fiscal periods')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    build(parser.parse_args().folder)
