"""Rebuild the research DB in a separate staging file. No writes to the source DB."""
import csv, json, gzip, hashlib, shutil, os, duckdb, sys, argparse, tempfile, datetime
from pathlib import Path
from collections import Counter
from compute_finance import ROOT, ASOF, INFO, prep, load
from fundamentals import TAGS
def sha(path):
    with path.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def missing(m):
    k=m['metric_id']
    if k in ('open_raw','high_raw','low_raw','close_raw','close_split_adjusted','total_return_index','return_12m','return_12m_jpy','risk_adjusted_return_12m'):
        return '公開日足の配当・株式分割等の調整方法が未確定。調整仕様に依存する列は欠損。'
    if k=='falsification_condition':return '旧調査100社の仮説だけを別途保存。全市場の事前登録なし。'
    if k in ('pe_forward','pe_percentile_self','earnings_surprise','revenue_surprise','expectation_gap') or k.startswith(('consensus_','revision_','analyst_')):return '発表前時点の予想、長期比較履歴または独立評価が未取得。'
    if k.startswith(('forecast_','implied_','refinancing_')):return '独立に定めた予測期間、シナリオ前提、モデルの検証が必要。'
    if k.startswith('segment_'):return '今回の連結XBRLファイルにはセグメント別の軸がないため。'
    if k in INFO:return '対応する同一期間のタグと単位を満たす開示が今回の取得範囲で0件。'
    return {
        'AI・業務・実装':'企業別の導入範囲・実測効果や業務別原価、実験条件が未確認。背景統計からの推定は行わない。',
        '株式需給・所有':'株式クラス別の分母、運用方針や持分関係、分割調整の検証が不足。',
        '財務・負債・信用':'契約・注記、債券別または業態別開示の構造化と照合が必要。',
        '創業者・人材・企業文化':'会社・個人・職種ごとの裏付けと測定時点が未確認。',
        '参入障壁・競争・資産':'製品市場や権利者・資産の定義と企業への対応付けが未確定。',
        '企業間ネットワーク':'関係先・向き・金額を同じ期間で確定できる取引データが不足。',
        '外部環境・検証':'対応する公的分類、基準期間または検証可能な系列の対応付けが未完了。',
        '財務・費用':'独立開示または内訳の識別が未完了。売上や人件費に一定率を掛けた補完はしない。',
        '市場期待・株価・リスク':'時点の特定できる対象銘柄別の履歴・契約条件が未取得。'
    }.get(m['layer'],'同一基準で値を確定するためのデータが不足。')
