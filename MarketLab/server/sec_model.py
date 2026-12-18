"""Apply saved SEC observations to a new snapshot, never to the research DB."""
from collections import Counter, defaultdict
from contextlib import closing
from copy import deepcopy
from datetime import date
from math import isfinite, cbrt
import re

from tools.compute_finance import INFO, check_units, fields, values
from tools.peer_valuation import peer_valuation
from .company_finance import update_psr_ranks
from .dataset import database, project_finance
from .dcf import disclosed_debt
from .sec_feed import ANNUAL, REGULAR
from .statements import align_staff

QUARTER_KEYS = {k for k in INFO if k.startswith('q_')}
ANNUAL_KEYS = (set(INFO) - QUARTER_KEYS) | {'increment_margin'}
KEYS = ('sales', 'op', 'fcf', 'capex', 'net')


def url(cik, acc):
    return f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-', '')}/{acc}-index.htm"


def stamp(end):
    return int(end.replace('-', ''))


def priority(report):
    return (report['form'].removesuffix('/A') in REGULAR, report['filed'], report['acc'])


def series_for(chart, profile, freq, unit):
    if unit == 'USD' and freq != 's':
        return chart[freq]
    panel = profile.setdefault(freq, dict(currency=unit, periods=[]))
    return panel['periods'] if panel['currency'] == unit else None


def apply_period(chart, profile, report):
    """Keep exact field provenance, including the prior filing for YTD differences."""
    freq, unit, end = report['freq'], report['currency'], report['end']
    series = series_for(chart, profile, freq, unit)
    if series is None:
        return False
    day = stamp(end)
    row = next((r for r in series if r[0] == day), None)
    if row is None:
        # The original source sometimes rounded a 52-week fiscal end. Don't
        # accidentally create an extra quarter a few days from an existing one.
        near = [r for r in series if abs((date.fromisoformat(str(r[0]))-date.fromisoformat(end)).days) <= 16]
        if near:
            if len(near) != 1:
                return False
            row = near[0]
            day = row[0]
        else:
            row = [day, None, None, None, None, None]
            series.append(row)
            series.sort(key=lambda r: r[0])
    raw = report['current']
    amounts = fields(raw)
    sources = profile.setdefault('statementSources', {}).setdefault(freq+unit, {})
    ids = defaultdict(int)
    for mask, *group in sources.get(str(day), []):
        ids[tuple(group)] |= mask
    for i, key in enumerate(KEYS):
        if amounts.get(key) is None:
            continue
        row[i+1] = amounts[key] / 1e6
        for group in ids:
            ids[group] &= ~(1 << i)
        field = raw['cfo' if key == 'fcf' else key]
        ids[(report['acc'], *field[2:])] |= 1 << i
    sources[str(day)] = [[mask, *group] for group, mask in ids.items() if mask]
    if 'sales' in raw:
        row[6:] = ([1] if len(raw['sales']) > 2 and report['form'].startswith('10-K')
                   else [2] if report['ifrs'] else [])
        if raw['sales'][1] == 'bankSum':
            row[6:] = [0, 'bankSum']
    if freq == 'y':
        if 'dividend' in raw or 'repurchase' in raw:
            payments = profile.setdefault('payouts', {}).setdefault(unit, {}).setdefault(str(day), [None]*4)
            for i, key in enumerate(('dividend', 'repurchase')):
                if key in raw:
                    payments[i], payments[i+2] = amounts[key]/1e6, report['acc']
        profile.get('incomeFilings', {}).pop(str(day), None)
    return True


def bridge(ref, stock, report, classes):
    if report['currency'] != 'USD' or stock['kind'] == 'SPAC候補':
        return
    facts = {k:v[0]/1e6 for k,v in report['current'].items() if v[0] >= 0}
    day = report['end']
    previous = ref.get('dcf', {})
    result = previous.copy()
    source = url(ref['cik'], report['acc'])
    debt = disclosed_debt(facts)
    if 'cash' in facts and debt is not None and day >= previous.get('end', ''):
        # A new net-debt observation replaces the whole bridge. Never carry
        # older securities and minority claims into the new balance sheet.
        result = {k:v for k,v in previous.items() if k in ('shares','shareBasis','shareEnd','shareUrl','shareFiled')}
        if previous.get('shareBasis') == 'reviewed' and previous.get('url'):
            result.setdefault('shareUrl', previous['url'])
        result.update(cash=facts['cash'], debt=debt, end=day, url=source, filed=report['filed'])
    if (classes == 1 and stock['kind'] == '普通株等' and 'shares' in facts and
            (previous.get('shareBasis')=='estimate' or day >= previous.get('shareEnd', ''))):
        # Never retain pre-split shares under a new balance sheet. The valuation
        # pass checks this disclosure against the independently dated listing.
        result.update(shares=facts['shares'], shareEnd=day, shareUrl=source, shareBasis='filing',shareFiled=report['filed'])
    if result:
        ref['dcf'] = result


