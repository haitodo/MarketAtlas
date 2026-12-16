"""Attach the 74 cited issuer reviews to the frozen 75-listing screen and price windows."""
import collections, csv, json, sys
from pathlib import Path
import duckdb
root=Path(__file__).resolve().parents[1]
data=root/'data'
db=duckdb.connect(str(Path(sys.argv[1]) if len(sys.argv)>1 else data/'market_lab.duckdb'))
q=db.execute
q('begin transaction')
reviews=json.loads((data/'annual-evidence.json').read_text('utf8'))
assert len(reviews)==len(set(r['cik'] for r in reviews))==74
q('''create or replace table review_evidence(
 cik varchar primary key, accession varchar unique, issuer varchar, kind varchar, impact varchar,
 ai varchar, other varchar, tags varchar[], sources json, quotes json,statement_usd bigint[])''')
for r in reviews:
    assert r['quotes'] and r['sources'] and r['other'] and r['ai']
    assert all(s['url'].startswith('https://') and len(s['sha256'])==64 for s in r['sources'])
    assert all(len(x['text'])<300 and x['text'] and r['sources'][x['ref']] for x in r['quotes'])
    q('insert into review_evidence values (?,?,?,?,?,?,?,?,?,?,?)',
        [r[k] for k in ('cik','accession','issuer','kind','impact','ai','other','tags')]+
        [json.dumps(r[k],ensure_ascii=False) for k in ('sources','quotes')]+[r.get('statement_usd')])
# Retain screen membership and metrics. Check a separate pair of filing statement rows
# without substituting zero for an unreported value or mixing currencies.
q("""create or replace view review_comparison as
with base as (
select v.*, p.start_date, p.staff_start,p.staff_end,p.staff_pct,p.sales_pct,p.op_pct,p.sales_per_head_pct,p.op_per_head_pct,
p.currency as screen_currency,p.sales_start,p.sales_end,p.op_start,p.op_end,
if(e.statement_usd is null,a.currency,'USD') as prev_ccy, if(e.statement_usd is null,b.currency,'USD') as ccy,
coalesce(e.statement_usd[1],a.sales) as rev0,coalesce(e.statement_usd[2],b.sales) as rev1,
coalesce(e.statement_usd[3],a.op) as op0,coalesce(e.statement_usd[4],b.op) as op1,
e.issuer,e.kind,e.impact,e.ai,e.other,e.tags,e.sources,e.quotes
from review_pricing v join review_evidence e using(cik,accession)
join company_productivity p on p.ticker=v.ticker and p.years=1 and p.end_date=v.fiscal_end
left join company_filing_periods a on p.ticker=a.ticker and a.period_end=p.start_date and a.period_type='FY'
left join company_filing_periods b on p.ticker=b.ticker and b.period_end=p.end_date and b.period_type='FY'
), pairs as (select *,
if(rev0>0 and prev_ccy=ccy,100*(rev1/rev0-1),null) as check_sales,
if(op0>0 and prev_ccy=ccy,100*(op1/op0-1),null) as check_op from base)
select *,case
when ticker='CYAB' then '企業範囲に注意'
when prev_ccy=ccy and op0<=0 and op1>0 then '黒字転換'
when check_sales is null or check_op is null then '照合不足'
when check_sales<=10 or check_op<=10 then '開示通貨で対象外'
when screen_currency<>ccy then '開示通貨でも該当'
when rev0=sales_start and rev1=sales_end and op0=op_start and op1=op_end then '年次数値一致'
else '数値差あり' end as audit
from pairs""")
assert q('select count(*)=75 and count(distinct ticker)=75 and count(distinct cik)=74 from review_comparison').fetchone()[0]
assert not q("""(select ticker from company_productivity where years=1 and staff_pct<0 and sales_pct>10 and op_pct>10)
except select ticker from review_comparison""").fetchall()
q("""create or replace table review_payload as
with px as (select ticker,list(json_array(offset_day,date,round(stock,4),round(sector_median,4),n) order by offset_day) as path
from review_prices group by ticker)
select c.ticker, to_json(c) as detail from (select r.*,coalesce(px.path,[]) as path
from review_comparison r left join px using(ticker)) c order by c.ticker""")
items=[json.loads(r[0]) for r in q("select detail from review_payload order by ticker").fetchall()]
for r in items:
    assert isinstance(r['quotes'][0],dict) and all(len(v)==5 for v in r['path'])
    assert r['fiscal_end']<=r['filed']
for k in ['audit','kind','impact']:
    print(k,dict(collections.Counter(r[k] for r in items)))
q('commit')
q('checkpoint')
db.close()
fields=dict(ticker='銘柄',cik='SEC CIK',fiscal_end='期末',form='様式',filed='年次報告書提出日',
 staff_start='前期人数',staff_end='当期人数',staff_pct='従業員増減%',screen_currency='抽出通貨',
 sales_pct='元の増収率%',op_pct='元の営業増益率%',sales_per_head_pct='元の1人当たり増収率%',op_per_head_pct='元の1人当たり営業増益率%',
 audit='年次数値の再照合',ccy='開示通貨',check_sales='開示増収率%',check_op='開示営業増益率%',
 kind='AIの主な記載',impact='自社AI効果の報告',ai='AI根拠',tags='別要因・注意点',other='比較時の留意事項',
 psr='PSR 倍',peer_psr='推定PSR 倍',peer_gap='PSR乖離%',peer_group='比較群',peers='比較数',before_date='基準日',after_date='20営業日後',
 return_20d='株価騰落%',sector_20d='セクター中央値%',sector_n='セクター比較数',excess_20d='セクター差pt',last_60d='直近60日騰落%',
 accession='提出番号',filing_url='SEC提出原文',sources='参照資料URL')
with (root/'ai-review-75.csv').open('w',newline='',encoding='utf-8-sig') as f:
    writer=csv.writer(f);writer.writerow(fields.values())
    for r in items:
        r['sources']=' | '.join(s['url'] for s in r['sources'])
        r['tags']=' / '.join(r['tags'])
        writer.writerow([round(r[k],5) if isinstance(r[k],float) else r[k] for k in fields])
