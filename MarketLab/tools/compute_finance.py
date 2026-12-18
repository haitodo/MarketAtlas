"""Deterministic public financial screen. All percentages use 0–100, fractions 0–1."""
if __package__:
    from .fundamentals import ROOT, TAGS, load_map, ASOF, POINT
else:
    from fundamentals import ROOT, TAGS, load_map, ASOF, POINT
from collections import Counter,defaultdict
import json,math,bisect
from pathlib import Path
SOURCE='SEC EDGAR Company Facts / Figurewell SEC XBRL'
INFO={}
def register(k,label,method,group='財務比率',status='derived',source=SOURCE,unit=None):
    INFO[k]=dict(label=label,method=method,group=group,status=status,source=source,unit=unit)
def observed(k,label,concept,notes='',year=True):
    method=('通期。' if year else '決算期末。')+notes+' XBRL '+' / '.join(TAGS[concept].split())
    register(k,label,method,'損益とCF' if year else '貸借対照表','reported')
RAW={
 'revenue':('売上高','sales'),'gross_profit':('売上総利益','gp'),'cogs':('売上原価','cogs'),
 'operating_income':('営業利益','op'),'net_income_common':('普通株主純利益','common'),
 'interest_expense':('支払利息','interest'),'capital_expenditure':('設備投資','capex'),
 'cash_from_operations':('営業CF','cfo'),'cash_taxes':('現金支払税','cashTax'),
 'depreciation_amortization':('減価償却等','da'),'stock_based_compensation':('株式報酬','sbc'),
 'rd_expense':('研究開発費','rd'),'labor_cost':('人件費','labor'),'related_party_revenue':('関連当事者売上','related'),
 'materials_cost':('原材料費','materials'),'energy_cost':('燃料・エネルギー費','energy'),
 'logistics_cost':('輸送費','freight'),'software_cloud_cost':('IT費用','it'),
 'stock_issuance_amount':('株式発行収入','issue'),'repurchase_amount':('自社株買い','repurchase'),
 'long_term_debt':('長期有利子負債','lt'),'unrestricted_cash':('現金・同等物','cash'),
 'debt_maturity_12m':('12カ月内元本','maturity'),'uncommenced_lease_commitment':('開始前リース','newlease'),
 'shares_outstanding':('期末普通株数','shares'),'diluted_weighted_shares':('希薄化後平均株数','diluted'),
 'eps_ttm_usd':('希薄化後EPS','eps'),
}
for k,(label,concept) in RAW.items():
    note={'cash':'制限現金込みの項目を除外。','capex':'有形固定資産を優先し、なければ生産用資産の取得支出を採用。正額に統一。','lt':'非流動分。開示によりファイナンスリース込み。','labor':'独立開示分。範囲は企業ごとに異なる。','interest':'非営業利息を優先。金融業を除外。','shares':'普通株数。複数記号の発行体を除外。'}.get(concept,'')
    observed(k,label,concept,note,concept not in POINT)
for key,label,tag in [('net_income_ttm_usd_m','純利益','net'),('tax_expense_ttm_usd_m','税金費用','tax'),('revenue_ttm_usd_m','通期売上高','sales')]:
    observed(key,label,tag,'通期末の12カ月分を百万米ドルで表示。')
register('market_cap_usd_m','時価総額','同一版の市況を百万米ドルに換算。価格の基準時刻不明。','株価評価','reported','Nasdaq Screener / zyhe16')
for k,label,method in [
 ('fcf_cfo_capex','FCF','営業CF − 設備投資（生産用資産取得を含む）'),
 ('fcf_ttm_usd_m','通期FCF','通期の営業CF − 設備投資、百万米ドル。'),
 ('sga','販管費','開示額。なければ一般管理費と販売・マーケティング費がともにある場合の合計。'),
 ('sales_marketing_cost','販売・広告費','販売・マーケティング費を優先し、単独の広告宣伝費のみの開示を含む。'),
 ('dividends_paid','配当支出','配当支出。総額優先、なければ普通株配当。'),
 ('ebitda','EBITDA','税引前利益＋支払利息＋減価償却費等。3項目がそろう非金融業。調整前。'),
 ('operating_income_usd_m_derived','営業利益換算','売上高 × 営業利益率 ÷ 100、百万米ドル。'),
 ('revenue_per_employee_usd_derived','1人当たり売上','通期売上高 ÷ 従業員数。従業員の計測日と決算期のずれあり。'),
 ('operating_income_per_employee_usd_derived','1人当たり利益','通期営業利益 ÷ 従業員数。従業員の計測日と決算期のずれあり。'),
 ('one_point_margin_gain_usd_m_derived','利益率1ptの増益','通期売上高 × 1%。売上一定の感応度、百万米ドル。')]:
    register(k,label,method,'損益とCF',source=SOURCE+(' / CompaniesMarketCap' if 'employee' in k else ''))