def add_cap_candidates(observations, stock, reports, classes):
    """Use the same share-basis guard as the chart build. No ADR or class conversions."""
    if (classes != 1 or stock['kind'] != '普通株等' or (stock.get('cap') or 0) <= 0
            or (stock.get('price') or 0) <= 0 or not stock.get('dailyQuote')):
        return
    implied = stock['cap']/stock['price']
    for r in reports:
        if r['currency'] != 'USD' or r['end'] > stock['dailyQuote']['day']:
            continue
        key = stock['ticker'], date.fromisoformat(r['end'])
        for field, basis in [('shares','end'), ('basic',r['freq'])]:
            if field not in r['current'] or basis not in ('end','q','y'):
                continue
            shares = r['current'][field][0]
            if .8 <= shares/implied <= 1.25:
                if basis == 'end' or key not in observations:
                    observations[key] = shares, basis
                break


def attach_caps(db, profiles, observations):
    if not observations or not db:
        return
    # Only stored daily closes up to the actual end, never a later live quote.
    query = """
        with reports as (select unnest(?::varchar[]) as ticker, unnest(?::date[]) as ending),
        days as (select ticker, ending, ending-i::int as date from reports cross join range(7) r(i))
        select ticker, ending, max(date), arg_max(close, date)
        from days join network_daily using(ticker,date)
        where close>0 and volume>0 group by ticker, ending
    """
    with closing(database(db)) as con:
        prices = con.execute(query, list(zip(*observations))).fetchall()
    for ticker, end, day, close in prices:
        shares, basis = observations[ticker,end]
        caps = profiles[ticker].setdefault('caps', [])
        period = stamp(end.isoformat())
        if not any(c[0] == period for c in caps):
            caps.append([period, round(close*shares/1e6,6), stamp(day.isoformat()), basis])
            caps.sort(reverse=True)


def update_benefits(b, annual, quarter, v):
    """Refresh the quantitative screen only. Citations and event returns stay dated."""
    for r, prefix, keys in [(annual, 'a', ('revenue_yoy_pct','operating_margin_pct','op_delta')),
                            (quarter, 'q', ('q_yoy','q_op_margin','q_margin_delta'))]:
        if not r:
            continue
        for label, key in zip(('sales', 'margin', 'delta'), keys):
            b[prefix+'_'+label] = v.get(key)
        b[prefix+'_end'] = r['end']
        b[prefix+'_ccy'] = r['currency']
        b[prefix+'_origin'] = 'SEC'
        b[prefix+'_prev'] = r['prev']
        op, prior = r['current'].get('op'), r['prior'].get('op')
        b[prefix+'_profit'] = 100*(op[0]/prior[0]-1) if op and prior and prior[0] > 0 else None
    if annual:
        b.update(fcf_margin=v.get('fcf_margin_pct_derived'), staff=v.get('staff_growth_1y'),
                 sales_per_head=v.get('sales_per_head_1y'), profit_per_head=v.get('op_per_head_1y'))
    prefix = 'q' if b.get('q_end') and b['q_end'] >= (b.get('a_end') or '') else 'a'
    for key in ('sales','margin','delta','profit','end'):
        b['latest_'+key] = b.get(prefix+'_'+key)
    b['latest_freq'] = '四半期' if prefix == 'q' else '通期'
    b['improving'] = bool((b['latest_sales'] or 0)>0 and (b['latest_margin'] or 0)>0 and
                          (b['latest_delta'] or 0)>=.5)
    if b.get('event_date') and b['latest_end']:
        b['lag_days'] = (date.fromisoformat(b['event_date']) - date.fromisoformat(b['latest_end'])).days


