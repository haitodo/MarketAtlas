"""Reprice a single immutable SEC revision, without mixing pristine and live multiples."""
from collections import Counter
from datetime import date
import math

from .sec_model import refresh_peers
from .dataset import market_projection, project_finance

CAP_KEYS = ('market_cap_usd_m', 'pe_trailing', 'psr_derived', 'pb_ratio', 'fcf_yield_pct',
            'buyback_yield', 'net_debt_market_cap_pct_derived', 'one_point_gain_market_cap_pct_derived',
            'enterprise_value', 'psr_percentile_peer', 'peer_gap', 'peer_baseline',
            'net_debt_usd_m_derived','net_cash_usd_m','net_interest_bearing_debt')
SCREEN = ('cap_m', 'psr', 'gap', 'peers', 'peer_group', 'level', 'peer_psr', 'relative_z',
          'implied_3y', 'candidate')
COORDS = ('projection_x', 'projection_y', 'projection_z')
MAX_AGE = dict(price=7, directory=14, shares=450, annual=548, balance=450)


def expired(day, limit, today):
    if not day:
        return True
    try:
        stamp = date.fromisoformat(day+'-01' if len(day)==7 else day)
    except (TypeError,ValueError):
        return True
    return not -1 <= (today-stamp).days <= limit


def age_issue(stock, ref, q, directory, today):
    if not q or expired(q.get('day'), MAX_AGE['price'], today):
        return '株価が期限切れ・未取得'
    if expired(directory, MAX_AGE['directory'], today):
        return '名簿が期限切れ（上場名簿を更新）'
    bridge = ref.get('dcf') or {}
    if expired(bridge.get('shareEnd'), MAX_AGE['shares'], today):
        return '株数が期限切れ・未取得'
    if max(bridge['shareEnd'],bridge.get('shareFiled','')) > q['day']:
        return '株数の基準日が株価より新しい'
    return ''


def positive(n):
    return type(n) in (int, float) and math.isfinite(n) and n > 0


def reference_cap(stock, ref, meta, directory, today):
    """Direct observations can be shown independently of automatic valuation."""
    if (positive(stock.get('cap')) and stock.get('matched', True)
            and not expired(directory, MAX_AGE['directory'], today)):
        return dict(cap=stock['cap'], day=directory,
                    source='CSV' if meta.get('issuerSource') == 'CSV' else 'Nasdaq')
    sample = stock.get('supplementalCap')
    if (sample and ref.get('cik') and sample['cik'] == ref['cik'] and positive(sample['cap'])
            and not expired(sample['day'], MAX_AGE['directory'], today)):
        return dict(cap=sample['cap'], day=sample['day'], source=sample.get('source','Stock Analysis'))


def ratio(x, y, scale=1):
    if x is not None and positive(y):
        return x / y * scale


def multiples(v, cap, debt):
    for key in CAP_KEYS:
        v.pop(key, None)
    if debt is not None:
        v.update(net_debt_usd_m_derived=debt,net_cash_usd_m=-debt,net_interest_bearing_debt=debt*1e6)
    if not positive(cap):
        return
    million = cap / 1e6
    result = dict(market_cap_usd_m=million,
                  pe_trailing=ratio(million, v.get('net_income_ttm_usd_m')),
                  psr_derived=ratio(million, v.get('revenue_ttm_usd_m')),
                  pb_ratio=ratio(cap, v.get('annual_equity')),
                  fcf_yield_pct=ratio(v.get('fcf_ttm_usd_m'), million, 100),
                  buyback_yield=ratio(v.get('repurchase_amount'), cap, 100),
                  net_debt_market_cap_pct_derived=ratio(debt, million, 100),
                  one_point_gain_market_cap_pct_derived=ratio(v.get('revenue_ttm_usd_m'), million),
                  enterprise_value=(million + debt)*1e6 if debt is not None else None)
    v.update({k:x for k,x in result.items() if x is not None and math.isfinite(x)})


def share_check(stock, ref, q, classes):
    if not q or not positive(q.get('price')):
        return '株価未取得'
    if stock.get('identityIssue'):
        return stock['identityIssue']
    if not ref.get('cik') or classes != 1 or stock.get('kind') != '普通株等':
        return '複数株式クラス・ADR・発行体などの照合待ち'
    bridge = ref.get('dcf') or {}
    shares = bridge.get('shares')
    if not positive(shares) or not bridge.get('shareEnd'):
        return '株数未確認'
    if not positive(stock.get('cap')) or not positive(stock.get('price')):
        return '株数を照合する市況なし'
    implied = stock['cap']/stock['price']/1e6
    if not .8 <= shares/implied <= 1.25:
        return '開示株数と市場推計が不一致（分割・増資等を確認）'
    # A newly adjusted historical close can reveal a split before the next
    # reported share count. Compare the same trading day, never adjacent days.
    anchor = stock.get('dailyQuote') or {}
    if q.get('anchorDay') == anchor.get('day') and positive(q.get('anchorClose')) and positive(anchor.get('price')):
        factor = q['anchorClose']/anchor['price']
        if abs(factor-1) > .08 and bridge['shareEnd'] < q['day'] and not stock.get('refreshedListing'):
            return '保存終値の調整を検出（株式分割等を確認）'
    move = q['price']/stock['price']
    if not .75 < move < 4/3:
        return '名簿株価から大幅変動（分割・併合等を確認）'
    return ''


