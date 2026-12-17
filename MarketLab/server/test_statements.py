"""Offline checks for fiscal periods, issuer identity and statement attribution."""
import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tools.audit_statements import summarize
from tools.build_statements import add_operating_revenue, confirmed_revenue, fill, read_yahoo, staff_pairs
from tools.review_proxy_income import check_filings
from tools.statement_facts import extract, AS_OF
from .statements import attach_statements

Q1 = '0000000123-26-000001'
Q2 = '0000000123-26-000002'


def fact(end, amount, accession=Q1, start='2026-01-01', filed='2026-05-01'):
    return {'start':start, 'end':end, 'val':amount, 'accn':accession, 'form':'10-Q', 'filed':filed}


def extract_usd(**tags):
    facts = {name:{'units':{'USD':items}} for name,items in tags.items()}
    return extract({'facts':{'us-gaap':facts}})[0]


class StatementTests(unittest.TestCase):
    def test_proxy_review(self):
        key = '2025-01-01','2025-12-31'
        prior = dict(start=key[0],end=key[1],accn=Q1,form='DEF 14A',val=12,filed='2026-02-15')
        annual = dict(prior,accn=Q2,form='10-K',val=12e6)
        def check(*rows):
            tags = {'NetIncomeLoss':{'units':{'USD':[prior,*rows]}}}
            return check_filings(tags,{key:(12,Q1)})
        self.assertEqual(check(annual)['20251231']['net'],12)
        self.assertFalse(check(dict(annual,start='2025-07-01')))
        self.assertFalse(check(dict(annual,filed='2026-12-15')))
        self.assertFalse(check(annual,dict(annual,val=55)))
        self.assertFalse(check(dict(annual,form='10-Q')))

    def test_revenue_needs_independent_confirmation(self):
        stamp = 20251231
        history = {'y':[[stamp,None,-5,None,None,-10]]}
        issuer = ['y','USD',stamp,[None,[-5,Q1],None,None,[-10,Q1]]]
        vendor = ['y','USD',stamp,[[20,'operating'],[-8,'yahoo'],[6,'yahoo'],None,[-10,'yahoo']]]
        filings = {Q1:['10-K','2026-02-15']}
        def result():
            inputs = [issuer,vendor]
            checks = confirmed_revenue(inputs,filings,history,{})
            return fill(history,{},inputs,{},checks)
        self.assertEqual(result(),{'yUSD':[[stamp,20,None,None,None,None,[[1,'operating']]]]})
        vendor[3][4][0] = -9
        self.assertFalse(result())
        vendor[3][4][0] = -10
        filings.clear()
        self.assertFalse(result())
        history['q'] = [[d,5,None,None,None,None] for d in (20250331,20250630,20250930,stamp)]
        self.assertIn('yUSD',result())
        vendor[3][0][0] = 0
        self.assertFalse(result())

    def test_cumulative(self):
        a = fact('2026-03-31',3e6)
        b = fact('2026-06-30',11e6,Q2,filed='2026-08-01')
        def quarter(*values):
            return next((v[0] for f,_,d,v in extract_usd(Revenues=values)
                         if f=='q' and d==20260630),None)
        self.assertEqual(quarter(a,b),[8,Q2,Q1])
        self.assertIsNone(quarter(a,dict(b,start='2026-01-02')))
        self.assertIsNone(quarter(a,dict(b,filed='2026-12-15')))
        self.assertIsNone(quarter(dict(a,val=4e6),a,b))
        # Standalone amounts beat reconstructed results from revised YTD series.
        self.assertEqual(quarter(a,b,dict(b,start='2026-04-01',val=9e6)),[9,Q2])
        self.assertFalse(any(f=='q' and d==20260630 for f,_,d,_ in
                             extract_usd(Revenues=[a],SalesRevenueNet=[b])))
        other_unit = {'facts':{'us-gaap':{'Revenues':{'units':{'USD':[a],'CAD':[b]}}}}}
        self.assertFalse(any(f=='q' and d==20260630 for f,_,d,_ in extract(other_unit)[0]))

    def test_cash_flow_requires_common_filing(self):
        cfo = fact('2026-03-31',8e6)
        def cash(capex):
            return extract_usd(NetCashProvidedByUsedInOperatingActivities=[cfo],
                               PaymentsToAcquirePropertyPlantAndEquipment=[capex])[0][3][2:4]
        self.assertEqual(cash(dict(cfo,val=2e6)),[[6,Q1],[2,Q1]])
        self.assertEqual(cash(dict(cfo,val=2e6,accn=Q2)),[None,[2,Q2]])
        self.assertFalse(extract_usd(NetCashProvidedByUsedInOperatingActivities=[cfo],
                                     PaymentsToAcquirePropertyPlantAndEquipment=[dict(cfo,val=-2e6)]))

    def test_identity_and_duration(self):
        series = {'meta':{'symbol':['ABC'],'type':['annualOperatingRevenue']},
                  'annualOperatingRevenue':[{'asOfDate':'2025-12-31','periodType':'12M',
                                              'currencyCode':'EUR','reportedValue':{'raw':0}}]}
        document = {'timeseries':{'result':[series]}}
        with self.assertRaises(ValueError):
            read_yahoo(document,'XYZ')
        sales = read_yahoo(document,'ABC')
        reports = [['y',c,20251231,[None,None,None,None,[-1,'yahoo']]] for c in ('USD','EUR')]
        add_operating_revenue(reports,sales)
        self.assertIsNone(reports[0][3][0])
        self.assertEqual(reports[1][3][0],[0,'operating'])
        series['annualOperatingRevenue'][0]['periodType']='3M'
        self.assertEqual(read_yahoo(document,'ABC'),[])

    def test_fill_gaps_only(self):
        base = {'y':[[20251231,10,None,None,None,2]]}
        def series(day,sales,earnings=2):
            return ['y','USD',day,[[sales,'overview'],[3,'overview'],None,None,[earnings,'overview']]]
        self.assertEqual(fill(base,{},[series(20251231,30)],{}),{})
        self.assertEqual(fill(base,{},[series(20251231,10,-2)],{}),{})
        self.assertEqual(fill(base,{},[series(20251228,10)],{}),{})
        self.assertEqual(fill(base,{},[series(20241231,9)],{'y':[20241231]}),{})
        self.assertEqual(fill(base,{},[series(20251231,10.01)],{}),
                         {'yUSD':[[20251231,None,3,None,None,None,[[2,'overview']]]]})
        self.assertIsNone(base['y'][0][2])

    def test_fiscal_dates_and_currencies(self):
        chart = {'y':[[20241231,1,None,None,None,None]]}
        panel = {'y':{'currency':'CAD','periods':[[20241231,2,1,None,None,1]]}}
        self.assertEqual(summarize(chart,panel,'y')[0],1)
        self.assertEqual(summarize(chart,panel,'y')[3],1)
        profile = {'staff':[[20241231,200],[20251231,210]]}
        ref = {'end':'2025-12','form':'10-K'}
        series = {'yUSD':[[20251231,2,None,None,None,None,[[1,Q2]]]]}
        inputs = [['y','USD',d,[[n,Q1],None,None,None,None]] for d,n in ((20241231,1),(20251231,2))]
        pairs = staff_pairs(chart,profile,ref,series,inputs,{})
        self.assertEqual(pairs['1'][:7],[20241231,20251231,'USD',200,210,1e6,2e6])
        profile['staff'][-1][0] = 20251230
        self.assertFalse(staff_pairs(chart,profile,ref,series,inputs,{}))

    def test_attach_and_guards(self):
        ref = {'cik':'0000000123','form':None,'note':'','values':{},'ticker':'ABC'}
        packet = {'cik':ref['cik'],'filings':{Q1:['20-F','2026-05-01']},
                  'series':{'yCAD':[[20251231,10,2,None,None,1,[[19,Q1]]],
                                    [20261231,20,3,None,None,2,[[19,Q2]]]]}}
        profiles,history = {'ABC':{'staff':[]}},{}
        with TemporaryDirectory() as folder:
            path=Path(folder)/'data.gz'
            doc = {'asOf':AS_OF,'market':'known','rows':{'ABC':packet}}
            path.write_bytes(gzip.compress(json.dumps(doc).encode()))
            for digest,as_of,cik in [('other',AS_OF,ref['cik']),('known','2025-12-14',ref['cik']),('known',AS_OF,'0000000002')]:
                attach_statements(path,digest,as_of,{'ABC':dict(ref,cik=cik)},profiles,history)
                self.assertFalse(history)
            attach_statements(path,'known',AS_OF,{'ABC':ref},profiles,history)
        self.assertEqual(ref['values']['operating_margin_pct'],20)
        self.assertNotIn('revenue_ttm_usd_m',ref['values'])
        self.assertEqual(ref['end'],'2025-12')
        self.assertEqual(profiles['ABC']['statementSources'],{'yCAD':{'20251231':[[19,Q1]]}})
        self.assertEqual(len(profiles['ABC']['y']['periods']),1)
        self.assertFalse(history['ABC']['y'])
