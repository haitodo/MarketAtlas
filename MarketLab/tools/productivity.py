"""Compare annual results with employees on the *same* dates. No backfilling."""
HORIZONS=(1,3,5)
METRICS={
    'staff_growth': ('従業員増減率','staff'),
    'matched_sales': ('同日・増収率','sales'),
    'matched_op': ('同日・営業増益率','op'),
    'sales_per_head': ('1人当たり増収率','sales_per_head'),
    'op_per_head': ('1人当たり営業増益率','op_per_head'),
}

def build(db):
    sql=db.execute
    # Respect the default currency/period rule in Company.tsx. Never mix
    # foreign and USD histories. An absent current headcount must not make
    # last year's pair appear to be the latest.
    sql("""
    create temp table annual_usd as
    select ticker,'USD' as currency,n.end_on as period_end,n.sales,n.op,n.origin,x.sales_tag
    from network_trends n join finance_security s on s.cik::int=n.cik
    left join network_series x on n.origin='US-GAAP' and x.cik=s.cik::int and x.freq=n.freq and x.end_on=n.end_on
    where s.ticker!='UPC' and n.freq='Y'
    and (n.sales is not null or n.op is not null or n.net is not null);
    create temp table aligned_annual as
    with ends as (select ticker,max(period_end) as last_usd from annual_usd group by ticker),
    local_periods as (
        select ticker,currency,period_end,sales,op,'filing' as origin,null::bigint as sales_tag
        from company_filing_periods left join ends using(ticker)
        where period_type='FY' and (currency!='USD' or last_usd is null)
        qualify last_usd is null or max(period_end) over(partition by ticker)>last_usd
    ), chosen as (
        select * from annual_usd anti join local_periods using(ticker)
        union all select * from local_periods
    )
    select c.*,e.employees as staff,
        max(period_end) over(partition by c.ticker) as latest
    from chosen c left join company_employees e on c.ticker=e.ticker and period_end=observed;
    create table company_productivity as
    with pairs as (
        select a.ticker,years,a.currency,b.period_end as start_date,a.period_end as end_date,
            b.staff as staff_start,a.staff as staff_end,
            b.sales as sales_start,a.sales as sales_end,b.op as op_start,a.op as op_end,
            b.origin as start_source,a.origin as end_source,
            b.sales_tag as start_tag,a.sales_tag as end_tag,
            coalesce(b.sales_tag<>a.sales_tag,false) as tag_changed
        from aligned_annual a join finance_security s using(ticker)
        cross join unnest([1,3,5]) as h(years)
        join aligned_annual b on a.ticker=b.ticker and a.currency=b.currency and a.origin=b.origin
          and abs((a.period_end-b.period_end)-365.2425*years)<=20
        where a.period_end=a.latest and a.period_end between (select snapshot_date from finance_build)-interval 18 month and (select snapshot_date from finance_build)
          and (s.form not in ('10-K','20-F','40-F') or s.fiscal_month is null
               or s.fiscal_month<=strftime(a.period_end,'%Y-%m') or s.form is null)
          and a.staff>0 and b.staff>0
        qualify count(*) over(partition by a.ticker,years)=1
    )
    select *,
       100.0*(staff_end-staff_start)/staff_start as staff_pct,
       case when sales_start>0 and not tag_changed then 100.0*(sales_end-sales_start)/sales_start end as sales_pct,
       case when op_start>0 then 100.0*(op_end-op_start)/op_start end as op_pct,
       case when sales_start>0 and not tag_changed then 100.0*(sales_end/staff_end-sales_start/staff_start)/(sales_start/staff_start) end as sales_per_head_pct,
       case when op_start>0 then 100.0*(op_end/staff_end-op_start/staff_start)/(op_start/staff_start) end as op_per_head_pct
    from pairs order by ticker,years;
    """)
    for years in HORIZONS:
        for key,(label,col) in METRICS.items():
            metric=f'{key}_{years}y'
            sql(f"""insert into finance_values select ticker,?,{col}_pct from company_productivity
                    where years=? and isfinite({col}_pct)""",[metric,years])
            n=sql("select count(*) from finance_values where metric_id=?",[metric]).fetchone()[0]
            method=(f'直近通期（基準日から18カ月以内）と{years}年前の両期末に従業員数を確認。'
                    '同一通貨・同種の開示系列、期間差は±20日以内。'
                    '期首側の値が正の場合に（期末側÷期首側−1）×100。期間累計。'
                    + (' 米国会計基準の売上タグが両期で異なる場合は除外。' if 'sales' in key else '')
                    + ('各期の通期金額を同日付の期末従業員数で割ってから比較。' if 'per_head' in key else ''))
            sql("""insert into finance_catalog(metric_id,label,unit,group_ja,in_design,grain,status,n,method,source)
                   values (?,?,'percent','従業員と業績',false,'security','derived',?,?,?)""",
                [metric,f'{label}・{years}年',n,method,'Stock Analysis / SEC EDGAR・Figurewell SEC XBRL'])
    keys=sql("select metric_id from finance_catalog where grain='security' order by 1").fetchall()
    columns=','.join("'"+k.replace("'","''")+"'" for k, in keys)
    sql(f"""create or replace view finance_wide as select s.*,q.* exclude(ticker)
        from finance_security s left join (pivot finance_values on metric_id in ({columns})
        using max(value) group by ticker) q using(ticker)""")
    print('Matched endpoints / positive bases / initial screen')
    print(sql("""select years,count(*),count(sales_pct),count(op_pct),
      count(*) filter(where staff_pct<=1 and (sales_pct>0 or op_pct>0))
      from company_productivity group by years order by 1""").fetchall())
