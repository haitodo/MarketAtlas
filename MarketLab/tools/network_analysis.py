"""Compute partial concentration, propagation paths, relative valuation, and a bounded offline explorer."""
from pathlib import Path
import sys,shutil,duckdb,math,json,csv,collections,numpy as np
cache=Path(sys.argv[1]).resolve()
target=cache/'result.duckdb'
shutil.copyfile(cache/'panel.duckdb',target)
c=duckdb.connect(str(target))
run=c.execute
rows=lambda sql:run(sql).fetchall()
def insert(table,cols,data):
    out=cache/(table+'.csv')
    with out.open('w',encoding='utf8',newline='') as f:
        w=csv.writer(f);w.writerow(cols.split());w.writerows(data)
    run(f"create table {table} as select * from read_csv_auto(?,header=true)",[str(out)])
run("""set threads=4;set memory_limit='2400MB';
create table network_concentration as
with recent as (select * from network_reports where filed<='2026-12-14' and period_end>='2025-06-01'
qualify row_number() over(partition by reporter_cik order by period_end desc,filed desc,accession desc)=1),
vals as (select r.reporter_cik,r.period_end,r.filed,r.accession,d.counterparty,d.share,d.kind,d.side
from recent r join network_disclosures d using(reporter_cik,accession)
where d.kind!='group' and d.basis in ('revenue','purchases') and d.share between 0.00001 and 1),
bounds as (select reporter_cik as cik,period_end,filed,accession,side,
max(share) largest,first(counterparty order by share desc,counterparty) holder,
first(kind order by share desc,counterparty) holder_kind,
sum(share) known,sum(share*share) hhi_low,least(1,sum(share*share)+power(greatest(0,1-sum(share)),2)) hhi_high,
count(*) n from vals group by all having count(distinct lower(counterparty))=count(*) and sum(share)<=1.000000001)
select s.ticker,b.* from bounds b join finance_security s using(cik);
create table network_increment as
with pair as (select s.ticker,t.end_on,p.end_on prev_on,t.sales-p.sales sales_delta,t.op-p.op op_change,
100*(t.op-p.op)/(t.sales-p.sales) incremental_margin
from network_series t join network_series p on t.cik=p.cik and p.freq='Y' and t.freq='Y'
and t.end_on-p.end_on between 350 and 379 and p.sales_tag=t.sales_tag
join finance_security s on s.cik::int=t.cik and s.fiscal_month=strftime(t.end_on,'%Y-%m')
where t.end_on>='2025-06-01' and p.sales>0 and t.sales>p.sales*1.01 and t.op is not null and p.op is not null
qualify row_number() over(partition by s.ticker order by t.end_on desc,p.end_on desc)=1)
select * from pair;
create table network_overlap as
select distinct a.payer,a.provider,b.payer as investor,b.provider as investee,a.observed trade_news,b.observed funding_news
from network_links a join network_links b on least(a.payer,a.provider)=least(b.payer,b.provider) and greatest(a.payer,a.provider)=greatest(b.payer,b.provider)
where a.quality='official' and b.kind='capital' and a.kind in ('contract','use','plan','partner');
create view network_routes as
select x.payer demand,x.provider intermediary,y.provider upstream,x.observed first_date,y.observed second_date,
x.kind first_kind,y.kind second_kind,x.url first_source,y.url second_source,
if(x.kind='sales' and y.kind='sales' and abs(x.period_end-y.period_end)<=92,x.fraction*y.fraction,null) as mechanical_weight
from network_links x join network_links y on y.payer=x.provider and y.provider<>x.payer
where x.kind in ('use','contract','sales','supply','plan','partner') and y.kind in ('use','contract','sales','supply','plan','partner');""")
inputs=rows("""select s.ticker,s.cik,m.industry,m.sector,s.psr_derived,s.revenue,s.revenue_yoy_pct,s.operating_margin_pct,s.cfo_margin
from finance_wide s join finance_market m using(ticker)
where s.psr_derived>0 and s.revenue>0 and s.cik is not null and s.fiscal_month>='2025-06' and s.revenue_yoy_pct is not null
and s.operating_margin_pct is not null and s.cfo_margin is not null order by s.ticker""")
groups=collections.defaultdict(dict)
for r in inputs:
    for dim in [2,3]:
        if r[dim] and r[dim] not in ('n/a','Unknown','不明'):groups[dim,r[dim]].setdefault(r[1],r)
# Each issuer held out completely including its other share classes. Fit to peers only.
peerrows=[]
def X(r):return [math.log(r[5]),*r[6:9]]
for r in inputs:
    for dim,nmin in [(2,25),(3,40)]:
        peers=[v for k,v in groups[dim,r[dim]].items() if k!=r[1]]
        if len(peers)<nmin:continue
        x=np.array([X(v) for v in peers])
        y=np.log([v[4] for v in peers])
        low,high=np.quantile(x,[.025,.975],axis=0)
        x=np.clip(x,low,high)
        mean=x.mean(axis=0);scale=x.std(axis=0)
        scale[scale<1e-8]=1
        x=(x-mean)/scale
        own=(np.clip(X(r),low,high)-mean)/scale
        y=np.clip(y,*np.quantile(y,[.025,.975]))
        beta=np.linalg.solve(x.T@x+np.eye(4)*5,x.T@(y-y.mean()))
        resid=y-y.mean()-x@beta
        err=np.median(abs(resid-np.median(resid)))
        baseline=math.exp(float(own@beta+y.mean()))
        peerrows.append([r[0],r[dim],'industry' if dim==2 else 'sector',len(peers),baseline,r[4],(r[4]/baseline-1)*100,math.log(r[4]/baseline),float(err)])
        break
