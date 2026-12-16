"""List material differences between the exported USD annual chart and cross-section."""
import argparse
import csv
from datetime import date
import json
from pathlib import Path


def differences(finance):
    histories = finance['network']['h']
    for ref in finance['rows']:
        sales = ref['values'].get('revenue_ttm_usd_m')
        if sales is None or not ref['end']:
            continue
        chart = histories.get(ref['ticker'], {})
        # The snapshot identifies a fiscal month. Do not substitute a later year,
        # an ambiguous period, or a local-currency panel for a missing USD match.
        month = int(ref['end'].replace('-', ''))
        matches = [r for r in chart.get('y', []) if r[0] // 100 == month]
        if len(matches) != 1 or matches[0][1] is None:
            continue
        end, chart_sales = matches[0][:2]
        delta = chart_sales - sales
        if abs(delta) <= max(.001, abs(sales) * .01):
            continue
        q4 = any(q[0] == end and len(q) > 6 and q[6] == 1 for q in chart.get('q', []))
        yield (ref['ticker'], ref['cik'], date.fromisoformat(str(end)), sales, chart_sales,
               round(delta, 6), round(100 * delta / sales, 3) if sales else None,
               'あり' if q4 else 'なし', ref['url'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--axes', type=Path, help='Also export the financial axis catalog as CSV.')
    args = parser.parse_args()
    outputs = [args.output] + ([args.axes] if args.axes else [])
    if (any(p.suffix.lower() != '.csv' for p in outputs)
            or len({p.resolve() for p in [args.snapshot, *outputs]}) != len(outputs) + 1):
        parser.error('Choose distinct CSV output paths, separate from the snapshot.')
    data = json.loads(args.snapshot.read_bytes())
    rows = sorted(differences(data['finance']))
    with args.output.open('w', encoding='utf-8-sig', newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(['銘柄', 'CIK', '企業画面の期末', '横断比較（百万USD）', '企業画面（百万USD）',
                         '企業画面－横断比較（百万USD）', '横断比較に対する差（%）', '差額計算の第4四半期', '提出資料'])
        writer.writerows(rows)
    print(f'{len(rows)} securities for review: {args.output}')
    if args.axes:
        dictionary = {entry['metric_id'] for entry in data['metrics']}
        with args.axes.open('w', encoding='utf-8-sig', newline='') as stream:
            writer = csv.writer(stream)
            writer.writerow(['指標ID', '軸名', '分類', '単位', '有効銘柄数', '調査辞書との対応', '方法', '出典'])
            for axis in data['finance']['axes']:
                writer.writerow([axis['key'], axis['label'], axis['group'], axis['unit'], axis['count'],
                                 '290項目' if axis['key'] in dictionary else '補足', axis['method'], axis['source']])


if __name__ == '__main__':
    main()