def materialize(work,base,target):
    if target.resolve()==base.resolve() or target.exists():raise ValueError('Use a new staging database path.')
    financial=work/'financial'
    for name in ('prices/prices.json','prices/daily.csv.gz','extras/extra.json','financial/ownership.json','financial/normalized.json'):
        if not (work/name).is_file():raise FileNotFoundError(name)
    rows,fs,series,managers=prep(work)
    universe = load(ROOT/'data/market.json')
    expected = len(universe['rows'])
    if not expected or len(rows)!=expected or len({r['ticker'] for r in rows})!=expected or {r['ticker'] for r in rows}!={r['ticker'] for r in universe['rows']}:
        raise ValueError('財務と市場の銘柄が一致しません。')
    n=Counter(k for r in rows for k in r['values'])
    assert set(n)<=INFO.keys()
    series_n=Counter(z[0] for z in series)
    managers_n=len(set(z[0] for z in managers))
    shutil.copyfile(base,target)
    con=duckdb.connect(str(target))
    con.execute('set threads=4')
    con.execute("set memory_limit='1800MB'")
    con.execute('begin')
    def query(sql):
        a=con.execute(sql)
        return [dict(zip([d[0] for d in a.description],row)) for row in a.fetchall()]
    registry={m['metric_id']:m for m in query('select * from metric_coverage order by metric_id')}
    assert len(registry)==290
    fields=[]
    for k in list(registry)+sorted(set(n)-registry.keys()):
        item=registry.get(k,{})
        s=INFO.get(k,{})
        level='security'
        count=n[k]
        if k in series_n:level='series';count=series_n[k]
        if k=='manager_reported_shares':level='manager';count=managers_n
        if k=='listing_status':
            level='category';count=len(rows)
            s=dict(label='上場名簿掲載',source='Nasdaq Trader nasdaqtraded.txt',method='対象版の上場名簿への掲載。売買停止や廃止の履歴は判定しない。',group='名簿',status='category')
        if not count:level='unavailable'
        unit=item.get('unit') or s.get('unit')
        assert unit,(k,s)
        fields.append([k,s.get('label') or item.get('definition_ja'),unit,s.get('group') or item.get('layer'),k in registry,
            level,'pending' if not count else s['status'],count,s.get('method') if count else missing(item),s.get('source','') if count else ''])
    def table(name,schema,items):
        p=financial/(name+'.csv')
        with p.open('w',encoding='utf-8',newline='') as f:
            w=csv.writer(f,lineterminator='\n')
            w.writerows(items)
        con.execute('create table '+name+' ('+schema+')')
        con.execute("copy "+name+" from '"+p.resolve().as_posix().replace("'","''")+"' (format csv,header false)")
    table('finance_catalog','metric_id varchar primary key,label varchar, unit varchar, group_ja varchar, in_design boolean, grain varchar, status varchar, n integer, method varchar, source varchar',fields)
    table('finance_security','ticker varchar primary key, cik varchar, issuer varchar, fiscal_month varchar, filed date, form varchar, url varchar, note varchar, listing_status varchar',
          ([*[r.get(k) for k in ['ticker','cik','issuer','end','filed','form','url','note']],'名簿掲載'] for r in rows))
    table('finance_values','ticker varchar, metric_id varchar, value double',
          ([r['ticker'],k,v] for r in rows for k,v in r['values'].items()))
    table('finance_context','metric_id varchar, observed date, value double, series varchar',series)
    table('finance_managers','ticker varchar,cusip varchar,manager_cik varchar,period_end date,manager_reported_shares double',managers)
    table('finance_statements','cik varchar,period_type varchar,form varchar,accession varchar,filed date,fiscal_end varchar,comparison_end varchar,currency varchar,source varchar',
        ([f'{cik:010}',ty,a['form'],a['adsh'],a['filed'],a['end'],a['prev'],a['currency'],a['source']] for (cik,ty),a in fs.items()))
    def long_facts():
        for a in fs.values():
            for part in ('current','prior'):
                for key,(v,tag,unit) in a[part].items():
                    if key=='eps':unit=unit+'/share'
                    yield [a['adsh'],part,a['end' if part=='current' else 'prev'],key,tag,unit,v]
    table('finance_xbrl','accession varchar, comparison varchar, period_end varchar, field varchar, tag varchar, unit varchar, value double',long_facts())
    pricefile=str((work/'prices/daily.csv.gz').resolve())
    con.execute('''create table finance_daily as select * from read_csv(?,header=true,columns={'ticker':'VARCHAR','date':'DATE','open':'DOUBLE','high':'DOUBLE','low':'DOUBLE','close':'DOUBLE','volume':'BIGINT'}) order by ticker,date''',[pricefile])
    con.execute('create table finance_market as select unnest(rows,recursive:=true) from read_json_auto(?)',[str(ROOT/'data/market.json')])
    con.execute('''create view finance_coverage as
        select c.*,d.definition_ja,d.layer,d.source_ids,d.calculation_or_rule,d.status as old_status,d.snapshot_non_null as old_n
        from finance_catalog c join metric_coverage d using(metric_id) where c.in_design''')
    keys=list(sorted(n))
    import re
    assert all(re.fullmatch('[a-z0-9_]+',k) for k in keys)
    cols=','.join("'"+k+"'" for k in keys)
    con.execute("create view finance_wide as select s.*,q.* exclude(ticker) from finance_security s left join (pivot finance_values on metric_id in ("+cols+") using max(value) group by ticker) q using(ticker)")
    con.execute('''create view finance_filing_values as select f.*,x.* exclude(accession) from finance_xbrl x join finance_statements f using(accession)''')
    con.execute('''create view finance_companies as select distinct cik,issuer from finance_security where cik is not null''')
    con.execute("create table finance_build as select ?::date as snapshot_date,? as market_sha256,? as original_db_sha256",[ASOF,sha(ROOT/'data/market.json'),sha(base)])
    manifest=[]
    for path in [ROOT/'data/market.json',*[financial/n for n in ['companies.csv','annual.parquet','facts.parquet','figfilings.parquet','13f.parquet','insider.parquet','holdings.csv','emp.csv','normalized.json','ownership.json']],work/'extras/extra.json',work/'prices/prices.json',work/'prices/daily.csv.gz']:
        manifest.append([path.name,sha(path),path.stat().st_size])
    for path in sorted((financial/'issuer').glob('*.json.gz')):
        data=json.loads(gzip.decompress(path.read_bytes()))
        manifest.append([f"CIK{int(data['cik']):010}.json",data['sha256'],None])
    table('finance_inputs','file_name varchar,sha256 varchar,bytes bigint',manifest)
    checks=[
        'select count(*)=290 from finance_coverage',
        f'select count(*)={expected} from finance_wide',
        'select count(*)=count(distinct(ticker,metric_id)) and bool_and(isfinite(value)) from finance_values',
        f"select bool_and(filed<=date '{ASOF}') from finance_statements",
        f"select count(*)=count(distinct(ticker,date)) and max(date)<=date '{ASOF}' from finance_daily",
        'select count(*)=0 from finance_values v anti join finance_security s using(ticker)',
        'select count(*)=0 from finance_values v join finance_catalog c using(metric_id) where c.grain<>\'security\'',
        "select count(*)=0 from (select metric_id,count(*) n from finance_values group by 1) v join finance_catalog c using(metric_id) where c.n<>v.n",
        'select count(*)=100 from market_explorer_seed',
        f"select count(*)>{int(expected*.53)} from finance_wide where revenue_yoy_pct is not null and operating_margin_pct is not null"
    ]
    for sql in checks:assert con.execute(sql).fetchone()[0],sql
    print(query('select grain,status,count(*) n,sum(n) obs from finance_coverage group by 1,2 order by 1'))
    print(query("select form,count(*) securities,count(distinct cik) issuers from finance_security group by 1"))
    print(query('select count(*) records, count(distinct ticker) tickers from finance_values'))
    print(query('select count(*) from finance_xbrl'))
    print(query('select count(*) from finance_daily'))
    print('axes',len(keys))
    con.execute("commit")
    con.execute("checkpoint")
    con.execute("copy (select * from finance_coverage order by grain,status,n desc,metric_id) to '"+(financial/'coverage.csv').resolve().as_posix().replace("'","''")+"' (header,format csv)")
    con.close()
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--work',required=True,type=Path)
    parser.add_argument('--base',required=True,type=Path)
    parser.add_argument('--target',required=True,type=Path)
    args=parser.parse_args()
    materialize(args.work,args.base,args.target)
