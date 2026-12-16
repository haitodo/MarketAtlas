"""Read SEC frames for the latest two quarters, matching each fact to a known filing."""
import json
import os
import argparse
import time
from collections import defaultdict
from urllib.request import Request, urlopen

from server.dataset import ROOT, database, database_path
from server.dcf import disclosed_debt

TAGS = {
    'cash':'CashAndCashEquivalentsAtCarryingValue', 'debt':'DebtAndCapitalLeaseObligations',
    'ltlease':'LongTermDebtAndCapitalLeaseObligations',
    'ltleasecurrent':'LongTermDebtAndCapitalLeaseObligationsCurrent',
    'lt':'LongTermDebtNoncurrent', 'curdebt':'DebtCurrent', 'ltcurrent':'LongTermDebtCurrent',
    'st':'ShortTermBorrowings', 'cp':'CommercialPaper','ltall':'LongTermDebt',
    'shares':'CommonStockSharesOutstanding',
}


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--quarter3',action='store_true',help='keep the existing Q2 facts')
    options=args.parse_args()
    output=ROOT/'data/growth-balance.json'
    with database(database_path()) as con:
        filings = set(con.execute("""
            select distinct cast(s.cik as int),p.accession,cast(p.period_end as varchar)
            from company_filing_periods p inner join finance_security s using(ticker)
            where p.currency='USD' and p.filed <= '2026-12-14' and p.period_end >= '2026-04-01'
            union select cast(cik as int),accession,cast(fiscal_end as varchar)
            from finance_statements where currency='USD' and filed <= '2026-12-14'
            union select cast(cik as int),accession,cast(end_on as varchar)
            from network_xbrl where end_on between '2026-04-01' and '2026-12-14'
              and (filed is null or filed <= '2026-12-14')
        """).fetchall())
    agent = os.environ.get('SEC_USER_AGENT','MarketAtlas/1.0 personal financial research (local desktop, non-commercial)')
    balances = defaultdict(dict)
    if options.quarter3:
        for item in json.loads(output.read_text(encoding='utf8')):
            balances[int(item['cik']),item['accession'],item['end']] = item['facts']
    for period in (('CY2026Q3I',) if options.quarter3 else ('CY2026Q3I','CY2026Q2I')):
        for field,tag in TAGS.items():
            unit = 'shares' if field=='shares' else 'USD'
            time.sleep(.5)
            url = f'https://data.sec.gov/api/xbrl/frames/us-gaap/{tag}/{unit}/{period}.json'
            try:
                with urlopen(Request(url,headers={'User-Agent':agent}),timeout=35) as response:
                    body = json.load(response)
            except OSError as exc:
                raise RuntimeError(f'Incomplete SEC results for {tag} {period}. Retained previous snapshot.') from exc
            assert (body['uom'],body['tag'],body['ccp'])==(unit,tag,period)
            for record in body['data']:
                key = record['cik'],record['accn'],record['end']
                if key in filings and record['val']>=0:
                    balances[key][field] = record['val']/1e6
    items = [{'cik':str(cik).zfill(10),'accession':acc,'end':end,'facts':facts}
             for (cik,acc,end),facts in sorted(balances.items())
             if 'shares' in facts or ('cash' in facts and disclosed_debt(facts) is not None)]
    print(len(items),'qualified filings',sum('cash' in r['facts'] and disclosed_debt(r['facts']) is not None for r in items))
    tmp = output.with_suffix('.tmp')
    tmp.write_text(json.dumps(items,separators=(',',':')),encoding='utf8')
    tmp.replace(output)


if __name__=='__main__':
    main()