for k,label,method in [
 ('revenue_yoy_pct','増収率','売上高の前年比。前年が正、同じ売上タグを使う。'),
 ('operating_margin_pct','営業利益率','営業利益 ÷ 売上高'),
 ('net_margin_pct_derived','純利益率','純利益 ÷ 売上高'),
 ('fcf_margin_pct_derived','FCF率','（営業CF − 設備投資）÷ 売上高'),
 ('rd_intensity','研究開発費率','研究開発費 ÷ 売上高'),
 ('rd_revenue_pct','R&D売上比','研究開発費 ÷ 売上高。rd_intensity と同値。'),
 ('sbc_revenue_pct','株式報酬比率','株式報酬 ÷ 売上高'),
 ('asset_turnover','資産回転率','売上高 ÷ 期首期末の平均総資産'),
 ('roe_pct','ROE','純利益 ÷ 期首期末の平均株主資本。いずれも正の資本に限定。'),
 ('eps_yoy_pct','EPS前年比','同一開示内の希薄化後EPS前年比。前年が正の企業。'),
 ('shares_yoy_pct','株数前年比','同一開示内の期末普通株数の変化率。分割影響が含まれ得る。'),
 ('interest_coverage','利息カバー','（税引前利益＋支払利息）÷ 正の支払利息。非金融業。'),
 ('working_capital_days','運転資本日数','売上債権回収日数＋棚卸日数−買入債務支払日数。365日、期首期末の平均残高。売上と原価は正。'),
 ('nwc_change','運転資本増減','非現金営業運転資本（売上債権＋棚卸資産−仕入債務）の前年差。3項目両期必須。'),
 ('roic_pct','ROIC','営業利益 × (1−実効税率) ÷ 期首期末平均の（株主資本＋開示有利子負債−現金）。非金融、税率0〜100%、投下資本正。'),
 ('roic_incremental','追加ROIC','税引後営業利益の前年差 ÷ 投下資本の前年差。非金融、投下資本増加時、前年と当年の負債区分を揃える。')]:
    register(k,label,method)
for k,label,method in [
 ('enterprise_value','簡易EV','時価総額＋開示有利子負債−現金・同等物。優先株・非支配持分の加算を含まない簡易定義'),('pb_ratio','PBR','時価総額 ÷ 正の株主資本'),('pe_trailing','実績PER','時価総額 ÷ 通期純利益（正）'),
 ('psr_derived','PSR','時価総額 ÷ 通期売上高（正）'),
 ('psr_percentile_peer','同業PSR順位','Nasdaqの同じ業種内でPSRの低い方から平均順位を0〜100で表示。重複発行体を除き5社以上の業種。'),
 ('fcf_yield_pct','FCF利回り','通期FCF ÷ 時価総額'),
 ('one_point_gain_market_cap_pct_derived','増益額 / 時価総額','通期売上高 × 1% ÷ 時価総額。株価上昇率とは異なる。'),
 ('net_debt_market_cap_pct_derived','純負債 / 時価総額','開示純有利子負債 ÷ 時価総額')]:
    register(k,label,method+'。市況と決算には時点差あり。','株価評価',source=SOURCE+' / Nasdaq Screener')
for k,label,method in [
 ('short_term_debt','短期有利子負債','流動有利子負債総額、または短期借入（なければCP）と長期借入流動分のうち明示された合計。'),
 ('gross_interest_bearing_debt','開示有利子負債','直接開示総額、または長期部分と開示短期分の合計。長期負債総額と短期借入の組み合わせも使用。金融を除外。'),
 ('net_interest_bearing_debt','純有利子負債','開示有利子負債 − 現金・同等物'),('net_cash_usd_m','ネット現金','現金・同等物 − 開示有利子負債、百万米ドル。'),
 ('net_debt_usd_m_derived','純負債','開示有利子負債 − 現金・同等物、百万米ドル。'),
 ('debt_equity_ratio','負債資本倍率','開示有利子負債 ÷ 正の株主資本'),
 ('fcf_debt_ratio','FCF / 有利子負債','FCF ÷ 開示有利子負債（正）'),
 ('net_debt_ebitda','純負債 / EBITDA','純有利子負債 ÷ EBITDA（正）'),
 ('debt_ebitda_ratio','負債 / EBITDA','開示有利子負債 ÷ EBITDA（正）'),
 ('lease_liabilities','開示リース負債','認識済みリース負債。区分別に総額か流動・非流動両方の合計がある分のみ。'),
 ('pension_deficit','年金積立不足','給付債務の積立状況の負の部分を正額に変換。')]:
    register(k,label,method+' 開示範囲により一部の債務が含まれない場合あり。','負債と返済力')
