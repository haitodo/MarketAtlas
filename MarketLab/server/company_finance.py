"""Join the packed USD charts, SEC supplements and individual filings at display time."""
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from datetime import date
import gzip
import json

# Financial rows use millions in the reported currency, just like network_payload.
SALES_NOTES = {
    'bank': '利息費用控除後の収益',
    'bankSum': '純金利収入と非金利収入の合計',
    'utility': '規制・非規制事業の営業収益合計',
    'tax': '税込の契約収益',
    'gross': '売上総利益と売上原価の合計',
    'filing': '提出書類の売上高',
    'report': '個別の開示資料',
}
TOTAL_REVENUE = ('bank', 'bankSum', 'utility')
FILING_SQL = """
    with amounts as (
      select accession,period_end::date as period_end,unit,
             max(value) filter(field='gp') as profit,
             max(value) filter(field='cogs') as cost,
             abs(max(value) filter(field='dividend')) / 1e6 as dividend,
             abs(max(value) filter(field='repurchase')) / 1e6 as buyback,
             max(value) filter(field='netinterest') + max(value) filter(field='noninterest') as bank
      from finance_xbrl where field in ('gp','cogs','netinterest','noninterest','dividend','repurchase') group by all
    )
    select p.ticker,p.currency,p.period_type,p.period_end,d.source,
           p.period_end=d.fiscal_end::date as is_current,
           p.sales,p.op,p.fcf,p.capex,p.net,
           case when c.cost>=0 and c.profit+c.cost>0 then c.profit+c.cost end,
           case when m.industry in ('Major Banks','Banks','Commercial Banks','Savings Institutions',
                'Investment Bankers/Brokers/Service','Finance: Consumer Services','Finance Companies')
                and c.bank>=0 then c.bank end,
           p.accession,c.dividend,c.buyback
    from company_filing_periods p join finance_statements d using(accession)
    join finance_market m using(ticker)
    left join amounts c on c.accession=p.accession and c.period_end=p.period_end and c.unit=p.currency
    order by p.ticker,p.period_type,p.period_end
"""


def period_for(rows, day, rounded=False):
    key = int(day.strftime('%Y%m%d'))
    for row in reversed(rows):
        if row[0] == key:
            return row
    if rounded:
        # Figurewell normalises some 52/53-week fiscal ends to the closest month end.
        near = [r for r in rows if abs(r[0] - key) <= 9000 and
                abs((date.fromisoformat(str(r[0])) - day).days) <= 16]
        if len(near) == 1:
            return near[0]
        if near:
            return None
    row = [key, None, None, None, None, None]
    rows.append(row)
    return row


def sales_source(row, kind):
    # Index 6 is reserved for the original source flag (1 = calculated Q4, 2 = IFRS).
    if len(row) == 6:
        row.append(0)
    row[7:] = [kind]


def reconcile_annual_sales(row, values, gross_sales, bank, quarters):
    """Resolve conflicting USD annual tags only with independent corroboration."""
    sales, op, _, _, net = values
    if len(row) != 6 or row[1] is None or sales is None:
        return
    # The USD chart is rounded to thousands. Compare the raw identity in dollars.
    if abs(row[1] - sales / 1e6) <= .00051:
        return
    if bank is not None and bank > 0 and abs(row[1] * 1e6 - bank) < .001:
        sales_source(row, 'bankSum')
        return
    if sales <= 0 or gross_sales != sales:
        return
    for previous, filed in ((row[2], op), (row[5], net)):
        if previous is None or filed is None or abs(previous - filed / 1e6) > .00051:
            return
    # A derived fourth quarter would still use the old definition. Such cases
    # require a separate review of the nine-month total before changing either.
    if any(q[0] == row[0] and len(q) > 6 and q[6] == 1 for q in quarters):
        return
    row[1] = sales / 1e6
    sales_source(row, 'gross')


def merge_filing(rows, day, rounded, values, gross_sales=None, bank=None, *, annual_quarters=None):
    row = period_for(rows, day, rounded)
    if row is None:
        return None
    # Correct a known sign or unit mismatch before comparing earnings. Missing
    # earnings cannot corroborate a change in sales, so fill gaps only afterwards.
    if values[4] and row[5] and not (len(row) > 7 and row[7] == 'report'):
        net = values[4] / 1e6
        if any(abs(row[5] - net * factor) <= .00051 for factor in (-1, .001, 1000)):
            row[5] = net
    if annual_quarters is not None:
        reconcile_annual_sales(row, values, gross_sales, bank, annual_quarters)
    if row[1] is None:
        if values[0] is not None:
            sales_source(row, 'filing')
        elif gross_sales is not None:
            row[1] = gross_sales / 1e6
            sales_source(row, 'gross')
        elif bank is not None:
            row[1] = bank / 1e6
            sales_source(row, 'bankSum')
    for i, amount in enumerate(values, 1):
        if row[i] is None and amount is not None:
            row[i] = amount / 1e6
    return row