insert('network_valuation','ticker peer_group level n baseline psr gap_pct log_residual log_mad',peerrows)
print('peer model',len(peerrows))
section='取引・利益と織り込み'
panel='https://github.com/GerritPro/edgar-supply-chain'
sec='https://www.sec.gov/search-filings/edgar-application-programming-interfaces'
peer='https://www.nasdaq.com/market-activity/stocks/screener'
def axis(key,label,unit,method,source,query,original=False):
    run("insert into finance_values (ticker,metric_id,value) select ticker,?,v from ("+query+") where isfinite(v)",[key])
    n=run('select count(*) from finance_values where metric_id=?',[key]).fetchone()[0]
    if original:run("update finance_catalog set grain='security',status='derived',n=?,method=?,source=? where metric_id=?",[n,method,source,key])
    else:run("insert into finance_catalog values (?,?,?,?,false,'security','derived',?,?,?)",[key,label,unit,section,n,method,source])
    print(key,n)
axis('increment_margin','増収分の営業利益率','percent','SEC通期の営業増益額 ÷ 増収額。直近通期末と同月、前年同期と同じ売上タグで1%超の増収のみ。全社値、AI帰属は未識別。',sec,'select ticker,incremental_margin v from network_increment')
axis('peer_gap','同業モデル比 PSR 乖離','percent','実際のPSR ÷ 同業の推定PSR − 1。自社を除外。売上規模・増収率・営業利益率・営業CF率から対数PSRをリッジ回帰。業種25社以上、代替はセクター40社以上。',peer,'select ticker,gap_pct v from network_valuation')
axis('peer_baseline','同業モデル PSR','multiple','自社を除く同業の対数PSRを売上規模・成長・採算・営業CF率で調整した相対比較用の倍率。適正価格の推定ではない。',peer,'select ticker,baseline v from network_valuation')
con='2025年6月以降に期末がある収録範囲の直近の年次報告書。合算を除き匿名を含む。Ryufinによる機械抽出を含む。'
axis('customer_hhi','','index',con+'開示された各顧客が互いに別と仮定した売上シェア二乗和の下限。重複名・合計100%超の組は除外。',panel,"select ticker,hhi_low v from network_concentration where side='customer'",True)
axis('customer_hhi_high','顧客集中度の上限','index',con+'顧客シェア二乗和に未判明残余の二乗を加えた上限。',panel,"select ticker,hhi_high v from network_concentration where side='customer'")
axis('largest_customer','開示最大顧客シェア','fraction',con+'単独顧客のうち最大の売上比率。',panel,"select ticker,largest v from network_concentration where side='customer'")
axis('relation_count','開示・発表の相手数','count','2024年以降の顧客・仕入の開示抽出および企業の公式発表（出資と記事候補は除外）。相手別に集約。未観測は欠損。',panel,"""with pairs as (select payer,provider from network_links where observed>='2024-01-01' and kind in ('sales','supply','contract','plan','use','partner'))
select ticker,count(distinct other) v from (select payer ticker,provider other from pairs union all select provider,payer from pairs)
join finance_security using(ticker) group by 1""")
for key,cond,desc in [('network_edge_amount','amount_usd is not null','当事者の発表にあるUSD額。複数年の契約規模・下限や出資予定上限を含む。注記と併読し、合算しない。'),
 ('network_edge_type',"kind not in ('mention','ai','fund')",'年次開示の抽出、採用・契約・計画・供給網と資本を区分。矢印は需要側から供給側または出資者から出資先。'),
 ('supplier_spend_share',"kind='supply'",'仕入企業側が開示した調達額に占める上場供給者別割合。'),
 ('customer_revenue_share',"kind='sales'",'供給企業の売上に占める上場顧客別割合。個別の開示時点、期末、出典を保持。')]:
    n=rows('select count(*) from network_links where '+cond)[0][0]
    run("update finance_catalog set grain='edge', status=?,n=?,method=?,source=? where metric_id=?",['category' if key=='network_edge_type' else 'reported',n,desc, 'https://openai.com/index/aws-and-openai-partnership/' if key=='network_edge_amount' else panel,key])
keys=[k for k, in rows("select metric_id from finance_catalog where grain='security' order by 1")]
run("create or replace view finance_wide as select s.*,q.* exclude(ticker) from finance_security s left join (pivot finance_values on metric_id in ("+','.join(map(repr,keys))+") using max(value) group by ticker) q using(ticker)")
