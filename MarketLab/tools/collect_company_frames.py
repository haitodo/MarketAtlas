"""Cache additional SEC Frames for company charts. Run separately from the offline build."""
import argparse
import concurrent.futures
import gzip
import json
import os
from pathlib import Path
import threading
import time
import urllib.error
import urllib.request

SALES_TAGS = (
    'RevenuesNetOfInterestExpense',
    'RegulatedAndUnregulatedOperatingRevenue',
    'RevenueFromContractWithCustomerIncludingAssessedTax',
)
SHARES = 'CommonStockSharesOutstanding'
BASIC = 'WeightedAverageNumberOfSharesOutstandingBasic'
BANK_TAGS = ('InterestIncomeExpenseNet', 'NoninterestIncome')
PAYOUT_TAGS = (
    'PaymentsOfDividends', 'PaymentsOfDividendsCommonStock',
    'PaymentsForRepurchaseOfCommonStock', 'PaymentsForRepurchaseOfEquity',
)
IFRS_PAYOUT_TAGS = ('DividendsPaidClassifiedAsFinancingActivities', 'PaymentsToAcquireOrRedeemEntitysShares')


def payout_requests():
    for y in range(2026, 2008, -1):
        # These IFRS concepts have no SEC USD Frames for CY2022–26.
        for tag in PAYOUT_TAGS + (IFRS_PAYOUT_TAGS if 2017 <= y <= 2021 else ()):
            yield tag, 'USD', f'CY{y}'


def requests():
    for y in range(2026, 2008, -1):
        year = f'CY{y}'
        periods = [year]
        if y >= 2014:
            periods.extend(year + f'Q{q}' for q in range(1, 4 if y == 2026 else 5))
        for frame in periods:
            for tag in SALES_TAGS:
                if y >= 2017 or tag != SALES_TAGS[-1]:
                    yield tag, 'USD', frame
            for tag in BANK_TAGS:
                yield tag, 'USD', frame
            if y >= 2013:
                if 'Q' in frame:
                    yield SHARES, 'shares', frame + 'I'
                yield BASIC, 'shares', frame


def collect(folder, payouts=False):
    folder.mkdir(parents=True, exist_ok=True)
    gate = threading.Lock()
    stopped = threading.Event()
    agent = os.environ.get('SEC_USER_AGENT', 'MarketAtlas/1.0 personal financial research (local desktop, non-commercial)')

    def fetch(task):
        tag, unit, frame = task
        dest = folder / f'{tag}_{frame}.json.gz'
        if dest.exists() or stopped.is_set():
            return
        taxonomy = 'ifrs-full' if tag in IFRS_PAYOUT_TAGS else 'us-gaap'
        url = f'https://data.sec.gov/api/xbrl/frames/{taxonomy}/{tag}/{unit}/{frame}.json'
        req = urllib.request.Request(url, headers={'User-Agent': agent, 'Accept-Encoding': 'gzip'})
        with gate:
            time.sleep(.4)
            if stopped.is_set():
                return
        try:
            with urllib.request.urlopen(req, timeout=40) as response:
                raw = response.read()
            if raw.startswith(b'\x1f\x8b'):
                raw = gzip.decompress(raw)
            data = json.loads(raw)
            if data['tag'] != tag or data['ccp'] != frame or data['uom'] != unit:
                raise ValueError('Unexpected SEC frame')
            temp = dest.with_suffix('.tmp')
            temp.write_bytes(gzip.compress(raw, compresslevel=2, mtime=0))
            temp.replace(dest)
        except (ValueError, OSError, KeyError) as error:
            print(tag, frame, error, flush=True)
            if getattr(error, 'code', None) in (403, 429):
                stopped.set()

    tasks = list(payout_requests() if payouts else requests())
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        for i, _ in enumerate(pool.map(fetch, tasks), 1):
            if i % 50 == 0 or i == len(tasks):
                print(f'{i}/{len(tasks)}   {len(list(folder.glob("*.json.gz")))} files', flush=True)
    if stopped.is_set():
        raise SystemExit('SEC requested a pause')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    parser.add_argument('--payouts', action='store_true', help='Collect annual dividends and share repurchases only')
    args = parser.parse_args()
    collect(args.folder, args.payouts)
