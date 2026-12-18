"""Annual and comparable fiscal statements. Keep fiscal dates, source currencies and filing identifiers separate."""
import csv, json, gzip, hashlib, re, math, datetime
from collections import defaultdict, Counter
from pathlib import Path
import duckdb
from statistics import median
ROOT=Path(__file__).resolve().parents[1]
import os
def snapshot_date():
    day=os.environ.get('MARKETATLAS_ASOF')
    if not day:
        path=ROOT/'data/market.json'
        day=json.loads(path.read_bytes())['meta']['observed'] if path.is_file() else datetime.date.today().isoformat()
    return datetime.date.fromisoformat(day).isoformat()
ASOF=snapshot_date()
FIRST_YEAR=int(ASOF[:4])-1
ANNUAL=('10-K','20-F','40-F')
# Name, accounting tags ordered by preference. Only facts with matching duration and currency are paired.
TAGS={
 'sales':'Revenues Revenue SalesRevenueNet RevenueFromContractWithCustomerExcludingAssessedTax RevenueFromContractWithCustomerIncludingAssessedTax RevenueFromContractsWithCustomers',
 'netinterest':'InterestIncomeExpenseNet',
 'noninterest':'NoninterestIncome',
 'cogs':'CostOfRevenue CostOfSales CostOfGoodsAndServicesSold CostOfGoodsSold',
 'gp':'GrossProfit',
 'op':'OperatingIncomeLoss ProfitLossFromOperatingActivities',
 'net':'NetIncomeLoss ProfitLossAttributableToOwnersOfParent ProfitLoss',
 'common':'NetIncomeLossAvailableToCommonStockholdersBasic',
 'pretax':'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments ProfitLossBeforeTax',
 'eps':'EarningsPerShareDiluted DilutedEarningsLossPerShare',
 'tax':'IncomeTaxExpenseBenefit IncomeTaxExpenseContinuingOperations',
 'sga':'SellingGeneralAndAdministrativeExpense',
 'ga':'GeneralAndAdministrativeExpense AdministrativeExpense',
 'selling':'SellingAndMarketingExpense SellingExpense MarketingExpense',
 'advert':'AdvertisingExpense',
 'rd':'ResearchAndDevelopmentExpense ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost',
 'sbc':'ShareBasedCompensation SharebasedPaymentExpense',
 'da':'DepreciationDepletionAndAmortization DepreciationAndAmortization DepreciationAndAmortisationExpense',
 'interest':'InterestExpenseNonoperating InterestExpense InterestExpenseDebt InterestExpenseOnBorrowings',
 'cashTax':'IncomeTaxesPaidNet IncomeTaxesPaid IncomeTaxesPaidRefundClassifiedAsOperatingActivities',
 'cfo':'NetCashProvidedByUsedInOperatingActivities CashFlowsFromUsedInOperatingActivities',
 'capex':'PaymentsToAcquirePropertyPlantAndEquipment PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities PaymentsToAcquireProductiveAssets',
 'repurchase':'PaymentsForRepurchaseOfCommonStock PaymentsForRepurchaseOfEquity PaymentsToAcquireOrRedeemEntitysShares',
 'issue':'ProceedsFromIssuanceOfCommonStock ProceedsFromIssuingShares',
 'dividend':'PaymentsOfDividends PaymentsOfDividendsCommonStock DividendsPaidClassifiedAsFinancingActivities',
 'labor':'LaborAndRelatedExpense EmployeeBenefitsExpense',
 'energy':'FuelCosts PurchasedPowerAndFuelCost EnergyCosts',
 'freight':'ShippingAndHandlingExpense TransportationExpense',
 'materials':'RawMaterialsAndConsumablesUsed CostOfMaterials',
 'it':'InformationTechnologyAndDataProcessing InformationTechnologyExpense',
 'related':'RelatedPartyRevenue RevenuesFromRelatedParties',
 'diluted':'WeightedAverageNumberOfDilutedSharesOutstanding DilutedWeightedAverageShares',
 'basic':'WeightedAverageNumberOfSharesOutstandingBasic WeightedAverageShares',
 'shares':'CommonStockSharesOutstanding NumberOfSharesOutstanding',
 'cash':'CashAndCashEquivalentsAtCarryingValue CashAndCashEquivalents',
 'assets':'Assets',
 'equity':'StockholdersEquity EquityAttributableToOwnersOfParent Equity',
 'current':'AssetsCurrent CurrentAssets',
 'currentLiab':'LiabilitiesCurrent CurrentLiabilities',
 'liab':'Liabilities',
 'debt':'DebtAndFinanceLeaseObligations DebtAndCapitalLeaseObligations Debt Borrowings',
 'lt':'LongTermDebtNoncurrent LongTermDebtAndFinanceLeaseObligationsNoncurrent LongTermDebtAndCapitalLeaseObligations NoncurrentBorrowings',
 'ltall':'LongTermDebt',
 'ltcurrent':'LongTermDebtCurrent LongTermDebtAndFinanceLeaseObligationsCurrent LongTermDebtAndCapitalLeaseObligationsCurrent CurrentPortionOfNoncurrentBorrowings',
 'st':'ShortTermBorrowings ShortTermDebt ShorttermBorrowings',
 'cp':'CommercialPaper',
 'curdebt':'DebtCurrent DebtAndFinanceLeaseObligationsCurrent CurrentBorrowings',
 'opLease':'OperatingLeaseLiability LeaseLiabilities',
 'opLeaseCur':'OperatingLeaseLiabilityCurrent CurrentLeaseLiabilities',
 'opLeaseNon':'OperatingLeaseLiabilityNoncurrent NoncurrentLeaseLiabilities',
 'finLease':'FinanceLeaseLiability',
 'finLeaseCur':'FinanceLeaseLiabilityCurrent',
 'finLeaseNon':'FinanceLeaseLiabilityNoncurrent',
 'ar':'AccountsReceivableNetCurrent TradeReceivablesCurrent',
 'ap':'AccountsPayableCurrent TradePayablesCurrent',
 'inventory':'InventoryNet Inventories',
 'nci':'MinorityInterest NoncontrollingInterests',
 'preferred':'PreferredStockValue',
 'maturity':'LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths',
 'remaining':'RevenueRemainingPerformanceObligation ContractWithCustomerRemainingPerformanceObligation',
 'newlease':'LesseeOperatingLeaseLeasesNotYetCommencedPayments',
 'pension':'DefinedBenefitPlanFundedStatusOfPlan',
}
POINT=set(list(TAGS)[list(TAGS).index('shares'):])
TO_TAG={t:(k,i) for k,l in TAGS.items() for i,t in enumerate(l.split())}
def put(facts,key,q,ns,tag,unit,val):
    if tag not in TO_TAG or val is None or not math.isfinite(val):return
    k,i=TO_TAG[tag]
    if (q==0)!=(k in POINT):return
    if k in ('basic','diluted','shares'):
        if unit!='shares' or val<=0:return
        unit='shares'
    else:
        if k=='eps':unit=unit.split('/')[0]
        if not re.fullmatch('[A-Z]{3}',unit):return
    name=(key,unit,k)
    if k in ('sales','cogs'):
        facts[(key,unit,k+'@'+tag)]=(i,tag,val)
    old=facts.get(name)
    if old is None or i<old[0]:facts[name]=(i,tag,val)
    elif i==old[0] and old[2]!=val:facts[name]=(i,tag,None)
