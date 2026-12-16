"""Join local SEC extracts and the CompaniesMarketCap employee snapshot.

Run with Python and duckdb. No network access or permanent DB writes.
--input expects companies.csv, emp.csv, 13f.parquet, holdings.csv and
insider.parquet. --market accepts Atlas dataset JSON or a market snapshot.
Only matching observations are exported. Missing observations are never zero.
"""
import argparse
import csv
import json
import math
import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

import duckdb


PRIOR_QUARTER, QUARTER = '2026-06-30', '2026-09-30'
START, END, CUTOFF = '2026-01-01', '2026-11-30', '2026-12-11'
SEC13F = 'https://huggingface.co/datasets/FinzData/sec-13f-institutional-ownership'
SAMPLE = 'https://huggingface.co/datasets/XOOMAR/sec-13f-holdings'
FORM4 = 'https://huggingface.co/datasets/FinzData/sec-insider-transactions'
EMPLOYEES = 'https://companiesmarketcap.com/largest-companies-by-number-of-employees/?download=csv'


def read_csv(path):
    with path.open('r', encoding='utf-8-sig', newline='') as f:
        yield from csv.DictReader(f)


def key(symbol):
    return (symbol or '').strip().upper().replace('.', '-')


def unique(rows, field):
    groups = defaultdict(list)
    for r in rows:
        if t := key(r[field]):
            groups[t].append(r)
    return {k: v[0] for k, v in groups.items() if len(v) == 1}


def name_tokens(name):
    # Preserve numbers, distinctive names and subsidiary names. No edit-distance
    # or substring matches. Strip suffixes and normalize common filing shorthand.
    s = unicodedata.normalize('NFKD', name or '').encode('ascii', 'ignore').decode().upper()
    s = re.sub(r'\([^)]*\)|/[A-Z]{2,3}/?$|\b(?:CL|CLASS) [A-Z]\b.*$', ' ', s)
    s = re.split(r'\b(?:COMMON STOCK|COMMON SHARES?|ORDINARY SHARES?|AMERICAN DEPOSITARY|SPON(?:SORED)? ADR)\b', s)[0]
    parts = re.findall('[A-Z0-9]+', s.replace("'", '').replace('.', '').replace('&', ' AND '))
    if parts[:1] == ['THE']:
        parts = parts[1:]
    while parts and parts[-1] in {
        'INC', 'INCORPORATED', 'CORPORATION', 'CORP', 'CO', 'COMPANY', 'COMPANIES', 'COS',
        'LIMITED', 'LTD', 'LP', 'LLC', 'PLC', 'SA', 'NV', 'SE', 'AG', 'OLD', 'NEW', 'AND',
        'HOLDINGS', 'HLDGS', 'HLDG', 'GROUP', 'GRP', 'SPON', 'ADR', 'ADS', 'COM',
    }:
        parts.pop()
    replace = {'INTL': 'INTERNATIONAL', 'SVCS': 'SERVICES', 'TECH': 'TECHNOLOGY',
               'MTG': 'MORTGAGE', 'NATL': 'NATIONAL', 'FINL': 'FINANCIAL', 'SYS': 'SYSTEMS'}
    return ''.join(replace.get(p, p) for p in parts)


# Explicitly checked aliases. Only for the named ticker and full name pair.
ALIASES = {
    'IBM': {'IBM', 'INTERNATIONALBUSINESSMACHINES'},
    'COST': {'COSTCO', 'COSTCOWHOLESALE', 'COSTCOWHSL'},
    'AMD': {'ADVANCEDMICRO', 'ADVANCEDMICRODEVICES'},
    'JPM': {'JPMORGAN', 'JPMORGANCHASE'},
    'DIS': {'WALTDISNEY', 'DISNEYWALT'},
    'TM': {'TOYOTA', 'TOYOTAMOTOR'},
    'HMC': {'HONDA', 'HONDAMOTOR'},
    'GOOG': {'ALPHABET', 'GOOGLE'},
    'GOOGL': {'ALPHABET', 'GOOGLE'},
}


