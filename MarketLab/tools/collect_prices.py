"""Build the local, personal-research OHLCV sample and snapshot metrics.

Run with Python 3.11+ and two local downloads, e.g.
  python tools/collect_prices.py --archive us.zip --benchmark SP500.csv --out prices
Sources and hashes refer to the 2026-12-11 close. The script never downloads
anything or unpacks arbitrary paths. The S&P 500 input is used for calculations
only, not published as an index series. See the source pages for terms.

The market.json universe is contemporary. History is keyed by symbol, not by
a permanent security identifier. Symbols may have been recycled. Use this for
exploration only, not as a point-in-time backtest universe. Tickers must agree
after substituting hyphens for class separators. The screener quote was fetched
before the Dec 11 session at an unspecified quote timestamp. A Dec 10 close
more than 25% away from that quote triggers exclusion for possible mismatch.
No missing quote is filled in. For trailing indicators we count consecutive
trading sessions in the published SP500 observations. The price feed does not
document splits or dividend adjustments. No prices are called raw, no extra
adjustments are made, and the 2x swing screen can also exclude true moves.

All Stock Market Data (Daily Updates), Ayush Khaire, Kaggle v219 (MIT).
https://www.kaggle.com/datasets/ayushkhaire/all-stock-market-data-daily-updates/versions/219
https://huggingface.co/datasets/AYUSHKHAIRE/all-stock-market-data-daily-updates
S&P Dow Jones Indices LLC, S&P 500 [SP500], via FRED, St. Louis Fed.
https://fred.stlouisfed.org/graph/fredgraph.csv?id=SP500&cosd=2025-11-25&coed=2026-12-11

Kaggle dataset license notice (not a license for the S&P 500 index)
Copyright (c) 2026 Ayush Khaire

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
"""
import argparse
import csv
import gzip
import hashlib
import json
import math
import statistics
import zipfile
from collections import Counter
from datetime import date, datetime, timezone
from functools import lru_cache
from pathlib import Path

AS_OF = '2026-12-11'
SOURCE = 'https://www.kaggle.com/datasets/ayushkhaire/all-stock-market-data-daily-updates/versions/219'
ZIP_HASH = '1375299eab257eca065687aea8c9621718b13e3e3959ae981a66db7114939c41'
FRED_HASH = '7850fcdbf3055704d0295c94e43c34f18e2d13e45fd7f48e0c8c3322a4f8f65d'
HORIZONS = (1, 5, 20, 60, 120, 252)


def metadata():
    fields = {}
    def field(key, label, unit, definition, reported=False, window=False):
        text = f'{AS_OF} 米国日足。{definition}。Ayush Khaire 配信値。分割・配当の調整仕様は不明。'
        if window:
            text += '期間中の欠測、取引高ゼロ、終値が前日の2倍以上または半分以下の区間を除外。配当込み収益率ではない。'
        fields[key] = dict(label=label, unit=unit, method=text, source=SOURCE,
                           status='reported' if reported else 'derived')
    for key, name in [('day_open_usd','始値'), ('day_high_usd','高値'),
                      ('day_low_usd','安値'), ('close_usd','終値')]:
        field(key, f'日足{name}', 'USD/share', name + '（USD）', True)
    field('volume_shares', '日足出来高', 'shares', '当日の出来高（株）', True)
    field('intraday_return_pct', '日中騰落率', 'percent', '（終値÷始値−1）×100')
    field('daily_range_pct', '日中値幅率', 'percent', '（高値−安値）÷始値×100')
    field('volume_avg20_shares', '20日平均出来高', 'shares', '当日を除く直前20営業日の平均出来高（株）', window=True)
    field('volume_ratio20', '出来高倍率', 'multiple', '当日出来高÷当日を除く直前20営業日の平均出来高', window=True)
    for n in HORIZONS:
        field(f'price_change_{n}d_pct', f'{n}日株価騰落率', 'percent', f'（終値÷{n}営業日前の終値−1）×100', window=True)
    field('volatility_60d', '60日年率ボラ', 'percent', '直近60営業日の日次対数騰落率の標本標準偏差×√252×100', window=True)
    field('drawdown_60d_pct', '60日終値高値比', 'percent', '（終値÷当日を含む60営業日の最高終値−1）×100', window=True)
    field('high_gap_252d_pct', '252日高値比', 'percent', '（終値÷当日を含む252営業日の最高値−1）×100', window=True)
    field('momentum_12_1', '12−1月モメンタム', 'fraction', '21営業日前の終値÷252営業日前の終値−1（直近1か月を除外、比率）', window=True)
    field('market_beta', '対S&P 500 β', 'coefficient', '直近252営業日の単純日次騰落率をS&P 500価格指数の同日騰落率に回帰した傾き（切片あり）。指数はS&P Dow Jones Indices LLC、FRED経由 https://fred.stlouisfed.org/series/SP500', window=True)
    return fields


def verify(path, expected):
    with path.open('rb') as fh:
        if hashlib.file_digest(fh, 'sha256').hexdigest() != expected:
            raise ValueError(f'{path.name}: unexpected input for {AS_OF}')


@lru_cache(maxsize=4096)
def get_date(unix):
    return datetime.fromtimestamp(int(unix), timezone.utc).date().isoformat()


