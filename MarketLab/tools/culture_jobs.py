"""Summarize public Greenhouse job boards. Only verified company names enter the final snapshot."""
import csv
from datetime import date
import json
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.request

BOARDS = """SPCX:spacex RKLB:rocketlab GTLB:gitlab NET:cloudflare
COIN:coinbase HOOD:robinhood RDDT:reddit AFRM:affirm FSLY:fastly W:wayfair
RIVN:rivian OKTA:okta HUBS:hubspot SOUN:soundhoundinc U:unity3d HIMS:himsandhers
SNOW:snowflake DOCN:digitalocean SOFI:sofi DUOL:duolingo CRWV:coreweave ASTS:astspacemobile
LUNR:intuitivemachines RDW:redwirespace FLY:fireflyaerospace SPIR:spire IONQ:ionq
RGTI:rigetti QBTS:dwavesystems ACHR:archer JOBY:jobyaviation OKLO:oklo SMR:nuscalepower
TEM:tempus LCID:lucidmotors APP:applovin S:sentinellabs IOT:samsara TEAM:atlassian DASH:doordashusa
FIVN:five9 AI:c3iot RBLX:roblox TWLO:twilio ASAN:asana YELP:yelp PATH:uipath
APPN:appian ZETA:zetaglobal PINS:pinterest DBX:dropbox LIF:life360
DDOG:datadog MDB:mongodb ESTC:elastic DOCS:doximity VEEV:veeva
LYFT:lyft UBER:uber ABNB:airbnb CHWY:chewy TTD:thetradedesk PTON:peloton
XMTR:xometry ETSY:etsy TOST:toast ZS:zscaler NBIS:nebius
BRZE:braze TMDX:transmedics HSAI:hesai SYM:symbotic INOD:innodata
SOUN:soundhound BOX:box BILL:billcom FOUR:shift4 UPST:upstart FLYW:flywire
DKNG:draftkings HNGE:hingehealth OSCR:oscar AMPL:amplitude FIG:figma
ADSK:autodesk WDAY:workday INTA:intapp RBRK:rubrik PCOR:procoretechnologies
VRNS:varonis DOCU:docusign GEN:gendigital LMND:lemonade
GEV:gevernova MRNA:modernatx DNA:ginkgobioworks BEAM:beamtherapeutics
NTLA:intelliatx CRSP:crisprtherapeutics RXRX:recursionpharmaceuticals
BMRN:biomarin PFE:pfizer GH:guardanthealth SDGR:schrodinger NVCR:novocure
BL:blackline BROS:dutchbros MNDY:mondaycom WIX:wix CRDO:credosemi
FROG:jfrog WRBY:warbyparker TKO:tkogrp""".split()


def fetch(folder, discover=False):
    folder.mkdir(exist_ok=True,parents=True)
    with (Path(__file__).resolve().parents[1]/'data/culture-boards.csv').open(encoding='utf8',newline='') as f:
        verified=[t+':'+name for t,name,_,_ in csv.reader(f)]
    for item in dict.fromkeys(BOARDS if discover else verified):
        ticker, name = item.split(':')
        out = folder/(name+'.json')
        if out.exists():
            continue
        time.sleep(0.65)
        try:
            with urllib.request.urlopen(f'https://boards-api.greenhouse.io/v1/boards/{name}/jobs', timeout=18) as r:
                payload=json.load(r)
            jobs=payload['jobs']
            if jobs and len(jobs)==payload['meta']['total']:
                rows=[{k:j[k] for k in ('id','internal_job_id','title','company_name')} for j in jobs]
                out.write_text(json.dumps(rows),encoding='utf8')
                print(ticker,name,len(rows),set(j['company_name'] for j in rows),flush=True)
        except urllib.error.HTTPError as e:
            if e.code in (429,403):
                raise
        except (OSError,KeyError,ValueError) as e:
            print(name,str(e)[:60],flush=True)


def summarize(folder, verified):
    jobdata = {}
    for ticker, name, employer, day in csv.reader(verified):
        jobs=json.loads((folder/(name+'.json')).read_text(encoding='utf8'))
        ids = {}
        for j in jobs:
            if j['company_name'] != employer or not j['internal_job_id'] or not j['title']:
                continue
            ids.setdefault(j['internal_job_id'],set()).add(bool(re.search(r'\bengineers?\b',j['title'],re.I)))
        if not ids or ticker in jobdata:
            raise ValueError(ticker)
        jobdata[ticker]=dict(board=name,employer=employer,day=date.fromisoformat(day).isoformat(),
            count=len(ids),eng=sum(any(v) for v in ids.values()),mixed=sum(len(v)>1 for v in ids.values()))
    return jobdata


if __name__=='__main__':
    fetch(Path(sys.argv[1]),'--discover' in sys.argv)
