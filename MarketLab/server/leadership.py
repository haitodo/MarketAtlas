"""Join executive records by issuer CIK. Keep the raw financial snapshot read-only."""
import json
import hashlib
import re
from collections import Counter
from datetime import date
from pathlib import Path

GROUP = '創業者・CEO'
SOURCE = '企業発表・SEC開示・Wikidata・Chief Index（https://chiefindex.com、CC BY 4.0、抽出・加工）'
AXES = (
    ('ceo_tenure','CEO在任年数','years','就任月から役職確認月までの月数を12で割る。再任は収録した各在任期間の合計。就任年しか分からない場合は除外。'),
    ('founder_ceo','創業者CEOか','boolean','共同創業者を含む。創業者とCEOの一致または個別調査を根拠とし、資料に記載がない場合は欠損。'),
    ('ceo_age','CEO年齢','age','人物資料の生年月日から人物データ基準日の満年齢を計算。生年だけの場合や資料記載時の年齢は含まない。'),
)


def months(terms, as_of):
    def index(ym):
        dt = date.fromisoformat(ym+'-01')
        return dt.year*12+dt.month
    total,previous = 0,0
    for start,end in terms:
        if len(start)!=7 or end and len(end)!=7:
            return None
        left,right = index(start),index(end or as_of[:7])
        if not previous<=left<=right<=index(as_of[:7]):
            raise ValueError(f'Invalid executive term {terms}')
        total += right-left
        previous = right
    return total


def filing_url(cik,accession):
    return f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-','')}/{accession}-index.htm"


def add_statements(con, groups):
    # Only excerpts already included in the local evidence corpus. Require name + attribution + title.
    if not con.execute("select count(*) from information_schema.tables where table_name='benefit_disclosures'").fetchone()[0]:
        return
    query = """select cik,accession,filed,excerpt from benefit_disclosures
        where form='8-K' and regexp_matches(excerpt,'CEO|chief executive','i')
        order by filed desc,accession"""
    for cik,acc,day,excerpt in con.execute(query).fetchall():
        for p in groups.get(cik,[]):
            if not p.get('filed') or day.isoformat()>p['filed'] or len(excerpt)>600:
                continue
            # Use the filed name (surname first) even if the UI uses a second source's spelling.
            parts = p['filedName'].split()
            if len(parts)<2 or min(map(len,parts[:2]))<2:
                continue
            first,last = map(re.escape,(parts[1],parts[0]))
            name = rf'\b{first}\s+(?:[A-Z]\.?\s+)?{last}\b'
            if re.search(rf'\b(?:said|commented|stated)\s+(?:Dr\.?\s+)?{name}.{{0,45}}\b(?:CEO|chief executive officer)\b',excerpt,re.I):
                p.setdefault('extracts',[]).append([day.isoformat(),'SEC 8-K',excerpt,filing_url(cik,acc)])


def attach_evidence(con,folder,groups):
    def load(name,default):
        path=folder/name
        return json.loads(path.read_text(encoding='utf8')) if path.exists() else default
    ja=load('leadership-ja.json',{})
    index={(c,p['name']):p for c,g in groups.items() for p in g}
    # Bind each translation to the exact passage. An edited excerpt cannot inherit an old translation.
    for p in index.values():
        for key in ('bio','board','policy','speech','extracts'):
            if p.get(key):
                p.setdefault('translations',{})[key]=[
                    ja.get(hashlib.sha256(body.encode('utf8')).hexdigest())
                    for _,_,body,_ in p[key]]
        for item in p.get('reviews',[]):
            if re.search(r'TIME|Reuters|Harvard Business Review|Fortune|The Guardian|Tom’s Guide|Ars Technica|IEEE|工学賞|自由勲章|フランクリン研究所|コロンビア大学|Marconi Society|米証券取引委員会',item[1]):
                p.setdefault('external',[]).append(item)
            else:
                p.setdefault('internal',[]).append(item)
    issuers=dict(con.execute('select ticker,cik from finance_security').fetchall())
    for ticker,name,slug,score in load('leadership-ratings.json',[]):
        person=index.get((issuers.get(ticker),name))
        if person and person.get('chief') == slug and 0 <= score <= 100:
            person['chiefScore']=score
    sources=('leadership-outside.json','leadership-opinions.json','leadership-commentary.json','leadership-pay-reviews.json')
    for ticker,name,day,who,body,url in (row for source in sources for row in load(source,[])):
        person=index.get((issuers.get(ticker),name))
        if person is None or not url.startswith('https://'):
            raise ValueError(f'Check external source for {ticker} {name}')
        person.setdefault('external',[]).append([day,who,body,url])
        person['external'].sort(reverse=True)
    for ticker,name,day,who,body,url,archive_title in load('leadership-assessments.json',[]):
        person=index.get((issuers.get(ticker),name))
        if person is None or not url.startswith('https://') or not body or not who:
            raise ValueError(f'Check leadership assessment for {ticker} {name}')
        refs=person.setdefault('assessmentSources',{})
        if url in refs:
            raise ValueError(f'Duplicate assessment for {ticker} {name}')
        refs[url]=archive_title
        person.setdefault('external',[]).append([day,who,body,url])
        person['external'].sort(reverse=True)
    for cik,name,day,yes,no,kind,accession in load('director-votes.json',[]):
        if (cik,name) in index:
            index[cik,name]['vote']=[day,yes,no,kind,filing_url(cik,accession)]