def issuer_ok(t, name, listed, registry):
    check = name_tokens(name)
    known = {name_tokens(listed[t]['name']), name_tokens(registry[t]['name'])}
    if alias := ALIASES.get(t):
        if known & alias:
            known |= alias
    return bool(check) and check in known


def stock_class(name):
    match = re.search(r'\b(?:CLASS|CL)\.?\s+([A-Z])\b', (name or '').upper())
    return match[1] if match else None


def valid_cusip(c):
    if not re.fullmatch('[0-9A-Z]{8}[0-9]', c or ''):
        return False
    checksum = 0
    for i, digit in enumerate(c[:-1]):
        n = int(digit, 36) * (1 + i % 2)
        checksum += n // 10 + n % 10
    return (checksum + int(c[-1])) % 10 == 0


def positions(folder, db, listed, registry, rows, metrics):
    # csv.DictReader is intentional. Some issuer names contain quoted commas.
    funds = defaultdict(list)
    panel = set()
    prior = set()
    for row in read_csv(folder / 'holdings.csv'):
        if row['quarter'] not in (QUARTER, PRIOR_QUARTER) or row['put_call'] != '' or None in row:
            continue
        c, cik = row['cusip'], row['cik']
        if not valid_cusip(c) or not re.fullmatch(r'\d{10}', cik):
            continue
        shares, usd = float(row['shares']), float(row['value_usd'])
        if shares <= 0 or not shares.is_integer() or not (0 < usd < math.inf):
            continue
        if row['quarter'] == PRIOR_QUARTER:
            prior.add(c)
            continue
        funds[c].append((cik, int(shares), usd / shares, row['issuer_name']))
        panel.add(cik)
    if not panel:
        raise ValueError(f'No non-option holdings found for {QUARTER}')
    db.execute("""SELECT ticker, issuer, cusip, holders, new_positions, shares, shares_prev, value_usd
        FROM read_parquet(?) WHERE period_end=?::DATE AND ticker IS NOT NULL""",
               [str(folder / '13f.parquet'), QUARTER])
    columns = [col[0] for col in db.description]
    securities = unique((dict(zip(columns, rec)) for rec in db.fetchall()), 'ticker')
    managers = []
    for t, sec in securities.items():
        if t not in listed or t not in registry or not valid_cusip(sec['cusip']):
            continue
        c, issuer, n, new = sec['cusip'], sec['issuer'], sec['holders'], sec['new_positions']
        records = funds.get(c, [])
        if not issuer_ok(t, issuer, listed, registry):
            # Old issuer names occur in the aggregate extract. Require two
            # independent 13F matches on the exact same CUSIP in that case.
            accepted = {m for m, _, _, name in records if issuer_ok(t, name, listed, registry)}
            if len(accepted) < 2:
                continue
        cl = stock_class(listed[t]['name'])
        if cl and stock_class(issuer) not in (None, cl):
            continue
        total, usd = sec['shares'], sec['value_usd']
        cap, price = listed[t].get('cap'), listed[t].get('price')
        if not (n and total and usd and price and cap and min(total, usd, price, cap) > 0):
            continue
        mean_price = usd / total
        # Current price/cap serve only as coarse anomaly checks, not a quarter-end
        # denominator. Do not infer institutional ownership percentages.
        if not 0.25 <= mean_price / price <= 4 or total > (cap / price) * 1.25:
            continue
        ticker = listed[t]['ticker']
        # A replacement CUSIP can make a continuing holder look new (e.g. XOM,
        # OKE). Require independent evidence of the same prior-quarter security
        # and exclude very large changes that may reflect a corporate action.
        prev = sec['shares_prev']
        if c in prior and prev and 0.1 <= prev / total <= 10 and new is not None and 0 <= new <= n:
            rows[ticker]['new_manager_positions'] = int(new)
        if len(records) != len({r[0] for r in records}) or len(records) > n:
            continue
        if any(not 0.80 <= p / mean_price <= 1.20 for _, _, p, _ in records):
            continue
        sample = sum(qty for _, qty, _, _ in records)
        if sample > total:
            continue
        managers.extend([ticker, c, m, QUARTER, qty] for m, qty, _, _ in records)
        if len(records) >= 3:
            rows[ticker]['manager_concentration'] = sum((qty / sample) ** 2 for _, qty, _, _ in records)
    shared = (f'{QUARTER} 期末。FinzDataの一意な記号、発行体名、CUSIPを照合。'
              '現在の市況との単価比が0.25〜4倍を外れる場合、13F集計株数が概算発行株数の125%を超える場合等は除外。')
    subset = (f'XOOMAR収録の運用者{len(panel)}者に限定。オプションを除き、同じCUSIPの重複、'
              '単価の大幅な乖離、集計株数を超える標本は除外。全運用者の保有ではありません。')
    metrics['new_manager_positions'] = metric('13F 新規保有者', SEC13F,
        shared + f'FinzDataのnew_positions。XOOMARの前期（{PRIOR_QUARTER}）にも同じCUSIPがあり、'
        '集計株数の前期比が0.1〜10倍の証券に限定。新規報告者数は提出遅延や組織再編の影響を受けます。', 'count')
    metrics['manager_reported_shares'] = metric('運用者別13F保有株数', SAMPLE,
        shared + subset + '運用者CIK・CUSIP別の報告株数。銘柄別には合算しません。', 'shares')
    metrics['manager_concentration'] = metric('保有集中度（標本）', SAMPLE,
        shared + subset + '保有者が3者以上の銘柄で、標本内の各運用者の保有株数シェアの二乗和（HHI、0〜1）。', 'index', 'derived')
    return sorted(managers)


