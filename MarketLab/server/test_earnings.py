"""Offline tests with synthetic EDGAR payloads. No live network or working cache."""
import asyncio
from copy import deepcopy
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import time
import unittest
from unittest.mock import patch

import duckdb

from .api import create_app
from .sec_feed import check, issuers, Throttled
from .sec_facts import statements
from .sec_model import snapshot
from .sec_sync import Sync

CIK = '0000000123'
FY = '0000000123-27-000001'
Q3 = '0000000123-26-000002'
PRIOR = '0000000123-26-000001'
AMEND = '0000000123-27-000003'
SELECTED = {FY:['2027-01-28', '10-K', '2026-12-31']}


def fact(tag, val, start='2026-01-01', end='2026-12-31', unit='USD', filing=None):
    acc, (filed, form, _) = next(iter((filing or SELECTED).items()))
    item = dict(accn=acc, filed=filed, form=form, end=end, val=val)
    if start:
        item['start'] = start
    return tag, unit, item


def company(*items, namespace='us-gaap'):
    concepts = {}
    for tag, unit, item in items:
        concepts.setdefault(tag, {'units':{}})['units'].setdefault(unit, []).append(item)
    return dict(cik=123, facts={namespace:concepts})


def annual():
    return company(
        fact('Revenues', 120e6), fact('OperatingIncomeLoss', 30e6), fact('NetIncomeLoss', 15e6),
        fact('NetCashProvidedByUsedInOperatingActivities', 40e6),
        fact('PaymentsToAcquirePropertyPlantAndEquipment', 10e6),
        fact('EarningsPerShareDiluted', 1.5, unit='USD/shares'),
        fact('CashAndCashEquivalentsAtCarryingValue', 25e6, start=None),
        fact('DebtCurrent', 2e6, start=None), fact('LongTermDebtNoncurrent', 10e6, start=None),
        fact('CommonStockSharesOutstanding', 10e6, start=None, unit='shares'),
        fact('PaymentsOfDividends', 4e6), fact('PaymentsForRepurchaseOfCommonStock', 6e6),
        fact('Revenues', 100e6, '2025-01-01', '2025-12-31'),
        fact('OperatingIncomeLoss', 20e6, '2025-01-01', '2025-12-31'),
        *(fact(k, amount, end='2026-09-30', filing={Q3:['2026-10-31','10-Q','2026-09-30']})
          for k, amount in [('Revenues',90e6),('OperatingIncomeLoss',22e6),('NetIncomeLoss',11e6),
                            ('NetCashProvidedByUsedInOperatingActivities',31e6),
                            ('PaymentsToAcquirePropertyPlantAndEquipment',8e6)]))


def base(symbols=('ABC',)):
    rows = [dict(ticker=t, cik=CIK, form='10-K', end='2025-12', filed='2026-01-30', note='通期・USD建て。',
                 values=dict(revenue=100e6, revenue_ttm_usd_m=100, operating_income=20e6,
                             revenue_yoy_pct=12, rd_expense=99, q_sales=25e6, employees=50, q_yoy=8))
            for t in symbols]
    market = [dict(ticker=t, cap=600e6, price=60, industry='Test', sector='Tech', kind='普通株等') for t in symbols]
    h = {t:dict(y=[[20251231, 100, 20, None, None, 10]], q=[[20260930, 25, 3, 2, 1, 2]], p=[]) for t in symbols}
    fin = dict(rows=rows, asOf='2026-12-14', notes='', profiles={t:{'staff':[]} for t in symbols},
               network=dict(h=h, links=[]), axes=[dict(key='revenue', count=len(rows), source='SEC')],
               benefits={t:dict(a_end='2025-12-31') for t in symbols})
    return dict(finance=fin, market=dict(rows=market, meta={}), metrics=[], sbi=[], seed=[])


def submission(selected):
    rows = dict(form=[], filingDate=[], reportDate=[], accessionNumber=[], items=[], isXBRL=[])
    for acc, (filed, form, end) in selected.items():
        for k,v in zip(rows, [form, filed, end, acc, '2.02,9.01', 1]):
            rows[k].append(v)
    return dict(cik=123, filings=dict(recent=rows, files=[]))


