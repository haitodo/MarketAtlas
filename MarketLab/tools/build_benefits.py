"""Build the all-listing screen offline from SEC filing extracts and the original 75."""
from pathlib import Path
from datetime import date
import collections,duckdb,gzip,json,sys,csv,math,re
from benefit_finance import build,fetch
from benefit_windows import windows
from pack_signals import labels,cite
root=Path(__file__).resolve().parents[1]
data=root/'data'
annual={'10-K','20-F','40-F'}
struct=['売却・分離','外注','人員再編','買収・統合','集計範囲']
confirmed={'数値報告','定性報告','AI関連売上'}
mapped={'具体的な業務':'社内導入','社内利用に言及':'社内導入','AI需要':'AI需要','製品・顧客':'製品・顧客',
        '計画・可能性':'計画・検討','導入未確認':'導入未確認','リスク・制度':'リスク・制度'}
def original(v):
    kind={'定量報告':'数値報告','定性報告':'定性報告'}.get(v['impact'],mapped[v['kind']])
    def pick(topic):
        x=next((q for q in v['quotes'] if q['topic']==topic),None)
        if not x:return None
        s=v['sources'][x['ref']]
        press='公開転載' not in s['title']
        return dict(tag=topic,text=x['text'],f=('株主書簡' if v['ticker']=='MSFT' else '決算発表') if press else v['form'],
                    a='' if press else v['accession'],d=s['date'],u=s['url'],via='75')
    return dict(kind=kind,note=v['ai'],other=v['other'],primary=pick('AI') or pick('他要因'),secondary=pick('他要因'),tags=v['tags'])
def compile_review(r,records,custom,prior):
    org={};auto=[];seen=set()
    items=sorted(records,key=lambda l:l[2],reverse=True)
    target=(r['url'] or '').split('/')[-1][:20]
    for row in items:
        cik,a,day,form,period,n,src,k,score,text,other=row
        if a in seen:continue
        seen.add(a)
        if text:auto.append((score+int(a==target)*1.3,day,a,k,cite(row[:7],text,'AI')))
        for tag,(strength,txt) in other.items():
            if tag not in org or (strength,day)>(org[tag][0],org[tag][1]['d']):
                org[tag]=[strength,cite(row[:7],txt,tag)]
    chosen=custom or (original(prior) if prior else None)
    top=max(auto,key=lambda z:z[:3]) if auto else None
    if chosen:
        kind=chosen['kind'];primary=chosen['primary'];note=chosen['note'];caution=chosen['other']
    else:
        kind=labels[top[3]] if top else ('関連語なし' if items else '本文未取得')
        primary=top[4] if top else (cite(items[0][:7],'','資料') if items else None)
        note='';caution=''
    tags=set(prior['tags'] if prior else [])
    if custom and custom['flag']:tags.add(custom['flag'])
    # Isolate organizational changes from simple changes in price/volume. Keep lower
    # confidence references in the evidence table but do not treat them as actual actions.
    snippets=[]
    if chosen and chosen.get('secondary') and chosen['secondary']!=primary:snippets.append(chosen['secondary'])
    if prior and custom:
        prev=original(prior)
        if prev['secondary']:snippets.append(prev['secondary'])
        if prev['other'] not in caution:caution+=' '+prev['other']
    for tag,(strength,item) in sorted(org.items(),key=lambda q:-q[1][0]):
        if tag=='人員再編' and 'Korean severance plan to a defined contribution plan' in item['text']:continue
        if tag=='外注' and ('outsourced semiconductor assembly and test providers' in item['text'] or 'dependent on the trend in outsourcing' in item['text']):continue
        if tag=='売却・分離' and 'divestments of financial assets' in item['text']:continue
        if tag=='人員再編' and re.search('staffing fees reduced for any under-staffing',item['text'],re.I):
            if r['ticker']=='TSSI':snippets.append({**item,'tag':'契約条件'})
            continue
        if tag=='売却・分離' and re.search('adjusted to exclude the impact of acquisitions and divestitures',item['text'],re.I):continue
        if (strength>=4 or (tag=='外注' and strength>=3)) and (tag!='売却・分離' or re.search('divest|sold |spin.off|discontinued operations|sale of|dispos',item['text'],re.I)):
            if tag=='買収・統合' and re.search('real estate in|purchase[d]? property|acquisition of real estate|property and equipment|acquired technology amortization',item['text'],re.I):continue
            tags.add(tag)
            if not any(item['text']==s['text'] or tag==s['tag'] for s in snippets):snippets.append(item)
    if custom and custom.get('flag') and not custom.get('secondary') and custom['flag'] in org and not any(x['tag']==custom['flag'] for x in snippets):
        snippets.append(org[custom['flag']][1])
    add=None
    if primary:
        add=next((item[4] for item in sorted(auto,key=lambda x:x[:3],reverse=True) if item[2]!=primary['a'] and item[0]>25 and item[4]['text']!=primary['text']),None)
    event=primary['d'] if primary and len(primary['d'])==10 else prior['filed'] if prior else None
    if primary and primary['f']=='株主書簡' and prior:event=prior['filed']
    actual=[k for k in struct if k in tags]
    r.update(kind=kind,reviewed=bool(chosen),prior75=prior!=None,note=note,caution=caution,
             primary=primary,extra=add,examples=snippets,tags=actual+sorted(tags-set(struct)),caution_n=len(actual) if primary else None,
             n_docs=len(seen),annual_match=target in seen and r['form'] in annual,
             n_annual=len({x[1] for x in items if x[3] in annual}),event_date=event,
             recent=items[0][2] if items else event,
             filings=[dict(a=x[1],f=x[3],d=x[2],via=x[6]) for x in items])
    prefix='q' if r['q_end'] and (not r['a_end'] or r['q_end']>=r['a_end']) else 'a'
    for name in ['end','sales','margin','delta','profit']:r['latest_'+name]=r[prefix+'_'+name]
    r['latest_freq']='四半期' if prefix=='q' else '通期'
    r['improving']=bool(r['latest_end'] and r['latest_sales']>0 and r['latest_margin']>0 and r['latest_delta']>=.5)
    r['lag_days']=(date.fromisoformat(event)-r['latest_end']).days if event and r['latest_end'] else None
    r['candidate']=bool(r['improving'] and r['lag_days'] is not None and r['lag_days']<=90 and r['kind'] in confirmed and r['gap']!=None and r['gap']<=-10)
    r['direct']=kind in confirmed
    return r
