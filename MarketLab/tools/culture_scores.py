"""Quantitative indicators. Narrative evidence stays available but has no numerical weight."""
from bisect import bisect_left, bisect_right
from collections import defaultdict
import csv
from datetime import date
from math import isfinite, log1p
from pathlib import Path
import re
from statistics import mean, median

DATA = Path(__file__).resolve().parents[1]/'data'
TECH_WEIGHTS={'rd':25,'research':25,'jobs':10,'techReview':20,'github':20}
DREAM_WEIGHTS={'outlook':40,'recommend':30,'culture':30}
TECH_TITLE=re.compile(r'\b(engineer(?:s|ing)?|developer|scientist|programmer|devops|SRE|(?:software|systems?|cloud|enterprise|data|solutions?) architect)\b',re.I)
EXCLUDE_TITLE=re.compile(r'\b(sales|business development|real estate|talent|recruiter|account executive)\b',re.I)
# Additional employer names verified against the 2026 review archive. No fuzzy matches.
MORE={'Chipotle':'CMG','Cisco':'CSCO','Costco Wholesale':'COST','Cracker Barrel':'CBRL',
      "Domino's":'DPZ','General Motors (GM)':'GM','Hilton':'HLT','IBM':'IBM',
      'Marriott International':'MAR','Meta':'META','T-Mobile':'TMUS','Uber':'UBER','Verizon':'VZ'}


def technical_reviews(records,samples,base):
    employers={v['name']:cik for cik,v in samples.items()}
    employers.update({name:base[t][1] for name,t in MORE.items()})
    groups=defaultdict(dict)
    staff=defaultdict(dict)
    for r in records:
        name=r['employerName']
        job=r['jobTitle']
        if name not in employers or not r['reviewDateTime'].startswith('2026-') or not r['reviewId']:
            continue
        a,b=r['ratingCultureAndValues'],r['ratingCareerOpportunities']
        outlook,rec=r['ratingBusinessOutlook'],r['ratingRecommendToFriend']
        if outlook in ('POSITIVE','NEUTRAL','NEGATIVE') and rec in ('POSITIVE','NEGATIVE') and a in ('1','2','3','4','5'):
            staff[name][r['reviewId']]=(outlook=='POSITIVE',rec=='POSITIVE',int(a),r['reviewDateTime'][:10])
        if not TECH_TITLE.search(job) or EXCLUDE_TITLE.search(job):
            continue
        if a in ('1','2','3','4','5') and b in ('1','2','3','4','5'):
            groups[name][r['reviewId']]=(int(a),int(b),r['reviewDateTime'][:10])
    baseline=mean((a+b)/2 for group in groups.values() for a,b,_ in group.values())
    result={}
    for name,group in groups.items():
        n=len(group)
        if n<5:
            continue
        a,b,days=zip(*group.values())
        rating=(mean(a)+mean(b))/2
        shrunk=(rating*n+baseline*10)/(n+10)
        result[employers[name]]=dict(name=name,n=n,first=min(days),last=max(days),culture=round(mean(a),3),
            career=round(mean(b),3),average=round(rating,3),score=round((shrunk-1)*25,2))
    small={}
    for name,group in staff.items():
        if len(group)<20: continue
        outlook,rec,culture,days=zip(*group.values())
        small[employers[name]]=dict(name=name,n=len(group),first=min(days),last=max(days),
            outlook=round(mean(outlook)*100,3),recommend=round(mean(rec)*100,3),culture=round(mean(culture),3))
    return result,round(baseline,4),small


def github_component(g):
    n=g['participants']
    if n<5:
        return None
    # Smooth both proportions towards 1/2 with 10 pseudo-observations.
    continuity=(g['repeat']+5)/(n+10)
    interest=(g['observers']+5)/(g['observers']+n+10)
    return round(100*(0.6*continuity+0.4*interest),2)


def github_data(base):
    result={}
    seen=set()
    with (DATA/'culture-github.csv').open(encoding='utf8',newline='') as f:
        for item in csv.DictReader(f):
            t,cik,org=(item.pop(k) for k in ('ticker','cik','org'))
            if (base[t][1]!=cik or cik in result or org.lower() in seen
                    or not re.fullmatch(r'[a-zA-Z0-9-]+',org)):
                raise ValueError('GitHub roster mismatch: '+t)
            seen.add(org.lower())
            g={k:int(v) for k,v in item.items()}
            assert min(g.values())>=0 and g['repeat']<=g['participants']<=g['pushes']+g['opened_pr']
            assert g['observers']<=g['stars']+g['forks']
            result[cik]=dict(org=org,score=github_component(g),**g)
    return result


