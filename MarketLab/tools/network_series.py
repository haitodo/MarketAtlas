"""Write exact-period US GAAP financial observations from cached SEC Frames and Company Facts."""
from pathlib import Path
import csv,sys,duckdb,json,gzip,datetime as dt
cache=Path(sys.argv[1])
db=duckdb.connect()
db.execute("set threads=4;set memory_limit='2GB'")
db.execute(f"attach '{(cache/'before.duckdb').as_posix()}' as old (read_only)")
db.execute("create temp table ids as select distinct cik::int cik from old.finance_security where cik is not null")
ids=set(n for n, in db.execute("select cik from ids").fetchall())
tags=['Revenues','RevenueFromContractWithCustomerExcludingAssessedTax','SalesRevenueNet','OperatingIncomeLoss','GrossProfit','NetIncomeLoss','PaymentsToAcquirePropertyPlantAndEquipment','NetCashProvidedByUsedInOperatingActivities']
tags+=['PaymentsToAcquireProductiveAssets']
out=cache/'xbrl.csv'
with out.open('w',newline='',encoding='ascii') as f:
    w=csv.writer(f)
    w.writerow(['cik','tag','begin_on','end_on','amount','accession','filed_on','origin'])
    for path in sorted((cache/'frames').glob('*.gz')):
        tag,frame=path.stem.split('.')[0].split('_')
        for r in json.load(gzip.open(path))['data']:
            if r['cik'] in ids and 'start' in r and r['end']<='2026-12-14':
                w.writerow([r['cik'],tags.index(tag),r['start'],r['end'],r['val'],r['accn'],None,frame])
    for path in sorted((cache/'issuers').glob('*.gz')):
        facts=json.load(gzip.open(path))
        for tag in tags:
            for r in facts['facts'].get('us-gaap',{}).get(tag,{}).get('units',{}).get('USD',[]):
                if 'start' not in r or not '2009-01-01'<=r['end']<=r['filed']<='2026-12-14' or r['form'].split('/')[0] not in ('10-K','10-Q','20-F','40-F'):continue
                w.writerow([facts['cik'],tags.index(tag),r['start'],r['end'],r['val'],r['accn'],r['filed'],'CompanyFacts'])
db.execute(f"""create temp table dates as
select accession,max(filed::date) filed from
(select accession,filed from read_csv_auto('{(cache/'reports_panel.csv').as_posix()}') union all
select adsh,filed_date::date from '{(cache.parent/'financial/figfilings.parquet').as_posix()}' union all
select accession,filed from old.finance_statements)
group by 1;
create temp table observations as
with z as (select cik,tag,begin_on,end_on,amount,accession,coalesce(filed_on,d.filed) filed,origin,
case when end_on-begin_on between 348 and 379 then 'Y' when end_on-begin_on between 73 and 104 then 'Q' end freq
from read_csv_auto('{out.as_posix()}',types={{'amount':'DOUBLE','filed_on':'DATE'}}) f left join dates d using(accession)
where isfinite(amount) and (filed is null or filed<='2026-12-14'))
select * from z where freq is not null and end_on>='2009-01-01' and (filed is null or filed>=end_on)
qualify row_number() over(partition by cik,begin_on,end_on,tag order by origin='CompanyFacts' desc,filed desc nulls last,accession desc,origin)=1;
copy (select *,list_extract({tags!r},tag+1) as concept from observations order by cik,end_on,tag) to '{(cache/'observations.parquet').as_posix()}' (format parquet,compression zstd);
create temp table series as
with joined as (select cik,freq,begin_on,end_on,first(amount order by tag) filter(tag<=2) as sales,
first(tag order by tag) filter(tag<=2) as sales_tag,
max(amount) filter(tag=3) op,max(amount) filter(tag=4) gross,max(amount) filter(tag=5) net,
first(amount order by tag) filter(tag in (6,8)) capex,max(amount) filter(tag=7) cfo,count(*) n,
max(filed) latest_known_filing,count(filed)=count(*) all_dated
from observations group by all)
select *,cfo-capex as fcf,if(sales>0,100*op/sales,null) op_margin
from joined qualify row_number() over(partition by cik,freq,end_on order by n desc,begin_on)=1;
copy (select * from series order by cik,end_on) to '{(cache/'series.parquet').as_posix()}' (format parquet,compression zstd);""")
print(db.execute("select freq,count(*),count(distinct cik),count(sales),count(op),sum(all_dated) from series group by all").fetchall())
print(db.execute("select end_on,sales,op,capex from series where cik=1045810 and end_on>='2025-01-01' order by end_on").fetchall())