def reprice(data, quotes, today=None):
    today = today or date.today()
    original = data['finance']
    rows = [dict(r, values=r['values'].copy()) for r in original['rows']]
    network = original.get('network', {})
    history = {t:dict(h) for t,h in network.get('h', {}).items()}
    benefits = {t:dict(b) for t,b in original.get('benefits', {}).items()}
    fin = dict(original, rows=rows, network=dict(network,h=history), benefits=benefits)
    classes = Counter(r.get('cik') for r in rows)
    meta = data['market']['meta']
    directory = (meta.get('quoteFetchedAt') or meta.get('observed',''))[:10]
    market, issues, balance_issues = [], {}, {}
    for ref, stock in zip(rows, data['market']['rows'], strict=True):
        t = ref['ticker']
        if t != stock['ticker']:
            raise ValueError('名簿不一致')
        q = quotes.get(t)
        # Supplements fill display columns only. They are not audited
        # denominators for multiples, regressions or DCF calculations.
        for item in ref.get('comparison', {}).values():
            for key in item['fields']:
                ref['values'].pop(key, None)
        issue = age_issue(stock,ref,q,directory,today) or share_check(stock, ref, q, classes[ref['cik']])
        cap = None if issue else q['price']*ref['dcf']['shares']*1e6
        annual=ref.get('sec',{}).get('y',{}).get('end') or ref.get('end')
        if not issue and (ref.get('form')=='10-Q' or expired(annual,MAX_AGE['annual'],today)):
            issue = '通期が期限切れ・未取得'
        if not issue and (ref.get('filed') or '')>q['day']:
            issue = '通期の提出が株価より新しい'
        if issue:
            issues[t] = issue
        bridge = ref.get('dcf') or {}
        debt=None
        if bridge.get('cash') is None or bridge.get('debt') is None:
            balance_issues[t] = '純負債が未取得'
        elif expired(bridge.get('end'),MAX_AGE['balance'],today):
            balance_issues[t] = '純負債が期限切れ'
        elif q and max(bridge['end'],bridge.get('filed',''))>q['day']:
            balance_issues[t] = '純負債の基準日が株価より新しい'
        elif stock.get('sector') not in ('Finance','Financials','Financial Services'):
            debt=bridge['debt']-bridge['cash']
        multiples(ref['values'], None if issue else cap,debt)
        if cap is not None:
            ref['values']['market_cap_usd_m'] = cap/1e6
        if t in benefits:
            benefits[t]['cap_m'] = ref['values'].get('market_cap_usd_m')
        reference = reference_cap(stock,ref,meta,directory,today) if cap is None else None
        market.append(dict(stock, cap=cap, referenceCap=reference, price=q and q['price'], volume=q and q.get('volume'),
                           change=q and q.get('change')))
    refresh_peers(fin, market)
    pca = project_finance(rows)
    market_pca = market_projection(market)
    fields = {}
    for ref, stock in zip(rows, market, strict=True):
        t = ref['ticker']
        b=ref.get('dcf') or {}
        fields[t] = dict(cap=stock['cap'], referenceCap=stock['referenceCap'],
                         values={k:ref['values'].get(k) for k in CAP_KEYS},
                         basis=dict(price=(quotes.get(t) or {}).get('day'),directory=directory,
                                    annual=ref.get('sec',{}).get('y',{}).get('end') or ref.get('end'),
                                    filed=ref.get('filed'),annualUrl=ref.get('url'),
                                    shares=b.get('shareEnd'),shareUrl=b.get('shareUrl'),shareBasis=b.get('shareBasis'),
                                    balance=b.get('end'),balanceUrl=b.get('url'),balanceFiled=b.get('filed')),
                         dcfIssue=balance_issues.get(t),
                         issue=issues.get(t), model=history.get(t, {}).get('model'),
                         finance=[ref[k] for k in COORDS], market=[stock[k] for k in COORDS])
        if t in benefits:
            fields[t]['screen'] = {k:benefits[t].get(k) for k in SCREEN}
    return dict(rows=fields, pca=pca, marketPca=market_pca, checked=today.isoformat())
