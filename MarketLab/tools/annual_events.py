"""Prepare matched annual-report windows from the existing daily quotes. No network required."""
from pathlib import Path
import duckdb,sys,shutil
w=Path(sys.argv[1])
shutil.copyfile(w/'base.duckdb',w/'stage.duckdb')
db=duckdb.connect(str(w/'stage.duckdb'))
q=db.execute
q("set threads=4;set memory_limit='1600MB'")
q("""create table review_filings as select * from read_csv_auto(?,header=true,types={'ticker':'VARCHAR','cik':'VARCHAR','filed':'DATE','fiscal_end':'DATE'})""",[str(w/'filings.csv')])
assert q("""select count(*)=75 and count(distinct f.cik)=74 and count(distinct p.ticker)=75 from company_productivity p
 join review_filings f on p.ticker=f.ticker and p.end_date=f.fiscal_end
 join finance_security s on s.ticker=f.ticker and s.cik=f.cik where p.years=1 and p.staff_pct<0 and p.op_pct>10 and p.sales_pct>10
 and f.filed>=p.end_date and f.filed<='2026-12-14'""").fetchone()[0]
q("""
create temp table sessions as select date,row_number() over(order by date) idx from network_daily where ticker='MSFT';
create temp table windows as
select f.ticker as symbol,f.cik as issuer,m.sector, f.filed,s.idx as base_idx,s.date as base_date
from review_filings f join finance_market m using(ticker)
asof join sessions s on f.filed>s.date where f.filed-s.date<=6;
create temp table series as
with px as (
  select d.ticker,g.cik,m.sector,s.idx,d.date,d.close,d.volume,lag(d.close) over(partition by d.ticker order by s.idx) prior_price
  from network_daily d join sessions s using(date)
  join finance_security g using(ticker) join finance_market m using(ticker)
  where d.date>=(select min(base_date)-50 from windows) and d.date<='2026-12-11'
)
select *,sum(if(volume>0 and close>0 and close/prior_price>0.5 and close/prior_price<2,0,1)) over(partition by ticker order by idx) as breaks,
idx-row_number() over(partition by ticker order by idx) as missing from px;
create temp table members as
select w.symbol,s.ticker,s.cik,w.base_idx,s.close as anchor,s.breaks,s.missing,s.ticker=w.symbol as own
from windows w join series s on s.idx=w.base_idx
where s.volume>0 and s.close>0 and (s.ticker=w.symbol or
      (w.sector=s.sector and w.issuer<>s.cik and w.sector is not null))
qualify row_number() over(partition by w.symbol,s.cik order by s.ticker)=1;
create table review_prices as
with bars as (
select m.symbol as ticker,(x.idx-m.base_idx)::integer as offset_day,x.date,m.own,
  100*(x.close/m.anchor-1) as pct
from members m join series x on m.ticker=x.ticker and x.idx between m.base_idx-20 and m.base_idx+20
where m.breaks=x.breaks and m.missing=x.missing and x.volume>0 and x.close>0
)
select ticker,offset_day,date,max(pct) filter(own) as stock,
  if(countif(not own)>=10,median(pct) filter(not own),null) as sector_median,
  countif(not own) as n
from bars group by 1,2,3 having countif(own)=1 order by 1,2;
create view review_pricing as
select f.ticker,f.cik,f.fiscal_end,f.filed,f.form,f.accession,f.filing_url,
m.sector,v.psr,v.baseline as peer_psr,v.gap_pct as peer_gap,v.peer_group,v.level,v.n as peers,
p0.date as before_date,p.date as after_date,p.stock as return_20d,p.sector_median as sector_20d,p.n as sector_n,
p.stock-p.sector_median as excess_20d,s.price_change_60d_pct as last_60d
from review_filings f join finance_market m using(ticker) join finance_wide s using(ticker)
left join network_valuation v using(ticker)
left join review_prices p0 on p0.ticker=f.ticker and p0.offset_day=0
left join review_prices p on p.ticker=f.ticker and p.offset_day=20;
""")
print(q("select count(*),count(peer_gap),count(return_20d),count(excess_20d),count(last_60d) from review_pricing").fetchall())
print(q("select ticker,filed,before_date,after_date,round(return_20d,1),round(sector_20d,1),round(excess_20d,1) from review_pricing where ticker in ('SEZL','MSFT','APP') or return_20d is null").fetchall())
q("checkpoint")
db.close()