def complete_quarter(years, quarters, row):
    """Fill Q4 profit only where the annual and three preceding quarters are all present."""
    year = next((r for r in years if r[0] == row[0]), None)
    if not year:
        return
    prev = sorted((r for r in quarters if r[0] < row[0]), key=lambda r: r[0])[-3:]
    dates = [date.fromisoformat(str(r[0])) for r in [*prev, row]]
    if len(prev) != 3 or not all(74 <= (b-a).days <= 105 for a, b in zip(dates, dates[1:])):
        return
    for i in (2, 5):
        if row[i] is None and year[i] is not None and all(r[i] is not None for r in prev):
            row[i] = round(year[i] - sum(r[i] for r in prev), 6)


def replace_subtotal(values, freq, sales):
    """Replace a contract subtotal and rebase its dependent ratios in the same units."""
    key = 'q_sales' if freq == 'q' else 'revenue'
    old = values.get(key)
    if not old or sales <= 0 or old == sales * 1e6:
        return
    factor = old / (sales * 1e6)
    if freq == 'q':
        ratios = ('q_op_margin',)
    else:
        ratios = ('rd_intensity', 'rd_revenue_pct', 'sbc_revenue_pct', 'cfo_margin',
                  'gross_margin', 'capex_sales', 'labor_sales', 'operating_margin_pct',
                  'net_margin_pct_derived', 'fcf_margin_pct_derived')
        if 'asset_turnover' in values:
            values['asset_turnover'] /= factor
        values.pop('psr_derived', None)
    for metric in ratios:
        if metric in values:
            values[metric] *= factor
    del values[key]


def complete_snapshot(ref, freq, row, series=(), *, supplement=False):
    """Fill missing axes for the exact USD statement underlying this security's snapshot."""
    values = ref['values']
    cap = values.get('market_cap_usd_m')
    sales, op, fcf, _, net = row[1:6]
    if not supplement and len(row) > 7 and row[7] in TOTAL_REVENUE and sales is not None:
        replace_subtotal(values, freq, sales)
        # Do not retain growth on a contract subtotal after switching to total revenue.
        growth, delta = ('q_yoy', 'q_margin_delta') if freq == 'q' else ('revenue_yoy_pct', 'op_delta')
        values.pop(growth, None)
        values.pop(delta, None)
        end = date.fromisoformat(str(row[0]))
        prior = [p for p in series if len(p) > 7 and p[7] == row[7] and p[1] > 0
                 and 345 <= (end - date.fromisoformat(str(p[0]))).days <= 385]
        if len(prior) == 1:
            prev = prior[0]
            values[growth] = 100 * (sales / prev[1] - 1)
            if sales > 0 and op is not None and prev[2] is not None:
                values[delta] = 100 * (op / sales - prev[2] / prev[1])
    if freq == 'q':
        if sales is not None:
            values.setdefault('q_sales', sales * 1e6)
            if sales > 0 and op is not None:
                values.setdefault('q_op_margin', 100 * op / sales)
        return
    if sales is not None and 'revenue' not in values:
        values.update(revenue=sales * 1e6, revenue_ttm_usd_m=sales)
        values['one_point_margin_gain_usd_m_derived'] = sales / 100
        if cap and cap > 0:
            values['one_point_gain_market_cap_pct_derived'] = sales / cap
        if not supplement:
            method = SALES_NOTES[row[7]] if len(row) > 7 else '同じ期のSEC開示値'
            ref['note'] += f' 通期売上は{method}で補足。'
        if values.get('employees', 0) > 0:
            values['revenue_per_employee_usd_derived'] = values['revenue'] / values['employees']
        if sales > 0:
            for metric, amount in [('operating_margin_pct', op), ('net_margin_pct_derived', net),
                                   ('fcf_margin_pct_derived', fcf)]:
                if amount is not None:
                    values.setdefault(metric, 100 * amount / sales)
    if net is not None:
        values.setdefault('net_income_ttm_usd_m', net)
    if op is not None and 'operating_income' not in values:
        values['operating_income'] = op * 1e6
        if values.get('employees', 0) > 0:
            values['operating_income_per_employee_usd_derived'] = op * 1e6 / values['employees']
    if cap and cap > 0:
        for multiple, field in [('pe_trailing', 'net_income_ttm_usd_m'), ('psr_derived', 'revenue_ttm_usd_m')]:
            if values.get(field, 0) > 0:
                values.setdefault(multiple, cap / values[field])
        if 'peer_gap' in values:
            values['peer_gap'] = 100 * (values['psr_derived'] / values['peer_baseline'] - 1)