for k,label,unit,method in [
 ('q_sales','四半期売上','USD','収録した10-Qの単独四半期売上高'),
 ('q_op_margin','四半期営業利益率','percent','四半期営業利益 ÷ 四半期売上高'),
 ('q_yoy','四半期増収率','percent','前年同四半期比。同じ売上タグで比較'),
 ('q_margin_delta','利益率変化','percentage points','四半期営業利益率の前年同四半期差'),
 ('gross_margin','粗利率','percent','売上総利益 ÷ 売上高'),('cfo_margin','営業CF率','percent','営業CF ÷ 売上高'),
 ('equity_ratio','自己資本比率','percent','株主資本 ÷ 総資産'),('annual_assets','総資産','USD','決算期末の総資産'),
 ('annual_equity','株主資本','USD','決算期末の株主資本'),('annual_liab','負債合計','USD','決算期末の負債合計'),
 ('current_ratio','流動比率','percent','流動資産 ÷ 流動負債'),
 ('op_delta','営業利益率差','percentage points','通期営業利益率の前年差'),
 ('capex_sales','投資負担率','percent','設備投資 ÷ 売上高'),('labor_sales','人件費率','percent','独立開示した人件費 ÷ 売上高'),
 ('buyback_yield','買戻額 / 時価総額','percent','自社株買い支出 ÷ 時価総額')]:
    register(k,label,method,'四半期比較' if k.startswith('q_') else '補足財務',unit=unit)

def total(*args):
    return sum(args) if all(x is not None for x in args) else None
def sub(a,b):
    return a-b if a is not None and b is not None else None
def div(a,b,factor=1):
    return a/b*factor if a is not None and b is not None and b>0 else None
def mul(a,b):
    return None if a is None or b is None else a*b
def either(a,b):return a if a is not None else b
def partial(a,b):return total(a,b) if a is not None and b is not None else either(a,b)
def pct(a,b):return div(a,b,100)
def ratio(a,b):return pct(sub(a,b),b)
def fields(data):
    v={k:x[0] for k,x in data.items()}
    for key in ['capex','dividend','repurchase']:
        if key in v:v[key]=abs(v[key])
    if v.get('interest',0)<0:v.pop('interest')
    if v.get('sales',0)<0:v.pop('sales')
    st=either(v.get('st'),v.get('cp'))
    short=either(v.get('curdebt'),partial(v.get('ltcurrent'),st))
    debt=either(v.get('debt'),either(total(v.get('lt'),short),total(v.get('ltall'),st)))
    if debt is not None and debt<0:debt=None
    opLease=either(v.get('opLease'),total(v.get('opLeaseCur'),v.get('opLeaseNon')))
    finLease=either(v.get('finLease'),total(v.get('finLeaseCur'),v.get('finLeaseNon')))
    v.update(short=short,gross=debt,nd=sub(debt,v.get('cash')),lease=partial(opLease,finLease),
        fcf=sub(v.get('cfo'),v.get('capex')),ebit=total(v.get('pretax'),v.get('interest')),
        capital=sub(total(v.get('equity'),debt),v.get('cash')),nwc=sub(total(v.get('ar'),v.get('inventory')),v.get('ap')))
    rate=div(v.get('tax'),v.get('pretax'))
    if rate is not None and 0<=rate<=1:v['nopat']=mul(v.get('op'),1-rate)
    return v

