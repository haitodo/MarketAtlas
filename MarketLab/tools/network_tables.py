"""Attach disclosure panels, candidate graphs, new time series and source-attributed AI announcements."""
import sys,shutil,duckdb,csv,re,collections
from pathlib import Path
cache=Path(sys.argv[1]).resolve()
app=Path(__file__).resolve().parents[1]
store=cache/'panel.duckdb'
shutil.copyfile(cache/'before.duckdb',store)
db=duckdb.connect(str(store))
def sql(q):return db.execute(q.replace('@cache',cache.as_posix()).replace('@app',app.as_posix()))
sql("""set threads=4;set memory_limit='2500MB';
create table network_xbrl as select * from '@cache/observations.parquet';
create table network_series as select * from '@cache/series.parquet';
create table network_reports as select * from read_csv_auto('@cache/reports_panel.csv',types={'reporter_cik':'VARCHAR'});
create table network_disclosures as select * from read_csv_auto('@cache/customers_panel.csv',types={'reporter_cik':'VARCHAR'});
create table network_announcements as select * from read_csv_auto('@app/data/ai-announcements.tsv',delim='\\t',header=true);
create table network_mentions as select distinct * exclude(collected_at) from read_csv_auto('@cache/sam*.csv',types={'source_cik':'VARCHAR'});
create table network_entities as select s.cik,s.ticker,s.issuer,m.name from finance_security s join finance_market m using(ticker)
where s.cik is not null qualify row_number() over(partition by s.cik order by s.ticker='GOOGL' desc,m.cap desc nulls last,s.ticker)=1;
""")
print('evidence tables loaded')
def key(s):return re.sub(r'[^a-z0-9]','',s.lower())
known=collections.defaultdict(set)
tickers=set()
for ticker,name,issuer in sql("select ticker,name,issuer from network_entities").fetchall():
    tickers.add(ticker)
    for value in (name,issuer):
        if not value:continue
        main=re.split(r' - | Common Stock| Ordinary Shares| American Depositary| Class [AB] | /[A-Z]{2}/',value)[0]
        for v in (main,re.sub(r'[, .]+(?:Inc|Incorporated|Ltd|Corp|Corporation|plc|Limited|LLC|Company|PBC|Holdings)[,. ]*$','',main,flags=re.I)):
            if len(key(v))>=6:known[key(v)].add(ticker)
lookup={k:next(iter(v)) for k,v in known.items() if len(v)==1 and k not in ('united','enterprise','standard','alphabetincclassc','universal','national','general','american','partners','technology')}
aliases={'NVDA':'Nvidia','GOOGL':'Google|Google Cloud|DeepMind|Google DeepMind|Google Cloud Platform|Alphabet','META':'Meta|Facebook|Meta AI|Meta Platforms','AMZN':'Amazon|AWS|Amazon Web Services|Amazon.com','AVGO':'Broadcom','AMD':'AMD|Advanced Micro Devices','MSFT':'Microsoft|Azure|Microsoft Azure|Microsoft Corp','CRM':'Salesforce','AAPL':'Apple','TSLA':'Tesla','TSM':'TSMC|Taiwan Semiconductor Manufacturing Company','ORCL':'Oracle|Oracle Cloud Infrastructure','ANT':'Anthropic','SPCX':'SpaceX','IBM':'IBM','ARM':'Arm Holdings','INTC':'Intel','MU':'Micron|Micron Technology','PLTR':'Palantir','DELL':'Dell|Dell Technologies','HPE':'HPE|Hewlett Packard Enterprise','SMCI':'Supermicro|Super Micro Computer','ASML':'ASML','BABA':'Alibaba|Alibaba Cloud','CBRS':'Cerebras|Cerebras Systems','CRWV':'CoreWeave','NOW':'ServiceNow','SNOW':'Snowflake','NOK':'Nokia','MRVL':'Marvell','SNDK':'SanDisk','QCOM':'Qualcomm','CSCO':'Cisco','SAP':'SAP','ANET':'Arista Networks','XOM':'ExxonMobil','VRT':'Vertiv','WMT':'Walmart','NBIS':'Nebius','OpenAI':'OpenAI|OpenAI Inc'}
for t,vs in aliases.items():
    if t=='OpenAI' or t in tickers:
        for v in vs.split('|'):lookup[key(v)]=t
with (cache/'lookup.csv').open('w',newline='',encoding='utf8') as f:
    w=csv.writer(f);w.writerow(['normalized','node']);w.writerows(sorted(lookup.items()))