def month_delta(now,prev):
    return (int(now[:4])-int(prev[:4]))*12+int(now[5:7])-int(prev[5:7])
def package(cik,form,adsh,filed,end,src,facts):
    amounts=Counter(unit for (e,unit,k),(_,tag,v) in facts.items() if e==end and v is not None and unit!='shares')
    if not amounts:return None
    unit=amounts.most_common(1)[0][0]
    if amounts[unit]<3:return None
    def period(e):
        items={k:(v,tag,u) for (p,u,k),(_,tag,v) in facts.items() if p==e and u in (unit,'shares') and v is not None}
        # Blue Owl Capital uses Revenues for a subtotal. The contract figure
        # reconciles to expenses and profit in its 2025 Form 10-K.
        if cik==1823945 and 'sales@RevenueFromContractWithCustomerExcludingAssessedTax' in items:
            items['sales']=items['sales@RevenueFromContractWithCustomerExcludingAssessedTax']
        if 'gp' in items:
            # Where a reported gross profit is available, favour the pair which reconciles to it.
            matches=[]
            for ti,s in enumerate(TAGS['sales'].split()):
                for tj,c in enumerate(TAGS['cogs'].split()):
                    sale=items.get('sales@'+s);cost=items.get('cogs@'+c)
                    if sale and cost and abs(sale[0]-cost[0]-items['gp'][0])<=max(1,abs(sale[0])*1e-6):
                        matches.append((ti,tj,sale,cost))
            if matches:items['sales'],items['cogs']=min(matches)[2:]
        return {k:x for k,x in items.items() if '@' not in k}
    old=[e for e,u,k in facts if 11<=month_delta(end,e)<=13 and u==unit]
    prev=Counter(old).most_common(1)[0][0] if old else ''
    a=period(end)
    if len(a)<3:return None
    return dict(cik=cik,form=form,adsh=adsh,filed=filed,end=end,source=src,currency=unit,prev=prev,current=a,prior=period(prev) if prev else {})