def values(m,a,q,extra,classes):
    v=extra.copy()
    cap=m['cap']
    v['market_cap_usd_m']=div(cap,1e6)
    if q:
        z=fields(q['current']);b=fields(q['prior'])
        if q['currency']=='USD':v['q_sales']=z.get('sales')
        v['q_op_margin']=pct(z.get('op'),z.get('sales'))
        if q['current'].get('sales',[None,None])[1]==q['prior'].get('sales',[None,None])[1]:
            v['q_yoy']=ratio(z.get('sales'),b.get('sales'))
            v['q_margin_delta']=sub(v.get('q_op_margin'),pct(b.get('op'),b.get('sales')))
    if not a and not q:return v
    stat=a or q
    cur=fields(stat['current']); prev=fields(stat['prior'])
    usd=stat['currency']=='USD'
    financial=m.get('sector') in ('Finance','Financials','Financial Services')
    x=cur.get;y=prev.get
    def avg(k,positive=False):
        if positive and (min(x(k) or 0,y(k) or 0)<=0):return None
        return div(total(x(k),y(k)),2)
    for k,(_,tag) in RAW.items():
        if not a and tag not in POINT:continue
        if k=='shares_outstanding' and classes!=1:continue
        if tag=='interest' and financial:continue
        if usd or tag in ('diluted','shares'):v[k]=x(tag)
    if usd:
        for k,t in [('annual_assets','assets'),('annual_equity','equity'),('annual_liab','liab'),('lease_liabilities','lease')]:v[k]=x(t)
        if x('pension') is not None:v['pension_deficit']=max(0,-x('pension'))
        v['pb_ratio']=div(cap,x('equity'))
        if not financial:
            v.update(enterprise_value=total(cap,x('nd')),short_term_debt=x('short'),gross_interest_bearing_debt=x('gross'),net_interest_bearing_debt=x('nd'),
                net_cash_usd_m=mul(x('nd'),-1e-6),net_debt_usd_m_derived=div(x('nd'),1e6),net_debt_market_cap_pct_derived=pct(x('nd'),cap))
    if not financial:v['debt_equity_ratio']=div(x('gross'),x('equity'))
    v.update(equity_ratio=pct(x('equity'),x('assets')),current_ratio=pct(x('current'),x('currentLiab')))
    if not a:return v
    sales=x('sales')
    same=lambda k:stat['current'].get(k,[None,None])[1]==stat['prior'].get(k,[None,None])[1]
    if same('sales'):
        v['revenue_yoy_pct']=ratio(sales,y('sales'))
        v['op_delta']=sub(pct(x('op'),sales),pct(y('op'),y('sales')))
    if same('eps'):v['eps_yoy_pct']=ratio(x('eps'),y('eps'))
    if classes==1:v['shares_yoy_pct']=ratio(x('shares'),y('shares'))
    for name,t in [('operating_margin_pct','op'),('net_margin_pct_derived','net'),('fcf_margin_pct_derived','fcf'),('rd_intensity','rd'),('rd_revenue_pct','rd'),('sbc_revenue_pct','sbc'),('cfo_margin','cfo'),('gross_margin','gp'),('capex_sales','capex'),('labor_sales','labor')]:
        v[name]=pct(x(t),sales)
    v['asset_turnover']=div(sales,avg('assets',True))
    v['roe_pct']=pct(x('net'),avg('equity',True))
    if usd:
        v.update(revenue_ttm_usd_m=div(sales,1e6),net_income_ttm_usd_m=div(x('net'),1e6),tax_expense_ttm_usd_m=div(x('tax'),1e6),
            operating_income_usd_m_derived=div(mul(sales,v['operating_margin_pct']),1e8),
            fcf_cfo_capex=x('fcf'),fcf_ttm_usd_m=div(x('fcf'),1e6),fcf_yield_pct=pct(x('fcf'),cap),pe_trailing=div(cap,x('net')),
            psr_derived=div(cap,sales),one_point_margin_gain_usd_m_derived=div(sales,1e8),one_point_gain_market_cap_pct_derived=div(sales,cap),
            revenue_per_employee_usd_derived=div(sales,v.get('employees')),operating_income_per_employee_usd_derived=div(x('op'),v.get('employees')),
            buyback_yield=pct(x('repurchase'),cap),dividends_paid=x('dividend'),sga=either(x('sga'),total(x('ga'),x('selling'))),
            sales_marketing_cost=either(x('selling'),x('advert')),nwc_change=sub(x('nwc'),y('nwc')))
    if not financial:
        ebitda=total(x('ebit'),x('da'))
        if usd:v['ebitda']=ebitda
        v.update(interest_coverage=div(x('ebit'),x('interest')),fcf_debt_ratio=pct(x('fcf'),x('gross')),
            net_debt_ebitda=div(x('nd'),ebitda),debt_ebitda_ratio=div(x('gross'),ebitda),
            working_capital_days=total(div(avg('ar'),sales,365),div(sub(avg('inventory'),avg('ap')),x('cogs'),365)))
        if all(same(t) for t in ('st','curdebt','cp','ltcurrent','ltall','lt','debt')) and avg('capital',True):
            v['roic_pct']=pct(x('nopat'),avg('capital',True))
            v['roic_incremental']=pct(sub(x('nopat'),y('nopat')),sub(x('capital'),y('capital')))
    return v
