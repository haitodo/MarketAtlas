"""MarketLab 直下で python -m unittest server.test_server -v。外部通信は使わない。"""

import asyncio
import csv
import json
import subprocess
import sys
import unittest
from unittest.mock import patch
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from .api import create_app
from .company_finance import merge_filing, update_psr_ranks
from .leadership import months
from tools.build_leadership import ceo_role, person_key
from tools.audit_company_sales import differences
from tools.audit_statements import coverage, employee_coverage
from tools.culture_scores import allocation_pair, peer_groups, scores, github_component
from .dataset import (
    FEATURES, MARKET_FEATURES, ROOT, _market, add_descriptions, add_projection,
    build_dataset, database, database_path, encode, market_projection, standardized_ranks,
)

COORDS = ("projection_x", "projection_y", "projection_z")


async def request(app, path, host=b"127.0.0.1:8741",query=b""):
    """ASGIを直接呼び、ポートを開かず応答と配信対象を検証。"""
    events = []

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        events.append(message)

    await app({
        "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1", "method": "GET", "scheme": "http",
        "path": path, "query_string": query, "root_path": "", "headers": [(b"host", host)],
        "server": ("127.0.0.1", 8741), "client": ("127.0.0.1", 41321),
    }, receive, send)
    return events[0]["status"], b"".join(e.get("body", b"") for e in events[1:])


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = build_dataset()
        cls.api = create_app(sec_path=None)

    def test_read_only(self):
        with closing(database(database_path())) as con:
            external, access = con.execute(
                "SELECT current_setting('enable_external_access'),current_setting('access_mode')"
            ).fetchone()
            self.assertFalse(external)
            self.assertEqual(access.lower(), "read_only")
            self.assertEqual(con.execute("SELECT count(*) FROM backtest_eligible_observations").fetchone()[0], 0)

    def test_counts_identity_and_missing(self):
        data = self.data
        for key, field, n in (("seed", "seed_id", 100), ("sbi", "row_id", 4950), ("metrics", "metric_id", 290)):
            self.assertEqual(len(data[key]), n)
            self.assertEqual(len({r[field] for r in data[key]}), n)
        self.assertEqual(sum(r["category"] != "ETF欄" for r in data["sbi"]), 4288)
        self.assertEqual(sum(r["halt_ticker_match"] for r in data["sbi"]), 14)
        self.assertEqual(sum(r["status"] == "pending" for r in data["metrics"]), 258)
        self.assertEqual(sum(r["rd_revenue_pct"] is None for r in data["seed"]), 50)
        self.assertTrue(all(r["available_at"] is None for r in data["seed"]))
        self.assertTrue(all(len(r["cik"]) == 10 for r in data["seed"]))
        self.assertTrue(all(r["hypothesis_status"] == "legacy_research_hypothesis_not_fact" for r in data["seed"]))

    def test_culture_snapshot_and_evidence(self):
        fin = self.data['finance']
        rows = fin['culture']['rows']
        self.assertEqual({t: r['cik'] for t, r in rows.items()},
                         {r['ticker']: r['cik'] for r in fin['rows']})
        self.assertEqual(len(rows), 5571)
        self.assertEqual(len({r['cik'] for r in rows.values() if 'sec' in r}), 4786)
        self.assertEqual(sum('research' in r for r in rows.values()), 121)
        self.assertEqual(sum('approval' in r.get('glass', {}) for r in rows.values()), 1204)
        self.assertEqual(sum(bool(r['tech'] and r['dream'] and 'approval' in r.get('glass', {}))
                             for r in rows.values()), 548)
        self.assertEqual(sum(bool(r['tech']) for r in rows.values()), 2517)
        self.assertEqual(sum(bool(r['dream']) for r in rows.values()), 1941)
        self.assertEqual(rows['GOOG'], rows['GOOGL'])
        self.assertEqual(rows['SPCX']['glass']['approval'], 72)
        self.assertEqual(rows['SPCX']['survey']['stay'], 46)
        self.assertNotIn('approval', rows['AAPL']['glass'])
        self.assertIn('sample', rows['AAPL'])
        self.assertAlmostEqual(rows['NVDA']['research']['share'], 73.81, places=2)
        self.assertNotIn('lab', rows['ACRV']['tech'])
        for r in rows.values():
            self.assertEqual(len(set(r['tech'])), len(r['tech']))
            self.assertTrue(set(r['tech']) <= {'rd','team','output','lab','jobs'})
            self.assertTrue(set(r['dream']) <= {'purpose','alignment','future'})
            if 'research' in r:
                self.assertTrue(0 < r['research']['share'] <= 100)
                self.assertTrue('sec' in r or 'note' in r)
            if 'approval' in r.get('glass', {}):
                self.assertTrue(0 <= r['glass']['approval'] <= 100 and r['glass']['ceo'])
            if 'sec' in r:
                self.assertIn('/data/'+str(int(r['cik']))+'/', r['sec']['url'])

    def test_culture_scores(self):
        snapshot=self.data['finance']['culture']
        rows=snapshot['rows']
        for key,count in [('techScore',1790),('dreamScore',1261),('techReview',45),('github',172),
                          ('staffSample',11),('pride',11)]:
            self.assertEqual(sum(bool(r.get(key)) for r in rows.values()),count,key)
        self.assertEqual(sum('github' in (r['techScore'] or {}).get('parts',{}) for r in rows.values()),131)
        self.assertEqual(sum(r['jointScore'] is not None for r in rows.values()),23)
        self.assertEqual(rows['MSFT']['jointScore'],60.9)
        self.assertIsNone(rows['NVDA']['jointScore'])
        self.assertEqual(sum(len((r['techScore'] or {}).get('parts',{}))>1 for r in rows.values()),219)
        self.assertEqual(sum(bool(r['techScore'] and r['dreamScore'] and 'approval' in r.get('glass',{}))
                             for r in rows.values()),478)
        for r in rows.values():
            if 'staffSample' in r:
                self.assertNotIn('glass',r)
                self.assertGreaterEqual(r['staffSample']['n'],20)
            if 'techReview' in r:
                self.assertGreaterEqual(r['techReview']['n'],5)
            for axis in ('tech','dream'):
                result=r[axis+'Score']
                if result is None: continue
                weights=snapshot['scoring'][axis]
                parts=result['parts']
                self.assertTrue(all(0<=v<=100 for v in parts.values()))
                expected=sum(weights[k]*v for k,v in parts.items())/sum(weights[k] for k in parts)
                self.assertAlmostEqual(result['value'],expected,delta=.051)
        self.assertEqual(rows['MSFT']['techScore']['value'],48.9)
        self.assertEqual(rows['MSFT']['techReview']['n'],50)
        self.assertEqual(rows['SPCX']['dreamScore']['value'],70.2)
        self.assertEqual(list(rows['SPCX']['techScore']['parts']),['jobs'])
        self.assertIsNone(rows['NVDA']['dreamScore'])

    def test_culture_fixed_comparisons(self):
        snapshot=self.data['finance']['culture']
        rows=snapshot['rows']
        self.assertEqual(snapshot['scoring']['repeatBaseline'],45.4545)
        for key,n,issuers in [('practiceScore',23,22),('missionScore',48,47),('allocation',1590,1581)]:
            seen=[r['cik'] for r in rows.values() if r.get(key) is not None]
            self.assertEqual((len(seen),len(set(seen))),(n,issuers))
        self.assertEqual(rows['MSFT']['practiceScore'],51.6)
        self.assertEqual(rows['MSFT']['allocation']['score'],48)
        self.assertEqual(rows['NVDA']['missionScore'],86.5)
        self.assertIsNone(rows['NVDA']['practiceScore'])
        self.assertEqual(rows['SPOT']['survey']['stay'],0)
        self.assertNotIn('stay',rows['T']['survey'])
        self.assertEqual(rows['T']['missionScore'],96)
        for r in rows.values():
            if r['practiceScore'] is not None:
                self.assertIsNotNone(r['missionScore'])
                h=r['github']
                expected=(100*h['repeat']+10*snapshot['scoring']['repeatBaseline'])/(h['participants']+10)
                self.assertEqual(r['repeatScore'],round(expected,2))
                self.assertEqual(r['practiceScore'],round((r['techReview']['score']+r['repeatScore'])/2,1))
            if r['missionScore'] is not None:
                u=r['survey']
                self.assertEqual(r['missionScore'],(u['motivated']+u['invested'])/2)
                self.assertTrue(u['url'].startswith('https://www.comparably.com/companies/'))
            if 'allocation' in r:
                a=r['allocation']
                self.assertTrue(0<=a['floor']==min(a['prior'],a['current'])<=100)
                self.assertTrue(0<=a['score']<=100 and a['n']>=20)

    def test_culture_fixed_inputs_and_missing_answers(self):
        r={'techReview':{'score':60,'n':5},'github':{'participants':10,'repeat':8,'score':55},
           'survey':{'motivated':0,'invested':80}}
        scores(r,None,40)
        self.assertEqual((r['practiceScore'],r['missionScore']),(60,40))
        r['github'].update(stars=80000,forks=1200,observers=50000,score=90)
        r['survey'].update(stay=95)
        r.update(research={'share':95},tech=['team','lab'],dream=['purpose'],glass={'approval':100})
        scores(r,None,40)
        self.assertEqual((r['practiceScore'],r['missionScore']),(60,40))
        r['survey'].pop('motivated')
        r['techReview']['n']=4
        scores(r,None,40)
        self.assertIsNone(r['practiceScore'])
        self.assertIsNone(r['missionScore'])
        r['techReview']['n']=5
        r['github'].update(participants=4,repeat=4)
        scores(r,None,40)
        self.assertIsNone(r['repeatScore'])
        self.assertIsNone(r['practiceScore'])

    def test_culture_annual_pairs_and_peer_fallback(self):
        end,prev='2025-12-31','2024-12-31'
        facts=[['filing','USD',end,prev,period,day,key,key,'USD',amount]
               for period,day,values in [('current',end,(1,-99,40)),('prior',prev,(120,20,20))]
               for key,amount in zip(('sales','op','rd'),values)]
        self.assertEqual(allocation_pair(facts)['floor'],20)
        self.assertIsNone(allocation_pair(facts[:-1]))
        for column,value in [(0,'other'),(5,end),(7,'differentTag'),(8,'CAD'),(9,101),(9,None)]:
            changed=[row[:] for row in facts]
            changed[-1][column]=value
            self.assertIsNone(allocation_pair(changed))
        # Two tickers for one issuer do not qualify a 19-company industry for its own rank.
        rows={i:{'cik':str(i%20)} for i in range(21)}
        market={i:{'industry':'small' if i!=19 else 'other','sector':'large'} for i in rows}
        for _,key,xs in peer_groups(market,rows,{i:i%20 for i in rows}):
            self.assertEqual(key,('sector','large'))
            self.assertEqual(xs,list(range(20)))

    def test_culture_missing_data_and_disclosure_bias(self):
        # More corporate statements or a higher CEO approval cannot raise either score.
        r={'research':{'share':58},'glass':{'culture':3,'recommend':70,'outlook':60}}
        scores(r,None)
        self.assertEqual(r['techScore']['value'],58)
        self.assertEqual(r['dreamScore']['value'],60)
        r.update(tech=['rd','team','lab'],dream=['alignment','future'],note={'text':'vision'})
        r['glass'].update(approval=100,n=90000)
        scores(r,None)
        self.assertEqual(r['techScore']['value'],58)
        self.assertEqual(r['dreamScore']['value'],60)
        r={'jobs':{'count':9,'eng':9},'github':{'score':None}}
        scores(r,None)
        self.assertIsNone(r['techScore'])
        self.assertIsNone(r['dreamScore'])
        self.assertIsNone(github_component({'participants':4}))
        self.assertEqual(github_component({'participants':10,'repeat':5,'observers':10}),50)
        r={'investment':{'ratio':150}}
        scores(r,{'median':150})
        self.assertEqual(r['techScore']['value'],50)

    def test_restrict_columns_to_views(self):
        self.assertEqual(set(self.data), {"seed", "sbi", "metrics", "pca", "market", "finance", "context"})
        with closing(database(database_path())) as con:
            for tab, view in (("seed", "market_explorer_seed"), ("metrics", "metric_coverage"), ("sbi", "sbi_symbol_review")):
                cols = {c[0] for c in con.execute(f"SELECT * FROM {view} LIMIT 0").description}
                if tab == "seed":
                    cols.update(COORDS)
                if tab == "metrics":
                    cols.update(("finance_status","finance_source","finance_count","finance_method"))
                if tab == "sbi":
                    cols.update(("description", "businessGroup"))
                self.assertTrue(all(set(r) == cols for r in self.data[tab]))
                self.assertFalse(cols & {"legacy_total", "legacy_rank", "body", "backtest_ready"})

    def test_descriptions(self):
        sbi = self.data["sbi"]
        entries_path = ROOT / "data" / "descriptions.json"
        if entries_path.is_file():
            entries = json.loads(entries_path.read_text(encoding="utf8"))
            self.assertEqual(len(entries), 4288)
            for row in sbi:
                if row["category"] == "ETF欄":
                    self.assertIsNone(row["description"])
                    self.assertIsNone(row["businessGroup"])
                    continue
                item = entries[row["row_id"]]
                self.assertEqual(item["ticker"], row["ticker"])
                self.assertEqual(item["description"], row["description"])
                self.assertEqual(item["group"], row["businessGroup"])
                self.assertTrue(row["description"])
            cha = [r for r in sbi if r["ticker"] == "CHA"]
            self.assertEqual(len({r["description"] for r in cha}), 2)
            self.assertEqual(next(r["businessGroup"] for r in sbi if r["ticker"] == "NVDA"), "半導体")

    def test_descriptions_missing_and_mismatched(self):
        first = dict(self.data["sbi"][0])
        with TemporaryDirectory() as t:
            path = Path(t) / "descriptions.json"
            add_descriptions([first], path)
            self.assertIsNone(first["description"])
            self.assertIsNone(first["businessGroup"])
            path.write_text(json.dumps({first["row_id"]: {"ticker": "WRONG"}}), encoding="utf8")
            with self.assertRaises(ValueError):
                add_descriptions([first], path)

    def check_projection(self, rows, pca, features):
        self.assertEqual(pca["features"], list(features))
        x = standardized_ranks(rows, features)
        axes = np.array(pca["loadings"])
        z = np.array([[r[k] for k in COORDS] for r in rows])
        self.assertEqual(axes.shape, (len(features), 3))
        np.testing.assert_allclose(axes.T @ axes, np.eye(3), atol=1e-10)
        np.testing.assert_allclose(x @ axes, z, atol=1e-10)
        np.testing.assert_allclose(np.var(z, axis=0) / np.var(x, axis=0).sum(), pca["variance"])
        a, b, c = pca["variance"]
        self.assertTrue(a >= b >= c > 0 and a + b + c <= 1 + 1e-12)
        self.assertTrue(np.isfinite(z).all())

    def test_finance_catalog(self):
        f=self.data["finance"]
        from collections import Counter
        counts=Counter(k for r in f["rows"] for k in r["values"])
        self.assertEqual([r["ticker"] for r in f["rows"]],[r["ticker"] for r in self.data["market"]["rows"]])
        self.assertEqual(dict(counts),{a["key"]:a["count"] for a in f["axes"]})
        self.assertEqual(len(counts),142)
        self.assertEqual(sum(m["finance_status"]!="pending" for m in self.data["metrics"]),109)
        self.assertTrue(all(m["finance_method"] for m in self.data["metrics"]))
        self.assertEqual(len(self.data['context']['metrics']),12)
        self.assertTrue(counts.keys().isdisjoint(self.data['context']['metrics']))
        self.assertTrue(all(not r["filed"] or r["filed"]<=f["asOf"] for r in f["rows"]))

    def test_leadership(self):
        f=self.data['finance']
        securities={r['ticker']:r for r in f['rows']}
        by_cik=f['leadership']['byCik']
        roster=lambda t: by_cik[securities[t]['cik']]
        self.assertGreater(len(by_cik),3500)
        self.assertEqual(roster('GOOG'),roster('GOOGL'))
        self.assertEqual(roster('AMZN')[1]['months'],302)
        self.assertEqual(roster('AAPL')[0]['name'],'John Ternus')
        self.assertEqual(roster('AAPL')[1]['age'],56)
        self.assertEqual(roster('AAPL')[1]['deathYear'],2011)
        self.assertEqual(roster('NVDA')[0]['months'],404)
        self.assertEqual(roster('NVDA')[0]['role'],'CEO')
        self.assertEqual(len(roster('NVDA')),3)
        self.assertTrue(roster('EXPO')[0]['reviewed'])
        self.assertEqual(roster('EXPO')[0]['terms'][0][0],'2018-05')
        self.assertGreater(sum(any(p.get('history') for p in g) for g in by_cik.values()),3000)
        self.assertTrue(all(roster('DHX')[0].get(k) for k in ('policy','speech','bio','board','history')))
        self.assertEqual(roster('DHX')[0]['vote'][1:4],[30620742,1417673,'反対'])
        self.assertGreater(sum(any(p.get('vote') for p in g) for g in by_cik.values()),1000)
        self.assertIn('The Guardian',roster('SBUX')[0]['external'][0][1])
        self.assertTrue(any('TIME 100' in e[1] for p in roster('ZM') for e in p.get('external',[])))
        self.assertTrue(any('棄権' in e[1] for p in roster('MDT') for e in p.get('external',[])))
        self.assertTrue(any('報酬' in e[1] for p in roster('PENN') for e in p.get('external',[])))
        self.assertTrue(any('イェール大学' in e[1] for p in roster('MSI') for e in p.get('external',[])))
        self.assertTrue(any('米国化学会' in e[1] for p in roster('AA') if p['name']=='Charles Martin Hall' for e in p.get('external',[])))
        self.assertTrue(any('赤字' in e[2] and '/nasdaq-abat/' in e[3] for p in roster('ABAT') for e in p.get('external',[])))
        self.assertTrue(any('裁量' in e[2] for p in roster('AAON') for e in p.get('external',[])))
        self.assertTrue(any('デトロイト' in e[1] for p in roster('RKT') if p['name']=='Dan Gilbert' for e in p.get('external',[])))
        self.assertTrue(any('Krishna' in title for p in roster('RKT') for title in p.get('assessmentSources',{}).values()))
        self.assertGreaterEqual(sum(any(p.get('assessmentSources') for p in group) for group in by_cik.values()),100)
        for group in by_cik.values():
            for person in group:
                for url in person.get('assessmentSources',{}):
                    self.assertEqual(sum(e[3]==url for e in person['external']),1)
                    self.assertNotIn('simplywall.st',url)
                for _,source,summary,url in person.get('external',[]):
                    if source.startswith('Simply Wall St'):
                        self.assertIn('chiefScore',person)
                        self.assertTrue(url.startswith('https://simplywall.st/stocks/us/') and url.endswith('/management'))
                        self.assertIn('報酬',summary)
        self.assertGreater(sum(any('chiefScore' in p for p in g) for g in by_cik.values()),600)
        self.assertTrue(all(p.get('chief') and 0<=p['chiefScore']<=100 for g in by_cik.values() for p in g if 'chiefScore' in p))
        self.assertEqual(securities['NVDA']['values']['founder_ceo'],1)
        self.assertEqual(securities['MSFT']['values']['founder_ceo'],0)
        self.assertNotIn('founder_ceo',securities['TSEM']['values'])
        self.assertNotIn('ceo_age',securities['TSM']['values'])
        self.assertEqual(sum(p['role']=='共同CEO' for p in roster('ORCL')),2)
        self.assertNotIn('ceo_tenure',securities['ORCL']['values'])
        for cik,members in by_cik.items():
            self.assertRegex(cik,r'^\d{10}$')
            for p in members:
                self.assertNotIn('dob',p)
                self.assertTrue(p.get('sources') or p.get('filing') or p.get('org'))
                if 'filing' in p:
                    self.assertIn('/data/'+str(int(cik))+'/',p['filing'])
                    self.assertLessEqual(p['filed'],f['leadership']['asOf'])
                if 'philosophy' in p:
                    self.assertTrue(p.get('statements'))
                for k in ('bio','board','extracts','policy','speech'):
                    pairs=p.get('translations',{}).get(k,[])
                    self.assertEqual(len(pairs),len(p.get(k,[])))
                    for text,notice in pairs:
                        self.assertRegex(text,'[ぁ-んァ-ン一-龠]')
                        self.assertIsInstance(notice,bool)
                if 'vote' in p:
                    dt,yes,no,kind,url=p['vote']
                    self.assertFalse(1900<=yes<=2100)
                    self.assertIn(kind,('反対','支持保留'))
                    self.assertIn('/data/'+str(int(cik))+'/',url)
                for k in ('statements','reviews','extracts','history','policy','speech','bio','board','external','internal'):
                    group=p.get(k,[])
                    self.assertEqual([r[0] for r in group],sorted((r[0] for r in group),reverse=True))
                    for when,source,summary,url in group:
                        self.assertLessEqual(when,f['leadership']['asOf'])
                        self.assertTrue(source and summary and url.startswith('https://'))

    def test_officer_scope_and_dates(self):
        self.assertIsNone(ceo_role('CEO Amazon Web Services'))
        self.assertIsNone(ceo_role('Former Chief Executive Officer'))
        self.assertEqual(ceo_role('Co-Chief Executive Officer'),'共同CEO')
        self.assertEqual(ceo_role('Interim President and CEO'),'暫定CEO')
        self.assertIsNone(person_key('Smith'))
        self.assertEqual(person_key('Su Lisa T',sec=True),person_key('Lisa Su'))
        self.assertIsNone(months([['2005',None]],'2026-12-15'))
        self.assertEqual(months([['2018-03','2020-03'],['2026-11',None]],'2026-12-15'),25)
        with self.assertRaises(ValueError):
            months([['2027-01',None]],'2026-12-15')

    def test_network(self):
        finance=self.data["finance"]
        net=finance['network']
        tickers={r['ticker'] for r in finance['rows']} | {'OpenAI'}
        self.assertGreater(len(net['links']),11000)
        for a,b,day,k,frac,amt,end,note,url,quality,rho,*_ in net['links']:
            self.assertTrue(a!=b and a in tickers and b in tickers)
            self.assertTrue(url.startswith("https://") and day<="2026-12-14")
            self.assertTrue(rho is None or abs(rho)<=1)
            if frac is not None:
                self.assertTrue(0<frac<=1 and k in ('sales','supply') and end<=day)
                self.assertRegex(url, r"^https://www\.sec\.gov/Archives/edgar/data/\d+/\d{18}/[^/]+\.htm[l]?$")
                self.assertNotIn(".htm0",url)
            if amt is not None:
                self.assertTrue(amt>0 and quality=='official')
        self.assertTrue(any(e[:2]==['NVDA','FN'] and e[4]==.163 for e in net['links']))
        self.assertEqual(net['h']['NVDA']['top'][1],'unnamed')
        self.assertAlmostEqual(net['h']['NVDA']['top'][3],.22)
        self.assertEqual(net['h']['NVDA']['y'][-1][:3],[20260125,215938,130387])
        self.assertTrue(any(r[:3]==[20260125,68127,44299] and r[6]==1 for r in net['h']['NVDA']['q']))
        self.assertTrue(any(r[0]==20241231 and r[-1]==2 for r in net['h']['TSM']['y']))
        for r in finance['rows']:
            v=r['values']
            if 'peer_gap' in v:
                self.assertAlmostEqual(v['peer_gap'],100*(v['psr_derived']/v['peer_baseline']-1))
            if 'customer_hhi' in v:
                self.assertTrue(v['customer_hhi']<=v['customer_hhi_high']+1e-9<=1.000001)

    def test_network_observations(self):
        with closing(database(database_path())) as con:
            self.assertEqual(con.execute("select count(*),count(distinct (cik,freq,end_on)) from network_trends").fetchone(),(207478,207478))
            self.assertEqual(con.execute("select count(*),count(distinct ticker) from network_daily").fetchone(),(14666192,5428))
            self.assertEqual(con.execute("select count(*) from network_links where kind in ('sales','supply')").fetchone()[0],3506)
            self.assertEqual(con.execute("select count(*) from network_links where kind='capital' and fraction is not null").fetchone()[0],0)
            self.assertEqual(con.execute("select count(*) from network_event_returns where start_on>=observed or end_on<observed or horizon not in (20,60)").fetchone()[0],0)

    def test_dcf_inputs(self):
        from .dcf import disclosed_debt
        self.assertIsNone(disclosed_debt({'lt': 15}))
        self.assertEqual(disclosed_debt({'lt': 10,'ltcurrent': 2,'curdebt': 3,'cp': 1}),13)
        self.assertEqual(disclosed_debt({'debt': 0, 'lt': 10,'ltcurrent': 2}),0)
        self.assertIsNone(disclosed_debt({'ltlease': 9}))
        self.assertEqual(disclosed_debt({'ltlease': 9,'ltleasecurrent': 1,'lt': 8,'st': 2}),12)
        self.assertEqual(disclosed_debt({'debt': 14,'ltlease': 9,'ltleasecurrent': 1,'cp': 2}),14)
        refs={r['ticker']: r for r in self.data['finance']['rows']}
        records={t:r['dcf'] for t,r in refs.items() if 'dcf' in r}
        self.assertEqual(records['GOOG'], records['GOOGL'])
        self.assertEqual(records['GOOG']['shares'],12294)
        self.assertEqual(records['PLTR']['debt'],0)
        self.assertEqual(records['AAPL']['debt']-records['AAPL']['cash'],43806)
        self.assertEqual(records['TSLA']['otherClaims'],600)
        self.assertEqual(records['CRM']['shares'],796)
        self.assertEqual(records['RIVN']['cash'],3509)
        self.assertEqual(records['SBUX']['securities'],493.8)
        self.assertEqual(records['ADBE']['debt'],6363)
        self.assertEqual(records['AVGO']['end'],'2026-08-02')
        self.assertEqual(records['AVGO']['debt'],59419)
        self.assertGreaterEqual(sum('debt' in v for v in records.values()),1500)
        for t,r in records.items():
            if 'shares' in r:
                self.assertGreater(r['shares'],0)
                self.assertLessEqual(r['shareEnd'],self.data['finance']['asOf'])
            if 'debt' in r:
                self.assertNotIn('debtPart',r)
                self.assertGreaterEqual(min(r['cash'],r['debt']),0)
                self.assertLessEqual(r['end'],self.data['finance']['asOf'])
                self.assertIn('/'+str(int(refs[t]['cik']))+'/',r['url'])
            if 'debtPart' in r:
                self.assertGreaterEqual(r['debtPart'][1],0)
                self.assertIn('cash',r)
                self.assertIn('url',r)
            if r.get('shareBasis')=='reviewed':
                self.assertIn(t,r['tickers'])
                self.assertEqual(refs[t]['cik'],r['cik'])

    def test_sales_estimates(self):
        from .estimates import normalize
        cur=dict(period='0y',avg=120,yearAgoRevenue=100,numberOfAnalysts=4,currency='USD',
                 low=117,high=129,growth=.2)
        nxt=dict(period='+1y',avg=132,yearAgoRevenue=120,numberOfAnalysts=2,currency='USD',growth=.1)
        def summary(*items):
            return normalize(dict(revenue=list(items)),'2026-12-16')
        point=summary(cur,nxt)
        self.assertEqual(point['current']['growth'],20)
        self.assertEqual(point['next']['growth'],10)
        self.assertEqual(point['next']['n'],2)
        self.assertNotIn('next',summary(cur,dict(nxt,currency='EUR')))
        self.assertNotIn('next',summary(cur,dict(nxt,yearAgoRevenue=111)))
        self.assertIsNone(summary(dict(cur,growth=.5)))
        self.assertIsNone(summary(dict(cur,numberOfAnalysts=0)))
        self.assertIsNone(summary(dict(cur,currency='')))
        self.assertIsNone(summary(dict(cur,period='0q')))
        self.assertNotIn('growth',summary(dict(cur,yearAgoRevenue=0))['current'])
        for item in self.data['finance']['estimates'].values():
            for field in ['current','next']:
                if field in item:
                    info=item[field]
                    self.assertGreater(info['n'],0)
                    if 'growth' in info:
                        self.assertAlmostEqual(info['growth'],100*(info['avg']/info['base']-1),places=5)
        with patch('server.api.estimates.fetch',return_value={'AAPL':point}) as get:
            status,body=asyncio.run(request(self.api,'/api/estimates',query=b'symbols=AAPL,AAPL'))
            self.assertEqual(status,200)
            self.assertEqual(json.loads(body)['AAPL'],point)
            get.assert_called_once_with(['AAPL'])
            status,_=asyncio.run(request(self.api,'/api/estimates',query=b'symbols=AAPL,not_allowed'))
            self.assertEqual(status,400)
            get.assert_called_once()

    def test_finance_pca(self):
        f=self.data["finance"]
        pca=f["pca"]
        complete=[]
        for r in f["rows"]:
            if all(k in r["values"] for k in pca["features"]):
                complete.append({**r["values"],**{k:r[k] for k in COORDS}})
            else:
                self.assertTrue(all(r[k] is None for k in COORDS))
        self.assertEqual(pca["count"],len(complete))
        self.check_projection(complete,pca,tuple(pca["features"]))

    def test_profiles(self):
        f=self.data['finance']
        profiles=f['profiles']
        self.assertEqual(set(profiles),{row['ticker'] for row in f['rows']})
        with closing(database(database_path())) as con:
            n,covered,employees=con.execute("""select sum(dated_points),countif(dated_points>=2),
                count(employees_latest) from company_staff_coverage""").fetchone()
        self.assertGreater(covered,2500)
        self.assertEqual(sum(len(v['staff']) for v in profiles.values()),n)
        self.assertEqual(sum(len(v['staff'])>1 for v in profiles.values()),covered)
        self.assertEqual(sum('employees' in v['values'] for v in f['rows']),employees)
        self.assertEqual(profiles['TSM']['y']['currency'],'TWD')
        self.assertEqual(profiles['TSM']['y']['periods'][-3][:6],
                         [20231231,2161735.8,921465.6,292150.5,949816.8,851740.0])
        self.assertEqual(profiles['ASML']['y']['currency'],'EUR')
        self.assertEqual(profiles['ASML']['y']['periods'][-4][:6],
                         [20221231,21173.4,6500.7,7205.0,1281.8,5624.2])
        for ticker in ('TSM','ASML'):
            self.assertLess(profiles[ticker]['y']['periods'][0][0],20221231)
            self.assertEqual([row[0] for row in profiles[ticker]['y']['periods'][-4:]],
                             [20221231,20231231,20241231,20251231])
        self.assertEqual(profiles['NVDA']['staff'][-1],[20260125,42000])
        for item in f['rows']:
            v=item['values']
            entry=profiles[item['ticker']]
            if entry['staff']:
                dates=[x[0] for x in entry['staff']]
                self.assertEqual(sorted(set(dates)),dates)
                self.assertLessEqual(max(dates),20261214)
                self.assertEqual(entry['staff'][-1][1],v['employees'])
                self.assertTrue(entry['staffURL'].startswith('https://stockanalysis.com/stocks/'))
                for key,raw in [('operating_income_per_employee_usd_derived','operating_income'),('revenue_per_employee_usd_derived','revenue')]:
                    if raw in v:self.assertAlmostEqual(v[raw]/v['employees'],v[key])

    def test_statement_coverage(self):
        f = self.data['finance']
        profiles, charts = f['profiles'], f['network']['h']
        self.assertEqual(profiles['BHP']['s']['currency'],'USD')
        self.assertEqual(len(profiles['BHP']['s']['periods']),10)
        self.assertEqual(profiles['TSM']['q']['periods'][-1][:2],[20260930,1494243.284])
        self.assertEqual(charts['ASBH']['y'][-1][1],345.019)
        self.assertEqual(charts['MC']['y'][-1][:2],[20251231,1516.796])
        self.assertEqual(charts['AMH']['y'][-1][1],1850.234)
        self.assertEqual(charts['GERN']['y'][-1][1:3],[223.37,-68.585])
        self.assertEqual(charts['AZR']['y'][-1][5],-7.977171)
        self.assertEqual(charts['OGEN']['y'][-1][5],-9.842487)
        self.assertEqual(profiles['AZR']['incomeFilings']['20251231'],'0001213900-26-024175')
        self.assertEqual(charts['FFR']['y'][-1][5],-16.965875)
        self.assertEqual(charts['CBAN']['y'][-1][1],132.181)
        for t in ('CBAN','FCBC','MUX','WTRG'):
            year = charts[t]['y'][-1]
            quarters = [q for q in charts[t]['q'] if 20250101<=q[0]<=20251231]
            self.assertEqual(len(quarters),4,t)
            for i in (1,5):
                self.assertAlmostEqual(sum(q[i] for q in quarters),year[i],places=3,msg=t)
        self.assertEqual(profiles['WTRG']['pairs']['1'][7:9],[757668000,920951000])
        self.assertEqual(charts['ASBH']['q'][-1][5],28.989)
        self.assertAlmostEqual(charts['UPC']['y'][-1][1],17.858732)
        self.assertEqual(profiles['FLSC']['initial'],['2026-08-07','2026-09-30',-112569])
        self.assertFalse(charts['FLSC']['q'])
        self.assertEqual(profiles['PWRL']['fundAssets'][-1][:2],['2026-03-31',13.14])
        self.assertEqual(profiles['AVRX']['statementCik'],'0001661059')
        self.assertEqual(profiles['AOMC']['statementCik'],'0000798528')
        self.assertEqual(charts['KOD']['y'][-1][1],0)
        self.assertIn('zeroSales',profiles['KOD'])
        for t,p in profiles.items():
            for key,source in p.get('statementSources',{}).items():
                freq,unit = key[0],key[1:]
                if unit=='USD' and freq!='s':
                    periods = charts[t][freq]
                else:
                    self.assertEqual(p[freq]['currency'],unit)
                    periods = p[freq]['periods']
                rows = {r[0]:r for r in periods}
                self.assertEqual(list(rows),sorted(set(r[0] for r in periods)))
                self.assertEqual(len(rows),len(periods))
                for when,groups in source.items():
                    stamp = int(when)
                    self.assertLessEqual(stamp,20261214)
                    mask = 0
                    for bits,origin,*earlier in groups:
                        self.assertTrue(0<bits<=31 and not mask&bits)
                        mask |= bits
                        if origin=='overview':
                            self.assertLessEqual(p['overview'][freq][1],f['asOf'])
                        elif origin=='fdic':
                            self.assertTrue(p['fdic'].startswith('https://api.fdic.gov/'))
                        elif origin not in ('yahoo','operating'):
                            for accession in [origin,*earlier]:
                                self.assertRegex(accession,r'^\d{10}-\d{2}-\d{6}$')
                    self.assertFalse(any(mask&(1<<i) and v is None for i,v in enumerate(rows[stamp][1:6])))
        with (ROOT/'statement-coverage.csv').open(encoding='utf-8-sig',newline='') as stream:
            published = list(csv.reader(stream))[1:]
        self.assertEqual(len(published),5571)
        for actual,row in zip(published,coverage(self.data),strict=True):
            self.assertEqual(actual,['' if item is None else str(item) for item in row],row[0])
        with (ROOT/'employee-coverage.csv').open(encoding='utf-8-sig',newline='') as stream:
            employees = list(csv.reader(stream))[1:]
        expected = sorted(employee_coverage(self.data),key=lambda row:(not row[0],row[1]))
        self.assertEqual(sum(bool(row[0]) for row in employees),1171)
        for actual,row in zip(employees,expected,strict=True):
            self.assertEqual(actual,['' if item is None else str(item) for item in row],row[1])

    def test_annual_payouts(self):
        f = self.data['finance']
        profiles = f['profiles']
        self.assertNotIn('payouts', profiles['UPC'])
        self.assertNotIn('payouts', profiles['TSLA'])
        self.assertEqual(profiles['AAPL']['payouts']['USD']['20170930'][:2], [12769, 32900])
        self.assertEqual(profiles['AAPL']['payouts']['USD']['20260926'][:2], [15721, 86390])
        self.assertEqual(profiles['NVDA']['payouts']['USD']['20260125'][:2], [974, 40086])
        self.assertEqual(profiles['TSM']['payouts']['TWD']['20251231'][:2], [466779.2, 0])
        self.assertEqual(profiles['BRK.B']['payouts']['USD']['20241231'][:2], [None, 2918])
        self.assertEqual(profiles['GOOG']['payouts'], profiles['GOOGL']['payouts'])
        # The DEF 14A tagged 4,433 dollars. The 10-K reports 4,433 million.
        self.assertEqual(f['network']['h']['FDX']['y'][-1][5], 4433)
        self.assertEqual(profiles['FDX']['incomeFilings']['20260531'], '0001048911-26-000105')
        self.assertEqual(f['network']['h']['KRC']['y'][-1][5], 302.64)
        self.assertEqual(sum('payouts' in p for p in profiles.values()), 3510)
        for ticker, p in profiles.items():
            for currency, amounts in p.get('payouts', {}).items():
                if currency == 'USD':
                    years = f['network']['h'][ticker]['y']
                else:
                    self.assertEqual(p['y']['currency'], currency)
                    years = p['y']['periods']
                self.assertTrue(set(amounts) <= {str(row[0]) for row in years}, ticker)
                for values in amounts.values():
                    self.assertTrue(any(v is not None for v in values[:2]))
                    for amount, filing in zip(values[:2], values[2:], strict=True):
                        self.assertEqual(amount is None, filing is None)
                        if amount is not None:
                            self.assertGreaterEqual(amount, 0)
                            self.assertRegex(filing, r'^\d{10}-\d{2}-\d{6}$')

    def test_filing_merge(self):
        from datetime import date
        rows = [[20260125, None, 0, None, 4, -2], [20250126, 3, 4, None, None, 2]]
        merge_filing(rows, date(2026, 1, 31), True, [1500000, 99, 2300000, 3, 4])
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0][:6], [20260125, 1.5, 0, 2.3, 4, -2])
        merge_filing(rows, date(2025, 1, 26), False, [0, 0, None, None, 0])
        self.assertEqual(rows[1], [20250126, 3, 4, None, None, 2])
        merge_filing(rows, date(2024, 1, 28), False, [0, None, None, None, -1000000])
        self.assertEqual(rows[-1][:6], [20240128, 0, None, None, None, -1])

    def test_company_chart_supplement(self):
        from datetime import date
        f = self.data['finance']
        histories = f['network']['h']
        profiles = f['profiles']
        values = {r['ticker']: r['values'] for r in f['rows']}
        for ticker, amount in [('CRWD',4812.005), ('VLO',122687), ('GS',58283), ('JPM',182447),
                               ('NEE',27412), ('ANT',4585), ('NVS',56674), ('AMZN',716924),
                               ('SPCX',18674), ('CBRS',509.991), ('LHX',21865), ('XOM',323905),
                               ('HSBC',68274), ('COLB',2301), ('ARGX',4151.316)]:
            self.assertEqual(histories[ticker]['y'][-1][1], amount, ticker)
            v = values[ticker]
            self.assertAlmostEqual(v['revenue_ttm_usd_m'], amount)
            self.assertAlmostEqual(v['psr_derived'], v['market_cap_usd_m'] / amount)
        self.assertNotIn('pe_trailing', values['CRWD'])
        self.assertNotIn('psr_derived', values['SKHY'])
        self.assertEqual(profiles['SKHY']['y']['currency'], 'KRW')
        self.assertEqual(profiles['SKHY']['y']['periods'][-1][1], 97146675)
        self.assertEqual(profiles['SMFG']['y']['periods'][-1][1], 4841783)
        self.assertEqual(histories['AIOT']['y'][-1][5], -20.552)
        self.assertEqual(histories['AIT']['y'][-1][5], 414.525)
        self.assertNotIn('caps', profiles['UPC'])
        self.assertEqual(next(r for r in histories['LHX']['q'] if r[0]==20260102)[1:3], [5648,393])
        q4 = next(r for r in histories['CRWD']['q'] if r[0]==20260131)
        self.assertEqual((q4[1],q4[6]), (1305.375,1))
        self.assertEqual(histories['AMZN']['y'][-1][0], 20251231)
        caps = {d: cap for d,cap,*_ in profiles['NVDA']['caps']}
        self.assertAlmostEqual(caps[20260125], 4561131.68)
        self.assertAlmostEqual(caps[20230129], 502200.894356, places=3)
        for t, p in profiles.items():
            for key in ('y','q'):
                dates = [r[0] for r in histories.get(t,{}).get(key,[])]
                self.assertEqual(dates, sorted(set(dates)), t)
            for end,cap,trade,basis in p.get('caps',[]):
                gap = (date.fromisoformat(str(end)) - date.fromisoformat(str(trade))).days
                self.assertTrue(0 <= gap <= 6 and cap > 0, (t, end))
                self.assertIn(basis, ('end','q','y'))

    def test_reviewed_sales(self):
        f = self.data['finance']
        charts = f['network']['h']
        values = {r['ticker']: r['values'] for r in f['rows']}
        for ticker, sales in [('AENT', 1148.986), ('FIX', 9101.641), ('FLS', 4729.260),
                              ('CFR', 2235.244), ('BN', 75100), ('HONA', 17404), ('VYLR', 9898),
                              ('GAIA', 98.954), ('NTAP', 6925), ('TAP', 11140.8), ('NTRS', 8086.4)]:
            with self.subTest(ticker=ticker):
                v = values[ticker]
                self.assertAlmostEqual(charts[ticker]['y'][-1][1], sales)
                self.assertAlmostEqual(v['revenue'], sales * 1e6)
                self.assertAlmostEqual(v['revenue_ttm_usd_m'], sales)
                if 'market_cap_usd_m' in v:
                    self.assertAlmostEqual(v['psr_derived'], v['market_cap_usd_m'] / sales)
        self.assertEqual(charts['FIX']['y'][-1][2], 1314.589)
        self.assertTrue(all(r[1] > 0 for r in charts['FLS']['y']))
        self.assertTrue(all(r[0] % 10000 == 630 for r in charts['AENT']['y']))
        for ticker, end, sales, net in [('FIX', 20251231, 2646.067, 330.806),
                                        ('AENT', 20260630, 268.1, -3.521),
                                        ('FLS', 20251231, 1222.191, -28.994),
                                        ('HONA', 20251231, 4508, 422),
                                        ('VYLR', 20251231, 1737, -610)]:
            q4 = next(r for r in charts[ticker]['q'] if r[0] == end)
            self.assertEqual((q4[1], q4[5], q4[6]), (sales, net, 1), ticker)
        bank = values['CFR']
        self.assertAlmostEqual(bank['revenue_yoy_pct'], 100 * (2235.244 / 2063.710 - 1))
        self.assertAlmostEqual(bank['net_margin_pct_derived'], 100 * 648.557 / 2235.244)
        self.assertAlmostEqual(bank['q_sales'], 576009000)
        self.assertAlmostEqual(bank['q_yoy'], 100 * (576.009 / 546.877 - 1))
        self.assertNotIn('psr_derived', bank)
        mfc = f['profiles']['MFC']
        self.assertEqual(mfc['y']['currency'], 'CAD')
        self.assertEqual(mfc['y']['periods'][-1][1], 60964)
        quarters = [r for r in mfc['q']['periods'] if r[0]//10000==2025]
        self.assertEqual(len(quarters),4)
        self.assertEqual(sum(r[1] for r in quarters),60964)
        for field in ('revenue', 'q_sales', 'psr_derived', 'pe_trailing'):
            self.assertNotIn(field, values['MFC'])

    def test_annual_sales_evidence(self):
        from datetime import date
        def reconcile(sales=8, gross=8, op=2, net=1, quarters=(), source=()):
            row = [20251231, 10, op, None, None, net, *source]
            merge_filing([row], date(2025, 12, 31), False,
                         [sales * 1e6, 2e6, None, None, 1e6], gross * 1e6, annual_quarters=quarters)
            return row[1]

        self.assertEqual(reconcile(), 8)  # A lower confirmed net sale also takes precedence.
        self.assertEqual(reconcile(12, 12), 12)
        self.assertEqual(reconcile(gross=7), 10)
        self.assertEqual(reconcile(op=None), 10)
        self.assertEqual(reconcile(net=2), 10)
        self.assertEqual(reconcile(source=[0, 'report']), 10)
        self.assertEqual(reconcile(quarters=[[20251231, 4, 1, None, None, 1, 1]]), 10)

    def test_share_class_valuations(self):
        profiles = self.data['finance']['profiles']
        for ticker, end, shares, close in [('V', 20260930, 1867000000, 359.33),
                                           ('BRK.A', 20251231, 1438223, 754800),
                                           ('BRK.B', 20251231, 1438223 * 1500, 502.65)]:
            profile = profiles[ticker]
            caps = {d: cap for d, cap, *_ in profile['caps']}
            self.assertEqual(len(caps), len(profile['caps']))
            self.assertEqual(set(map(str, caps)), set(profile['shareClasses']['urls']))
            self.assertAlmostEqual(caps[end], close * shares / 1e6, places=5)
            self.assertNotIn(20171231, caps)
        self.assertNotIn(20260630, [r[0] for r in profiles['V']['caps']])
        self.assertNotIn('caps', profiles['VYLR'])

    def test_psr_peer_ranks_use_distinct_issuers(self):
        rows = [{'cik': cik, 'values': {'psr_derived': psr, 'psr_percentile_peer': 99}}
                for cik, psr in [('a', 1), ('a', 1), ('b', 2), ('c', 2), ('d', 3), ('e', 4), ('f', 2)]]
        update_psr_ranks(rows, [{'industry': 'A'}] * 6 + [{'industry': 'B'}])
        self.assertEqual([r['values'].get('psr_percentile_peer') for r in rows],
                         [10, 10, 40, 40, 70, 90, None])

    def test_published_finance_tables(self):
        finance = self.data['finance']
        with (ROOT / 'finance-axes.csv').open(encoding='utf-8-sig', newline='') as stream:
            table = list(csv.reader(stream))[1:]
        self.assertEqual({r[0]: int(r[4]) for r in table}, {r['key']: r['count'] for r in finance['axes']})
        with (ROOT / 'sales-review.csv').open(encoding='utf-8-sig', newline='') as stream:
            review = list(csv.reader(stream))[1:]
        expected = [[str(v) if v is not None else '' for v in row] for row in sorted(differences(finance))]
        self.assertEqual(review, expected)
        self.assertFalse({'AENT', 'FLS', 'FIX', 'CFR'} & {row[0] for row in review})

    def test_market_benefit_coverage(self):
        data=self.data['finance']['benefits']
        self.assertEqual(len(data),5571)
        self.assertEqual(set(data),{r['ticker'] for r in self.data['finance']['rows']})
        self.assertEqual(sum(1 for b in data.values() if b['reviewed']),130)
        self.assertEqual(sum(1 for b in data.values() if b['primary']),5383)
        with closing(database(database_path())) as con:
            self.assertEqual(con.execute("select count(*),count(distinct accession),count(distinct cik) from benefit_disclosures").fetchone(),(26683,26683,5334))
            self.assertEqual(con.execute("select count(*) from benefit_screen").fetchone()[0],5571)
            self.assertEqual(con.execute("select count(*) from benefit_prices where offset_day=20").fetchone()[0],4712)
        for ticker,b in data.items():
            self.assertEqual(b['ticker'],ticker)
            self.assertEqual(len({f['a'] for f in b['filings']}),b['n_docs'])
            if b['primary']:
                self.assertTrue(b['primary']['u'].startswith('https://'))
                self.assertTrue(b['reviewed'] or b['primary']['a'] in {f['a'] for f in b['filings']})
            else:
                self.assertEqual(b['kind'],'本文未取得')
                self.assertIsNone(b['caution_n'])
                self.assertFalse(b['path'])
            for i,date,stock,sector,n in b['path']:
                self.assertEqual(i<=0,date<b['event_date'])
                self.assertEqual(n<10,sector is None)
                if i==20 and sector is not None:
                    self.assertAlmostEqual(b['excess_20d'],stock-sector,places=3)
            if b['gap'] is not None:
                self.assertAlmostEqual(b['gap'],100*(b['psr']/b['peer_psr']-1),places=3)

    def test_market_benefit_selection(self):
        data=self.data['finance']['benefits']
        result={t for t,b in data.items() if b['candidate']}
        self.assertEqual(len(result),20)
        for late in ('AMBR','CINT'):
            self.assertTrue(data[late]['direct'] and data[late]['improving'])
            self.assertGreater(data[late]['lag_days'],90)
            self.assertNotIn(late,result)
        self.assertEqual({t for t in result if data[t]['kind']!='AI関連売上'},{'ADMA','HUBS','LBRT','LUV','NIQ','UPST'})
        self.assertEqual({t for t in result if data[t]['fcf_margin'] and data[t]['fcf_margin']>0 and data[t]['excess_20d'] is not None and data[t]['excess_20d']<=0},{'ADMA','DIOD','EGHT','NIQ','QNST','TEL','TSSI'})
        for t,b in data.items():
            candidate=(b['reviewed'] and b['kind'] in ('定性報告','数値報告','AI関連売上') and
                       b['latest_end'] is not None and b['lag_days'] is not None and b['lag_days']<=90 and b['latest_margin']>0 and b['latest_sales']>0 and
                       b['latest_delta']>=.5 and b['gap'] is not None and b['gap']<=-10)
            self.assertEqual(candidate,t in result)
            if candidate:
                self.assertTrue(b['interpretation'] and b['note'] and b['primary']['text'])
        self.assertTrue('外注' in data['HUBS']['tags'])
        self.assertFalse('人員再編' in data['TSSI']['tags'])
        self.assertFalse(data['CYAB']['improving'])
        self.assertEqual(data['SEZL']['kind'],'数値報告')

    def test_annual_review(self):
        reviews = self.data['finance']['reviews']
        with closing(database(database_path())) as db:
            cohort = db.execute("""select ticker from company_productivity where years=1
                and staff_pct<0 and sales_pct>10 and op_pct>10""").fetchall()
        self.assertEqual(set(reviews),{t for t, in cohort})
        self.assertEqual(len(reviews),75)
        self.assertEqual(len({v['cik'] for v in reviews.values()}),74)
        self.assertEqual(reviews['BELFA']['sources'],reviews['BELFB']['sources'])
        self.assertEqual(reviews['ANAB']['audit'],'黒字転換')
        self.assertIsNone(reviews['ANAB']['check_op'])
        self.assertEqual({t for t,v in reviews.items() if v['audit'] not in ('年次数値一致','開示通貨でも該当')},
                         {'ANAB','CYAB','HTHT','NTES'})
        self.assertEqual([sum(v[k] is not None for v in reviews.values()) for k in
                          ('peer_gap','return_20d','excess_20d')],[57,71,68])
        for ticker,r in reviews.items():
            self.assertEqual(ticker,r['ticker'])
            self.assertTrue(r['quotes'] and r['tags'] and r['sources'] and r['ai'] and r['other'])
            self.assertIn(r['accession'].replace('-',''),r['filing_url'])
            self.assertLessEqual(r['fiscal_end'],r['filed'])
            for q in r['quotes']:
                self.assertTrue(q['text'] and r['sources'][q['ref']]['url'].startswith('https://'))
            offsets = [v[0] for v in r['path']]
            self.assertEqual(offsets,sorted(set(offsets)))
            for i,day,stock,median,n in r['path']:
                self.assertLessEqual(abs(i),20)
                self.assertEqual(day < r['filed'], i<=0)
                self.assertEqual(median is None,n<10)
                if i==0:
                    self.assertEqual(stock,0)
                if i==20 and median is not None:
                    self.assertAlmostEqual(r['excess_20d'],stock-median,delta=.0002)
            if r['peer_gap'] is not None:
                self.assertAlmostEqual(r['peer_gap'],100*(r['psr']/r['peer_psr']-1),places=3)

    def test_productivity(self):
        from datetime import datetime
        f=self.data['finance']
        by_symbol={row['ticker']:row for row in f['rows']}
        matched=0
        for ticker,p in f['profiles'].items():
            v=by_symbol[ticker]['values']
            staff=dict(p['staff'])
            annual={'USD':f['network']['h'].get(ticker,{}).get('y',[])}
            if 'y' in p:
                annual[p['y']['currency']]=p['y']['periods']
            if 'staffClass' in p:
                sibling=p['staffClass']
                self.assertTrue(by_symbol[ticker]['cik'])
                self.assertEqual(by_symbol[ticker]['cik'],by_symbol[sibling]['cik'])
                self.assertEqual(p['staff'],f['profiles'][sibling]['staff'])
            for years in (1,3,5):
                pair=p.get('pairs',{}).get(str(years))
                suffix='_'+str(years)+'y'
                if not pair:
                    for field in ('staff_growth','matched_sales','matched_op','sales_per_head','op_per_head'):
                        self.assertNotIn(field+suffix,v)
                    continue
                start,end,unit,n0,n1,r0,r1,o0,o1,changed=pair
                self.assertEqual((staff[start],staff[end]),(n0,n1))
                self.assertEqual(end,max(series[-1][0] for series in annual.values() if series),ticker)
                self.assertGreaterEqual(end,20250614)
                self.assertIn(unit,annual)
                self.assertTrue({start,end}.issubset(row[0] for row in annual[unit]),ticker)
                duration=(datetime.strptime(str(end),'%Y%m%d')-datetime.strptime(str(start),'%Y%m%d')).days
                self.assertLessEqual(abs(duration-365.2425*years),20)
                self.assertAlmostEqual(v['staff_growth'+suffix],(n1/n0-1)*100,places=6)
                for key,per_head,a,b in [('matched_sales','sales_per_head',r0,r1),('matched_op','op_per_head',o0,o1)]:
                    if a is None or a<=0 or b is None or (key=='matched_sales' and changed):
                        self.assertNotIn(key+suffix,v)
                        self.assertNotIn(per_head+suffix,v)
                    else:
                        self.assertAlmostEqual(v[key+suffix],(b/a-1)*100,delta=max(1e-6,abs(b/a)*1e-9))
                        self.assertAlmostEqual(v[per_head+suffix],(b/n1/(a/n0)-1)*100,delta=max(1e-6,abs(b/n1/(a/n0))*1e-9))
                if years==1 and n1*100<=101*n0 and (
                    (not changed and r0 and r0>0 and r1 is not None and r1>r0) or
                    (o0 and o0>0 and o1 is not None and o1>o0)):
                    matched+=1
        # The supplement can add a more recent year, disqualifying an old pair,
        # or supply an earlier comparison period absent in the base table.
        self.assertEqual(matched,sum(v.get('staff_growth_1y',999)<=1 and
                                    (v.get('matched_sales_1y',0)>0 or v.get('matched_op_1y',0)>0)
                                    for v in (r['values'] for r in f['rows'])))
        self.assertEqual(f['profiles']['MSFT']['pairs']['1'][:5],[20250630,20260630,'USD',228000,223000])
        self.assertEqual(f['profiles']['TSM']['pairs']['1'][2],'TWD')
        self.assertGreater(matched,500)

    def test_finance_reconciliation(self):
        data={r["ticker"]:r["values"] for r in self.data["finance"]["rows"]}
        for v in data.values():
            if "fcf_cfo_capex" in v:
                self.assertAlmostEqual(v["cash_from_operations"]-v["capital_expenditure"],v["fcf_cfo_capex"])
            if "fcf_ttm_usd_m" in v:
                self.assertAlmostEqual(v["fcf_ttm_usd_m"],v["fcf_cfo_capex"]/1e6)
            if "net_cash_usd_m" in v:
                self.assertAlmostEqual(v["net_cash_usd_m"],-v["net_debt_usd_m_derived"])
        self.assertEqual(data["AAPL"]["revenue_ttm_usd_m"],478834)
        self.assertAlmostEqual(data["ESS"]["revenue_ttm_usd_m"],1887.345)
        self.assertAlmostEqual(data["OWL"]["revenue_ttm_usd_m"],2870.178)
        self.assertNotIn("diluted_weighted_shares",data["MCD"])
        self.assertNotIn("revenue",data["UPC"])
        self.assertNotIn("revenue_ttm_usd_m",data["TSM"])
        self.assertIn("operating_margin_pct",data["TSM"])

    def test_pca_reconstruction(self):
        seed, pca = self.data["seed"], self.data["pca"]
        self.check_projection(seed, pca, FEATURES)
        np.testing.assert_allclose(pca["variance"][:2], (0.3350799303042789, 0.2537968430373837))

    def test_market_pca(self):
        market = self.data["market"]
        if not market["rows"]:
            self.assertIsNone(market["pca"])
            return
        eligible = []
        for row in market["rows"]:
            if all((row[k] or 0) > 0 for k in ("price", "cap", "volume")) and row["change"] is not None:
                eligible.append(row)
            else:
                self.assertTrue(all(row[k] is None for k in COORDS))
        self.assertEqual(market["pca"]["count"], len(eligible))
        self.check_projection(eligible, market["pca"], MARKET_FEATURES)

    def test_market_exclusions(self):
        valid = [
            {"cap": i + 1, "price": (i % 2) + 1, "volume": (i % 3) + 1, "change": i - 4}
            for i in range(10)
        ]
        invalid = [
            {**valid[0], k: v}
            for k in MARKET_FEATURES for v in (None, True, "1", float("nan"), float("inf"))
        ]
        invalid.extend({**valid[0], k: v} for k in ("cap", "price", "volume") for v in (0, -1))
        pca = market_projection(valid + invalid)
        self.assertEqual(pca["count"], len(valid))
        self.check_projection(valid, pca, MARKET_FEATURES)
        self.assertTrue(all(row[k] is None for row in invalid for k in COORDS))
        self.assertIsNone(market_projection(invalid))
        self.assertIsNone(market_projection([dict(r, change=0) for r in valid]))

    def test_price_and_order_do_not_change_projection(self):
        seed = self.data["seed"]
        reversed_copy = [dict(r, close_usd=1, pe_trailing=20, market_cap_usd_m=500) for r in reversed(seed)]
        add_projection(reversed_copy)
        by_id = {r["seed_id"]: [r[k] for k in COORDS] for r in reversed_copy}
        for r in seed:
            np.testing.assert_allclose(by_id[r["seed_id"]], [r[k] for k in COORDS], atol=1e-10)

    def test_null_pca_column_and_non_finite_json(self):
        damaged = [dict(r) for r in self.data["seed"]]
        damaged[0][FEATURES[0]] = None
        with self.assertRaises(ValueError):
            add_projection(damaged)
        for v in (float("nan"), float("inf"), -float("inf")):
            with self.assertRaises(ValueError):
                encode({"x": v})
        self.assertEqual(json.loads(encode(self.data)), self.data)
        self.assertNotIn(b"</script>", encode({"v": "</script>"}))

    def test_market_fallback(self):
        fallback = _market(ROOT / "server" / "not-present.json")
        self.assertEqual(fallback["rows"], [])
        self.assertIsNone(fallback["pca"])
        self.assertEqual(fallback["meta"]["source"], "")
        self.assertIsNone(fallback["meta"]["asOf"])

    def test_local_http(self):
        status, payload = asyncio.run(request(self.api, "/api/dataset"))
        self.assertEqual(status, 200)
        self.assertEqual(payload, encode(self.data))
        status, health = asyncio.run(request(self.api, "/api/health"))
        self.assertEqual((status, json.loads(health)["seed"]), (200, 100))
        self.assertEqual(asyncio.run(request(self.api, "/api/dataset", b"untrusted.example"))[0], 400)
        for path in ("/data/market_lab.duckdb", "/server/dataset.py", "/api/sql", "/openapi.json"):
            self.assertEqual(asyncio.run(request(self.api, path))[0], 404)

    def test_static_files(self):
        with TemporaryDirectory() as t:
            index = Path(t) / "index.html"
            index.write_bytes(b"<html>MarketLab</html>")
            self.assertEqual(asyncio.run(request(create_app(index.parent, sec_path=None), "/")), (200, index.read_bytes()))

    def test_offline_export(self):
        with TemporaryDirectory() as t:
            out = Path(t) / "test" / "snapshot.json"
            subprocess.run(
                [sys.executable, "-B", "-m", "server", "--export", str(out)],
                check=True, capture_output=True, cwd=ROOT,
            )
            self.assertEqual(out.read_bytes(), encode(self.data))


if __name__ == "__main__":
    unittest.main()
