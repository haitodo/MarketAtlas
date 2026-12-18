"""Point-in-snapshot equity bridge for the FCFF simulator. Amounts and shares in millions."""
from collections import Counter, defaultdict
import json


def disclosed_debt(facts):
    """Use one filing. Never count a current maturity twice or infer zero from missing data."""
    if 'debt' in facts:
        return facts['debt']
    short = facts.get('st', facts.get('cp'))
    if 'ltlease' in facts and 'ltleasecurrent' in facts:
        return facts['ltlease'] + facts['ltleasecurrent'] + (short or 0)
    if 'lt' in facts:
        if 'curdebt' in facts:
            return facts['lt'] + facts['curdebt']
        if 'ltcurrent' in facts or short is not None:
            return facts['lt'] + facts.get('ltcurrent', 0) + (short or 0)
    if 'ltall' in facts and short is not None:
        return facts['ltall'] + short
    return None


def attach_dcf(con, refs, market, as_of, path, quote_date=None):
    statements = defaultdict(dict)
    for cik, acc, end, field, amount in con.execute("""
        select cik,accession,fiscal_end,field,value/1e6 from finance_filing_values
        where comparison='current' and period_end=fiscal_end and filed<=?::date
          and fiscal_end::date<=?::date and currency='USD' and isfinite(value) and value>=0
          and ((unit='USD' and field in ('cash','debt','lt','ltcurrent','ltall','curdebt','cp','st'))
            or (unit='shares' and field='shares'))
        order by fiscal_end desc,filed desc,accession desc
    """, [as_of, as_of]).fetchall():
        statements[cik].setdefault((acc, end), {})[field] = amount

    # Manually checked bridges are tied to this snapshot and to the share classes reviewed.
    reviewed = {}
    frames = path.with_name('growth-balance.json')
    if frames.is_file() and as_of == '2026-12-14':
        for row in json.loads(frames.read_text(encoding='utf8')):
            # Each accession and period was checked against the local filings.
            key = (row['accession'],row['end'])
            facts = statements[row['cik']].setdefault(key,{})
            for tag,value in row['facts'].items():
                facts.setdefault(tag,value)
    if path.is_file() and as_of == '2026-12-14':
        for report in json.loads(path.read_text(encoding='utf8')):
            for ticker in report['tickers']:
                if refs.get(ticker, {}).get('cik') == report['cik'] and report['end'] <= as_of:
                    reviewed[ticker] = report
    counts = Counter(r['cik'] for r in refs.values())
    for stock in market:
        ticker = stock['ticker']
        ref = refs[ticker]
        cik = ref['cik']
        if not cik or ticker == 'UPC' or stock['kind'] == 'SPAC候補':
            continue
        if ticker in reviewed:
            report = reviewed[ticker]
            ref['dcf'] = dict(report, shareEnd=report['end'], shareBasis='reviewed')
            continue
        # A split or an ADR conversion can change the per-share basis drastically.
        # Check against the matched cap and price in the original market file,
        # not today's quote or another vendor's close.
        inferred = None
        if (counts[cik] == 1 and stock['kind'] == '普通株等' and
                (stock['cap'] or 0) > 0 and (stock['price'] or 0) > 0):
            inferred = stock['cap'] / stock['price'] / 1e6
        bridge = {}
        for (acc, end), facts in sorted(statements[cik].items(),key=lambda x:x[0][1],reverse=True):
            filing = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-', '')}/{acc}-index.htm"
            if 'shares' not in bridge and inferred and 'shares' in facts and .8 <= facts['shares']/inferred <= 1.25:
                bridge.update(shares=facts['shares'], shareEnd=end, shareBasis='filing', shareUrl=filing)
            debt = disclosed_debt(facts)
            if 'debt' not in bridge and debt is not None and 'cash' in facts:
                bridge.update(debt=round(debt, 6), cash=facts['cash'], end=end, url=filing)
            elif 'debt' not in bridge and 'cash' in facts and 'cash' not in bridge:
                # Keep the cash figure and its source visible for manual work.
                # A standalone debt tag is only a component, never a total.
                bridge.update(cash=facts['cash'], end=end, url=filing)
                for tag, label in [('ltall', '長期債務合計'), ('lt', '長期債務の固定分'),
                                   ('curdebt', '流動債務'), ('st', '短期借入'),
                                   ('ltcurrent', '長期債務の流動分'), ('cp', 'CP')]:
                    if tag in facts:
                        bridge['debtPart'] = [label, facts[tag]]
                        break
        if 'debt' in bridge:
            bridge.pop('debtPart', None)
        if 'shares' not in bridge and inferred:
            bridge.update(shares=round(inferred, 9), shareBasis='estimate', shareEnd=quote_date or as_of)
        if bridge:
            ref['dcf'] = bridge