def check_units(t,v,note):
    diluted=v.get('diluted_weighted_shares')
    eps=v.get('eps_ttm_usd')
    ni=v.get('net_income_common') or (v.get('net_income_ttm_usd_m') or 0)*1e6
    def different_scale(x,y):
        if not x or not y:return False
        scale=max(abs(x/y),abs(y/x))
        return any(.45*factor<=scale<=2.2*factor for factor in (1000,1e6))
    if diluted and eps and ni and different_scale(eps*diluted,ni):
        v.pop('diluted_weighted_shares',None)
        note.append('希薄化株数はEPSとの桁不整合で保留')
    if v.get('shares_outstanding') and different_scale(v['shares_outstanding'],v.get('diluted_weighted_shares')):
        v.pop('shares_outstanding',None);v.pop('shares_yoy_pct',None)
        note.append('普通株数の単位確認中')
    if t=='UPC':
        # The as-filed amounts conflict with both EPS x shares and reported market scale.
        for k in list(v):
            if INFO[k].get('source','').startswith(SOURCE):v.pop(k)
        note.append('EPS・純利益・資産の単位に疑義があり財務値を保留')
def load(path):
    return json.loads(Path(path).read_text('utf8'))
def prep(folder):
    cache=folder/'financial'
    market=load(ROOT/'data/market.json')['rows']
    sec=load_map(cache)
    statements={(a['cik'],'Q' if a['form']=='10-Q' else 'FY'):a for a in load(cache/'normalized.json')}
    classes=Counter(sec[m['ticker']][0] for m in market if m['ticker'] in sec)
    extra=defaultdict(dict)
    series=[]
    managers=[]
    for fp,group in [('prices/prices.json','日足・リスク'),('extras/extra.json','空売り'),('financial/ownership.json','保有・人材')]:
        if not (folder/fp).is_file():
            print('WARNING input missing',fp)
            continue
        obj=load(folder/fp)
        for k,meta in obj['metrics'].items():INFO[k]={**meta,'group':group}
        for sym,nums in obj['rows'].items():extra[sym].update(nums)
        series.extend(obj.get('series',[]))
        managers.extend(obj.get('managers',[]))
    rows=[]
    peers=defaultdict(dict)
    for m in market:
        t=m['ticker']
        cik,issuer=sec.get(t,(None,None))
        a=statements.get((cik,'FY'));q=statements.get((cik,'Q'))
        selected=a or q
        v=values(m,a,q,extra[t],classes.get(cik,0))
        note=[]; url=None
        if selected:
            filing=selected['adsh']
            url=f"https://www.sec.gov/Archives/edgar/data/{cik}/{filing.replace('-','')}/{filing}-index.htm"
            note.append(('通期' if a else '年次未取得。貸借対照表は四半期末')+'・'+selected['currency']+'建て')
            if selected['currency']!='USD':note.append('外貨のまま比率を算出し、USD金額は除外')
            if q:note.append('単独四半期 '+q['end'][:7])
            if classes[cik]>1:note.append('複数記号で同じ発行体の財務を共有')
        else:note.append('対応する年次・四半期の数値がありません' if cik else 'SEC発行体番号の対応が未確定です')
        check_units(t,v,note)
        nums={k:float(n) for k,n in v.items() if n is not None and math.isfinite(n)}
        obj=dict(ticker=t,cik=f'{cik:010}' if cik else None,issuer=issuer,end=(selected['end'][:7] if selected else None),
            filed=selected and selected['filed'],form=selected and selected['form'],url=url,note='。'.join(note)+'。',values=nums)
        rows.append(obj)
        if m['industry'] and 'psr_derived' in nums and cik:peers[m['industry']].setdefault(cik,nums['psr_derived'])
    for m,r in zip(market,rows):
        if 'psr_derived' not in r['values'] or not m['industry']:continue
        pop=peers[m['industry']]
        if len(pop)<5:continue
        vals=sorted(pop.values());n=pop[int(r['cik'])]
        r['values']['psr_percentile_peer']=50*(bisect.bisect_left(vals,n)+bisect.bisect_right(vals,n))/len(vals)
    return rows,statements,series,managers

