"""Check potential scale errors in annual payout denominators against SEC filings."""
import argparse
from collections import defaultdict
import gzip
import json
import os
from pathlib import Path
import time
from urllib.request import Request, urlopen

import duckdb

ROOT = Path(__file__).resolve().parents[1]


def load_income(folder, cik, tag='NetIncomeLoss'):
    path = folder / (f'net-{cik}.json.gz' if tag == 'NetIncomeLoss' else f'{tag}-{cik}.json.gz')
    if not path.exists():
        agent = os.environ.get('SEC_USER_AGENT', 'MarketAtlas/1.0 personal financial research (local desktop, non-commercial)')
        url = f'https://data.sec.gov/api/xbrl/companyconcept/CIK{cik:010}/us-gaap/{tag}.json'
        time.sleep(.4)
        with urlopen(Request(url, headers={'User-Agent': agent}), timeout=35) as response:
            raw = response.read()
        info = json.loads(raw)
        if int(info['cik']) != cik or info['tag'] != tag:
            raise ValueError(url)
        path.write_bytes(gzip.compress(raw, mtime=0))
    with gzip.open(path) as stream:
        return json.load(stream)['units']['USD']


def proxy_candidates():
    with duckdb.connect(str(ROOT / 'data/market_lab.duckdb'), read_only=True) as db:
        return db.execute("""
            select t.cik::int,t.begin_on,t.end_on,t.sales,t.net,t.op,x.accession
            from network_trends t join network_xbrl x using(cik,freq,begin_on,end_on)
            where t.freq='Y' and t.origin='US-GAAP' and x.tag=5
              and not exists (select 1 from network_reports r where r.accession=x.accession)
              and not exists (select 1 from network_xbrl z where z.accession=x.accession and z.tag<>5)
            order by 1,3
        """).fetchall()

def verify(folder):
    with gzip.open(ROOT / 'data/company-payouts.json.gz') as stream:
        payouts = json.load(stream)
    periods = proxy_candidates()
    candidates = defaultdict(dict)
    targets = defaultdict(set)
    for cik, start, end, sales, net, op, accession in periods:
        row = payouts['rows'].get(str(cik), {}).get(end.strftime('%Y%m%d'))
        if not row:
            continue
        candidates[cik][start.isoformat(), end.isoformat()] = net, accession
        # These thresholds trigger a review only. A small profit or large payout
        # is never grounds for changing a value or discarding the observation.
        cash = sum(v or 0 for v in row[:2])*1e6
        if abs(net)*300 < max(abs(sales or 0), abs(op or 0)) or cash >= 100*abs(net):
            targets[cik].add((start.isoformat(), end.isoformat()))
    checked = defaultdict(dict)
    for i, cik in enumerate(sorted(targets), 1):
        annual = defaultdict(list)
        proxies = set()
        for item in load_income(folder, cik):
            key = item.get('start'), item['end']
            if key not in candidates[cik] or not item['end'] <= item['filed'] <= payouts['asOf']:
                continue
            if item['form'].split('/')[0] in ('10-K','20-F','40-F'):
                annual[key].append(item)
            elif item['form'] in ('DEF 14A','DEFA14A','DEFR14A'):
                proxies.add((key, item['accn'], item['val']))
        # Same fallback as fundamentals.py when the annual report has no
        # NetIncomeLoss concept. Never infer a multiplier from the ratio.
        fallback = {key for key, _, _ in proxies if key in targets[cik] and key not in annual}
        if fallback:
            for item in load_income(folder, cik, 'ProfitLoss'):
                key = item.get('start'), item['end']
                if (key in fallback and item['form'].split('/')[0] in ('10-K','20-F','40-F')
                        and item['end'] <= item['filed'] <= payouts['asOf']):
                    annual[key].append(item)
        for key, reports in annual.items():
            net, proxy = candidates[cik][key]
            if (key, proxy, net) not in proxies:
                continue
            latest = max(r['filed'] for r in reports)
            current = [r for r in reports if r['filed'] == latest]
            if len({r['val'] for r in current}) != 1 or current[0]['val'] == net:
                continue
            checked[cik][key[1].replace('-', '')] = {
                'proxy':proxy, 'previous':round(net/1e6, 3), 'filing':current[0]['accn'],
                'tag':'ProfitLoss' if key in fallback else 'NetIncomeLoss',
                'net':current[0]['val']/1e6, 'filed':latest}
        if i % 20 == 0 or i == len(targets):
            print(i, '/', len(targets), 'issuers checked,', sum(map(len, checked.values())), 'differences', flush=True)
    data = dict(market=payouts['market'], asOf=payouts['asOf'], rows=checked)
    (ROOT/'data/company-payout-income.json').write_text(json.dumps(data, indent=2)+'\n', encoding='utf8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('folder', type=Path)
    folder = parser.parse_args().folder
    folder.mkdir(parents=True, exist_ok=True)
    verify(folder)