def metric(label, source, method, unit, status='reported'):
    return dict(label=label, source=source, method=method, status=status, unit=unit)


def insiders(folder, db, listed, registry, rows, metrics):
    # Exclude an issuer's same-day observations if an amendment is present.
    # Multiple beneficial owners can report the same transaction separately.
    sql = """
    WITH records AS (
      SELECT *, bool_or(form LIKE '%/A') OVER (PARTITION BY issuer_cik, trans_date) amended
      FROM read_parquet(?)
      WHERE trans_date BETWEEN ?::DATE AND ?::DATE AND filed BETWEEN trans_date AND ?::DATE
    )
    SELECT ticker, issuer_cik, trans_date, code, shares, price, security, plan_10b5_1
    FROM records
    WHERE NOT amended AND form IN ('4','5') AND
      ((code='P' AND acquired_disposed='A') OR (code='S' AND acquired_disposed='D'))
      AND isfinite(shares) AND isfinite(price) AND shares > 0 AND price > 0
      AND isfinite(value) AND abs(shares*price-value) < 0.02
    ORDER BY ticker, trans_date, code, shares, price, accession
    """
    data = db.execute(sql, [str(folder / 'insider.parquet'), START, END, CUTOFF]).fetchall()
    multiplicity = Counter(registry[t]['cik'] for t in listed if t in registry)
    transactions = defaultdict(dict)
    for symbol, cik, day, side, qty, px, security, plan in data:
        t = key(symbol)
        if t not in listed or t not in registry or not cik:
            continue
        company = listed[t]
        if cik.zfill(10) != registry[t]['cik'].zfill(10):
            continue
        sec = (security or '').upper()
        if re.search('PREF|WARRANT|RIGHTS|OPTION|NOTES|DEBT|CONVERTIBLE|UNITS|BOND|[.]TW', sec):
            continue
        if not re.search(r'\b(COMMON|ORDINARY|CAPITAL STOCK|ADS|AMERICAN DEPOSITARY)\b', sec):
            continue
        if company.get('kind', '').startswith('ADR') and not re.search('AMERICAN DEPOSITARY|ADS', sec):
            continue
        cl = stock_class(company['name'])
        if not cl and re.fullmatch(r'[A-Z]+-[A-Z]', t):
            cl = t[-1]
        if cl and stock_class(sec) not in (None, cl):
            continue
        if multiplicity[registry[t]['cik']] > 1 and (not cl or cl != stock_class(sec)):
            continue
        cap, price = company.get('cap'), company.get('price')
        if not cap or not price or not 0.1 <= px / price <= 10 or qty * px > cap * .30:
            continue
        k = (day, side, qty, px)
        flags = transactions[company['ticker']].setdefault(k, set())
        if plan is not None:
            flags.add(bool(plan))
    for ticker, trades in transactions.items():
        for code, label in [('P', 'purchase'), ('S', 'sale')]:
            amounts = [q * p for (_, side, q, p) in trades if side == code]
            if amounts and sum(amounts) <= listed[key(ticker)]['cap']:
                rows[ticker]['insider_open_market_' + label] = round(math.fsum(amounts), 2)
        flags = set().union(*trades.values())
        if flags:
            rows[ticker]['insider_plan_10b5_1'] = int(True in flags)
    common = (f'{START}〜{END} の取引、{CUTOFF}までに提出されたForm 4・5。記号とCIKが一致する'
              '普通株等のP（取得）・S（処分）を対象に、訂正がある発行体・日、単価の市況比が0.1〜10倍を外れる行、'
              '1件で時価総額の30%を超える行等を除外。日付・方向・数量・単価が同一の報告は1件扱い。'
              '私的な相対取引を含み得ます。原本の注記・通貨は未検証。')
    for code, suffix, title in [('P', 'purchase', '買付'), ('S', 'sale', '売付')]:
        metrics['insider_open_market_' + suffix] = metric('内部者'+title+'額', FORM4,
            common + code + 'の株数×単価を合計。総額が時価総額を超える場合や該当報告がない場合は欠損。', 'USD', 'derived')
    metrics['insider_plan_10b5_1'] = metric('10b5-1 計画フラグ', FORM4,
        common + '対象のP・S報告のうち1件でも計画フラグがあれば1、確認したフラグに真がなければ0。報告なしは欠損。', 'boolean', 'derived')


