"""Join audited statement gaps without changing either DuckDB or existing reported facts."""
from datetime import date
import re

from .company_finance import complete_snapshot, period_for, read_supplement


def annual_basis(ref, packet, group, row, as_of):
    """Promote an annual observation only if its origin is attached to this exact date."""
    for _, source, *_ in group:
        if source in ('yahoo','operating'):
            form, filed = '決算集計', None
            url = "https://finance.yahoo.com/quote/" + ref['ticker'].replace('.', '-') + "/financials/"
        elif source == 'fdic':
            form, filed, url = 'FDIC', None, packet['fdic']
        elif source == 'overview':
            url, updated = packet['overview']['y']
            if updated > as_of:
                continue
            form, filed = '決算集計', None
        else:
            form, filed = packet.get('filings', {}).get(source, (None, None))
            if not form or not filed or filed > as_of or not ref['cik']:
                continue
            url = (f"https://www.sec.gov/Archives/edgar/data/{int(ref['cik'])}/"
                   f"{source.replace('-', '')}/{source}-index.htm")
        if ref['form']=='10-Q':
            note = ref['note'].replace('年次未取得。', '')
        else:
            note = ''
        ref.update(form=form, filed=filed, url=url, end=date.fromisoformat(str(row[0])).isoformat()[:7],
                   note=note)
        return True
    return False


def apply_metrics(ref, freq, currency, series, row):
    """Cash values and multiples use USD only. Margins use matching reporting currencies."""
    values = ref['values']
    sales, op, fcf, capex, net = row[1:6]
    if currency == 'USD':
        complete_snapshot(ref, freq, row, supplement=True)
    if freq=='y' and currency=='USD' and fcf is not None and capex is not None:
        # Use the same calculation order as the base financial cross-section.
        cash, spend = round((fcf + capex) * 1e6, 3), round(capex * 1e6, 3)
        if all(abs(values.get(key, val)-val) <= 1 for key,val in
               [('cash_from_operations',cash),('capital_expenditure',spend)]):
            values.setdefault('cash_from_operations', cash)
            values.setdefault('capital_expenditure', spend)
            values.setdefault('fcf_cfo_capex', values['cash_from_operations']-values['capital_expenditure'])
            values.setdefault('fcf_ttm_usd_m',values['fcf_cfo_capex']/1e6)
    if sales is None or sales <= 0:
        return
    if freq=='y':
        for key, amount in [('operating_margin_pct',op), ('net_margin_pct_derived',net),
                            ('fcf_margin_pct_derived',fcf)]:
            if amount is not None:
                values.setdefault(key, 100*amount/sales)
    elif op is not None:
        values.setdefault('q_op_margin', 100*op/sales)
    day = date.fromisoformat(str(row[0]))
    previous = [p for p in series if p[1] is not None and p[1]>0
                and 345 <= (day-date.fromisoformat(str(p[0]))).days <= 385]
    if len(previous)==1:
        prior = previous[0]
        values.setdefault('q_yoy' if freq=='q' else 'revenue_yoy_pct', 100*(sales/prior[1]-1))
        if op is not None and prior[2] is not None:
            values.setdefault('q_margin_delta' if freq=='q' else 'op_delta', 100*(op/sales-prior[2]/prior[1]))


def complete_axes(ref, profile, chart, packet, as_of):
    sources = profile.get('statementSources', {})
    for freq in ('y','q'):
        local = profile.get(freq)
        series = chart[freq]
        currency = 'USD'
        if local and (not series or local['periods'][-1][0] > series[-1][0] or
                      (local['periods'][-1][0] == series[-1][0] and
                       (local['currency']+'建て' in ref['note'] or series[-1][1] is None))):
            currency, series = local['currency'], local['periods']
        if not series:
            continue
        row = series[-1]
        dates = sources.get(freq+currency, {})
        group = dates.get(str(row[0]))
        if not group:
            continue
        current = date.fromisoformat(str(row[0])).isoformat()[:7]
        if freq=='y':
            if ref['form'] in (None, '10-Q'):
                if not annual_basis(ref, packet, group, row, as_of):
                    continue
                ref['note'] = f"通期・{currency}建て。" + ref['note']
            elif ref['end'] != current:
                if ref['end'] and ref['end'] < current:
                    ref['note'] += f" 企業別推移は{current}期まで収録。横断指標は{ref['end']}期。"
                continue
            elif '建て' in ref['note'] and currency+'建て' not in ref['note']:
                continue
        else:
            # The original quarter block may be for a different filing. Do not
            # combine an updated period's revenue with that block's ratios.
            old = re.search(r'単独四半期 (\d{4}-\d\d)', ref['note'])
            if old and old[1] != current:
                continue
            if not old and any(k.startswith('q_') for k in ref['values']):
                continue
            if not old:
                ref['note'] = ref['note'].replace('対応する年次・四半期の数値がありません。','')
                ref['note'] += f' 単独四半期 {current}（{currency}）。'
        before = len(ref['values'])
        apply_metrics(ref, freq, currency, series, row)
        if len(ref['values']) > before:
            label = '通期' if freq=='y' else '四半期'
            labels = {'overview':'Stock Analysis', 'yahoo':'Yahoo Finance', 'operating':'Yahoo Financeの営業収益',
                      'fdic':'FDICの銀行報告書'}
            origin = '・'.join(sorted({labels.get(s, 'SEC Company Facts') for _,s,*_ in group}))
            ref['note'] += f' {label}に{origin}の補足あり。'


