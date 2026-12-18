"""Simulate years of operation without a network, a browser profile or production writes."""
from copy import deepcopy
from datetime import date,timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import unittest
from unittest.mock import patch

from . import backups, listings
from .operations import Manager
from .sec_sync import Sync
from .test_earnings import CIK, Fake, SELECTED, annual, base, snapshot, statements
from .valuation import reprice


def market(year):
    data = base()
    day = date(year,4,1).isoformat()
    data['market']['meta'] = dict(quoteFetchedAt=day+'T10:00:00Z', directoryCreated=day)
    data['market']['rows'][0]['name']='Sample'
    f=data['finance']
    f['asOf']=day
    r=f['rows'][0]
    r.update(end=f'{year-1}-12',filed=f'{year}-02-01',dcf=dict(
        shares=10,shareBasis='filing',shareEnd=f'{year-1}-12-31',end=f'{year-1}-12-31',cash=10,debt=12))
    r['values'].update(net_income_ttm_usd_m=10,annual_equity=200e6,fcf_ttm_usd_m=5,net_debt_usd_m_derived=2)
    return data


def quote(day,price=60):
    return dict(day=day.isoformat(),price=price,stamp=1,volume=2,bases={})


def fake_sync(*args):
    return Sync(*args,client_factory=Fake)