def compile_all(db):
    old={t:json.loads(x) for t,x in db.execute("select ticker,detail from review_payload").fetchall()}
    review=json.loads((data/'reviewed-market.json').read_bytes())
    docs=json.loads(gzip.decompress((data/'market-passages.json.gz').read_bytes()))
    groups=collections.defaultdict(list)
    for row in docs:groups[row[0]].append(row)
    rows=fetch(db)
    impact_review=json.loads((data/'alternative-review.json').read_bytes())
    for r in rows:
        compile_review(r,groups[r['cik']],review.get(r['cik']),old.get(r['ticker']))
        r['qualifier'],r['interpretation']=impact_review.get(r['ticker'],['',''])
    for x in ['reviewed','direct','improving','candidate','annual_match']:
        print(x,sum(bool(v[x]) for v in rows))
    print('candidates',[v['ticker'] for v in rows if v['candidate']])
    print('kind',dict(collections.Counter(v['kind'] for v in rows)))
    return rows,docs
def serialize(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(',',':'),default=str,allow_nan=False)
def save(db,rows,docs):
    # Read JSON through parameters to avoid external file access in the application.
    db.execute("""create or replace table benefit_disclosures as
       select j->>0 as cik,j->>1 as accession,j[2]::date filed,j->>3 as form,j->>4 as period,
        j[5]::int characters,j->>6 as corpus,j->>7 as signal,j->>9 as excerpt,j[10] as flags
        from (select unnest(?::json[]) as j)""",[[serialize(d) for d in docs]])
    db.execute("""create or replace table benefit_payload as
        select detail->>'ticker' as ticker, detail from (select unnest(?::json[]) as detail)
        order by ticker""",[[serialize(r) for r in rows]])
    db.execute("""create or replace view benefit_screen as
        select b.*,p.detail->>'kind' as evidence_kind,(p.detail->>'reviewed')::boolean as reviewed,
        (p.detail->>'n_docs')::int as filing_count,(p.detail->>'annual_match')::boolean annual_match,
        p.detail->>'note' as finding,p.detail->>'caution' as caution,p.detail->>'interpretation' as interpretation,p.detail->'tags' as flags,
        (p.detail->>'caution_n')::int structural_flags,p.detail->'primary' as evidence,
        (p.detail->>'lag_days')::int lag_days,(p.detail->>'event_date')::date event_date,(p.detail->>'return_20d')::double as return_20d,
        (p.detail->>'excess_20d')::double as excess_20d,(p.detail->>'latest_end')::date as latest_end,
        (p.detail->>'latest_sales')::double as latest_sales,(p.detail->>'latest_delta')::double as latest_delta,
        (p.detail->>'latest_margin')::double as latest_margin,(p.detail->>'candidate')::boolean as candidate
        from benefit_fundamentals b join benefit_payload p using(ticker);
        create or replace view benefit_prices as
        select ticker, j[0]::int as offset_day,j[1]::date as trading_date,j[2]::double as stock,
               j[3]::double as sector_median,j[4]::int as peers
        from (select ticker,unnest((detail->'path')::json[]) as j from benefit_payload)""")
    print(db.execute('select count(*),count(event_date),count(return_20d),count(excess_20d) from benefit_screen').fetchone())
    print(db.execute("select count(*),count(distinct accession),min(filed),max(filed),count(distinct cik) from benefit_disclosures").fetchone())
    fields=dict(ticker='銘柄',name='会社',cik='CIK',sector='セクター',candidate='初期候補',kind='根拠区分',reviewed='個別確認',n_docs='一括照合資料数',annual_match='年次提出番号一致',
      note='AIの根拠',caution='別要因の説明',qualifier='構造要因の判定',interpretation='初期候補の照合メモ',tags='他要因の記載',event_date='対象開示日',excerpt='原文抜粋',source='提出資料',other_source='他要因の資料',
      latest_freq='採用期間',latest_end='採用期末',lag_days='開示日－採用期末の日数',latest_sales='増収率%',latest_margin='営業利益率%',latest_delta='利益率前年差pt',
      q_end='四半期末',q_sales='四半期増収率%',q_delta='四半期利益率差pt',a_end='年次期末',a_sales='通期増収率%',a_delta='通期利益率差pt',
      staff='従業員増減%',sales_per_head='1人当たり増収率%',profit_per_head='1人当たり営業増益率%',fcf_margin='FCF率%',psr='PSR',peer_psr='推定PSR',gap='同業PSR乖離%',peer_group='比較群',peers='比較社数',implied_3y='3年逆算年率%',return_20d='開示後20営業日%',excess_20d='セクター差pt',last_60d='直近60日%')
    with (root/'market-ai-screen.csv').open('w',encoding='utf-8-sig',newline='') as f:
        out=csv.writer(f);out.writerow(fields.values())
        for r in sorted(rows,key=lambda r:(not r['candidate'],not r['reviewed'],r['ticker'])):
            x=r['primary'] or {}
            row={**r,'tags':' / '.join(r['tags']),'source':x.get('u'),'excerpt':x.get('text'),'other_source':' | '.join(dict.fromkeys(s['u'] for s in r['examples']))}
            def safe(v):
                if isinstance(v,float):return round(v,5)
                if isinstance(v,str) and v.lstrip().startswith(('=','+','-','@')):return "'"+v
                return v
            out.writerow([safe(row[k]) for k in fields])
if __name__=='__main__':
    db=duckdb.connect(str(root/'data/market_lab.duckdb'))
    db.execute("set threads=4;set memory_limit='3000MB';set preserve_insertion_order=false")
    db.execute('begin transaction')
    build(db)
    rows,docs=compile_all(db)
    if '--draft' not in sys.argv:windows(db,rows)
    else:
        for r in rows:r.update(path=[],excess_20d=None,return_20d=None)
    save(db,rows,docs)
    db.execute('commit;checkpoint')
    db.close()