def add_reviewed_reports(path, refs, profiles, history, as_of):
    replacements = set()
    if not path.is_file():
        return replacements
    for t, report in json.loads(path.read_text(encoding='utf8')).items():
        ref = refs.get(t)
        if not ref or report['cik'] != ref['cik']:
            continue
        if max(report.get('through', ''), report.get('filed', '')) > as_of:
            continue
        profile = profiles[t]
        currency = report['currency']
        chart = history.setdefault(t, {'y': [], 'q': [], 'p': []})
        profile['report'] = {k: report[k] for k in ('form', 'url', 'note', 'continuity') if k in report}
        # An earlier registrant with the same CIK can have a different fiscal
        # calendar. Only remove dates explicitly identified in the review.
        for freq, dates in report.get('exclude', {}).items():
            chart[freq] = [r for r in chart[freq] if r[0] not in dates]
        for freq in ('y', 'q'):
            if freq not in report and not (freq == 'q' and 'nineMonths' in report):
                continue
            if currency == 'USD':
                rows = chart[freq]
            else:
                panel = profile.setdefault(freq, {'currency': currency, 'periods': []})
                if panel['currency'] != currency:
                    continue
                rows = panel['periods']
            for stamp, sales, op, net in report.get(freq, []):
                row = period_for(rows, date.fromisoformat(str(stamp)))
                if report.get('replaceStatement'):
                    replacements.add((t, freq, stamp))
                for i, value in [(1, sales), (2, op), (5, net)]:
                    if value is not None and (row[i] is None or report.get('overrideValues')):
                        row[i] = value
                # Reviewed cash figures use the same reporting currency and
                # period as the income statement. Store capex as a positive outflow.
                cash = report.get('annualCash', {}).get(str(stamp)) if freq == 'y' else None
                if cash and (report.get('overrideCash') or (row[3] is None and row[4] is None)):
                    cfo, capex = cash
                    row[3], row[4] = round(cfo - capex, 6), capex
                if sales is not None:
                    sales_source(row, report.get('salesKind', 'report'))
                if freq=='y' and report.get('overrideValues') and op is not None:
                    # Keep matched employee trends on the same reviewed operating
                    # result. Do not create a pair or fill an unverified endpoint.
                    for horizon,pair in profile.get('pairs',{}).items():
                        if currency!=pair[2] or stamp not in pair[:2]:
                            continue
                        index = 7 + pair[:2].index(stamp)
                        if pair[index] is None:
                            continue
                        pair[index] = round(op*1e6,3)
                        a,b = pair[7:9]
                        suffix = f'_{horizon}y'
                        values = ref['values']
                        if a is not None and a>0 and b is not None:
                            values['matched_op'+suffix] = 100*(b/a-1)
                            values['op_per_head'+suffix] = 100*((b/pair[4])/(a/pair[3])-1)
                        else:
                            values.pop('matched_op'+suffix,None)
                            values.pop('op_per_head'+suffix,None)
            if freq == 'q' and 'nineMonths' in report:
                # Use only the reviewed annual and corresponding nine-month
                # totals. Never mix a previously selected subtotal into Q4.
                annual = {end: amounts for end, *amounts in report['y']}
                for stamp, *ytd in report['nineMonths']:
                    row = period_for(rows, date.fromisoformat(str(stamp)))
                    for i, total, part in zip((1, 2, 5), annual[stamp], ytd, strict=True):
                        if total is not None and part is not None:
                            row[i] = round(total - part, 6)
                    sales_source(row, 'report')
                    row[6] = 1
            rows.sort(key=lambda r: r[0])
            if freq == 'y' and ref['form'] not in ('10-K', '20-F', '40-F'):
                if ref['url']:
                    profile['report'].update(url=ref['url'],form=ref['form'])
                ref.update(form=report['form'], filed=report['filed'], url=report['url'],
                           end=date.fromisoformat(str(rows[-1][0])).isoformat()[:7],
                           note=f"通期・{currency}建て。{report['note']}")
                if currency == 'USD':
                    complete_snapshot(ref, 'y', rows[-1])
            elif freq == 'q' and currency == 'USD' and report.get('q') and rows[-1][0] == report['q'][-1][0]:
                complete_snapshot(ref, 'q', rows[-1], rows)
    return replacements


