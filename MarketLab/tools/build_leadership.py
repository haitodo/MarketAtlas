"""Build public profiles from local snapshots, with no changes to DuckDB or network calls."""
import argparse
import calendar
from collections import defaultdict
from datetime import date
import json
from pathlib import Path
import re
import unicodedata
import xml.etree.ElementTree as ET

import duckdb

ROOT = Path(__file__).resolve().parents[1]
AS_OF = date(2026, 12, 15)
# Require an issuer-wide title. Reject divisional CEOs and former officers.
WORDS = set('chief executive officer chairman chairwoman chairperson chair cob board the of ceo president '
            'pres co interim acting director and cfo cto secretary founder group'.split())
GENDER = {'Q6581097': '男性', 'Q6581072': '女性'}


def wd_rows(path):
    for row in ET.parse(path).findall('.//{*}result'):
        yield {node.get('name'):node[0].text.rsplit('/', 1)[-1] for node in row}


def only(values):
    values = set(values)
    return next(iter(values)) if len(values) == 1 else None


def tokens(name):
    return re.findall('[a-z]+', unicodedata.normalize('NFKD', name.lower()).encode('ascii','ignore').decode())


def person_key(name, sec=False):
    parts = [s for s in tokens(name) if s not in {'jr','sr','ii','iii','iv','phd','md'}]
    if len(parts) < 2:
        return None
    # Form 4 normally gives surname, first name, middle initial. Never match on surname alone.
    first,last = (parts[1],parts[0]) if sec else (parts[0],parts[-1])
    return (first,last) if min(len(first),len(last))>=2 else None


def public_bio(rows, jobs):
    def unique(k):
        return only(r[k] for r in rows if r.get(k))
    qid = rows[0]['person']
    facts = dict(qid=qid, name=unique('name') or rows[0]['name'], ja=unique('ja'),
                 gender=GENDER.get(unique('gender')),
                 schools=sorted({r['school'] for r in rows if r.get('school')}),
                 employers=sorted({r['employer'] for r in jobs[qid] if r.get('employer')}))
    birth,death = unique('dob'),unique('died')
    if death:
        facts['deathYear'] = int(death[:4])
    if birth and unique('precision') in ('9','10','11'):
        year = int(birth[:4])
        if unique('precision')=='11':
            born = date.fromisoformat(birth[:10])
            end = date.fromisoformat(death[:10]) if death else AS_OF
            age = end.year - year - ((end.month,end.day)<(born.month,born.day))
            if 18<=age<=115:
                facts['age'] = age
        elif (death or AS_OF.year-115<=year) and year <= AS_OF.year-18:
            facts['birthYear'] = year
    return {k:v for k,v in facts.items() if v}


def biographies(folder, issuers):
    jobs,people = defaultdict(list),defaultdict(list)
    relations = defaultdict(dict)
    for row in wd_rows(folder/'marketatlas-positions-20261215.csv'):
        jobs[row['person']].append(row)
    for row in wd_rows(folder/'marketatlas-officers-20261215.csv'):
        cik = row.get('cik')
        # Require BOTH the SEC CIK and the covered symbol, including for founders.
        if not cik or issuers.get(row['ticker'])!=cik:
            continue
        pid = row['person']
        people[pid].append(row)
        links = relations[cik].setdefault(pid,dict(org=row['org']))
        if row['role']=='P112':
            links['founder'] = True
        elif row['role']=='P169':
            since = only(j['start'][:7 if j['precision'] in ('10','11') else 4]
                         for j in jobs[pid] if j['org']==row['org'] and 'start' in j and j['precision'] in ('9','10','11'))
            if since and since<=AS_OF.isoformat():
                links['since'] = since
    for row in wd_rows(folder/'marketatlas-other-20261215.csv'):
        if row['person']=='Q265852':  # Apple predecessor
            people[row['person']].append(row)
    return {pid:public_bio(rows,jobs) for pid,rows in people.items()},relations


def ceo_role(title):
    if not re.search(r'\b(?:ceo|chief executive officer)\b',title,re.I) or set(tokens(title))-WORDS:
        return None
    if re.search(r'\b(?:interim|acting)\b',title,re.I):
        return '暫定CEO'
    return '共同CEO' if re.search(r'\bco[- ](?:CEO|chief)',title,re.I) else 'CEO'


