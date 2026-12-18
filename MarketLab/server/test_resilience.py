"""Completely offline fault injection against temporary databases."""
from contextlib import closing
from datetime import date, timedelta
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

from . import backups, imports, history, maintenance, quality
from .config import policy
from .operations import Manager
from .test_earnings import base, CIK, FY
from .test_operations import market, fake_sync, quote
from .valuation import reprice


def session():
    day=date.today()
    while day.weekday()>4:
        day-=timedelta(days=1)
    return day


def csv(kind,*lines):
    return (imports.COLUMNS[kind]+'\n'+'\n'.join(lines)).encode()


class Resilience(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path=Path(tmp.name)/'local.sqlite3'
        self.day=session()
        self.mgr=Manager(market(self.day.year),None,self.path,fake_sync)
        self.addCleanup(patch.stopall)
        patch('server.quotes.chart',side_effect=OSError('offline')).start()
        patch('server.estimates.trend',side_effect=OSError('offline')).start()

    def test_partial_failure_preserves_all_rows_and_deadline(self):
        m=Manager(base(tuple(f'T{i}' for i in range(100))),None,self.path,fake_sync)
        m.store.record('quotes',m.view.ids,{'T0':quote(self.day,88)})
        m.last['quotes']=100
        def sparse(batch,*_):
            return {batch[0]:dict(quote(self.day),stamp=5)}
        with patch('server.operations.fetch_quotes',side_effect=sparse),patch.object(m.stop,'wait'):
            m.run('quotes','')
        self.assertEqual(m.results['quotes']['status'],'failed')
        self.assertEqual(m.last['quotes'],100)
        self.assertEqual(m.view.dataset()['market']['meta']['cachedQuotes'],{'T0':quote(self.day,88)})
        batches=[]
        def partial(batch,*_):
            batches.append(batch)
            return {t:dict(quote(self.day),stamp=5) for t in batch if t!='T99'}
        with patch('server.operations.fetch_quotes',side_effect=partial),patch.object(m.stop,'wait'):
            m.run('quotes','')
        self.assertEqual(batches[-1],['T99'])
        self.assertEqual(m.results['quotes']['status'],'partial')
        self.assertEqual(m.results['quotes']['failed'],1)
        self.assertEqual(m.last['quotes'],100)
        self.assertFalse(quality.valid('quotes',quote(self.day,1e99),None,self.day))

    def test_alternate_provider(self):
        with patch('server.operations.fetch_quotes',side_effect=OSError('down')), \
             patch('server.quality.quotes.chart',return_value={}), \
             patch('server.quality.quotes.chart_quote',return_value=quote(self.day)), \
             patch.object(self.mgr.stop,'wait'):
            self.mgr.run('quotes','')
        self.assertEqual(self.mgr.results['quotes']['alternate'],1)
        self.assertIn('quotes',self.mgr.last)

    def test_local_fallback_and_daily_export(self):
        src=self.path.parent/'import'
        src.mkdir()
        (src/'quotes.csv').write_bytes(csv('quotes',f'ABC,123,{self.day},60,50,58,65,57'))
        with patch('server.operations.fetch_quotes',side_effect=OSError('offline')),patch.object(self.mgr.stop,'wait'):
            self.mgr.run('quotes','')
        self.assertEqual(self.mgr.results['quotes']['source'],'CSV')
        d=self.mgr.view.dataset()
        self.assertEqual(d['finance']['rows'][0]['values']['day_high_usd'],65)
        self.assertEqual(d['market']['meta']['historyDay'],str(self.day))
        restarted=Manager(self.mgr.original,None,self.path,fake_sync)
        self.assertEqual(restarted.view.dataset()['finance']['network']['h']['ABC']['p'][-1][1],60)
        self.assertEqual(restarted.store.series('ABC',CIK)[0][str(self.day)][3],60)
        self.assertEqual(restarted.store.series('ABC','0000000999')[0],{})
        with self.assertRaises(ValueError):
            restarted.ingest('quotes',csv('quotes',f'ABC,123,{self.day},80,50,58,65,57'),True)
        with self.assertRaises(ValueError):
            restarted.ingest('quotes',csv('quotes',f'ABC,234,{self.day},60,50,58,65,57'),True)

    def test_price_indicators_require_sessions(self):
        days=[]
        d=self.day
        while len(days)<253:
            if d.weekday()<5:
                days.append(d.isoformat())
            d-=timedelta(days=1)
        days.reverse()
        bars={d:[99+i,110+i,90+i,100+i,50+i] for i,d in enumerate(days)}
        with closing(sqlite3.connect(':memory:')) as db:
            history.save(db,'ABC',CIK,bars)
            history.save(db,'^GSPC','^GSPC',bars)
            values=history.calculate(db,{'ABC':CIK})['prices']['ABC'][0]
            self.assertEqual(set(values),history.KEYS)
            self.assertEqual(values['market_beta'],1)
            self.assertEqual(values['price_change_252d_pct'],252)
            del bars[days[-3]]
            history.save(db,'NEW',CIK,bars)
            v=history.calculate(db,{'NEW':CIK})['prices']['NEW'][0]
            self.assertNotIn('volatility_60d',v)
            self.assertIn('price_change_1d_pct',v)

    def test_canonical_balance_and_age(self):
        d=market(2027)
        day=date(2027,4,10)
        r=d['finance']['rows'][0]
        r['dcf'].update(cash=5,debt=30,end='2027-03-31')
        q={'ABC':quote(day)}
        result=reprice(d,q,day)['rows']['ABC']
        self.assertEqual(result['values']['enterprise_value'],625e6)
        self.assertEqual(result['basis']['balance'],'2027-03-31')
        for bad in ['2025-01-01','2027-05-01',None]:
            r['dcf']['end']=bad
            v=reprice(d,q,day)['rows']['ABC']
            self.assertTrue(v['dcfIssue'])
            self.assertIsNone(v['values']['enterprise_value'])
            self.assertEqual(v['values']['pe_trailing'],60)

    def test_earnings_and_estimates_csv_survive_restart(self):
        m=Manager(base(),None,self.path,fake_sync)
        fy=self.day.year-1
        rows=csv('earnings',f'ABC,123,{fy}-12-31,{self.day},10-K,{FY},y,USD,120000000,30000000,15000000,40000000,10000000,5000000,30000000,10000000,200000000,1000000,500000')
        m.ingest('earnings',rows,True)
        m.ingest('estimates',csv('estimates',f'ABC,123,{self.day},USD,120,140,160,9,8,'),True)
        restarted=Manager(base(),None,self.path,fake_sync)
        current=restarted.view.dataset()['finance']
        self.assertEqual(current['rows'][0]['values']['revenue'],120000000)
        self.assertEqual(current['estimates']['ABC']['next']['avg'],160)
        self.assertIn(str(self.day),restarted.store.series('ABC',CIK)[1])
        self.assertEqual(restarted.view.sync.records[CIK][1]['reports'][0]['source'],'CSV')

    def test_directory_csv_and_config(self):
        day=self.day
        m=Manager(base(),None,self.path,fake_sync)
        doc=csv('directory',f'ABC,123,Issuer,普通株等,NYSE,Tech,Test,60,600000000,{day},US')
        m.ingest('directory',doc,True)
        self.assertEqual(m.view.base['market']['meta']['issuerSource'],'CSV')
        self.assertEqual(m.view.ids['ABC'],CIK)
        with self.assertRaises(ValueError):
            m.ingest('directory',doc.replace(b',123,',b',,'),True)
        config=self.path.parent/'config.json'
        config.write_text(json.dumps({'urls':{'sec':'file:///tmp/{path}'}}))
        with self.assertRaises(ValueError):
            policy(config)
        policy(Path(__file__).resolve().parents[1]/'operations.example.json')
        with patch('server.imports.policy',return_value={'columns':{'directory':{'name':'company'}}}):
            self.assertEqual(imports.parse('directory',doc.replace(b'name',b'company'),m.view)['rows'][0]['name'],'Issuer')

    def test_backup_replica_and_automatic_recovery(self):
        m=self.mgr
        settings={'atlas.v1.pins':'["us:ABC"]'}
        m.store.write(browser=settings)
        with patch('server.backups.policy',return_value={'backupFolder':str(self.path.parent/'mirror')}):
            backups.calendar(m.store)
            backups.calendar(m.store)
            self.assertEqual(len(backups.points(m.store)),3)
            self.assertEqual(len(list((self.path.parent/'mirror').rglob('*.sqlite3'))),3)
        backups.points(m.store)[0].write_bytes(b'damaged')
        self.path.write_bytes(b'corrupt live database')
        with patch('server.operations.traceback.print_exc'):
            restarted=Manager(m.original,None,self.path,fake_sync)
        self.assertTrue(restarted.error)
        backups.recover(restarted)
        self.assertFalse(restarted.error)
        self.assertIn('自動復旧',restarted.notice)
        self.assertEqual(restarted.store.read('browser'),settings)
        self.assertEqual(next(self.path.parent.glob('corrupt-*.db')).read_bytes(),b'corrupt live database')

    def test_scheduled_noop_capacity_and_exclusive(self):
        m=self.mgr
        m.last={k:time.time() for k in m.intervals}
        with patch('server.operations.fetch_quotes') as fetch:
            maintenance.tick(m,True)
            self.assertFalse(fetch.called)
            self.assertFalse(m.active())
        with patch('server.backups.policy',return_value={'minFreeMB':10**12}):
            with self.assertRaises(ValueError):
                m.start('all')
        with patch.object(maintenance,'ROOT',self.path.parent):
            (self.path.parent/'data').mkdir()
            with maintenance.exclusive(),self.assertRaises(SystemExit):
                with maintenance.exclusive():
                    pass

    def test_rollback_on_history_compute_failure(self):
        view=self.mgr.view
        with patch('server.history.calculate',side_effect=ValueError('simulated')),self.assertRaises(ValueError):
            view.update_prices({'ABC':quote(self.day)})
        self.assertEqual(view.store.observations(view.ids)['quotes'],{})

    def test_monthly_metrics_and_historical_import(self):
        day=self.day
        data=market(day.year)
        data['market']['meta']['quoteFetchedAt']=day.isoformat()
        r=data['finance']['rows'][0]
        r['dcf'].update(shareEnd=day.isoformat(),end=day.isoformat())
        r.update(end=day.isoformat()[:7],filed=day.isoformat())
        m=Manager(data,None,self.path,fake_sync)
        m.csv=csv('quotes',f'ABC,123,{day},60,50,58,65,57')
        m.run('quotes','')
        self.assertFalse(m.error)
        values=m.store.metrics('ABC',CIK)[str(date.today())[:7]]
        self.assertEqual(values['basis']['priceSource'],'CSV')
        self.assertEqual(values['values']['pe_trailing'],60)
        self.assertFalse(m.store.metrics('ABC','other'))
        prior=day-timedelta(days=14)
        m.ingest('quotes',csv('quotes',f'ABC,123,{prior},59,50,58,65,57'),True)
        self.assertEqual(m.view.dataset()['market']['meta']['cachedQuotes']['ABC']['price'],60)
        self.assertEqual(len(m.store.series('ABC',CIK)[0]),2)

    def test_scheduled_update_persists_and_is_not_repeated(self):
        m=self.mgr
        m.store.write(browser={'atlas.v1.autoUpdate':'true'})
        m.last={k:time.time() for k in m.intervals if k!='quotes'}
        with patch('server.operations.fetch_quotes',return_value={'ABC':quote(self.day)}) as fetch:
            maintenance.tick(m)
            m.worker.join(10)
            self.assertFalse(m.active())
            maintenance.tick(m)
            fetch.assert_called_once()
        self.assertEqual(m.results['quotes']['status'],'ok')
        self.assertEqual(m.store.read('browser')['atlas.v1.autoUpdate'],'true')