class OperationsTests(unittest.TestCase):
    def setUp(self):
        temp=TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path=Path(temp.name)/'local.sqlite3'

    def test_years_and_expiry(self):
        for year in (2027,2030,2035):
            with self.subTest(year=year):
                day=date(year,4,1)
                data=market(year)
                original=deepcopy(data)
                for price in (60,72):
                    result=reprice(data,{'ABC':quote(day,price)},day)['rows']['ABC']
                    self.assertIsNone(result['issue'])
                    self.assertEqual(result['cap'],price*10e6)
                    v=result['values']
                    self.assertEqual(v['pe_trailing'],price)
                    self.assertAlmostEqual(v['psr_derived'],price/10)
                    self.assertAlmostEqual(v['pb_ratio'],price/20)
                    self.assertAlmostEqual(v['fcf_yield_pct'],50/price)
                    self.assertEqual(v['enterprise_value'],(price*10+2)*1e6)
                self.assertEqual(data,original)
                for older,why in [(8,'株価'),(15,'名簿')]:
                    today=day+timedelta(days=older)
                    q=quote(day if older==8 else today)
                    result=reprice(data,{'ABC':q},today)['rows']['ABC']
                    self.assertIn(why,result['issue'])
                    self.assertIsNone(result['values']['pe_trailing'])
                r=data['finance']['rows'][0]
                r['dcf']['end']=f'{year-3}-01-01'
                result=reprice(data,{'ABC':quote(day)},day)['rows']['ABC']
                self.assertIn('純負債',result['dcfIssue'])
                self.assertIsNone(result['values']['enterprise_value'])
                self.assertEqual(result['values']['pe_trailing'],60)
                r['end']=f'{year-3}-01'
                result=reprice(data,{'ABC':quote(day)},day)['rows']['ABC']
                self.assertIn('通期',result['issue'])
                self.assertIsNone(result['values']['psr_derived'])

    def test_split_reconciles_only_after_independent_price(self):
        data=market(2027)
        reports=statements(annual(),SELECTED,False)
        for r in reports:
            if 'shares' in r['current']:
                r['current']['shares'][0]=20e6
        data['finance']['rows'][0]['dcf']['shareEnd']='2025-12-31'
        updated,_=snapshot(data,{CIK:dict(reports=reports)},'v')
        self.assertEqual(updated['finance']['rows'][0]['dcf']['shares'],20)
        day=date(2027,4,1)
        q={'ABC':quote(day,30)}
        self.assertIsNone(reprice(updated,q,day)['rows']['ABC']['cap'])
        updated['market']['rows'][0]['price']=30
        self.assertEqual(reprice(updated,q,day)['rows']['ABC']['cap'],600e6)
        for factor in (.1, .5, 2/3, 1.5, 2, 10):
            self.assertIsNone(reprice(data,{'ABC':quote(day,60*factor)},day)['rows']['ABC']['cap'])

    def test_listing_identity_ipo_and_delisting(self):
        data=market(2035)
        original=deepcopy(data)
        d=deepcopy(data['market'])
        d['rows']=[dict(d['rows'][0],ticker=t) for t in ('NEW','IPO')]
        d['ciks']={'NEW':CIK,'IPO':'0000000456'}
        current=listings.overlay(data,d)
        self.assertEqual(current['market']['meta']['renames'],{'ABC':'NEW'})
        self.assertEqual(current['finance']['rows'][0]['values']['revenue'],100e6)
        self.assertFalse(current['finance']['rows'][1]['values'])
        self.assertNotIn('ABC',current['finance']['profiles'])
        self.assertEqual(original,data)
        d['rows'][0]['ticker']='ABC'
        d['ciks']['ABC']='0000000457'
        current=listings.overlay(data,d)
        self.assertFalse(current['finance']['rows'][0]['values'])
        self.assertTrue(current['market']['rows'][0]['newIdentity'])
        self.assertNotIn('ABC',current['finance']['benefits'])

    def test_bad_directory_is_rejected(self):
        old=market(2030)['market']
        d=dict(deepcopy(old),ciks={'ABC':CIK})
        listings.validate(d,old,date(2030,4,2))
        with self.assertRaises(ValueError):
            listings.validate(d,old,date(2030,6,2))
        d['rows']*=2
        with self.assertRaises(ValueError):
            listings.validate(d,old,date(2030,4,2))

    def test_directory_without_sec_index(self):
        data=market(2030)
        original=data['market']['rows'][0]
        fresh=dict(meta={},rows=[original,dict(original,ticker='NEW')])
        self.assertEqual(listings.unchanged_ids(data,[dict(original,name='Different')]),{})
        self.assertEqual(listings.unchanged_ids(data,[dict(original,kind='ADR等')]),{})
        with patch.object(listings,'fetch',return_value=b''), \
             patch.object(listings,'build',side_effect=lambda *_:deepcopy(fresh)), \
             patch.object(listings,'fetch_ids',side_effect=OSError('unavailable')), \
             patch.object(listings,'IMPORT',self.path.parent):
            current=listings.fetch_directory(data)
            self.assertEqual(current['ciks'],{'ABC':CIK})
            self.assertEqual(current['meta']['issuerSource'],'previous')
            doc={'fields':['cik','ticker'],'data':[[int(CIK),'ABC'],[456,'NEW']]}
            name='company_tickers_exchange.json'
            (self.path.parent/name).write_text(json.dumps(doc))
            current=listings.fetch_directory(data)
            self.assertEqual(current['ciks'],{'ABC':CIK,'NEW':'0000000456'})
            self.assertEqual(current['meta']['issuerSource'],name)
            doc['data'].append([777,'NEW'])
            self.assertNotIn('NEW',listings.issuer_ids(doc))
            flat={'0':dict(ticker='ABC',cik_str=int(CIK))}
            self.assertEqual(listings.issuer_ids(flat),{'ABC':CIK})

    def test_backup_restore_and_corrupt_copy(self):
        mgr=Manager(market(2027),None,self.path,fake_sync)
        old={'atlas.v1.pins':'["us:ABC"]'}
        saved={'ABC':quote(date(2027,4,1))}
        mgr.store.record('quotes',mgr.view.ids,saved)
        name=backups.create(mgr.store,old,'manual')
        mgr.store.record('quotes',mgr.view.ids,{'ABC':dict(saved['ABC'],price=70,stamp=2)})
        self.assertEqual(backups.restore(mgr,name,{}),old)
        self.assertEqual(mgr.view.dataset()['market']['meta']['cachedQuotes'],saved)
        self.assertEqual(len(backups.points(mgr.store)),2)
        with self.assertRaises(ValueError):
            backups.restore(mgr,'../'+name,{})
        (self.path.parent/'backups'/name).write_bytes(b'corrupt')
        with self.assertRaises(ValueError):
            backups.restore(mgr,name,{})
        self.assertEqual(mgr.view.dataset()['market']['meta']['cachedQuotes'],saved)
        for _ in range(16):
            backups.create(mgr.store,{})
        self.assertEqual(len(backups.points(mgr.store)),16)

    def test_all_then_api_outage_and_restart(self):
        data=base()
        stock=data['market']['rows'][0]
        stock['name']='ABC'
        day=date.today()
        directory=dict(rows=[stock],ciks={'ABC':CIK},
                       meta=dict(quoteFetchedAt=day.isoformat(),directoryCreated=day.isoformat()))
        mgr=Manager(data,None,self.path,fake_sync)
        q={'ABC':quote(day)}
        e={'ABC':dict(observed=day.isoformat(),current={'avg':120,'n':3,'currency':'USD'})}
        with patch('server.listings.fetch_directory',return_value=directory), \
             patch('server.operations.fx.refresh',side_effect=lambda rates,*_:(rates,'')), \
             patch('server.operations.fetch_quotes',return_value=q), \
             patch('server.operations.estimates.fetch',return_value=e):
            mgr.run('all','ABC')
        self.assertEqual(set(mgr.last),{'quotes','earnings','estimates','directory'},mgr.results)
        self.assertEqual(mgr.view.sync.status()['done'],1)
        with patch('server.operations.fetch_quotes',side_effect=OSError('network')), \
             patch('server.quotes.chart',side_effect=OSError('network')):
            mgr.run('quotes','')
        self.assertTrue(mgr.results['quotes']['error'])
        restarted=Manager(data,None,self.path,fake_sync)
        self.assertFalse(restarted.error)
        current=restarted.view.dataset()
        self.assertEqual(current['market']['meta']['cachedQuotes'],q)
        self.assertEqual(current['finance']['estimates'],e)
        self.assertIn('sec',current['finance']['rows'][0])
        self.assertEqual(restarted.store.observations({'ABC':'0000000999'})['quotes'],{})
