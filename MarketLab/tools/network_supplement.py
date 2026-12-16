"""Build a separate calculated Q4 relation and USD-only IFRS supplement. Do not overwrite reported observations."""
import sys,duckdb,gzip,json,csv
from pathlib import Path
cache=Path(sys.argv[1]).resolve()
db=duckdb.connect(str(cache/'result.duckdb'))
run=db.execute
ids={int(t) for (t,) in run("select cik from network_entities").fetchall()}
fn=cache/'ifrs.csv'
with fn.open('w',encoding='utf8',newline='') as f:
    w=csv.writer(f)
    w.writerow(['cik','concept','begin_on','end_on','amount','accession','origin'])
    for path in sorted((cache/'issuers').glob('*.gz')):
        doc=json.load(gzip.open(path))
        for tag,concept in doc['facts'].get('ifrs-full',{}).items():
            if tag not in ['Revenue','GrossProfit','ProfitLossFromOperatingActivities','ProfitLoss','PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities','CashFlowsFromUsedInOperatingActivities']:continue
            for r in concept.get('units',{}).get('USD',[]):
                if 'start' in r and '2009-01-01'<=r['end']<=r['filed']<='2026-12-14' and r.get('form') in ('20-F','40-F','20-F/A','40-F/A'):
                    w.writerow([doc['cik'],tag,r['start'],r['end'],r['val'],r['accn'],'CompanyFacts '+r['filed']])
    for path in sorted((cache/'ifrs').glob('*.gz')):
        tag,frame=path.stem.split('.')[0].split('_')
        for r in json.load(gzip.open(path))['data']:
            if r['cik'] in ids and 'start' in r and r['end']<='2026-12-14':
                w.writerow([r['cik'],tag,r['start'],r['end'],r['val'],r['accn'],frame])
run(f"""set threads=4;set memory_limit='2400MB';
create or replace table network_ifrs as
select * from read_csv_auto('{fn.as_posix()}',types={{'amount':'DOUBLE'}})
where end_on-begin_on between 348 and 379 and isfinite(amount)
qualify row_number() over(partition by cik,begin_on,end_on,concept order by origin desc,accession desc)=1;
create or replace table network_ifrs_annual as
with a as (select cik,begin_on,end_on,
max(amount) filter(concept='Revenue') sales,max(amount) filter(concept='ProfitLossFromOperatingActivities') op,
max(amount) filter(concept='ProfitLoss') net,max(amount) filter(concept='PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities') capex,
max(amount) filter(concept='CashFlowsFromUsedInOperatingActivities') cfo,count(*) n
from network_ifrs group by all)
select cik,'Y' freq,begin_on,end_on,sales,op,net,capex,cfo,cfo-capex fcf,'IFRS' as origin from a
anti join network_series s on a.cik=s.cik and s.freq='Y' and abs(s.end_on-a.end_on)<=31
where a.sales is not null or a.op is not null or a.net is not null
qualify row_number() over(partition by a.cik,a.end_on order by n desc,a.begin_on)=1;
create or replace table network_q4 as
with a as (select * from network_series where freq='Y'), b as (select * from network_series where freq='Q'),
z as (select a.cik,'Q' as freq,q3.end_on+1 as begin_on,a.end_on,
if(a.sales_tag=q1.sales_tag and a.sales_tag=q2.sales_tag and a.sales_tag=q3.sales_tag,
a.sales-q1.sales-q2.sales-q3.sales,null) sales,
a.op-q1.op-q2.op-q3.op op,a.net-q1.net-q2.net-q3.net net,
null::double capex,null::double cfo,null::double fcf,'Q4差額' as origin
from a join b q1 on a.cik=q1.cik and a.begin_on=q1.begin_on
join b q2 on a.cik=q2.cik and q1.end_on+1=q2.begin_on
join b q3 on a.cik=q3.cik and q2.end_on+1=q3.begin_on
anti join b q4 on a.cik=q4.cik and abs(a.end_on-q4.end_on)<32
where a.end_on-q3.end_on between 74 and 105
qualify count(*) over(partition by a.cik,a.end_on)=1)
select * from z where sales>=0 and (op is not null or net is not null);
create or replace view network_trends as
select cik,freq,begin_on,end_on,sales,op,net,capex,cfo,fcf,'US-GAAP' as origin from network_series
union all by name from network_q4 union all by name from network_ifrs_annual;""")
print(run("select origin,freq,count(*),count(distinct cik) from network_trends group by all").fetchall())
print(run("select end_on,sales,op from network_q4 where cik=1045810 order by 1 desc limit 3").fetchall())
db.close()
