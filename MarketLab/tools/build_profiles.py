"""Build a separate candidate DB from the pre-profile snapshot and dated public headcount rows."""
from pathlib import Path
import csv,json,sys,re,duckdb,shutil,unicodedata
import productivity
root=Path(__file__).resolve().parents[1]
cache=Path(sys.argv[1])
target=cache/'company.duckdb'
shutil.copyfile(cache/'base.duckdb',target)
db=duckdb.connect(str(target))
sql=db.execute
def norm(text):
    name=unicodedata.normalize('NFKD',text or '').encode('ascii','ignore').decode().lower().replace('&','and')
    return re.sub('[^a-z0-9]','',re.sub(r'^the\s+','',name))
def check(t,a,b,company):
    prefix=norm(company)
    if min(len(prefix),len(norm(b)))>=3 and (prefix.startswith(norm(b)) or norm(b).startswith(prefix)):return True
    if len(prefix)>=3 and norm(a).startswith(prefix):return True
    return False
names={t:(a,b,num) for t,a,b,num in sql("select m.ticker,m.name,s.issuer,s.employees from finance_market m join finance_wide s using(ticker)").fetchall()}
review={}
exceptions=root/'data/employee-aliases.json'
if exceptions.exists():review=json.loads(exceptions.read_text('utf8'))
records=[]
ambiguous=[]
for fn in sorted((cache/'headcount').glob('*.json')):
    obj=json.loads(fn.read_text('utf8'))
    t=obj['ticker']
    a,b,num=names[t]
    if not check(t,a,b,obj['company']) and review.get(t)!=obj['company']:
        ambiguous.append([t,obj['company'],b or a])
        continue
    for dt,v in obj['rows']:
        assert 0<v<5e6 and dt<='2026-12-14'
        records.append([t,dt,v,obj['company'],obj['url'],obj['sha256']])
(cache/'unmatched.json').write_text(json.dumps(ambiguous,ensure_ascii=False),'utf8')
print('unmatched',len(ambiguous))
with (cache/'staff.csv').open('w',newline='',encoding='utf8') as f:
    w=csv.writer(f);w.writerow('ticker observed employees source_name url source_sha256'.split());w.writerows(records)
industry=json.loads((root/'data/industry-ja.json').read_text('utf8'))
manual={r['ticker']:r['description'] for r in csv.DictReader((root/'data/business-ja.tsv').open(encoding='utf8'),delimiter='\t')}
with (cache/'summaries.csv').open('w',newline='',encoding='utf8') as f:
    w=csv.writer(f);w.writerow(['ticker','industry_ja','business_ja'])
    for ticker,ind in sql("select ticker,industry from finance_market order by 1").fetchall():
        w.writerow([ticker,industry.get(ind),manual.get(ticker)])