def read_bars(data, valid_dates):
    lines = data.splitlines()
    if not lines:
        return {}
    columns = lines[0].decode('utf-8-sig').split(',')
    order = [columns.index(k) for k in ('timestamp', 'open', 'high', 'low', 'close', 'volume')]
    bars = {}
    repeated = set()
    for line in lines[-300:]:
        values = line.split(b',')
        try:
            ts, *numbers = [values[i] for i in order]
            d = get_date(ts)
            if d not in valid_dates:
                continue
            op, hi, lo, cl, vol = map(float, numbers)
        except (ValueError, IndexError, OverflowError):
            continue
        if not (0 < lo <= min(op, cl) <= max(op, cl) <= hi < math.inf
                and vol > 0 and vol.is_integer() and math.isfinite(op) and math.isfinite(cl)):
            continue
        # Market prices arrive with binary32 tails, e.g. 338.6499938964844.
        bar = (*(float(format(v, '.7g')) for v in (op, hi, lo, cl)), int(vol))
        if d in bars and bars[d] != bar:
            repeated.add(d)
        bars[d] = bar
    return {d:b for d,b in bars.items() if d not in repeated}


def returns(prices):
    return [b/a - 1 for a, b in zip(prices, prices[1:])]


def indicators(data, ref_returns):
    op, hi, lo, cl, vol = data[-1]
    row = dict(day_open_usd=op, day_high_usd=hi, day_low_usd=lo, close_usd=cl, volume_shares=vol)
    if op and hi and lo:
        row.update(intraday_return_pct=(cl/op-1)*100, daily_range_pct=(hi-lo)/op*100)
    # Never substitute a different day or forward-fill a halted or missing stock.
    valid = 1
    while valid < len(data):
        previous = data[-valid-1]
        if previous is None or not 0.5 < data[-valid][3]/previous[3] < 2:
            break
        valid += 1
    closes = [r[3] for r in data[-valid:]]
    for n in HORIZONS:
        if valid > n:
            row[f'price_change_{n}d_pct'] = (cl/closes[-n-1] - 1)*100
    if valid >= 21 and all(b[4] for b in data[-21:]):
        avg = sum(b[4] for b in data[-21:-1])/20
        row.update(volume_avg20_shares=avg, volume_ratio20=vol/avg)
    if valid >= 60:
        row['drawdown_60d_pct'] = (cl/max(closes[-60:]) - 1)*100
    if valid >= 61:
        daily = returns(closes[-61:])
        row['volatility_60d'] = statistics.stdev(map(math.log1p, daily))*math.sqrt(252)*100
    if valid >= 252 and all(b[1] for b in data[-252:]):
        row['high_gap_252d_pct'] = (cl/max(b[1] for b in data[-252:]) - 1)*100
    if valid >= 253:
        row['momentum_12_1'] = closes[-22]/closes[-253] - 1
        if ref_returns and len(set(ref_returns))>1:
            row['market_beta'] = statistics.linear_regression(ref_returns, returns(closes[-253:])).slope
    return {k: round(v, 8) for k,v in row.items() if v is not None}


def build(args):
    global AS_OF, SOURCE, ZIP_HASH, FRED_HASH
    if args.manifest:
        spec=json.loads(args.manifest.read_bytes())
        AS_OF=date.fromisoformat(spec['day']).isoformat()
        SOURCE, ZIP_HASH, FRED_HASH=spec['source'],spec['archiveSha256'],spec['benchmarkSha256']
    verify(args.archive, ZIP_HASH)
    verify(args.benchmark, FRED_HASH)
    universe = json.loads(args.market.read_bytes())['rows']
    with args.benchmark.open(encoding='utf-8-sig', newline='') as fh:
        index = {date.fromisoformat(r['observation_date']).isoformat(): float(r['SP500'])
                 for r in csv.DictReader(fh) if r['SP500'] not in ('', '.')}
    dates = sorted(index)[-253:]
    if len(dates) != 253 or dates[-1] != AS_OF:
        raise ValueError('Unexpected benchmark period')
    valid_dates = set(dates)
    ref = returns([index[d] for d in dates])
    args.out.mkdir(parents=True, exist_ok=True)
    metrics, rows = metadata(), {}
    counts = Counter()
    with zipfile.ZipFile(args.archive) as prices, gzip.open(
        args.out/'daily.csv.gz', 'wt', encoding='ascii', newline='', compresslevel=3
    ) as daily:
        writer = csv.writer(daily, lineterminator='\n')
        writer.writerow(('ticker', 'date', 'open', 'high', 'low', 'close', 'volume'))
        names = set(prices.namelist())
        for security in universe:
            ticker = security['ticker']
            symbol = ticker.replace('.', '-')
            filename = f'{symbol[0]}/{symbol}.csv'
            if filename not in names:
                counts['missing_symbol'] += 1
                continue
            bars = read_bars(prices.read(filename), valid_dates)
            if AS_OF not in bars:
                counts['missing_latest'] += 1
                continue
            if security['price'] and dates[-2] in bars:
                ratio = bars[dates[-2]][3]/security['price']
                if not 0.75 <= ratio <= 1.25:
                    counts['mismatch_with_screener'] += 1
                    continue
            rows[ticker] = indicators([bars.get(d) for d in dates], ref)
            for d in dates:
                if d in bars:
                    writer.writerow((ticker, d, *bars[d]))
            counts['daily_bars'] += len(bars)
    if len(rows) < 3000 or set().union(*rows.values()) != set(metrics):
        raise ValueError('Unexpected coverage')
    result = json.dumps(dict(metrics=metrics, rows=rows), ensure_ascii=False,
                        allow_nan=False, separators=(',', ':'))
    (args.out/'prices.json').write_text(result, encoding='utf-8')
    print(dates[0], dates[-1], len(rows), counts, Counter(k for r in rows.values() for k in r))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, required=True)
    parser.add_argument('--benchmark', type=Path, required=True)
    parser.add_argument('--market', type=Path, default=Path(__file__).resolve().parents[1]/'data'/'market.json')
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--manifest', type=Path, help='日足基準日・取得元・期待ハッシュのJSON')
    build(parser.parse_args())