def peer_groups(market,rows,values):
    """Each issuer gets one observation, even if several share classes are listed."""
    buckets=defaultdict(dict)
    def keys(t):
        m=market[t]
        return [('industry',m.get('industry')),('sector',m.get('sector')),('all','全体')]
    for t,x in values.items():
        cik=rows[t]['cik']
        if cik:
            for k in keys(t):
                if k[1]:
                    buckets[k][cik]=x
    groups={k:sorted(b.values()) for k,b in buckets.items() if len(b)>=20}
    for t in values:
        for k in keys(t):
            if k in groups:
                yield t,k,groups[k]
                break


def benchmarks(market,rows):
    ratios={t:r['investment']['ratio'] for t,r in rows.items()
            if (r.get('investment',{}).get('ratio') or 0)>0}
    return {t:dict(group=group,label=label,median=round(median(xs),4),n=len(xs))
            for t,(group,label),xs in peer_groups(market,rows,ratios)}


def allocation_pair(facts):
    """Require comparable annual periods within a single filing, including its prior column."""
    if len(facts)!=6:
        return None
    tags={}
    values={'current':{},'prior':{}}
    accession,currency,end,prior=facts[0][:4]
    if not (accession and currency and end and prior):
        return None
    if not 350<=(date.fromisoformat(end)-date.fromisoformat(prior)).days<=380:
        return None
    for acc,ccy,fy,prev,period,day,key,tag,unit,x in facts:
        if ((acc,ccy,fy,prev)!=(accession,currency,end,prior) or unit!=currency
                or period not in values or day!=(end if period=='current' else prior)
                or key not in ('rd','sales','op') or key in values[period]
                or not tag or tags.setdefault(key,tag)!=tag or x is None or not isfinite(x)):
            return None
        values[period][key]=x
    pair=dict(currentEnd=end,priorEnd=prior)
    for period,v in values.items():
        cost=v['sales']-v['op']
        if v['sales']<0 or cost<=0 or not 0<=v['rd']<=cost:
            return None
        pair[period]=round(100*v['rd']/cost,4)
    pair['floor']=min(pair['current'],pair['prior'])
    return pair


def add_allocations(db,market,rows):
    facts=defaultdict(list)
    for cik,*item in db.execute("""select cik,accession,currency,fiscal_end,comparison_end,
            comparison,period_end,field,tag,unit,value from finance_filing_values
            where period_type='FY' and field in ('rd','sales','op')""").fetchall():
        facts[cik].append(item)
    pairs={}
    for t,r in rows.items():
        r.pop('allocation',None)
        inv=r.get('investment')
        group=facts.get(r['cik'])
        if not inv or not group or not (inv.get('url') or '').endswith('/'+group[0][0]+'-index.htm'):
            continue
        pair=allocation_pair(group)
        if pair and pair['currentEnd'][:7]==inv['day']:
            pairs[t]=pair
    # Midrank percentile. No imputation when a year or a peer group is unavailable.
    floors={t:p['floor'] for t,p in pairs.items()}
    for t,(group,label),xs in peer_groups(market,rows,floors):
        x=floors[t]
        rank=50*(bisect_left(xs,x)+bisect_right(xs,x))/len(xs)
        rows[t]['allocation']=dict(**pairs[t],group=group,label=label,n=len(xs),score=round(rank,1))


def mission_surveys(base):
    result={}
    urls=set()
    with (DATA/'culture-mission.csv').open(encoding='utf8',newline='') as f:
        for item in csv.DictReader(f):
            t,cik,url=item['ticker'],item['cik'],item['url']
            if (not cik or base[t][1]!=cik or cik in result or url in urls
                    or not re.fullmatch(r'https://www\.comparably\.com/companies/[a-z0-9-]+/mission',url)):
                raise ValueError('Review mission survey mapping: '+t)
            urls.add(url)
            # A genuine 0% is valid. A table with no responses is left blank.
            answers={k:int(item[k+'_pct']) for k in ('motivated','invested','stay') if item[k+'_pct']}
            if not all(0<=x<=100 for x in answers.values()):
                raise ValueError('Review mission survey answers: '+t)
            result[cik]=dict(name=item['employer'],url=url,checked=date.fromisoformat(item['checked']).isoformat(),**answers)
    return result


def weighted(parts,weights):
    valid={k:v for k,v in parts.items() if v is not None}
    if not valid:
        return None
    total=sum(weights[k] for k in valid)
    return dict(value=round(sum(weights[k]*v for k,v in valid.items())/total,1),parts=valid)


