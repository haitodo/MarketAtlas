"""Build the offline, per-listing culture panel from public snapshots. Does not write to DuckDB."""
from collections import Counter, defaultdict
import csv
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import zipfile

import duckdb
from culture_jobs import summarize
from culture_filings import PATTERNS
from culture_scores import TECH_WEIGHTS, DREAM_WEIGHTS, CSV_KEYS, csv_scores, technical_reviews, enrich, add_allocations

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT/'data'
AS_OF = '2026-12-16'
PROFILE_SHA = '1dc5460377dc11673d4dff76682c2f71416c4aa68210deaf695fe2c7e47e7bfd'
SAMPLE_SHA = '019baefad47fecfdf813c446de68520c1f91e8a759167ade4c37e5a405ac8ba9'
GLASS = 'https://www.kaggle.com/datasets/scrapifier/glassdoor-company-profiles'
# Whitelists apply to the pinned snapshot only. Never join on ticker alone.
KNOWN = set("""IBM LOW META ADP HON SAP GM GE HPE BNY PGR UBER AIG DE BDX SAIC WDC AMD
EL GWW WM KEY AJG MDLZ ORLY ALIT HBAN UWMC BNS PPG OMF LNC SKYW ITUB ALK WLY ED LCID CNA
CTVA ALGT SOFI ITW FICO AXON CBSH IFF PEG COLD RGP SON JYNT ASB GNRC SAIA BCE JHX MAA ERIE
PKG MCY SLM STC AMH HRI VLY QTWO IBOC CINF TTGT LMND WAFD LITE CMC POOL DECK HWC EVR DXLG WAL
HY AIV GEN PB HVT SFNC EOG DLTH NU LINC DFIN LAW NIQ LCII FULT AZTA MOD MSA ABCB WRLD FFBC
FHB KRUS BY TCMD HIPO LPX FCF UFCS LOB AX IRDM SIFY GTX SID OGE TDS IZEA SUPN EQBK""".split())
# Additional exact name matches (ticker absent or stale, alternate exchange or class).
NAMES = set("""FISV FMS AMC COR NWG SNN GEV CARR TM MH WFRD BOBS AMCR AMTM GXO
HGV WSE RJET NDAQ MOG.A SUNB SFD TTAN KLC VRT FRSH NAVN CEG DRS TNL BALL TEM LINE OLLI
SKIL IR STUB LAUR MUSA CAVA HNGE GRAB CRD.A RDDT LTH BF.A HLN VIA WAY PTRN RELX RBRK CTEV ARMK NI
RYZ ULH DLX OPLN SGI FIG CHPT PHG SPXC AUR DNA CRCT SARO SSNC GRAL CALY SCHL PLBY DCBO VYX
BZFD MOV VREX WMS JOBY MTCH CCEP RVTY RBBN RBC MELI NABL BV FLY HTFL EPAC DXC ELF DVA EVRG
ALH XPER GENI MNTN OSPN FET CDNA FTDR IONS DAVE VERI MEI PJT MYPS THRM KTB CLVT
ENOV MZTI VST PUK STE WEC BTGO ASIX XPRO ROIV TTAM BLLN NEXN FHI""".split())


def norm(n):
    head=re.split(r' - | \(formerly| class [ab]\b| common stock| ordinary shares| american deposit| ADS\b',n or '',flags=re.I)[0]
    head=re.sub(r'\b(?:the|corp(?:oration)?|inc(?:orporated)?|plc|nv|limited|ltd|llc|co|company|sa|ag|holdings?|group|international|and|global)\b',' ',head.lower())
    return re.sub('[^a-z0-9]','',head)