sql(r"""create table network_alias as from read_csv_auto('@cache/lookup.csv');
create macro network_key(s) as regexp_replace(lower(s),'[^a-z0-9]','','g');
create table network_ai_candidates as
with raw as (select a.node a,b.node b,p.* from '@cache/ai.parquet' p
left join network_alias a on a.normalized=network_key(actor_1_name)
left join network_alias b on b.normalized=network_key(actor_2_name)
where document_date between '2022-11-01' and '2026-12-14'
and (a.node is not null or b.node is not null)
and relationship_type in ('PROVISION','ONE_SIDED_DEPENDENCY','INVESTMENT')
and relationship_status='ESTABLISHED' and evidence_strength='EXPLICIT' and ai_relevance='AI_RELATIONSHIP'
and directionality in ('ACTOR_1_TO_ACTOR_2','ACTOR_2_TO_ACTOR_1')),
flow as (select *,
if((directionality='ACTOR_1_TO_ACTOR_2')=(relationship_type='PROVISION'),b,a) payer,
if((directionality='ACTOR_1_TO_ACTOR_2')=(relationship_type='PROVISION'),a,b) provider from raw)
select * exclude(a,b,relationship_pass),count(*) over(partition by link,payer,provider,relationship_type,actor_1_name,actor_2_name) passes
from flow qualify row_number() over(partition by link,payer,provider,relationship_type,actor_1_name,actor_2_name order by relationship_pass,article_title)=1;
create table network_links as
with raw as (
select payer,provider,date observed,kind,null::double as fraction,amount_usd,null::date period_end,note,url,'official' as quality from network_announcements
union all
select if(side='customer',other.ticker,s.ticker),if(side='customer',s.ticker,other.ticker),d.filed,if(side='customer','sales','supply'),share,null,period_end,
d.as_filed||' · '||coalesce(d.evidence,d.source),
if(ends_with(filing_url,'/'),filing_url||accession||'-index.htm',filing_url),if(audited='yes','reviewed','auto')
from network_disclosures d join network_entities s on s.cik=d.reporter_cik
join finance_security cp on replace(d.counterparty_ticker,'.','-')=replace(cp.ticker,'.','-')
join network_entities other on other.cik=cp.cik
where d.kind='listed' and basis in ('revenue','purchases') and d.filed<='2026-12-14' and d.period_end<=d.filed
union all
select if(relation_type='customer',o.ticker,s.ticker),if(relation_type='customer',s.ticker,o.ticker),filing_date,'mention',null,null,null,
m.source_ticker||' · '||m.relation_type||' · '||m.related_name,
'https://www.sec.gov/Archives/edgar/data/'||s.cik::int||'/'||replace(filing_accession,'-','')||'/'||filing_accession||'-index.htm','SAMPOQ'
from network_mentions m join network_entities s on s.cik=m.source_cik
join finance_security cp on replace(m.related_ticker,'.','-')=replace(cp.ticker,'.','-')
join network_entities o on o.cik=cp.cik
where filing_date<='2026-12-14' and regexp_full_match(filing_accession,'\d{10}-\d\d-\d{6}')
union all
select payer,provider,document_date,if(relationship_type='INVESTMENT','fund','ai'),null,null,null,
actor_1_name||' / '||actor_2_name||' · '||left(relationship_description,260),link,'Cen et al.'
from network_ai_candidates
where regexp_matches(link,'^https://[a-zA-Z0-9.-]+/') and link not ilike '%google.com/goto%' and link not ilike '%google.com/url%')
select distinct * from raw where payer is not null and provider is not null and payer<>provider and observed<='2026-12-14';
""")
print(sql('select kind,count(*),count(distinct(payer,provider)) from network_links group by all').fetchall())
sql("""create table network_prices_before as from '@cache/extended.parquet';
create view network_daily as from network_prices_before union all by name from finance_daily;
create table network_monthly as
with bars as (select ticker,date,close,volume,lag(close) over w prev,date-lag(date) over w gap
from network_daily window w as (partition by ticker order by date))
select ticker,max(date) as date,arg_max(close,date) as close,
bool_or(gap>12 or close/prev>=2 or close/prev<=0.5 or volume<=0) as interrupted
from bars group by ticker,date_trunc('month',date) order by ticker,date;
create table network_correlations as
with pairs as (select distinct payer,provider from network_links),dt as
(select distinct date from finance_daily where ticker='MSFT' order by date desc limit 61),
p as (select ticker,date,ln(close/lag(close) over w) r,volume,lag(volume) over w prev from finance_daily join dt using(date)
window w as (partition by ticker order by date) qualify count(*) over(partition by ticker)=61),
v as (select * from p where volume>0 and prev>0 and abs(r)<ln(2))
select payer,provider,max(x.date) as period_end,count(*) n,corr(x.r,y.r) as rho from pairs
join v x on payer=x.ticker join v y on y.ticker=provider and x.date=y.date
group by 1,2 having count(*)=60 and isfinite(rho);
checkpoint;""")
print(sql('select count(*),count(distinct ticker),min(date),max(date) from network_daily').fetchall())
db.close()