sql("create table company_summary as select * from read_csv_auto(?,header=true,types={'ticker':'VARCHAR'})",[str(cache/'summaries.csv')])
sql("create table company_employees as select * from read_csv_auto(?,header=true,types={'ticker':'VARCHAR','observed':'DATE','employees':'BIGINT'})",[str(cache/'staff.csv')])
sql("""alter table company_employees add column source_ticker varchar;
update company_employees set source_ticker=ticker;
-- Share an issuer's disclosed workforce across its classes only if there
-- is one unambiguous source class and the second class has no observations.
insert into company_employees
with sources as (
    select cik,min(ticker) as source_ticker from finance_security
    where cik is not null and ticker in (select ticker from company_employees)
    group by cik having count(*)=1
)
select f.ticker,e.observed,e.employees,e.source_name,e.url,e.source_sha256,e.ticker
from finance_security f join sources s using(cik)
join company_employees e on s.source_ticker=e.ticker where f.ticker<>e.ticker;
""")
sql("""create table company_employees_original as select * from finance_values
where metric_id in ('employees','revenue_per_employee_usd_derived','operating_income_per_employee_usd_derived');
create view company_employee_latest as select * from company_employees
qualify row_number() over(partition by ticker order by observed desc)=1;
create temp table new_staff as
select f.ticker,p.employees,f.revenue/p.employees rev,f.operating_income/p.employees op
from finance_wide f join company_employee_latest p using(ticker);
delete from finance_values where ticker in (select ticker from new_staff)
and metric_id in ('employees','revenue_per_employee_usd_derived','operating_income_per_employee_usd_derived');
insert into finance_values
select ticker,'employees',employees from new_staff
union all select ticker,'revenue_per_employee_usd_derived',rev from new_staff where isfinite(rev)
union all select ticker,'operating_income_per_employee_usd_derived',op from new_staff where isfinite(op);
update finance_catalog set n=(select count(*) from finance_values v where v.metric_id=finance_catalog.metric_id),
source=source||' / Stock Analysis（各社の公開従業員数表）',
method=case when metric_id='employees' then '日付付きのStock Analysisの各社公開表で照合できた場合はその直近値を使用。ほかはCompaniesMarketCapの測定日不明の収録値。公表範囲、雇用形態は会社により異なる。'
else method||' 分母はStock Analysisの直近収録値を優先し、ほかはCompaniesMarketCap。企業詳細の推移は期末日一致分のみ。' end
where metric_id in ('employees','revenue_per_employee_usd_derived','operating_income_per_employee_usd_derived');
create view company_filing_periods as
with a as (select s.ticker,d.currency,d.period_type,d.accession,d.filed,
cast(x.period_end as date) as period_end,
max(x.value) filter(x.field='sales') sales,
max(x.value) filter(x.field='op') op,
max(x.value) filter(x.field='net') net,
max(x.value) filter(x.field='capex') capex,
max(x.value) filter(x.field='cfo') cfo
from finance_statements d join finance_security s using(cik)
join finance_xbrl x using(accession)
where s.ticker<>'UPC' and d.currency=x.unit and x.field in ('sales','op','net','capex','cfo')
and x.period_end is not null and d.period_type in ('FY','Q')
group by all)
select *,cfo-capex as fcf from a where (sales is not null or op is not null or net is not null)
qualify count(*) over(partition by ticker,period_type,period_end)=1;
""")
productivity.build(db)
sql("""
create view company_staff_coverage as
with histories as (
    select ticker,min(observed) as oldest,max(observed) as latest,count(*) as dated_points,
           count(distinct year(observed)) as calendar_years
    from company_employees group by ticker
)
select f.ticker,f.cik,m.name,f.employees as employees_latest,e.source_ticker,e.url as source_url,
       h.oldest,h.latest,coalesce(h.dated_points,0) as dated_points,coalesce(h.calendar_years,0) as calendar_years,
       case when h.dated_points>=2 then 'history' when h.dated_points=1 then 'one_date'
            when f.employees is not null then 'undated' else 'missing' end as coverage,
       p.start_date,p.end_date,p.currency,p.staff_start,p.staff_end,p.staff_pct,p.sales_pct,p.op_pct,
       p.sales_per_head_pct,p.op_per_head_pct,p.tag_changed,
       p.sales_pct is not null or p.op_pct is not null as comparable_1y,
       coalesce(p.staff_pct<=1 and (p.sales_pct>0 or p.op_pct>0),false) as default_hit,
       f.staff_growth_3y as staff_pct_3y,f.staff_growth_5y as staff_pct_5y
from finance_wide f join finance_market m using(ticker) left join histories h using(ticker)
left join company_employee_latest e using(ticker)
left join company_productivity p on p.ticker=f.ticker and p.years=1;
""")
for query in [
 "select count(*)=count(distinct(ticker,observed)) from company_employees",
 "select count(*)=count(distinct(ticker,metric_id)) and bool_and(isfinite(value)) from finance_values",
 "select count(*)=0 from (select metric_id,count(*) n from finance_values group by 1) v join finance_catalog c using(metric_id) where c.n<>v.n",
 "select count(*)=0 from finance_wide f join company_employee_latest e using(ticker) where e.employees<>f.employees",
 "select count(*)=count(distinct(ticker,years)) from company_productivity",
 "select count(*)=5571 and count(distinct ticker)=5571 from company_staff_coverage",
 "select count(*)=5571 from finance_wide"]:
    assert sql(query).fetchone()[0],query
for query in [
 "select count(*),count(distinct ticker),min(observed),max(observed) from company_employees",
 "select count(*) from (select ticker from company_employees group by ticker having count(*)>=2)",
 "select count(business_ja),count(industry_ja) from company_summary",
 "select count(*),count(distinct ticker) from company_filing_periods where currency<>'USD'",
 "select metric_id,n from finance_catalog where metric_id like '%employee%'",
 "select count(distinct ticker),count(*) from finance_values",
 "select ticker,employees from finance_wide where ticker in ('MSFT','NVDA','FN','AMD','TSM','AAPL')"]:
    print(sql(query).fetchall())
sql('checkpoint')
db.close()