def glassdoor(path, market, base):
    with path.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=PROFILE_SHA:
            raise ValueError('Profile snapshot changed. Review the issuer aliases first.')
    with zipfile.ZipFile(path) as z:
        records=list(csv.DictReader(io.TextIOWrapper(z.open('glassdoor_company_profiles.csv'),encoding='utf-8',newline='')))
    assert len(records)==9990
    names={t:{norm(base[t][0]),norm(market[t]['name'])} for t in market}
    alias={n:t for t in sorted(NAMES & market.keys()) for n in names[t] if len(n)>=4}
    found={}
    for r in records:
        t,name=r['stockSymbol'].strip().upper(),r['name'].strip()
        key=norm(name)
        match='記号と社名'
        if r['employerId']=='40371' and name=='SpaceX':
            t,match='SPCX','SpaceXの個別照合'
        elif t in market:
            if key and any(key==v or len(key)>=5 and v.startswith(key) for v in names[t]):
                pass
            elif t in KNOWN or (t,name) in [('ADM','ADM'),('CFR','Frost Bank')]:
                match='記号と別名'
            else:
                continue
        elif key in alias:
            t,match=alias[key],'別名一覧と社名'
        else:
            continue
        cik=base[t][1]
        if not cik or not r['url'].startswith('https://www.glassdoor.com/Overview/'):
            continue
        sub=json.loads(r['ratings'])
        g=dict(name=name,match=match,url=r['url'],n=int(r['reviewCount']),rating=float(r['rating']))
        for dest,col in [('culture','cultureAndValues'),('balance','workLifeBalance'),('management','seniorManagement')]:
            if sub.get(col) is not None and 0<float(sub[col])<=5:
                g[dest]=float(sub[col])
        if r['ceoName'].strip():
            g['ceo']=r['ceoName'].strip()
            if r['ceoApprovalPercent']:
                g['approval']=int(r['ceoApprovalPercent'])
        if r['recommendToFriendPercent']:
            g['recommend']=int(r['recommendToFriendPercent'])
        if r['positiveBusinessOutlookPercent']:
            g['outlook']=int(r['positiveBusinessOutlookPercent'])
        mission=' '.join(r['mission'].split())
        if len(mission)>=15 and not re.match(r'(?i)^(https?://|n/a\b|not available|see our|please visit)',mission):
            g['mission']=mission[:320]+('…' if len(mission)>320 else '')
        if cik in found and found[cik]['n']>=g['n']:
            continue
        found[cik]=g
    return found


def reviewed_hits(hits):
    # The first pass intentionally keeps candidate text for inspection. Avoid
    # counting finance research, patent disclaimers and dollar amounts as staff.
    team=hits.get('team','')
    if (not PATTERNS['team'].search(team) or
            re.search(r'(?:independent|third[- ]party|external) (?:\w+ )?engineers|(?:credit|equity|investment|securities|market) research (?:team|staff)|investment (?:bank|research)|(?:[$£€¥]|USD )\s*[\d,]+ in (?:research|R&D|engineering)|[\d,]+ in (?:research and development|R&D|engineering) (?:support|costs|expenses|expenditure|investment|funding)',team,re.I)):
        hits.pop('team',None)
    if re.search(r'\b(?:we (?:own|hold|have|had|held) no |no (?:\w+ ){0,3}patents?\b|do not currently (?:have|own|hold)|no longer own)',hits.get('output',''),re.I):
        hits.pop('output',None)
    if re.search(r'\b(?:team members|employees|people|associates) our (?:mission|purpose|vision)\b',hits.get('alignment',''),re.I):
        hits.pop('alignment',None)
    if re.search(r'\b(?:CMS|CMMI|Medicare|Medicaid|employee invention (?:act|assignment)|invention assignment|publicly available|patent rights|open[- ]source licenses?|open[- ]source projects? or distribute)\b',hits.get('lab',''),re.I):
        hits.pop('lab',None)
    return hits


def filings(db,cache):
    found={}
    with (DATA/'culture-exclusions.csv').open(encoding='utf8',newline='') as f:
        excluded={(row['accession'],row['category']) for row in csv.DictReader(f)}
    for cik,acc,day,form,source in db.execute("""select distinct cik, accession, filed, form, corpus from benefit_disclosures
        where form in ('10-K','20-F','40-F') order by filed desc, accession""").fetchall():
        if cik in found: continue
        f=cache/'annual'/'clues'/(acc+'.json')
        if not f.exists():
            raise ValueError('Missing annual filing analysis: '+acc)
        hits=reviewed_hits(json.loads(f.read_text(encoding='utf8')))
        found[cik]=dict(day=day.isoformat(),form=form,source=source,
            url=f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-','')}/{acc}-index.htm",
            hits={k:v for k,v in hits.items() if (acc,k) not in excluded})
    return found


def employee_sample(cache,base):
    # Separate small sample. No names of individuals or review text are retained.
    extra={'Amazon':'AMZN','Google':'GOOGL','Netflix':'NFLX','Accenture':'ACN',
           'Adobe':'ADBE','Citi':'C','Wells Fargo':'WFC','Instacart':'CART',
           'American Airlines':'AAL','United Airlines':'UAL','Spotify':'SPOT',
           'The Coca-Cola Company':'KO','Walt Disney Company':'DIS','Apple':'AAPL',
           'Helmerich & Payne':'HP','Southwest Airlines':'LUV','Salesforce':'CRM'}
    lookup={norm(v[0]):t for t,v in base.items() if norm(v[0])}
    groups=defaultdict(dict)
    source=cache/'glassdoor-employee-reviews-top-us-employers.zip'
    with source.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=SAMPLE_SHA:
            raise ValueError('Review sample changed. Check dates and employer mapping.')
    with zipfile.ZipFile(source) as z:
        with io.TextIOWrapper(z.open('glassdoor_employee_reviews_us.csv'),encoding='utf8',newline='') as fp:
            records=list(csv.DictReader(fp))
            for r in records:
                if r['ratingCeo'] in ('APPROVE','DISAPPROVE') and r['reviewDateTime'][:4]=='2026':
                    groups[r['employerName']][r['reviewId']]=(r['reviewDateTime'][:10],r['ratingCeo'])
    result={}
    for name,answers in groups.items():
        t=extra.get(name,lookup.get(norm(name)))
        if not t or len(answers)<20 or name in ('BANK','Intellectual Property'): continue
        days=[d for d,_ in answers.values()]
        yes=sum(v=='APPROVE' for _,v in answers.values())
        result[base[t][1]]=dict(name=name,first=min(days),last=max(days),yes=yes,n=len(days),
            share=round(100*yes/len(days),2))
    return result,*technical_reviews(records,result,base)