def attach_class_caps(con, path, refs, profiles, history, as_of):
    """Use the issuer's equivalent shares for each class, only on reviewed dates."""
    if not path.is_file() or as_of != '2026-12-14':
        return
    observations = []
    sources = {}
    for issuer in json.loads(path.read_text(encoding='utf8')):
        for ticker, factor in issuer['sharesPerUnit'].items():
            if refs.get(ticker, {}).get('cik') != issuer['cik'] or ticker not in history:
                continue
            dates = {r[0] for freq in ('y', 'q') for r in history[ticker][freq]}
            for report in issuer['reports']:
                for stamp, count in report['counts'].items():
                    if int(stamp) not in dates or count <= 0 or factor <= 0:
                        continue
                    sources[ticker, int(stamp)] = issuer['note'], report['url']
                    observations.append((ticker, date.fromisoformat(stamp), count * factor))
    if not observations:
        return
    sql = """
        with obs as (select unnest(?::varchar[]) as ticker, unnest(?::date[]) as period_end,
                            unnest(?::bigint[]) as shares)
        select ticker, strftime(period_end, '%Y%m%d')::int, arg_max(close, date) * shares / 1e6,
               strftime(max(date), '%Y%m%d')::int
        from obs join network_daily using (ticker)
        where date between period_end - 6 and period_end and date <= '2026-12-11'
          and close > 0 and volume > 0
        group by ticker, period_end, shares order by ticker, period_end desc
    """
    for ticker, end, cap, traded in con.execute(sql, list(zip(*observations))).fetchall():
        profile = profiles[ticker]
        note, url = sources[ticker, end]
        if 'shareClasses' not in profile:
            # Single-class observations cannot be mixed with issuer-wide totals.
            profile['shareClasses'] = {'note': note, 'urls': {}}
            profile['caps'] = []
        profile['shareClasses']['urls'][str(end)] = url
        profile['caps'].append([end, round(cap, 6), traded, 'end'])


def read_supplement(path, digest, as_of):
    if path.is_file():
        with (gzip.open(path) if path.suffix == '.gz' else path.open('rb')) as stream:
            data = json.load(stream)
        if data['market'] == digest and data['asOf'] == as_of:
            return data
    return {}