def collect(folder, market):
    universe = json.loads(market.read_text(encoding='utf-8-sig'))
    listed = unique(universe.get('market', universe)['rows'], 'ticker')
    registry = unique(read_csv(folder / 'companies.csv'), 'ticker')
    employees = unique(read_csv(folder / 'emp.csv'), 'Symbol')
    metrics = {'employees': metric('従業員数', EMPLOYEES,
        'CompaniesMarketCap掲載の従業員数。銘柄コードに加え上場名またはSEC登録名を正規化して照合。'
        'ゼロ・不一致は欠損。計測日、連結範囲、雇用形態は未確認。決算期と一致するとは限りません。', 'persons')}
    rows = defaultdict(dict)
    for t, emp in employees.items():
        if t in listed and t in registry and issuer_ok(t, emp['Name'], listed, registry):
            n = emp['employees_count'] or ''
            if n.isdecimal() and int(n) > 0:
                rows[listed[t]['ticker']]['employees'] = int(n)
    with duckdb.connect(':memory:', config={'threads': 2}) as db:
        managers = positions(folder, db, listed, registry, rows, metrics)
        insiders(folder, db, listed, registry, rows, metrics)
    if len(managers) != len({tuple(r[:4]) for r in managers}):
        raise ValueError('Repeated manager/security observation')
    return dict(metrics=metrics, rows=dict(sorted(rows.items())), managers=managers)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--market', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    result = collect(args.input, args.market)
    args.output.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False, separators=(',', ':')), encoding='utf-8')
    print(len(result['rows']), 'securities,', len(result['managers']), 'positions')
    print(Counter(k for r in result['rows'].values() for k in r))