def scores(r,reference,repeat_baseline=None):
    r.pop('benchmark',None)
    ratio=r.get('investment',{}).get('ratio')
    rd=None
    if ratio is not None and reference:
        # Equal to industry median = 50. Compress extreme ratios from very low revenue.
        x=log1p(ratio)
        scale=log1p(reference['median'])
        if scale>0:
            rd=round(100*x/(x+scale),2)
            r['benchmark']=reference
    jobs=r.get('jobs',{})
    job_score=None
    if jobs.get('count',0)>=10:
        job_score=round(100*(jobs['eng']+5)/(jobs['count']+10),2)
    r['techScore']=weighted(dict(rd=rd,research=r.get('research',{}).get('share'),jobs=job_score,
        techReview=r.get('techReview',{}).get('score'),github=r.get('github',{}).get('score')),TECH_WEIGHTS)
    parts=(r['techScore'] or {}).get('parts',{})
    r['jointScore']=(round((parts['techReview']+parts['github'])/2,1)
                     if {'techReview','github'}<=parts.keys() else None)
    # Fixed comparisons never substitute another signal when one input is absent.
    h=r.get('github',{})
    n=h.get('participants',0)
    r['repeatScore']=r['practiceScore']=None
    if n>=5 and repeat_baseline is not None:
        r['repeatScore']=round((100*h['repeat']+10*repeat_baseline)/(n+10),2)
        if 'techReview' in parts and r['techReview'].get('n',0)>=5:
            r['practiceScore']=round((parts['techReview']+r['repeatScore'])/2,1)
    survey=r.get('survey',{})
    r['missionScore']=((survey['motivated']+survey['invested'])/2
                       if all(survey.get(k) is not None for k in ('motivated','invested')) else None)
    g=r.get('glass') or r.get('staffSample',{})
    # Keep one fixed definition across companies; do not add points for company PR.
    r['dreamScore']=None
    if all(g.get(k) is not None for k in DREAM_WEIGHTS):
        r['dreamScore']=weighted(dict(outlook=g['outlook'],recommend=g['recommend'],
            culture=round((g['culture']-1)*25,2)),DREAM_WEIGHTS)


def enrich(market,rows,base,voices):
    gh=github_data(base)
    rates=[100*g['repeat']/g['participants'] for g in gh.values() if g['participants']>=5]
    repeat_baseline=round(median(rates),4) if rates else None
    surveys=mission_surveys(base)
    pride={}
    with (DATA/'culture-pride.csv').open(encoding='utf8',newline='') as f:
        for item in csv.DictReader(f):
            r=rows[item['ticker']]
            if not r['sec']['url'].endswith(item['accession']+'-index.htm'):
                raise ValueError('Review survey '+item['ticker'])
            pride[r['cik']]=item['text']
    refs=benchmarks(market,rows)
    for t,r in rows.items():
        cik=r['cik']
        for key in ('github','techReview','pride','survey'):
            r.pop(key,None)
        if cik in gh: r['github']=gh[cik]
        if cik in voices: r['techReview']=voices[cik]
        if cik in pride: r['pride']=pride[cik]
        if cik in surveys: r['survey']=surveys[cik]
        scores(r,refs.get(t),repeat_baseline)
    return repeat_baseline


CSV_KEYS='技術オタク度_100 ロマン_100 技術採用項目数 研究開発費率換算 研究開発人員比換算 求人換算 技術職評価換算 GitHub換算 比較対象 比較企業数 売上比中央値% 業績見通し肯定% 技術職口コミ件数 技術職文化 技術職成長機会 技術職口コミ開始 技術職口コミ終了 GitHub組織 GitHub参加 複数月参加 Push回数 PR新規件数 開発参加外のスターかフォーク数 スター件数 フォーク件数 GitHub期間 GitHub出典 職種別または別標本出典 誇りに関する会社調査 ロマン別標本件数 ロマン別標本の推奨率% ロマン別標本の文化'.split()


CSV_KEYS+='技術職と開発継続_100 GitHub継続率補正後% 2期の研究配分_100 研究開発費の費用比下限% 費用比前期末 前期費用比% 費用比当期末 当期費用比% 費用比比較対象 費用比比較企業数 理念と目標_100 理念が動機% 目標への関与% 使命が在籍の主な理由% 社員調査勤務先 社員調査確認日 社員調査URL'.split()


def csv_scores(r):
    s=r['techScore'] or {}
    parts=s.get('parts',{})
    b,v,g=(r.get(k,{}) for k in ('benchmark','techReview','github'))
    other=r.get('staffSample',{})
    a,u=r.get('allocation',{}),r.get('survey',{})
    return [s.get('value'),(r['dreamScore'] or {}).get('value'),len(parts) or '',
            *(parts.get(k) for k in TECH_WEIGHTS),b.get('label'),b.get('n'),b.get('median'),r.get('glass',other).get('outlook'),
            *(v.get(k) for k in ('n','culture','career','first','last')),
            *(g.get(k) for k in ('org','participants','repeat','pushes','opened_pr','observers','stars','forks')),
            '2026-04-01 / 2026-06-30 UTC' if g else '','https://github.com/'+g['org'] if g else '',
            'https://www.kaggle.com/datasets/scrapifier/glassdoor-employee-reviews-top-us-employers' if v or other else '',
            r.get('pride'),other.get('n'),other.get('recommend'),other.get('culture'),
            r['practiceScore'],r['repeatScore'],
            *(a.get(k) for k in ('score','floor','priorEnd','prior','currentEnd','current','label','n')),
            r['missionScore'],*(u.get(k) for k in ('motivated','invested','stay','name','checked','url'))]
