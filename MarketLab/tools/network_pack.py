"""Offline payload. DB is authoritative for exact values and earliest monthly observations."""
import sys,json,duckdb,gzip,collections
from pathlib import Path
cache=Path(sys.argv[1]).resolve()
c=duckdb.connect(str(cache/'result.duckdb'))
q=lambda sql:c.execute(sql).fetchall()
c.execute("""set threads=4;set memory_limit='2400MB';
create or replace table network_event_returns as
with cal as (select date,row_number() over(order by date) day_no from network_daily where ticker='MSFT'),
events as (select provider,observed from network_links union select payer,observed from network_links),
adates as (select provider as ticker,observed,day_no from events asof join cal on observed>cal.date),
intervals as (select a.ticker,a.observed,ct.date start_on,ct2.date end_on,horizon
from adates a cross join (values (20),(60)) b(horizon)
join cal ct on ct.day_no=a.day_no join cal ct2 on ct2.day_no=a.day_no+horizon where a.observed-ct.date<=6),
bars as (select ticker,date,close,volume,close/lag(close) over(partition by ticker order by date) ratio from network_daily
where ticker in (select ticker from intervals))
select i.*,100*(arg_max(close,date)/arg_min(close,date)-1) as return_pct from intervals i join bars p
on i.ticker=p.ticker and p.date between i.start_on and i.end_on
group by all having count(*)=horizon+1 and min(volume)>0 and min(date)=start_on and max(date)=end_on
and bool_and(date=start_on or ratio>0.5 and ratio<2);""")
links=q("""with r as (select ticker,observed,round(max(return_pct) filter(horizon=20),2) r20,round(max(return_pct) filter(horizon=60),2) r60 from network_event_returns group by 1,2)
select l.payer,l.provider,l.observed::varchar,l.kind,l.fraction,l.amount_usd,l.period_end::varchar,l.note,l.url,l.quality,round(rho,3),a.r20,a.r60,b.r20,b.r60
from network_links l left join network_correlations z using(payer,provider)
left join r a on l.payer=a.ticker and l.observed=a.observed left join r b on l.provider=b.ticker and l.observed=b.observed
order by l.observed desc,l.payer,l.provider,l.kind,l.url,l.note""")
hist=collections.defaultdict(lambda:{'y':[],'q':[],'p':[]})
for t,f,origin,*r in q("""select ticker,freq,origin,strftime(end_on,'%Y%m%d')::int,round(sales/1e6,3),round(op/1e6,3),round(fcf/1e6,3),round(capex/1e6,3),round(net/1e6,3)
from network_trends n join finance_security s on s.cik::int=n.cik where ticker!='UPC' and (sales is not null or op is not null or net is not null)
order by ticker,end_on"""):hist[t][f.lower()].append(r+([1] if origin=='Q4差額' else [2] if origin=='IFRS' else []))
for t,dt,p,b in q("""select ticker,strftime(date,'%Y%m%d')::int,close,interrupted from network_monthly where date>='2014-01-01' order by 1,2"""):
    hist[t]['p'].append([dt,float(f'{p:.6g}'),*([1] if b else [])])
for t,*v in q("select ticker,n,peer_group,level,round(log_mad,3) from network_valuation"):hist[t]['model']=v
for t,*v in q("""select ticker,period_end::varchar,holder_kind,holder,largest,accession,cik from network_concentration where side='customer'"""):hist[t]['top']=v
for t,canon in q("select s.ticker,e.ticker from finance_security s join network_entities e using(cik) where s.ticker!=e.ticker"):hist[t]['alias']=canon
data=dict(links=links,h=hist)
blob=json.dumps(data,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode('utf8')
c.execute("create or replace table network_payload as select ?::blob as gz",[gzip.compress(blob,compresslevel=4,mtime=0)])
print('payload',len(blob),len(links),'nodes',len(set(a for e in links for a in e[:2])),'history',len(hist))
print(q("select count(*) from network_event_returns"),q("select ticker,baseline,gap_pct,n from network_valuation where ticker in ('NVDA','AVGO','AMD','LITE','ORCL')"))
c.execute("checkpoint")
c.close()