def attach_company_finance(con, profiles, history, refs, path, digest, as_of):
    data = read_supplement(path, digest, as_of)
    frames = read_supplement(path.with_name('company-payouts.json.gz'), digest, as_of).get('rows', {})
    income = read_supplement(path.with_name('company-payout-income.json'), digest, as_of).get('rows', {})
    proxies = read_supplement(path.with_name('company-proxy-income.json'), digest, as_of).get('rows', {})
    for ticker, ref in refs.items():
        if not ref['cik'] or ticker == 'UPC':
            continue
        if ticker in data.get('caps', {}):
            profiles[ticker]['caps'] = data['caps'][ticker]
        extra = data.get('sales', {}).get(str(int(ref['cik'])), [])
        if not extra:
            continue
        chart = history.setdefault(ticker, {'y': [], 'q': [], 'p': []})
        for freq, day, sales, kind, accession in extra:
            row = period_for(chart[freq], date.fromisoformat(str(day)))
            if row[1] is None or kind in TOTAL_REVENUE:
                row[1] = sales / 1e6
                sales_source(row, kind)
                if not accession:
                    row[6] = 1
                    complete_quarter(chart['y'], chart['q'], row)

    replacements = add_reviewed_reports(path.with_name('company-reports.json'), refs, profiles, history, as_of)
    attach_class_caps(con, path.with_name('company-share-classes.json'), refs, profiles, history, as_of)
    for (ticker, currency, freq, day, source, current, *amounts, gross, bank,
         accession, dividend, buyback) in con.execute(FILING_SQL).fetchall():
        key = 'y' if freq == 'FY' else 'q'
        if ticker == 'UPC' or (ticker, key, int(day.strftime('%Y%m%d'))) in replacements:
            continue
        if currency == 'USD':
            rows = history.setdefault(ticker, {'y': [], 'q': [], 'p': []})[key]
        else:
            panel = profiles[ticker].setdefault(key, {'currency': currency, 'periods': []})
            if panel['currency'] != currency:
                continue
            rows = panel['periods']
        quarters = history[ticker]['q'] if key == 'y' and currency == 'USD' else None
        merged = merge_filing(rows, day, source == 'Figurewell', amounts, gross, bank, annual_quarters=quarters)
        if merged and key == 'y' and (dividend is not None or buyback is not None):
            # Use the reconciled year end (52/53-week years may be rounded in Figurewell).
            payouts = profiles[ticker].setdefault('payouts', {}).setdefault(currency, {})
            payouts[str(merged[0])] = [dividend, buyback, accession if dividend is not None else None,
                                       accession if buyback is not None else None]
        if current and merged and currency == 'USD':
            complete_snapshot(refs[ticker], key, merged, rows)
    for ticker, chart in history.items():
        for freq in ('y', 'q'):
            chart[freq].sort(key=lambda r: r[0])
        # Some issuers (e.g. AMZN) also file trailing-12-month cash flow and earnings
        # every quarter. These are not additional fiscal years.
        years = chart['y']
        if len(years) >= 3:
            quarters = {r[0] for r in chart['q']}
            ends = [date.fromisoformat(str(r[0])) for r in years if r[1] is not None]
            chart['y'] = [r for r in years if r[1] is not None or r[2] is not None or r[0] not in quarters
                          or not any(abs((date.fromisoformat(str(r[0]))-d).days) < 320 for d in ends)]
        cik = refs[ticker]['cik']
        if not cik or ticker == 'UPC':
            continue
        # Only augment existing annual USD observations. Never add a fiscal
        # period or copy a USD amount into the issuer's local currency series.
        supplement = frames.get(str(int(cik)), {})
        reviewed = {**proxies.get(str(int(cik)), {}), **income.get(str(int(cik)), {})}
        for row in chart['y']:
            stamp = str(row[0])
            if (ticker, 'y', row[0]) in replacements:
                continue
            # A proxy filing may restate compensation-table earnings in
            # thousands or millions while tagging them as individual dollars.
            # Require an exact fiscal period, known original and dated 10-K.
            check = reviewed.get(stamp)
            if check and row[5] == check['previous'] and check['filed'] <= as_of:
                row[5] = check['net']
                profiles[ticker].setdefault('incomeFilings', {})[stamp] = check['filing']
            if stamp not in supplement:
                continue
            payouts = profiles[ticker].setdefault('payouts', {}).setdefault('USD', {})
            values = payouts.setdefault(stamp, [None] * 4)
            for i in (0, 1):
                if values[i] is None:
                    values[i], values[i+2] = supplement[stamp][i], supplement[stamp][i+2]


def update_psr_ranks(rows, market):
    """Rebuild the original industry midranks after correcting PSR or adding issuers."""
    groups = defaultdict(dict)
    for ref, stock in zip(rows, market, strict=True):
        values = ref['values']
        values.pop('psr_percentile_peer', None)
        if stock['industry'] and ref['cik'] and 'psr_derived' in values:
            groups[stock['industry']].setdefault(ref['cik'], values['psr_derived'])
    ranked = {industry: sorted(group.values()) for industry, group in groups.items() if len(group) >= 5}
    for ref, stock in zip(rows, market, strict=True):
        industry = stock['industry']
        if industry in ranked and ref['cik'] and 'psr_derived' in ref['values']:
            ratios = ranked[industry]
            value = groups[industry][ref['cik']]
            rank = bisect_left(ratios, value) + bisect_right(ratios, value)
            ref['values']['psr_percentile_peer'] = 50 * rank / len(ratios)


def update_catalog(rows, catalog):
    counts = Counter(k for r in rows for k in r['values'])
    for item in catalog:
        key = item['metric_id']
        if item['grain'] == 'security' and counts[key] != item['n']:
            item['n'] = counts[key]
            item['source'] += ' / SEC XBRL Frames・Company Facts・提出書類・Stock Analysis・Yahoo Finance・FDIC の補足'
            if key == 'psr_percentile_peer':
                item['method'] = item['method'].replace('。。', '。') + ' 売上補足後のPSRで再集計。'
            else:
                item['method'] += ' 金額は米ドル、比率は同一通貨の決算で補足。'
            if key in ('revenue', 'revenue_ttm_usd_m', 'psr_derived', 'q_sales', 'revenue_yoy_pct', 'q_yoy'):
                item['method'] += ' 金融は利息費用控除後の収益や純金利収入＋非金利収入、公益は規制・非規制事業の合計を含む。'