class Fake:
    def __init__(self, stop):
        self.stop = stop
        self.calls = []
        self.sub = submission(SELECTED)
        self.facts = annual()

    def get(self, path):
        self.calls.append(path)
        if path.startswith('submissions/'):
            return self.sub
        return self.facts


def publish(data):
    def apply(packets):
        return snapshot(data, packets, 'fixture' if packets else '')[1]
    return apply


class EarningsTests(unittest.TestCase):
    def test_annual_rollover_q4_and_model(self):
        reports = statements(annual(), SELECTED, False)
        self.assertEqual([r['freq'] for r in reports], ['q','y'])
        old = base()
        saved = deepcopy(old)
        new, meta = snapshot(old, {CIK:dict(reports=reports)}, 'v1')
        self.assertEqual(saved, old)
        self.assertEqual(len(meta['applied']), 1)
        fin = new['finance']
        ref = fin['rows'][0]
        v = ref['values']
        self.assertEqual((fin['asOf'],ref['end'],ref['filed']), ('2027-01-28','2026-12','2027-01-28'))
        self.assertEqual(fin['network']['h']['ABC']['q'][-1][:6], [20261231,30,8,7,2,4])
        self.assertEqual(fin['network']['h']['ABC']['y'][-1][:6], [20261231,120,30,30,10,15])
        p = fin['profiles']['ABC']
        self.assertEqual(p['statementSources']['qUSD']['20261231'], [[31,FY,Q3]])
        self.assertEqual(p['payouts']['USD']['20261231'], [4,6,FY,FY])
        self.assertEqual(ref['dcf']['debt'], 12)
        self.assertEqual(ref['dcf']['shares'], 10)
        self.assertEqual(v['psr_derived'], 5)
        self.assertEqual(v['pe_trailing'], 40)
        self.assertEqual(v['eps_ttm_usd'], 1.5)
        self.assertEqual(v['revenue_yoy_pct'], 20)
        self.assertEqual(v['operating_margin_pct'], 25)
        self.assertEqual(v['q_sales'], 30e6)
        self.assertNotIn('q_yoy', v)
        self.assertNotIn('rd_expense', v)
        self.assertEqual(v['employees'], 50)
        self.assertEqual(fin['benefits']['ABC']['latest_end'], '2026-12-31')
        self.assertEqual(ref['sec']['q']['eps'], None)
        self.assertEqual(snapshot(old, {CIK:dict(reports=reports)}, 'v1')[0], new)

    def test_quarter_prior_and_missing_fields(self):
        filing = {FY:['2027-01-05','10-Q','2026-11-30']}
        items = company(fact('Revenues',40e6,'2026-09-01','2026-11-30',filing=filing),
                        fact('Revenues',20e6,'2025-09-01','2025-11-30',filing=filing),
                        fact('OperatingIncomeLoss',0,'2026-09-01','2026-11-30',filing=filing))
        reports = statements(items, filing, False)
        new, _ = snapshot(base(), {CIK:dict(reports=reports)}, 'quarter')
        ref = new['finance']['rows'][0]
        self.assertEqual(ref['end'], '2025-12')
        self.assertEqual(ref['values']['revenue'], 100e6)
        self.assertEqual(ref['values']['q_yoy'], 100)
        self.assertEqual(ref['values']['q_op_margin'], 0)
        self.assertEqual(new['finance']['network']['h']['ABC']['q'][-1], [20261130,40,0,None,None,None])

    def test_stub_year_does_not_create_artificial_quarter_or_half(self):
        doc = company(fact('NetIncomeLoss', 5e6, start='2026-07-01'),
                      fact('NetIncomeLoss', 2e6, start='2026-10-01'))
        reports = statements(doc, SELECTED, False)
        new, summary = snapshot(base(), {CIK:dict(reports=reports)}, 'stub')
        self.assertEqual(summary['applied'], [])
        self.assertEqual(summary['skipped'], ['ABC'])
        self.assertNotIn('s',new['finance']['profiles']['ABC'])
        self.assertEqual(len(new['finance']['network']['h']['ABC']['q']), 1)

    def test_period_caps_only_from_eligible_stored_closes(self):
        old = base()
        old['market']['rows'][0]['dailyQuote'] = dict(day='2027-01-08')
        reports = statements(annual(), SELECTED, False)
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'prices.duckdb'
            with duckdb.connect(str(path)) as db:
                db.execute('create table network_daily(ticker varchar, date date, close double, volume int)')
                db.execute("""insert into network_daily values ('ABC','2026-12-30',55,100),
                    ('ABC','2026-12-31',99,0), ('ABC','2027-01-04',62,110)""")
            updated, _ = snapshot(old, {CIK:dict(reports=reports)}, 'caps', path)
            self.assertEqual(updated['finance']['profiles']['ABC']['caps'], [[20261231,550,20261230,'end']])
            old['market']['rows'][0]['dailyQuote']['day'] = '2026-12-30'
            updated, _ = snapshot(old, {CIK:dict(reports=reports)}, 'caps', path)
            self.assertNotIn('caps',updated['finance']['profiles']['ABC'])

    def test_currency_conflict_and_issuer_guard(self):
        items = company(fact('Revenue', 500e6, unit='EUR'), fact('ProfitLoss', 50e6, unit='EUR'),
                        fact('ProfitLossFromOperatingActivities', 6e6, unit='EUR'),
                        fact('ProfitLossFromOperatingActivities', 7e6, unit='EUR'), namespace='ifrs-full')
        reports = statements(items, SELECTED, False)
        new, _ = snapshot(base(), {CIK:dict(reports=reports)}, 'foreign')
        f = new['finance']
        self.assertNotIn('revenue', f['rows'][0]['values'])
        self.assertNotIn('pe_trailing', f['rows'][0]['values'])
        self.assertEqual(f['rows'][0]['values']['net_margin_pct_derived'], 10)
        self.assertEqual(f['profiles']['ABC']['y']['periods'][-1][1:6],[500,None,None,None,50])
        self.assertEqual(len(f['network']['h']['ABC']['y']), 1)
        mock = Fake(threading.Event())
        mock.facts['cik'] = 99
        with self.assertRaises(ValueError):
            check(mock, CIK, {}, '2026-12-14', None)

    def test_amendment_and_announcement(self):
        amended = {AMEND:['2027-02-01','10-K/A','2026-12-31']}
        doc = annual()
        doc['facts']['us-gaap']['Revenues']['units']['USD'].append(fact('Revenues',125e6,filing=amended)[2])
        mock = Fake(threading.Event())
        mock.sub = submission(SELECTED | amended | {PRIOR:['2027-01-28','8-K','2027-01-28']})
        mock.facts = doc
        target = issuers(base())[0][CIK]
        packet = check(mock, CIK, target, '2026-12-14', None)
        self.assertFalse(packet['waiting'])
        new, _ = snapshot(base(), {CIK:packet}, 'amend')
        self.assertEqual(new['finance']['rows'][0]['values']['revenue'], 125e6)
        self.assertEqual(new['finance']['rows'][0]['values']['net_income_ttm_usd_m'], 15)
        self.assertEqual(new['finance']['rows'][0]['values']['operating_margin_pct'], 24)
        self.assertEqual(len(new['finance']['network']['h']['ABC']['y']), 2)
        self.assertEqual(check(mock, CIK, target, '2026-12-14', packet), packet)
        self.assertEqual(len(mock.calls), 3)
        mock.sub = submission({PRIOR:['2027-04-27','8-K','2027-04-27']})
        pending = check(mock, CIK, target, '2026-12-14', packet)
        self.assertEqual(len(pending['waiting']), 1)
        self.assertEqual(pending['reports'], packet['reports'])

    def test_sync_shared_classes_failure_restart(self):
        d = base(('ABC','ABC.B','XYZ'))
        d['finance']['rows'][-1]['cik'] = None
        targets, missing = issuers(d)
        self.assertEqual((len(targets),missing), (1,['XYZ']))
        with TemporaryDirectory() as folder:
            path = Path(folder)/'cache.sqlite3'
            job = Sync(d, path, publish(d), Fake)
            job.start()
            job.thread.join(5)
            self.assertEqual((job.status()['done'],job.status()['changed']), (1,['ABC','ABC.B']))
            class Broken(Fake):
                def get(self, path):
                    raise OSError()
            job = Sync(d, path, publish(d), Broken)
            self.assertEqual(len(job.status()['applied']), 2)
            job.start()
            job.thread.join(5)
            self.assertEqual(len(job.status()['failed']), 1)
            self.assertEqual(len(job.status()['applied']), 2)
            class Limited(Fake):
                def get(self, path):
                    raise Throttled(429, 60)
            job = Sync(d, path, publish(d), Limited)
            job.start()
            job.thread.join(5)
            self.assertEqual(job.status()['phase'], 'paused')
            self.assertIn('429', job.status()['message'])
            self.assertEqual(job.start()['phase'], 'paused')

    def test_pending_backfill_retries_until_tagged(self):
        fake = Fake(threading.Event())
        target = issuers(base())[0][CIK]
        fake.facts = company()
        packet = check(fake, CIK, target, '2027-01-30', None)
        self.assertEqual(packet['waiting'], [['2027-01-28','10-K',FY]])
        fake.facts = annual()
        ready = check(fake, CIK, target, '2027-01-30', packet)
        self.assertEqual(len(ready['reports']),2)
        self.assertEqual(ready['waiting'],[])
        self.assertEqual(len(fake.calls),4)
        fake.sub = submission({Q3:['2026-12-07','8-K','2026-12-07']})
        packet = check(fake, CIK, target, '2026-12-14', None)
        self.assertEqual(packet['waiting'][0][2],Q3)
        fake.sub['filings']['recent']['items'] = ['5.02,9.01']
        self.assertFalse(check(fake, CIK, target, '2026-12-14', None))

    def test_resume_skips_persisted_issuers(self):
        data = base(('ABC', 'XYZ'))
        data['finance']['rows'][1]['cik'] = '0000000124'
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'cache.sqlite3'
            job = Sync(data, path, publish(data), Fake)
            now = time.time()
            job.cache.save({'0000000124':(now, {})}, dict(started=now-1,phase='running',done=1))
            job = Sync(data, path, publish(data), Fake)
            self.assertEqual(job.status()['phase'], 'paused')
            job.start(resume=True)
            job.thread.join(5)
            result = job.status()
            self.assertEqual(result['phase'], 'done')
            self.assertEqual(result['done'],2)
            self.assertEqual(result['failed'],[])
            self.assertEqual(result['changed'],['ABC'])

    def test_api_local_actions(self):
        async def call(method='GET', query=b'', header=False):
            sent = []
            async def send(m):
                sent.append(m)
            async def receive():
                return dict(type='http.request', body=b'', more_body=False)
            headers = [(b'host',b'localhost:8741')]
            if header:
                headers.append((b'x-marketatlas',b'earnings'))
            await app(dict(type='http', method=method, path='/api/earnings', query_string=query,
                           headers=headers, scheme='http', http_version='1.1', root_path=''),
                      receive, send)
            return sent[0]['status'], json.loads(sent[-1]['body'])
        with TemporaryDirectory() as folder, patch('server.api.build_dataset',return_value=base()), \
                patch('server.api.database_path',return_value=Path(__file__).resolve().parent/'dummy'):
            app = create_app(sec_path=Path(folder)/'x.db')
            self.assertEqual(asyncio.run(call())[1]['total'],1)
            self.assertEqual(asyncio.run(call('POST',b'action=start'))[0],403)
            self.assertEqual(asyncio.run(call('POST',b'action=start&focus=unknown', True))[0],400)
            self.assertEqual(asyncio.run(call('POST',b'action=pause', True))[0],200)
