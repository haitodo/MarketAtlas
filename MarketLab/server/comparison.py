"""Fill comparison columns from dated, issuer-matched financial statements."""
from collections import Counter
from datetime import date
import gzip
import json
import math
import re

from . import fx
from .dataset import ROOT


PACK = ROOT / 'data' / 'market-supplement.json.gz'
ANNUAL = {
    'revenue': (1, 1e6), 'revenue_ttm_usd_m': (1, 1),
    'operating_income': (2, 1e6), 'net_income_ttm_usd_m': (5, 1),
    'fcf_ttm_usd_m': (3, 1), 'fcf_cfo_capex': (3, 1e6),
    'capital_expenditure': (4, 1e6),
}
QUARTER = {'q_sales': (1, 1e6)}


def bundled():
    if PACK.is_file():
        with gzip.open(PACK, 'rt', encoding='utf-8') as stream:
            return json.load(stream)
    return dict(caps={}, rates={})


def period(ref, freq, usd, local):
    """Do not mix a prior period's amounts with more recent ratios."""
    sec = ref.get('sec', {}).get(freq)
    if sec:
        return sec['end'], sec['currency']
    if freq == 'y':
        if ref.get('form') != '10-Q' and ref.get('end'):
            return ref['end'], None
    elif any(k.startswith('q_') for k in ref['values']):
        match = re.search(r'単独四半期 (\d{4}-\d\d(?:-\d\d)?)', ref['note'])
        return (match[1], None) if match else ('', None)
    # With no comparison block, the last reported period is the only
    # candidate. Never walk backwards to a more complete period.
    last = max((s[-1][0] for s in (usd, local) if s), default=None)
    return (date.fromisoformat(str(last)).isoformat() if last else ''), None


def fill(ref, chart, profile, freq, rates, cutoff):
    columns = ANNUAL if freq == 'y' else QUARTER
    missing = [k for k in columns if k not in ref['values']]
    if not missing:
        return {}
    usd = chart.get(freq, [])
    panel = profile.get(freq, {})
    local = panel.get('periods', [])
    basis, currency = period(ref, freq, usd, local)
    if not basis:
        return {}
    # Prefer a reported USD amount over an approximation. Never switch
    # currency on a partial SEC update or combine two currencies in one row.
    for code, series in [('USD', usd), (panel.get('currency'), local)]:
        if not series or currency and code != currency:
            continue
        matches = [r for r in series if str(r[0]).startswith(basis.replace('-', ''))]
        if len(matches) != 1:
            continue
        row = matches[0]
        end = date.fromisoformat(str(row[0]))
        if end.isoformat() > cutoff:
            continue
        rate = 1 if code == 'USD' else fx.average(rates, code, end, 12 if freq == 'y' else 3)
        if rate is None:
            continue
        # A different sales definition, restatement or scale is a reason to
        # withhold the supplement, not to splice two statements together.
        amounts = {key: row[i] * scale * rate for key,(i,scale) in columns.items()
                   if row[i] is not None and math.isfinite(row[i]) and (i not in (1,4) or row[i] >= 0)}
        if any(not math.isclose(ref['values'][k], v, rel_tol=.001, abs_tol=.00051*columns[k][1])
               for k,v in amounts.items() if k in ref['values']):
            continue
        values = {k: amounts[k] for k in missing if k in amounts}
        # A reported FCF on its own does not establish the CFO-minus-capex
        # identity. Hold back the formula column when its inputs disagree.
        if 'fcf_ttm_usd_m' in amounts:
            spend = amounts.get('capital_expenditure')
            cash = ref['values'].get('cash_from_operations')
            if spend is None:
                values.pop('fcf_cfo_capex', None)
            elif cash is not None and not math.isclose(cash, amounts['fcf_cfo_capex']+spend, abs_tol=1000):
                for key in ('fcf_ttm_usd_m','fcf_cfo_capex','capital_expenditure'):
                    values.pop(key, None)
        if not values:
            continue
        ref['values'].update(values)
        item = dict(end=end.isoformat(), currency=code, fields=list(values))
        if code != 'USD':
            item.update(rate=rate, source='BIS' if code in fx.BIS_CURRENCIES.values() else 'ECB')
        return item
    return {}


def apply(data, supplement):
    original = data['finance']
    rows, stocks = [], []
    counts = Counter()
    for source, stock in zip(original['rows'], data['market']['rows'], strict=True):
        t = source['ticker']
        if t != stock['ticker']:
            raise ValueError('比較用決算の銘柄が一致しません。')
        cap = supplement['caps'].get(t)
        if cap and cap['cik'] == source.get('cik') and source.get('cik'):
            stock = dict(stock, supplementalCap=cap)
        stocks.append(stock)
        profile = original['profiles'][t]
        if t == 'UPC' or profile.get('statementCik'):
            rows.append(source)
            continue
        chart = original['network']['h'].get(t, {})
        ref = dict(source, values=source['values'].copy())
        additions = {}
        for freq in ('y','q'):
            item = fill(ref, chart, profile, freq, supplement['rates'], original['asOf'])
            if item:
                additions[freq] = item
                counts.update(item['fields'])
        if additions:
            ref['comparison'] = additions
            ref['note'] = ref['note'].replace('USD金額は除外','比較用の米ドル額は決算履歴から補足')
        rows.append(ref)

    axes = []
    for axis in original['axes']:
        key = axis['key']
        if key in counts:
            axis = dict(axis, count=sum(key in r['values'] for r in rows),
                        source=axis['source']+' / 企業別決算履歴・ECB・BIS',
                        method=axis.get('method','')+' 補足分は同じ決算期の米ドル額または期間平均レートでの換算額。')
        axes.append(axis)
    changed = {a['key']:a for a in axes if a['key'] in counts}
    metrics = [dict(m, finance_count=a['count'], finance_source=a['source'], finance_method=a['method'])
               if (a:=changed.get(m['metric_id'])) else m for m in data['metrics']]
    notes = original.get('notes','').replace('非米ドルは同通貨での比率に限定。','外貨の比率は同通貨で算出。比較表の補足額は米ドル換算を含みます。')
    return dict(data, finance=dict(original, rows=rows, axes=axes, notes=notes),
                market=dict(data['market'], rows=stocks), metrics=metrics)