def align_staff(profile, chart, values, packet):
    """Retire earlier comparisons when a more recent annual result has arrived."""
    annual = chart['y']
    local = profile.get('y', {}).get('periods', [])
    latest = max((s[-1][0] for s in [annual, local] if s), default=None)
    if not latest:
        return
    pairs = profile.get('pairs', {})
    for horizon, pair in list(pairs.items()):
        if pair[1] != latest:
            del pairs[horizon]
            for key in ('staff_growth','matched_sales','matched_op','sales_per_head','op_per_head'):
                values.pop(f'{key}_{horizon}y', None)
    for horizon, pair in packet.get('pairs', {}).items():
        start,end,unit,n0,n1,r0,r1,o0,o1,changed = pair
        staff = dict(profile['staff'])
        periods = annual if unit=='USD' else local
        if (horizon in pairs or end!=latest or [staff.get(start),staff.get(end)]!=[n0,n1]
                or not {start,end}.issubset(row[0] for row in periods)):
            continue
        pairs[horizon] = pair
        suffix = f'_{horizon}y'
        values['staff_growth'+suffix] = 100*(n1-n0)/n0
        for key, a, b in [('sales',r0,r1),('op',o0,o1)]:
            if a is None or a<=0 or b is None or (key=='sales' and changed):
                continue
            values['matched_'+key+suffix] = 100*(b/a-1)
            values[key+'_per_head'+suffix] = 100*((b/n1)/(a/n0)-1)
    if pairs:
        profile['pairs'] = pairs
    else:
        profile.pop('pairs', None)


def attach_statements(path, digest, as_of, refs, profiles, history):
    data = read_supplement(path, digest, as_of)
    cutoff = int(as_of.replace('-', ''))
    for ticker, packet in data.get('rows', {}).items():
        ref = refs.get(ticker)
        if ticker=='UPC' or not ref or packet['cik']!=ref['cik']:
            continue
        profile = profiles[ticker]
        chart = history.setdefault(ticker, {'y':[], 'q':[], 'p':[]})
        for name, additions in packet['series'].items():
            freq, currency = name[0], name[1:]
            if freq in ('y','q') and currency=='USD':
                series = chart[freq]
            else:
                panel = profile.setdefault(freq, {'currency':currency,'periods':[]})
                if panel['currency']!=currency:
                    continue
                series = panel['periods']
            for stamp, *amounts, sources in additions:
                if stamp>cutoff:
                    continue
                row = period_for(series, date.fromisoformat(str(stamp)))
                filled = 0
                for i, value in enumerate(amounts):
                    if value is not None and row[i+1] is None:
                        row[i+1] = value
                        filled |= 1 << i
                if filled:
                    groups = [[mask & filled,*ids] for mask,*ids in sources if mask & filled]
                    profile.setdefault('statementSources',{}).setdefault(name,{})[str(stamp)] = groups
            series.sort(key=lambda r:r[0])
        for key in ('overview','zeroSales','statementCik','submission','initial','fundAssets','fdic'):
            if key in packet:
                profile[key] = packet[key]
        if profile.get('statementCik'):
            # A post-merger stock price must not be applied to the predecessor's net income.
            ref['note'] = '旧銘柄の決算は企業別の推移に収録。再編前の実績を使った倍率は保留。'
            continue
        align_staff(profile,chart,ref['values'],packet)
        complete_axes(ref,profile,chart,packet,as_of)
        if chart['y'] or chart['q'] or any(profile.get(k) for k in ('y','q','s')):
            ref['note'] = ref['note'].replace('対応する年次・四半期の数値がありません。',
                                               '企業別の決算履歴を参照。').strip()
