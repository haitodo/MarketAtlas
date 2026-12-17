"""Export one coverage row per security. Each distinct period end counts once per frequency."""
import argparse
from collections import Counter
import csv
from datetime import date
import json
from pathlib import Path

PERIODS = {'y':'通期', 'q':'四半期', 's':'半期'}
METRICS = ('売上高','営業利益','FCF','設備投資等','純利益')


def observations(history, profile, freq):
    for row in history.get(freq, ()):
        yield 'USD', row
    panel = profile.get(freq)
    if panel:
        for row in panel['periods']:
            yield panel['currency'], row


def summarize(history, profile, freq):
    series = list(observations(history, profile, freq))
    dates = {r[0] for _,r in series}
    last = max(dates,default=None)
    counts = [len({r[0] for _,r in series if r[i] is not None}) for i in range(1,6)]
    complete = len({r[0] for _,r in series if all(v is not None for v in r[1:6])})
    currencies = '/'.join(sorted({unit for unit,r in series if r[0]==last}))
    return [len(dates),date.fromisoformat(str(last)) if last else None,currencies,*counts,complete]


def coverage(data):
    finance = data['finance']
    for stock, ref in zip(data['market']['rows'],finance['rows'],strict=True):
        ticker = ref['ticker']
        assert ticker == stock['ticker']
        profile = finance['profiles'][ticker]
        history = finance['network']['h'].get(ticker,{})
        periods = {f:summarize(history,profile,f) for f in PERIODS}
        unit,latest = max(((unit,r) for unit,r in observations(history,profile,'y') if r[1] is not None),
                          key=lambda item:(item[1][0],item[0]=='USD'),default=(None,None))
        state = '・'.join(label for f,label in PERIODS.items() if periods[f][0])
        if not state:
            state = ('変則期のみ' if profile.get('initial') else 'ファンドの純資産のみ'
                     if profile.get('fundAssets') else '定期決算の数値未収録')
        if latest:
            sales = ('過去のみ・直近通期売上未収録' if date.fromisoformat(str(latest[0]))<periods['y'][1]
                     else '売上なしと年報に明記' if profile.get('zeroSales',[None])[0]==latest[0] and latest[1]==0
                     else '収録値ゼロ' if latest[1]==0 else '収録あり')
        elif periods['y'][0]:
            sales = '通期あり・売上未収録'
        else:
            sales = '通期未収録'
        cik = ref['cik'] or profile.get('statementCik')
        form, filed, url = ref['form'], ref['filed'], ref['url']
        if profile.get('submission') and (not url or not state.startswith('通期')):
            form, filed, accession = profile['submission']
            url = (f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/"
                   f"{accession.replace('-', '')}/{accession}-index.htm")
        sources = set()
        for points in profile.get('statementSources',{}).values():
            for groups in points.values():
                for _,origin,*_ in groups:
                    sources.add({'overview':'Stock Analysis','yahoo':'Yahoo Finance',
                                 'operating':'Yahoo Finance（営業収益）','fdic':'FDIC'}.get(origin,'SEC'))
        staff = profile['staff']
        note = ''
        if profile.get('statementCik'):
            note = '旧銘柄の実績を含む。再編後の株価との倍率計算を保留'
        elif profile.get('initial'):
            start,end,net = profile['initial']
            note = f'{start}～{end}の純利益 {net} USD。変則期のため別掲'
        elif profile.get('fundAssets'):
            day,nav,_ = profile['fundAssets'][-1]
            note = f'{day}の1株当たり純資産 {nav} USD。損益とは別掲'
        elif profile.get('report'):
            note = profile['report']['note']
        yield [ticker,stock['name'],stock['kind'],cik,state,sales,
               date.fromisoformat(str(latest[0])) if latest else None,unit,latest[1] if latest else None,
               *(value for group in periods.values() for value in group),
               ref['values'].get('employees'),date.fromisoformat(str(staff[-1][0])) if staff else None,
               len(staff),'/'.join(sorted(sources)),form,filed,url,note]