def apply_issuer(fin, ref, stock, reports, classes):
    t = ref['ticker']
    if t == 'UPC':  # Existing manual unit conflict.
        return []
    # A first 10-K often covers only the months since incorporation. Its
    # length alone cannot establish a half-year report or a fourth quarter.
    full_years = {(r['end'], r['currency'], r['form'].removesuffix('/A'))
                  for r in reports if r['freq'] == 'y'}
    reports = [r for r in reports if r['form'].removesuffix('/A') not in ANNUAL
               or r['freq'] != 's' and (r['end'], r['currency'], r['form'].removesuffix('/A')) in full_years]
    if not reports:
        return []
    h = fin['network']['h']
    chart = h.setdefault(t, dict(y=[], q=[], p=[]))
    profile = fin['profiles'][t] = deepcopy(fin['profiles'][t])
    for freq in ('y', 'q'):
        chart[freq] = deepcopy(chart[freq])
    accepted = []
    best = {}
    for r in sorted(reports, key=lambda x:(x['end'], priority(x))):
        if not apply_period(chart, profile, r):
            continue
        accepted.append(r)
        freq = r['freq']
        last = max((rows[-1][0] for rows in (chart.get(freq), profile.get(freq, {}).get('periods')) if rows), default=0)
        if stamp(r['end']) < last and (date.fromisoformat(str(last))-date.fromisoformat(r['end'])).days > 16:
            continue
        if freq == 'y' and ref.get('end') and ref['form'] != '10-Q' and ref['end'] > r['end'][:7]:
            continue
        old = best.get(freq)
        if (old and r['form'].endswith('/A') and old['end'] == r['end']
                and old['currency'] == r['currency'] and old['ifrs'] == r['ifrs']
                and old['form'].removesuffix('/A') == r['form'].removesuffix('/A')):
            # A partial amendment supersedes only the fields it restates.
            current = old['current'] | r['current']
            if ('capex' in r['current']) != ('cfo' in r['current']):
                current.pop('cfo' if 'capex' in r['current'] else 'capex', None)
            best[freq] = dict(r, current=current, prior=old['prior'] | r['prior'])
        else:
            best[freq] = r
        bridge(ref, stock, r, classes)
    if not accepted:
        return []
    annual, quarter = best.get('y'), best.get('q')
    v = ref['values']
    notes = []
    if annual or quarter:
        # Keep the two calendars independent. A new 10-Q must not turn its
        # 3-month revenue into the annual denominator of PSR or PER.
        calculated = values(stock, annual, quarter, {k:v[k] for k in ['employees'] if k in v}, classes)
        check_units(t, calculated, notes)
        replace = set()
        if annual:
            replace.update(ANNUAL_KEYS)
            ref.update(end=annual['end'][:7], filed=annual['filed'], form=annual['form'].removesuffix('/A'),
                       url=url(ref['cik'], annual['acc']))
            notes.append('通期・'+annual['currency']+'建て')
            a, p = annual['current'], annual['prior']
            if (all('sales' in x and 'op' in x for x in (a,p)) and a['sales'][1] == p['sales'][1]
                    and p['sales'][0] > 0 and a['sales'][0] > 1.01*p['sales'][0]):
                calculated['increment_margin'] = 100*(a['op'][0]-p['op'][0])/(a['sales'][0]-p['sales'][0])
        else:
            notes.append(ref['note'].split('単独四半期')[0].strip(' 。'))
            if not ref.get('form') or ref['form'] == '10-Q':
                replace.update(ANNUAL_KEYS)
                ref.update(end=quarter['end'][:7], filed=quarter['filed'], form='10-Q',
                           url=url(ref['cik'], quarter['acc']))
        if quarter:
            replace.update(QUARTER_KEYS)
            notes.append(f"単独四半期 {quarter['end']}（{quarter['currency']}）")
        elif previous := re.search(r'単独四半期 [^。]+', ref['note']):
            # Backfilling a missing 10-K leaves the newer quarter in place.
            notes.append(previous[0])
        for key in replace:
            amount = calculated.get(key)
            if amount is not None and isfinite(amount):
                v[key] = amount
            else:
                v.pop(key, None)
        if annual:
            align_staff(profile, chart, v, {})
        if t in fin.get('benefits', {}):
            update_benefits(fin['benefits'][t], annual, quarter, v)
        origin='CSV' if any(r.get('source')=='CSV' for r in best.values()) else 'SEC Company Facts'
        ref['note'] = '。'.join(x for x in notes if x) + '。'+origin+' 更新。'
    ref['sec'] = {freq:dict(end=r['end'], filed=r['filed'], form=r['form'],
                            url=url(ref['cik'], r['acc']), currency=r['currency'],
                            eps=r['current'].get('eps', [None])[0]) for freq,r in best.items()}
    return accepted


