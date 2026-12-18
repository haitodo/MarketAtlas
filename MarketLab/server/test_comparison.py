"""Offline gap-repair tests. No writes to the user's update store."""
from copy import deepcopy
from datetime import date, timedelta
from io import BytesIO
import threading
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from zipfile import ZipFile

from . import comparison, fx, listings, market_caps
from .operations import Manager
from .sec_feed import check, issuers, waiting_for
from .test_earnings import CIK, FY, Q3, SELECTED, Fake, annual, company, fact, statements
from .test_operations import market, quote, fake_sync
from .valuation import reprice

DAY = date(2027, 4, 1)
EMPTY = dict(caps={}, rates={})
HEADER = ('info:{type:"stocks",symbol:"abc",ticker:"ABC",quote:{p:7,td:"2027-03-31",uid:"ABC"},'
          'archived:false,cik:"123",curr:{main:"USD",price:"USD",financial:"EUR"},'
          'marketCap:78000000,uid:"ABC",features:{}}')


class ComparisonTests(unittest.TestCase):
    def test_cap_is_distinct_from_the_valuation_and_expires(self):
        data = market(2027)
        stock = data['market']['rows'][0]
        def result(day=DAY):
            return reprice(data, {'ABC':quote(day)}, day)['rows']['ABC']
        self.assertIsNone(result()['referenceCap'])
        stock['kind'] = 'ADR等'
        self.assertEqual(result()['referenceCap'], dict(cap=600e6, day=str(DAY), source='Nasdaq'))
        self.assertIsNone(result()['cap'])
        self.assertIsNone(result()['values']['psr_derived'])
        self.assertIsNone(result(DAY+timedelta(days=15))['referenceCap'])
        stock.update(cap=None, supplementalCap=dict(cik=CIK, cap=42e6, day='2027-03-31'))
        self.assertEqual(result()['referenceCap'], dict(cap=42e6, day='2027-03-31', source='Stock Analysis'))
        stock['supplementalCap']['cik'] = '0000000999'
        self.assertIsNone(result()['referenceCap'])
        stock.update(cap=600e6, matched=False)
        self.assertIsNone(result()['referenceCap'])

    def test_supplement_requires_one_active_usd_security(self):
        parse = lambda text: market_caps.parse(text, 'ABC', CIK, DAY)
        self.assertEqual(parse(HEADER), dict(cik=CIK, cap=78e6, day='2027-03-31'))
        self.assertIsNone(parse(HEADER+HEADER))
        for old, new in [('123','125'), ('ABC','ABD'), ('main:"USD"','main:"CAD"'),
                         ('price:"USD"','price:"EUR"'), ('archived:false','archived:true'),
                         ('78000000','0'), ('2027-03-31','2026-01-01'), ('2027-03-31','2027-04-02')]:
            self.assertIsNone(parse(HEADER.replace(old,new)))

    def test_rate_limit_preserves_cache_without_crossing_issuers(self):
        day = str(DAY-timedelta(days=8))
        cached = {t: dict(cik=CIK, cap=90e6, day=day) for t in ('ABC', 'XYZ')}
        stocks = [dict(ticker=t, cap=None) for t in ('ABC','XYZ','FOO')]
        with patch.object(market_caps, 'read', side_effect=['User-agent: *\nAllow: /',
                HTTPError('url',429,'limit',{},None)]) as read:
            result, warning = market_caps.collect(stocks, {'ABC':CIK,'XYZ':'0000000999','FOO':CIK},
                cached, Mock(wait=Mock(return_value=False)), {}, DAY)
        self.assertIn('429', warning)
        self.assertEqual(read.call_count, 2)
        self.assertEqual(result, {'ABC':cached['ABC']})

    def test_historical_usd_and_zero_are_not_a_new_valuation(self):
        data = market(2027)
        ref = data['finance']['rows'][0]
        ref['values'] = dict(employees=30)
        chart = data['finance']['network']['h']['ABC']
        chart['y'] = [[20261231,100,-10,-12,5,0]]
        chart['q'] = [[20260930,0,-5,None,None,-7]]
        original = deepcopy(data)
        current = comparison.apply(data, EMPTY)
        self.assertEqual(data, original)
        row = current['finance']['rows'][0]
        v = row['values']
        self.assertEqual((v['q_sales'],v['revenue'],v['operating_income']), (0,100e6,-10e6))
        self.assertEqual((v['net_income_ttm_usd_m'],v['fcf_ttm_usd_m']), (0,-12))
        self.assertEqual(row['comparison']['q']['end'],'2026-09-30')
        self.assertEqual(row['comparison']['y']['currency'],'USD')
        priced = reprice(current, {'ABC':quote(DAY)},DAY)['rows']['ABC']
        self.assertIsNone(priced['values']['psr_derived'])
        self.assertIsNone(priced['values']['fcf_yield_pct'])
        self.assertEqual(v['revenue'],100e6)

    def test_history_does_not_override_conflicting_cash_flow(self):
        data = market(2027)
        row = data['finance']['rows'][0]
        row['values'] = dict(cash_from_operations=20e6)
        data['finance']['network']['h']['ABC']['y'] = [[20261231,100,5,10,3,4]]
        values = comparison.apply(data, EMPTY)['finance']['rows'][0]['values']
        self.assertEqual(values['revenue'],100e6)
        self.assertEqual(values['cash_from_operations'],20e6)
        self.assertFalse({'fcf_ttm_usd_m','fcf_cfo_capex','capital_expenditure'} & values.keys())

    def test_no_period_or_predecessor_leakage(self):
        data = market(2027)
        row = data['finance']['rows'][0]
        row['values'] = dict(q_yoy=10)
        row['note'] = '単独四半期 2026-06。'
        chart = data['finance']['network']['h']['ABC']
        profile = data['finance']['profiles']['ABC']
        def latest():
            return comparison.apply(data, EMPTY)['finance']['rows'][0]
        self.assertNotIn('comparison',latest())  # 2025 annual / Sep 2026 quarter
        chart['y'].append([20261231,100,15,5,None,2])
        row['values'].update(revenue=50e6)
        self.assertNotIn('comparison',latest())  # different sales definition
        row['values']['revenue'] = 100e6
        self.assertEqual(latest()['values']['operating_income'],15e6)
        profile['statementCik'] = '0000000999'
        self.assertNotIn('comparison',latest())

    def test_cross_rate_and_complete_window(self):
        buf = BytesIO()
        with ZipFile(buf, 'w') as z:
            z.writestr('eurofxref-hist.csv','Date,USD,JPY,GBP,\n2026-01-02,1.2,120,N/A,\n')
        self.assertEqual(list(fx.ecb(buf.getvalue())), [(date(2026,1,2),'EUR',1.2),(date(2026,1,2),'JPY',.01)])
        csv = (b'FREQ,REF_AREA,CURRENCY,COLLECTION,UNIT_MULT,TIME_PERIOD,OBS_VALUE,OBS_STATUS\n'
               b'D,TW,TWD,A,0,2026-01-02,32,A\nD,TW,TWD,A,0,2026-01-03,33,A\n'
               b'D,TW,TWD,A,0,2026-01-05,NaN,M\nD,CL,TWD,A,0,2026-01-06,8,A\n')
        self.assertEqual(list(fx.bis(csv)), [(date(2026,1,2),'TWD',1/32)])
        rates = {'JPY':{f'2026-{m:02}':[.2,20] for m in range(1,13)}}
        data = market(2027)
        row = data['finance']['rows'][0]
        row['values'] = {}
        profile = data['finance']['profiles']['ABC']
        profile['y'] = dict(currency='JPY', periods=[[20261231,8000,100,None,None,5]])
        def latest():
            return comparison.apply(data,dict(EMPTY,rates=rates))['finance']['rows'][0]
        self.assertAlmostEqual(latest()['values']['revenue'],80e6)
        self.assertEqual(latest()['comparison']['y']['source'],'ECB')
        del rates['JPY']['2026-02']
        self.assertNotIn('revenue',latest()['values'])
        data['finance']['network']['h']['ABC']['y'].append([20261231,75,1,None,None,2])
        self.assertEqual(latest()['values']['revenue'],75e6)

    def test_invalid_fx_feeds_do_not_block_other_updates(self):
        saved = {'EUR':{'2026-12':[21.1,20]}}
        with patch.object(fx, 'fetch', side_effect=[b'broken zip', b'X'*500000]):
            rates, warning = fx.refresh(saved,DAY)
        self.assertEqual(rates,saved)
        self.assertIn('ECB',warning)
        self.assertIn('BIS',warning)

    def test_unidentified_bank_history_only_for_unchanged_security(self):
        data = market(2027)
        data['finance']['rows'][0].update(cik=None,form='FDIC')
        directory = dict(deepcopy(data['market']), ciks={})
        current = listings.overlay(data,directory)
        self.assertEqual(current['finance']['rows'][0]['form'],'FDIC')
        self.assertTrue(current['market']['rows'][0]['identityIssue'])
        directory['rows'][0]['name'] = 'New issuer'
        self.assertFalse(listings.overlay(data,directory)['finance']['rows'][0]['values'])

    def test_annual_gap_despite_existing_chart_and_q4_only_cache(self):
        data = market(2027)
        data['finance']['rows'][0]['form'] = '10-Q'
        data['finance']['network']['h']['ABC']['y'].append([20261231,120,30,30,10,15])
        target = issuers(data)[0][CIK]
        self.assertEqual(target['ends']['y'],'')
        reports = statements(annual(),SELECTED,False)
        self.assertEqual(waiting_for(SELECTED,reports[:1]),[['2027-01-28','10-K',FY]])
        self.assertEqual(waiting_for(SELECTED,reports),[])
        self.assertTrue(waiting_for(SELECTED,[dict(reports[0],acc=Q3,form='10-Q',filed='2027-03-01')]))
        fake = Fake(threading.Event())
        packet = check(fake,CIK,target,'2027-04-01',None)
        self.assertEqual(packet['filings'],SELECTED)
        self.assertEqual(len(packet['reports']),2)

    def test_late_tags_repair_without_discarding_previous_fields(self):
        target = issuers(market(2027))[0][CIK]
        client = Fake(threading.Event())
        client.facts = company(fact('NetIncomeLoss', 8e6))
        first = check(client,CIK,target,'2026-12-14',None)
        client.facts = company(fact('Revenues', 120e6))
        with patch('server.sec_feed.date', wraps=date) as clock:
            clock.today.return_value = date(2027,1,30)
            second = check(client,CIK,target,'2026-12-14',first)
        self.assertEqual(set(first['reports'][0]['current']),{'net'})
        self.assertEqual(set(second['reports'][0]['current']),{'net','sales'})

    def test_previous_supplements_survive_offline_update_and_restart(self):
        data = market(date.today().year)
        day = date.today().isoformat()
        directory = dict(deepcopy(data['market']), ciks={'ABC':CIK})
        directory['meta'].update(quoteFetchedAt=day,directoryCreated=day,sources={'stub':'url'})
        data['market']['meta'] = {}
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'cache.sqlite3'
            manager = Manager(data,None,path,fake_sync)
            with patch('server.listings.fetch_directory',return_value=directory), \
                    patch('server.fx.fetch',side_effect=OSError('unavailable')):
                result = manager.directory()
            self.assertIn('ECB',result['warning'])
            restarted = Manager(data,None,path,fake_sync)
            self.assertEqual(restarted.view.supplement,manager.view.supplement)

    def test_manual_cap_cannot_replace_directory_or_attach_to_another_issuer(self):
        data = market(date.today().year)
        day = date.today().isoformat()
        data['market']['meta']['quoteFetchedAt'] = day
        header = 'ticker,cik,day,currency,cap\n'
        row = f'ABC,123,{day},USD,24000000\n'
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'db.sqlite3'
            def ingest(text):
                manager.ingest('caps',(header+text).encode(),True)
            manager = Manager(data,None,path,fake_sync)
            with self.assertRaises(ValueError):
                ingest(row)
            data['market']['rows'][0]['cap'] = None
            for bad in (row.replace('123,','999,'), row.replace('USD','JPY'), row+row,
                        row.replace(day,'2000-01-01'),row.replace('24000000','0')):
                with self.assertRaises(ValueError):
                    ingest(bad)
            manager.start('caps',csv=(header+row).encode())
            manager.worker.join(5)
            self.assertEqual(manager.results['caps']['status'],'ok')
            self.assertNotIn('directory',manager.last)
            restarted = Manager(data,None,path,fake_sync)
            result = reprice(restarted.view.dataset(),{})['rows']['ABC']
            self.assertEqual(result['referenceCap'],dict(cap=24e6,day=day,source='CSV'))
            self.assertIsNone(result['cap'])