def officers(con, folder):
    rows = defaultdict(dict)
    query = """
        select distinct lpad(issuer_cik,10,'0'),owner_cik,owner,title,filed,accession
        from read_parquet(?) where form='4' and filed between '2026-01-01' and '2026-12-11'
        and contains(relationship,'Officer') and regexp_matches(title,'CEO|chief executive','i')
        order by filed, accession"""
    for cik,owner,name,title,filed,accession in con.execute(query,[str(folder/'marketatlas-form4-20261215.parquet')]).fetchall():
        role = ceo_role(title)
        if not role or not name or not owner:
            continue
        old = rows[cik].get(owner)
        rows[cik][owner] = dict(name=name,filedName=name,role=role,filed=filed.isoformat(),title=title,accession=accession,
                                 first=old['first'] if old else filed.isoformat()[:7])
    for cik,group in rows.items():
        latest = max(r['filed'] for r in group.values())
        last = [r for r in group.values() if r['filed']==latest]
        if all(r['role']=='共同CEO' for r in last):
            yield cik,[r for r in group.values() if r['role']=='共同CEO']
        elif len(last)==1:
            yield cik,last


def chief_index(folder, issuers):
    panel = json.loads((folder/'marketatlas-ceo-20261215.json').read_text(encoding='utf8'))
    assert panel['generated'][:10]==AS_OF.isoformat() and 'CC BY 4.0' in panel['license']
    matches = defaultdict(set)
    for r in panel['records']:
        cik,key = issuers.get(r['ticker']),person_key(r['full_name'])
        if not cik or not key or not ceo_role(r['role_title']):
            continue
        m = re.fullmatch(r'Since ([A-Z][a-z]{2}) (\d{4})',r['tenure_window'])
        if m:
            month = list(calendar.month_abbr).index(m[1])
            since = f'{m[2]}-{month:02d}'
            # This month has an abnormal spike of inferred start dates in the panel.
            if '1960-01'<=since<='2026-12' and since!='2026-03':
                matches[cik,key].add((since,r['slug'],r['full_name']))
    return matches


def collect(con, folder):
    issuers = dict(con.execute('select ticker,cik from finance_security where cik is not null order by ticker').fetchall())
    bios,relations = biographies(folder,issuers)
    readings = chief_index(folder,issuers)
    filed = dict(officers(con,folder))
    result = {}
    for cik in sorted(set(issuers.values())):
        members = []
        links = relations[cik]
        for person in filed.get(cik,[]):
            key,first = person_key(person['name'],sec=True),person.pop('first')
            pid = only(q for q in links if key and key==person_key(bios[q]['name']) and not bios[q].get('deathYear'))
            if pid:
                info = links[pid]
                person.update(bios[pid],org=info['org'])
                if info.get('founder'):
                    person['founder'] = True
                if info.get('since') and info['since']<=first:
                    person['start'] = info['since']
            extra = only(readings[cik,key])
            if extra and extra[0]<=first and 'start' not in person and person['role']=='CEO':
                person.update(start=extra[0],chief=extra[1])
                if not pid:
                    person['name'] = extra[2]
            members.append(person)
        # A Wikidata CEO statement by itself does not demonstrate current service.
        for q,info in sorted(links.items()):
            if info.get('founder') and not any(p.get('qid')==q for p in members):
                members.append(dict(**bios[q],org=info['org'],role='創業者',founder=True))
        if members:
            result[cik] = members
    review = json.loads((ROOT/'data/leadership-review.json').read_text(encoding='utf8'))
    manual = {p['qid'] for group in review.values() for p in group if 'qid' in p}
    return dict(asOf=AS_OF.isoformat(), byCik=result, bios={q:bios[q] for q in sorted(manual)})


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('folder',type=Path)
    parser.add_argument('--output',type=Path,default=ROOT/'data/leadership.json')
    args=parser.parse_args()
    with duckdb.connect(str(ROOT/'data/market_lab.duckdb'),read_only=True) as db:
        payload = collect(db,args.folder)
    args.output.write_text(json.dumps(payload,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    print(len(payload['byCik']),'issuers')