def pilot():
    cases={}
    with (ROOT/'culture-pilot.csv').open(encoding='utf-8-sig',newline='') as f:
        rows=csv.reader(f)
        next(rows)
        for r in rows:
            p=cases.setdefault(r[2],{})
            if r[16]:
                p['note']={'day':r[15],'text':r[16],'url':r[30]}
            if r[6]:
                p['award']={'year':r[7],'rank':int(r[8]),'name':r[6],'url':r[31]}
            if r[9]:
                p['role']={'label':r[9],'bound':r[10],'share':float(r[11])}
            if r[18]:
                p['survey']={'motivated':int(r[18]),'stay':int(r[19]),'url':r[22]}
            if r[20]:
                p['engagement']={'participation':int(r[20]),'score':int(r[21])}
    return cases


def evidence(row):
    # Evidence breadth only. Missing information never assigns a low score.
    sec=row.get('sec',{}).get('hits',{})
    g=row.get('glass',{})
    j=row.get('jobs')
    tech=[]
    dream=[]
    if 'investment' in row: tech.append('rd')
    if 'team' in sec or 'role' in row or 'teamDetail' in row or 'research' in row: tech.append('team')
    if 'output' in sec or 'external' in row: tech.append('output')
    if 'lab' in sec or row.get('experiment'): tech.append('lab')
    if j and j['eng']: tech.append('jobs')
    if 'purpose' in sec or g.get('mission') or 'vision' in row: dream.append('purpose')
    if 'alignment' in sec or 'survey' in row or 'visionLink' in row: dream.append('alignment')
    if 'future' in sec or 'vision' in row: dream.append('future')
    row.update(tech=tech,dream=dream)
    if j:
        j['share']=round(100*j['eng']/j['count'],3)


def collect(cache,market,db,base):
    glass=glassdoor(cache/'glassdoor-company-profiles.zip',market,base)
    sample,voices,baseline,small=employee_sample(cache,base)
    print('Sample employers',len(sample))
    sec=filings(db,cache)
    with (DATA/'culture-boards.csv').open(encoding='utf8',newline='') as f:
        jobs={base[t][1]:j for t,j in summarize(cache,f).items()}
    cases=pilot()
    extra=json.loads((DATA/'culture-notes.json').read_text(encoding='utf8'))
    with (DATA/'culture-research.csv').open(encoding='utf8',newline='') as f:
        for item in csv.DictReader(f):
            cik=item['cik']
            if (base[item['ticker']][1]!=cik or cik not in sec or
                    not sec[cik]['url'].endswith('/'+item['accession']+'-index.htm')):
                raise ValueError('Review updated research headcounts: '+item['ticker'])
            info=extra.setdefault(cik,{})
            assert 'research' not in info
            info['research']=({'share':float(item['stated_pct'])} if item['stated_pct']
                else {'count':int(item['research']),'total':int(item['total'])})
    rows={}
    for t in market:
        issuer,cik,rd,ratio,month,url=base[t]
        row={'cik':cik,**cases.get(cik,{}),**extra.get(cik,{})}
        if cik in glass: row['glass']=glass[cik]
        elif cik in small: row['staffSample']=small[cik]
        if cik in sample: row['sample']=sample[cik]
        if cik in sec: row['sec']=sec[cik]
        if cik in jobs: row['jobs']=jobs[cik]
        if (rd or 0)>0 or (ratio or 0)>0:
            row['investment']=dict(day=month,amount=rd,url=url)
            if ratio is not None: row['investment']['ratio']=round(ratio,4)
        if 'count' in row.get('research',{}):
            r=row['research']
            assert 0<r['count']<=r['total']
            r['share']=round(100*r['count']/r['total'],3)
        evidence(row)
        rows[t]=row
    return rows,baseline,voices


