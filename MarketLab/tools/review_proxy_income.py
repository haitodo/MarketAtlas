"""Verify all proxy-sourced USD earnings against annual reports in the SEC cache."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import json
from pathlib import Path

from .statement_facts import ANNUAL, AS_OF
from .verify_payout_income import ROOT, proxy_candidates


def check_filings(facts, periods):
    """Require the original dollar value and accession, plus an unambiguous annual value."""
    proxies = set()
    annual = defaultdict(list)
    for tag in ('NetIncomeLoss', 'ProfitLoss'):
        for row in facts.get(tag, {}).get('units', {}).get('USD', []):
            key = row.get('start'), row['end']
            if key not in periods or not row['end'] <= row['filed'] <= AS_OF:
                continue
            form = row['form'].removesuffix('/A')
            if form in ANNUAL:
                annual[key,tag].append(row)
            elif (tag=='NetIncomeLoss' and form in ('DEF 14A','DEFA14A','DEFR14A')
                  and (row['val'],row['accn'])==periods[key]):
                proxies.add(key)
    changes = {}
    for key in sorted(proxies):
        tag = 'NetIncomeLoss' if annual[key,'NetIncomeLoss'] else 'ProfitLoss'
        reports = annual[key,tag]
        if not reports:
            continue
        latest = max(r['filed'] for r in reports)
        current = [r for r in reports if r['filed']==latest]
        if len({r['val'] for r in current})!=1:
            continue
        prior, proxy = periods[key]
        old, net = round(prior/1e6,3), current[0]['val']/1e6
        if old!=round(net,3):
            changes[key[1].replace('-','')] = dict(start=key[0],proxy=proxy,previous=old,net=net,
                                                  tag=tag,filing=current[0]['accn'],filed=latest)
    return changes


def review(folder):
    periods = defaultdict(dict)
    for cik,start,end,_,net,_,acc in proxy_candidates():
        periods[cik][start.isoformat(),end.isoformat()] = net,acc

    def read(cik):
        path = folder/'sec'/f'{cik:010d}.gz'
        if not path.is_file():
            return {}
        with gzip.open(path) as stream:
            doc = json.load(stream)
        if int(doc.get('cik') or 0)!=cik:
            return {}
        return check_filings(doc.get('facts',{}).get('us-gaap',{}), periods[cik])

    with ThreadPoolExecutor(4) as pool:
        checks = {str(cik):changes for cik,changes in zip(periods,pool.map(read,periods))
                  if changes}
    digest = hashlib.sha256((ROOT/'data/market.json').read_bytes()).hexdigest()
    out = dict(market=digest,asOf=AS_OF,rows=checks)
    (ROOT/'data/company-proxy-income.json').write_text(json.dumps(out,indent=2)+'\n',encoding='utf8')
    print(len(periods),'issuers checked',len(checks),'with differences',sum(map(len,checks.values())),'periods')


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder',type=Path)
    review(parser.parse_args().folder)