def refresh_peers(fin, market):
    from datetime import timedelta
    earliest = (date.fromisoformat(fin['asOf'])-timedelta(days=548)).isoformat()[:7]
    rows = fin['rows']
    update_psr_ranks(rows, market)
    inputs = []
    for ref, stock in zip(rows, market, strict=True):
        v = ref['values']
        for key in ('peer_gap', 'peer_baseline'):
            v.pop(key, None)
        keys = ('psr_derived','revenue','revenue_yoy_pct','operating_margin_pct','cfo_margin')
        if (ref['cik'] and (ref['end'] or '') >= earliest and all(k in v for k in keys)
                and v['psr_derived']>0 and v['revenue']>0):
            inputs.append([ref['ticker'], ref['cik'], stock['industry'], stock['sector'], *(v[k] for k in keys)])
    models = {m[0]:m for m in peer_valuation(sorted(inputs))}
    for ref in rows:
        t, v = ref['ticker'], ref['values']
        chart = fin['network']['h'].get(t)
        b = fin.get('benefits', {}).get(t)
        if t in models:
            _, name, level, n, baseline, psr, gap, residual, err = models[t]
            v.update(peer_baseline=baseline, peer_gap=gap)
            if chart is not None:
                chart['model'] = [n, name, level, round(err, 3)]
            if b:
                b.update(peer_psr=baseline, gap=gap, peers=n, peer_group=name, level=level,
                         relative_z=residual/(1.4826*err) if err else None, implied_3y=100*(cbrt(psr/baseline)-1))
        else:
            if chart is not None:
                chart.pop('model', None)
            if b:
                b.update(peer_psr=None, gap=None, peers=None, peer_group=None, level=None, relative_z=None, implied_3y=None)
        if b:
            b['psr'] = v.get('psr_derived')
            b['candidate'] = bool(b.get('improving') and b.get('direct') and b.get('lag_days') is not None and
                                  b['lag_days']<=90 and b.get('gap') is not None and b['gap']<=-10)


def snapshot(base, packets, version, db=None):
    """Copy only mutable financial records. Publish the whole model in one step."""
    original = base['finance']
    rows = [dict(r, values=r['values'].copy()) for r in original['rows']]
    network = dict(original['network'], h={t:c.copy() for t,c in original['network']['h'].items()})
    fin = dict(original, rows=rows, network=network, profiles=original['profiles'].copy(),
               axes=[a.copy() for a in original['axes']], secVersion=version)
    if 'benefits' in original:
        fin['benefits'] = {t:b.copy() for t,b in original['benefits'].items()}
    market = base['market']['rows']
    classes = Counter(r['cik'] for r in rows)
    changed, waiting, skipped = [], [], []
    observations = {}
    years = False
    for ref, stock in zip(rows, market, strict=True):
        cik, t = ref['cik'], ref['ticker']
        packet = packets.get(cik, {})
        if packet.get('waiting'):
            filed, form, acc = packet['waiting'][0]
            ref['secWaiting'] = dict(filed=filed, form=form, url=url(cik, acc))
            waiting.append([t, filed, form, ref['secWaiting']['url']])
        if not packet.get('reports'):
            continue
        reports = apply_issuer(fin, ref, stock, packet['reports'], classes[cik])
        if not reports:
            skipped.append(t)
            continue
        latest = max(reports, key=lambda r:(r['filed'], r['end'], r['freq']))
        changed.append([t, latest['filed'], latest['form'], url(cik, latest['acc']), latest['end']])
        years |= 'y' in ref['sec']
        add_cap_candidates(observations, stock, reports, classes[cik])
        fin['asOf'] = max(fin['asOf'], latest['filed'])
    attach_caps(db, fin['profiles'], observations)
    if years:
        refresh_peers(fin, market)
    if changed:
        fin['pca'] = project_finance(rows)
        counts = Counter(k for r in rows for k in r['values'])
        for a in fin['axes']:
            a['count'] = counts[a['key']]
            if a['key'] in INFO or a['key'] in ('increment_margin','peer_baseline','peer_gap'):
                a['source'] += ' / SEC Company Facts（更新分）'
    metrics = [m.copy() for m in base['metrics']]
    axes = {a['key']:a for a in fin['axes']}
    for m in metrics:
        if m['metric_id'] in axes:
            axis = axes[m['metric_id']]
            m.update(finance_count=axis['count'], finance_source=axis['source'])
    fin['notes'] = (f"SECの追加決算を{len(changed):,}銘柄に反映。提出日は銘柄ごとに異なります。"
                    f"以下の収録件数と市況は原版（{original['asOf']}）のものです。" + original['notes'])
    return dict(base, finance=fin, metrics=metrics), dict(version=version, applied=changed, waiting=waiting, skipped=skipped)