def build(cache):
    market={r['ticker']:r for r in json.loads((DATA/'market.json').read_text(encoding='utf8'))['rows']}
    digest=hashlib.sha256((DATA/'market.json').read_bytes()).hexdigest()
    out=DATA/'culture.json.gz'
    with duckdb.connect(str(DATA/'market_lab.duckdb'),read_only=True) as db:
        base={t:(issuer,cik,rd,ratio,month,url) for t,issuer,cik,rd,ratio,month,url in db.execute(
            "select ticker,issuer,cik,rd_expense,rd_intensity,fiscal_month,url from finance_wide").fetchall()}
        if market.keys()!=base.keys() or db.execute('select market_sha256 from finance_build').fetchone()[0]!=digest:
            raise ValueError('Culture and finance universes differ')
        if cache is None:
            # Reuse pinned aggregates without downloading the review archives or annual text.
            snapshot=json.loads(gzip.decompress(out.read_bytes()))
            rows=snapshot['rows']
            if (snapshot['marketHash']!=digest or snapshot['asOf']!=AS_OF or snapshot['profileDate']!='2026-09-06'
                    or rows.keys()!=base.keys() or any(r['cik']!=base[t][1] for t,r in rows.items())):
                raise ValueError('Culture snapshot changed. Review source dates and issuer mapping.')
            baseline=snapshot['scoring']['baseline']
            voices={r['cik']:r['techReview'] for r in rows.values() if 'techReview' in r}
        else:
            rows,baseline,voices=collect(cache,market,db,base)
        add_allocations(db,market,rows)
    repeat_baseline=enrich(market,rows,base,voices)
    payload=dict(asOf=AS_OF,profileDate='2026-09-06',profileSource=GLASS,marketHash=digest,rows=rows,
        scoring=dict(tech=TECH_WEIGHTS,dream=DREAM_WEIGHTS,baseline=baseline,repeatBaseline=repeat_baseline,version=3))
    out.write_bytes(gzip.compress(json.dumps(payload,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode(),mtime=0))
    with (ROOT/'culture-screen.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['銘柄','会社','CIK',*CSV_KEYS[:2],'CEO支持率%',CSV_KEYS[2],'技術職＋GitHub_100']+
            '掲載CEO 企業文化/5 経営陣/5 両立/5 推奨率% 企業総口コミ数 口コミ集計元 企業別URL 社名照合方法 掲載社名 研究開発費率% 研究開発決算月 募集ID数 Engineer該当割合% 募集取得日 CEO表彰年 順位 旧技術根拠数 旧ロマン根拠数 技術の根拠 使命の根拠 年次資料 公表日 SEC出典 別標本_CEO賛成割合% 別標本_賛否件数 別標本_勤務先 研究開発人員比% 研究開発人数 従業員数 個別確認URL 研究開発費URL 求人URL CEO表彰URL'.split()+CSV_KEYS[3:])
        for t,r in rows.items():
            g=r.get('glass',{}); a=r.get('award',{}); j=r.get('jobs',{}); s=r.get('sec',{})
            inv=r.get('investment',{})
            tech,dream,n,*rest=csv_scores(r)
            record=[t,market[t]['name'],r['cik'],tech,dream,g.get('approval'),n,r['jointScore'],g.get('ceo'),g.get('culture'),
                g.get('management'),g.get('balance'),g.get('recommend'),g.get('n'),'Glassdoor / Scrapifier 2026-09-06' if g else '',
                g.get('url'),g.get('match'),g.get('name'),inv.get('ratio'),inv.get('day'),j.get('count'),j.get('share'),j.get('day'),
                a.get('year'),a.get('rank'),len(r['tech']) or '',len(r['dream']) or '','/'.join(r['tech']),'/'.join(r['dream']),s.get('form'),s.get('day'),s.get('url')]
            record.extend(r.get('sample',{}).get(k) for k in ('share','n','name'))
            record.extend(r.get('research',{}).get(k) for k in ('share','count','total'))
            record.extend([r.get('note',{}).get('url'),inv.get('url'),
                'https://boards-api.greenhouse.io/v1/boards/'+j['board']+'/jobs' if j else '',a.get('url')])
            record.extend(rest)
            w.writerow(["'"+v if isinstance(v,str) and v.lstrip().startswith(('=','-','+','@')) else v for v in record])
    for key in ['sec','glass','jobs','award','tech','dream','techScore','dreamScore','techReview','github','pride']:
        print(key,sum(bool(v.get(key)) for v in rows.values()))
    print('CEO',sum('approval' in v.get('glass',{}) for v in rows.values()))
    for key in ('allocation','practiceScore','missionScore'):
        print(key,sum(v.get(key) is not None for v in rows.values()))
    print('both',sum(bool(v['tech'] and v['dream']) for v in rows.values()))
    print('all 3 scores',sum(bool(v['techScore'] and v['dreamScore'] and 'approval' in v.get('glass',{})) for v in rows.values()))
    print('categories',Counter(k for v in rows.values() for k in v['tech']+v['dream']))
    print('size',out.stat().st_size)


if __name__=='__main__':
    build(None if sys.argv[1]=='--rescore' else Path(sys.argv[1]))