def profiles(con, folder):
    raw = json.loads((folder/'leadership.json').read_text(encoding='utf8'))
    review = json.loads((folder/'leadership-review.json').read_text(encoding='utf8'))
    groups = raw['byCik']
    for cik,entries in review.items():
        # An individually checked roster replaces the mechanically selected officer(s).
        # Retain other co-founders and never duplicate a founder who is also CEO.
        ids = {p.get('qid') for p in entries}
        founders = [p for p in groups.get(cik,[]) if p.get('founder') and p.get('qid') not in ids]
        for p in founders:
            p['role'] = '創業者'
        checked = []
        for record in entries:
            p = {**raw['bios'].get(record.get('qid'),{}),**record,'reviewed':True}
            if not p.get('name') or not p.get('sources'):
                raise ValueError(f'Missing name or evidence for {cik}')
            for item in p.get('statements',[])+p.get('reviews',[]):
                when,source,summary,url = item
                if not (when<=raw['asOf'] and source and summary and url.startswith('https://')):
                    raise ValueError(f'Invalid evidence for {cik}')
            checked.append(p)
        groups[cik] = checked+founders
    add_statements(con,groups)
    evidence=folder/'leadership-evidence.json'
    if evidence.is_file():
        extra=json.loads(evidence.read_text(encoding='utf8'))
        if extra['asOf']!=raw['asOf']:
            raise ValueError('Leadership evidence version mismatch')
        for cik,members in groups.items():
            for p in members:
                if p.get('reviewed'):continue
                entries=extra['byCik'].get(cik,{}).get(p['name'],{})
                for key in ('history','bio','board','policy','speech'):
                    if entries.get(key):
                        p[key]=entries[key]
                if p.get('extracts'):
                    seen={x[3] for k in ('policy','speech') for x in p.get(k,[])}
                    p['extracts']=[x for x in p['extracts'] if x[3] not in seen]
                    if not p['extracts']:p.pop('extracts')
    for cik,people in groups.items():
        for p in people:
            if 'accession' in p:
                p['filing'] = filing_url(cik,p.pop('accession'))
                p.pop('filedName')
            if 'start' in p:
                p['terms'] = [[p.pop('start'),None]]
            if p.get('terms'):
                p['months'] = months(p['terms'],p.get('filed',raw['asOf']))
    attach_evidence(con,folder,groups)
    return dict(asOf=raw['asOf'],byCik=groups)


def attach_leadership(con, finance, metrics, folder:Path):
    if not (folder/'leadership.json').is_file():
        return
    data = profiles(con,folder)
    finance['leadership'] = data
    counts = Counter()
    for row in finance['rows']:
        people = data['byCik'].get(row['cik'],[])
        if any(p.get('founder') and p.get('philosophy') and p.get('statements') for p in people):
            counts['founder_philosophy'] += 1
        chiefs = [p for p in people if p['role'] in ('CEO','共同CEO','暫定CEO')]
        if len(chiefs)!=1 or chiefs[0]['role']=='共同CEO':
            continue
        p = chiefs[0]
        values = dict(ceo_age=p.get('age'),founder_ceo=p.get('founder'),
                      ceo_tenure=p['months']/12 if p.get('months') is not None else None)
        for key,value in values.items():
            if value is not None:
                row['values'][key] = int(value) if isinstance(value,bool) else value
                counts[key] += 1
    catalog = {m['metric_id']:m for m in metrics}
    for key,label,unit,method in AXES:
        method += f" 人物データは{data['asOf']}版。共同CEOは個人別に表示し、企業の単一値からは除外。機械照合分は提出時点の役職。"
        finance['axes'].append(dict(key=key,label=label,unit=unit,group=GROUP,method=method,source=SOURCE,count=counts[key]))
        if key in catalog:
            catalog[key].update(finance_count=counts[key],finance_method=method,finance_source=SOURCE,finance_status='derived')
    catalog['founder_philosophy'].update(finance_status='category',finance_count=counts['founder_philosophy'],
        finance_source='人物別に掲載した書簡・講演・企業発表など',
        finance_method='創業者本人の公表した方針・発言を要約し、時点と原文へのリンクを掲載。企業の「創業者・CEO」で確認できます。')