def employee_coverage(data):
    """Use the same post-supplement pairs and thresholds as the employee comparison."""
    finance = data['finance']
    for stock, ref in zip(data['market']['rows'],finance['rows'],strict=True):
        ticker, values = ref['ticker'], ref['values']
        assert ticker == stock['ticker']
        profile = finance['profiles'][ticker]
        staff = profile['staff']
        latest = values.get('employees')
        source = profile.get('staffClass',ticker) if staff else None
        url = profile.get('staffURL')
        if latest is not None and not staff:
            url = 'https://companiesmarketcap.com/largest-companies-by-number-of-employees/'
        status = ('複数時点' if len(staff)>1 else '測定日1日分' if staff else
                  '測定日不明' if latest is not None else '未収録')
        pair = profile.get('pairs',{}).get('1')
        changes = [values.get(k+'_1y') for k in
                   ('staff_growth','matched_sales','matched_op','sales_per_head','op_per_head')]
        growth, sales, op = changes[:3]
        comparable = sales is not None or op is not None
        hit = growth is not None and growth<=1 and any(v is not None and v>0 for v in (sales,op))
        yield ['○' if hit else '',ticker,stock['name'],status,len(staff),
               date.fromisoformat(str(staff[0][0])) if staff else None,
               date.fromisoformat(str(staff[-1][0])) if staff else None,latest,
               date.fromisoformat(str(pair[0])) if pair else None,
               date.fromisoformat(str(pair[1])) if pair else None,
               pair[3] if pair else None,pair[4] if pair else None,*changes,
               '○' if comparable else '', '○' if pair and pair[9] else '',
               values.get('staff_growth_3y'),values.get('staff_growth_5y'),source,url]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot',type=Path)
    parser.add_argument('output',type=Path)
    parser.add_argument('--employees',type=Path)
    args = parser.parse_args()
    if args.output.suffix.lower()!='.csv' or args.snapshot.resolve()==args.output.resolve():
        parser.error('Provide a separate coverage CSV path.')
    if args.employees and (args.employees.suffix.lower()!='.csv' or
                           args.employees.resolve() in {args.snapshot.resolve(),args.output.resolve()}):
        parser.error('Provide a separate employee CSV path.')
    data = json.loads(args.snapshot.read_bytes())
    rows = list(coverage(data))
    columns = ['銘柄','銘柄名','区分','CIK','決算履歴','通期売上の状況','最終売上期末（通期）','通貨','通期売上高（百万）']
    for freq in PERIODS.values():
        columns.extend(freq+'・'+name for name in ('期数','最新期末','最新期の通貨',*(m+'の期数' for m in METRICS),'5項目が揃う期数'))
    columns.extend(['従業員数（人）','測定日','測定日数','追加した数値の出典','参考資料','提出日','資料URL','注記'])
    with args.output.open('w',encoding='utf-8-sig',newline='') as stream:
        writer = csv.writer(stream)
        writer.writerow(columns)
        writer.writerows(rows)
    print(len(rows),Counter(row[4] for row in rows),Counter(row[5] for row in rows))
    if args.employees:
        staff = sorted(employee_coverage(data),key=lambda row:(not row[0],row[1]))
        with args.employees.open('w',encoding='utf-8-sig',newline='') as stream:
            writer = csv.writer(stream)
            writer.writerow(['初期条件に該当','銘柄','銘柄名','従業員数の収録状況','測定日数',
                             '初回測定日','最終測定日','直近人数','基準期末','直近期末','基準人数','比較人数',
                             '人員増減率%','増収率%','営業増益率%','1人当たり増収率%','1人当たり営業増益率%',
                             '1年比較可','異なる米国会計売上タグ','人員増減率3年%','人員増減率5年%',
                             '従業員数の出典銘柄','従業員数の出典'])
            writer.writerows(staff)
        print(len(staff),Counter(row[3] for row in staff),sum(bool(row[0]) for row in staff))


if __name__=='__main__':
    main()