def choose(index,item):
    if not item:return
    if not f'{FIRST_YEAR}-01'<=item['end'][:7]<=ASOF[:7] or item['filed']>ASOF:return
    if item['end'][:7]>item['filed'][:7]:return
    if item['form'] in ANNUAL and len(set(item['current'])-POINT)<2:return
    kind='Q' if item['form'].startswith('10-Q') else 'FY'
    key=item['cik'],kind
    old=index.get(key)
    order=lambda x:(x['end'][:7],x['filed'],x['source']=='SEC',len(x['current']))
    if not old or order(item)>order(old):index[key]=item
def collect(cache,ids):
    cache=Path(cache)
    index={}
    db=duckdb.connect()
    db.execute("set threads=4")
    # The SEC financial statement datasets report period ends at month granularity.
    q=f"""select f.cik, f.form,f.adsh,f.filed_date,f.period_end,x.period_end,x.duration_quarters,x.taxonomy,x.tag,x.uom,x.value
     from read_parquet(?) x join read_parquet(?) f using(adsh,cik)
     where f.form in ('10-K','20-F','40-F','10-Q')
      and x.taxonomy in ('us-gaap','ifrs') and f.filed_date <= '{ASOF}'
      and f.period_end >= '{FIRST_YEAR}-01-01'
      and (x.duration_quarters=0 or x.duration_quarters=case when f.form='10-Q' then 1 else 4 end)
      and x.tag in (select unnest(?))
      and x.period_end<=f.period_end
      and (x.period_end=f.period_end or date_diff('month',x.period_end::date,f.period_end::date) between 11 and 13)
      order by f.adsh"""
    cur=db.execute(q,[str(cache/'facts.parquet'),str(cache/'figfilings.parquet'),list(TO_TAG)])
    last=None
    while batch:=cur.fetchmany(40000):
        for cik,form,adsh,filed,end,e,q,ns,t,u,v in batch:
            if int(cik) not in ids:continue
            if not last or adsh!=last[2]:
                if last:choose(index,package(*last,'Figurewell',values))
                values={}
                last=(int(cik),form,adsh,filed,end)
            put(values,e,q,ns,t,u,v)
    if last:choose(index,package(*last,'Figurewell',values))
    db.close()
    for path in sorted((cache/'issuer').glob('*.json.gz')):
        data=json.loads(gzip.decompress(path.read_bytes()))
        cik=int(data['cik'])
        if cik not in ids:continue
        grouped=defaultdict(dict)
        for adsh,form,filed,e,q,ns,t,u,v in data['rows']:
            if form not in (*ANNUAL,'10-Q') or q not in (0,1 if form=='10-Q' else 4):continue
            put(grouped[adsh,form,filed],e,q,ns,t,u,v)
        for (adsh,form,filed),values in grouped.items():
            periods=Counter(e for e,u,k in values if k not in POINT and u!='shares')
            if not periods:continue
            e=max(e for e,n in periods.items() if n>0)
            if (datetime.date.fromisoformat(filed)-datetime.date.fromisoformat(e)).days>365:continue
            choose(index,package(cik,form,adsh,filed,e,'SEC',values))
    return index
def load_map(cache):
    with (cache/'companies.csv').open(encoding='utf-8-sig') as f:
        rows=list(csv.DictReader(f))
    symbols=Counter(r['ticker'] for r in rows)
    return {r['ticker'].replace('-','.'): (int(r['cik']),r['name']) for r in rows if symbols[r['ticker']]==1}
if __name__=='__main__':
    import sys
    p=Path(sys.argv[1])
    lookup=load_map(p)
    market=json.loads((ROOT/'data/market.json').read_text('utf-8'))['rows']
    ids={lookup[r['ticker']][0] for r in market if r['ticker'] in lookup}
    result=collect(p,ids)
    print('Matched issuers',len(ids),'statements',Counter((k[1],v['source']) for k,v in result.items()))
    (p/'normalized.json').write_text(json.dumps(list(result.values()),ensure_ascii=False,separators=(',',':'),allow_nan=False),'utf-8')
