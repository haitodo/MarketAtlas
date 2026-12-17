"""Extract like-for-like statement periods from SEC Company Facts. Amounts are in millions."""
from collections import defaultdict
from datetime import date
import gzip
import json
from math import isfinite
import re

AS_OF = '2026-12-14'
ANNUAL = {'10-K', '20-F', '40-F'}
OTHER = {'10-Q', '6-K', '8-K', 'S-1', 'F-1'}
TOTALS = ('RevenuesNetOfInterestExpense', 'RegulatedAndUnregulatedOperatingRevenue',
          'Revenues', 'Revenue', 'SalesRevenueNet')
CONTRACT = ('RevenueFromContractWithCustomerExcludingAssessedTax',
            'RevenueFromContractWithCustomerIncludingAssessedTax', 'RevenueFromContractsWithCustomers')
OPERATING = ('OperatingIncomeLoss', 'ProfitLossFromOperatingActivities')
NET = ('NetIncomeLoss', 'ProfitLossAttributableToOwnersOfParent', 'ProfitLoss')
CFO = ('NetCashProvidedByUsedInOperatingActivities', 'CashFlowsFromUsedInOperatingActivities')
CAPEX = ('PaymentsToAcquirePropertyPlantAndEquipment',
         'PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities',
         'PaymentsToAcquireProductiveAssets')
BANK = ('InterestIncomeExpenseNet', 'NoninterestIncome')
# These concepts are often segment values. Only use them for the reviewed issuers.
ISSUER_TOTAL = {'0001596967':'InvestmentBankingRevenue', '0001562401':'OperatingLeaseLeaseIncome'}
TAGS = TOTALS + CONTRACT + OPERATING + NET + CFO + CAPEX + BANK + tuple(ISSUER_TOTAL.values())


def duration(days):
    for low, high, quarters in ((74, 105, 1), (164, 200, 2), (254, 290, 3), (349, 380, 4)):
        if low <= days <= high:
            return quarters


def filing_amounts(doc):
    # Group facts within a single filing before calculating cash flow or taking differences.
    reports = defaultdict(dict)
    for namespace in ('us-gaap', 'ifrs-full'):
        facts = doc.get('facts', {}).get(namespace, {})
        for tag in TAGS:
            for unit, items in facts.get(tag, {}).get('units', {}).items():
                if not re.fullmatch('[A-Z]{3}', unit):
                    continue
                for item in items:
                    form = item['form'].removesuffix('/A')
                    if form not in ANNUAL | OTHER or not item.get('start'):
                        continue
                    if not '2009-01-01' <= item['end'] <= item['filed'] <= AS_OF:
                        continue
                    start, end = date.fromisoformat(item['start']), date.fromisoformat(item['end'])
                    length = duration((end - start).days + 1)
                    if not length or (length == 4 and form in ('10-Q', '6-K')):
                        continue
                    if not isfinite(item['val']) or not re.fullmatch(r'\d{10}-\d\d-\d{6}', item['accn']):
                        continue
                    key = namespace, unit, start, end, length, item['filed'], form, item['accn']
                    values = reports[key]
                    # Conflicting contexts in the same submission are ambiguous.
                    if values.get(tag, item['val']) == item['val']:
                        values[tag] = item['val']
                    else:
                        values[tag] = None
    return reports


def extract(doc, financial=False):
    # Record both submissions used in a YTD difference. Never subtract across
    # taxonomies, currencies, tags, fiscal starts or periods of the wrong length.
    filings = filing_amounts(doc)
    periods = defaultdict(dict)
    previous = defaultdict(list)
    evidence = {}
    for (ns, unit, start, end, length, filed, form, accn), values in sorted(filings.items()):
        evidence[accn] = [form, filed]
        tags = {tag: v for tag, v in values.items() if v is not None}
        if not tags:
            continue
        if financial and all(k in tags for k in BANK):
            tags['bankSum'] = sum(tags[k] for k in BANK)
        if length != 3:
            key = ({1:'q', 2:'s', 4:'y'}[length], unit, end)
            for tag, amount in tags.items():
                rank = (1, form in ANNUAL or form == '10-Q', filed, accn)
                if tag not in periods[key] or rank > periods[key][tag][0]:
                    periods[key][tag] = (rank, amount, (accn,))
        if length > 1:
            for prev, when, prev_id, base in previous[ns, unit, start, length-1]:
                if when > filed or duration((end-prev).days) != 1:
                    continue
                data = periods['q', unit, end]
                for tag in tags.keys() & base.keys():
                    rank = (0, form in ANNUAL or form == '10-Q', filed, when, accn, prev_id)
                    if tag not in data or rank > data[tag][0]:
                        data[tag] = (rank, tags[tag] - base[tag], (accn, prev_id))
        if length < 4:
            previous[ns, unit, start, length].append((end, filed, accn, tags))

    rows = []
    sales_tags = {}
    sales = TOTALS + (('bankSum',) if financial else CONTRACT)
    issuer_tag = ISSUER_TOTAL.get(str(doc.get('cik','')).zfill(10))
    for (freq, currency, end), data in sorted(periods.items()):
        def pick(tags):
            for tag in tags:
                if tag in data:
                    _, amount, ids = data[tag]
                    return amount, ids, tag
            return None
        candidates = sales
        # For AMH the rental income line agrees with operating revenue in
        # the 2022-25 annual accounts. Earlier totals included other income.
        if issuer_tag=='InvestmentBankingRevenue' or (issuer_tag=='OperatingLeaseLeaseIncome'
                and freq=='y' and currency=='USD' and 2022 <= end.year <= 2025):
            candidates = (issuer_tag,) + sales
        revenue, op, net, cfo, capex = map(pick, (candidates, OPERATING, NET, CFO, CAPEX))
        if revenue and revenue[0] < 0 and len(revenue[1]) > 1:
            revenue = None
        if freq == 'y' and revenue:
            sales_tags[currency+end.strftime('%Y%m%d')] = revenue[2]
        if capex and capex[0] < 0:
            capex = None
        fcf = None
        if cfo and capex and cfo[1] == capex[1]:
            fcf = (cfo[0] - capex[0], cfo[1], 'fcf')
        if not any((revenue, op, net, fcf, capex)):
            continue
        fields = [None if not v else [v[0] / 1e6, *v[1]] for v in (revenue, op, fcf, capex, net)]
        rows.append([freq, currency, int(end.strftime('%Y%m%d')), fields])
    return rows, evidence, sales_tags


def reduce_file(args):
    source, dest, financial = args
    if dest.is_file():
        return
    with gzip.open(source) as stream:
        doc = json.load(stream)
    if not doc.get('cik') or int(doc['cik']) != int(source.stem):
        print('Missing or mismatched SEC issuer', source.name, flush=True)
        return
    result = extract(doc, financial)
    tmp = dest.with_suffix('.tmp')
    tmp.write_bytes(gzip.compress(json.dumps(result, separators=(',', ':')).encode(), mtime=0))
    tmp.replace(dest)
