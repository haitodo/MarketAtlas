"""Point-in-time caveat: these are current cross-sectional screens, not a backtest."""
from pathlib import Path
import duckdb, json, sys
root=Path(__file__).resolve().parents[1]
def build(db):
    # Compare the same two periods in a statement where possible. Do not collapse
    # a changed currency, an annual period and a quarter, or two different classes.
    db.execute("""
    create or replace table benefit_periods as
    with supplied as (
       select ticker,period_type,period_end,currency,sales,op,fcf,accession,
             '決算表' as origin,1 as priority from company_filing_periods
       where period_type in ('FY','Q') and period_end<='2026-12-14'
       union all
       select s.ticker,if(t.freq='Y','FY','Q'),t.end_on,'USD',t.sales,t.op,t.fcf,
              null,'時系列',2 from network_trends t join finance_security s on s.cik::int=t.cik::int
       where t.end_on>='2024-05-01' and t.end_on<='2026-12-14' and s.ticker not in ('UPC','CYAB')
       union all
       select ticker,'FY',fiscal_end,ccy,rev1,op1,null,accession,'個別照合',0 from review_comparison
       where audit='年次数値一致' and ticker in ('CSCO','DAKT','DELL','DLTR','MLI','SW')
       union all
       select ticker,'FY',start_date,ccy,rev0,op0,null,accession,'個別照合',0 from review_comparison
       where audit='年次数値一致' and ticker in ('CSCO','DAKT','DELL','DLTR','MLI','SW')
    ), latest as (
       select *,max(period_end) over(partition by ticker,period_type) as last_day
       from supplied where (op is not null or sales is not null)
    ), pairs as (
       select x.ticker,x.period_type,x.period_end,y.period_end as prior_end,x.currency,x.origin,
              x.sales,x.op,x.fcf,y.sales as prior_sales,y.op as prior_op,
              x.accession,x.priority
       from latest x join latest y on x.ticker=y.ticker and x.period_type=y.period_type and x.currency=y.currency
        and x.origin=y.origin and abs((x.period_end-y.period_end)-365.2425)<20
        and (x.origin<>'決算表' or x.accession=y.accession)
       where x.period_end=x.last_day and x.ticker<>'CYAB' and x.op is not null and y.op is not null
        and x.sales>0 and y.sales>0 and x.period_end>=if(x.period_type='FY',date '2025-06-14',date '2026-03-01')
       qualify row_number() over(partition by x.ticker,x.period_type order by x.priority,abs((x.period_end-y.period_end)-365.2425),x.accession)=1
    )
    select *,100*(sales/prior_sales-1) as growth,100*op/sales as margin,
       100*(op/sales-prior_op/prior_sales) as delta,100*prior_op/prior_sales as prior_margin,
       if(prior_op>0,100*(op/prior_op-1),null) as op_growth
    from pairs;
    create or replace view benefit_fundamentals as
    select m.ticker,s.cik,s.filed,s.form,s.url,s.issuer,m.sector,m.name,m.industry,
      a.period_end as a_end,a.prior_end as a_prev,a.origin as a_origin,a.currency as a_ccy,
      a.growth as a_sales,a.op_growth as a_profit,a.margin as a_margin,a.delta as a_delta,
      b.period_end as q_end,b.prior_end as q_prev,b.origin as q_origin,b.currency as q_ccy,
      b.growth as q_sales,b.op_growth as q_profit,b.margin as q_margin,b.delta as q_delta,
      p.staff_end,p.staff_start,100.0*(p.staff_end::double/p.staff_start-1) as staff,
      100.0*(a.sales*p.staff_start/(a.prior_sales*p.staff_end)-1) as sales_per_head,
      if(a.prior_op>0,100.0*(a.op*p.staff_start/(a.prior_op*p.staff_end)-1),null) as profit_per_head,
      v.psr, v.baseline as peer_psr, v.gap_pct as gap,v.peer_group,v.n as peers,v.level,
      v.log_mad,if(v.log_mad>0,v.log_residual/(1.4826*v.log_mad),null) as relative_z,
      100*(cbrt(v.psr/v.baseline)-1) as implied_3y,
      s.price_change_60d_pct as last_60d, s.fcf_margin_pct_derived as fcf_margin,
      s.net_debt_market_cap_pct_derived as leverage, s.market_cap_usd_m as cap_m,
      r.audit as audit
    from finance_market m left join finance_wide s using(ticker)
    left join benefit_periods a on a.ticker=m.ticker and a.period_type='FY'
    left join benefit_periods b on b.ticker=m.ticker and b.period_type='Q'
    left join company_productivity p on p.ticker=m.ticker and p.years=1 and p.start_date=a.prior_end and p.end_date=a.period_end
    left join network_valuation v on v.ticker=m.ticker
    left join review_comparison r on r.ticker=m.ticker;
    """)
    assert db.execute('select count(*)=5571 and count(distinct ticker)=5571 from benefit_fundamentals').fetchone()[0]
    print(db.execute("select count(a_end),count(q_end),count(staff),count(gap),count(*) filter(where gap<=-10 and q_delta>=0.5 and q_sales>0 and q_margin>0) from benefit_fundamentals").fetchall())
def fetch(db):
    cur=db.execute("select * from benefit_fundamentals order by ticker")
    return [dict(zip([x[0] for x in cur.description],r)) for r in cur.fetchall()]
if __name__=='__main__':
    db=duckdb.connect(str(root/'data/market_lab.duckdb'))
    db.execute("set threads=3; set memory_limit='2200MB'")
    build(db)
    if len(sys.argv)>1:Path(sys.argv[1]).write_text(json.dumps(fetch(db),default=str,ensure_ascii=False),'utf8')
    db.close()
