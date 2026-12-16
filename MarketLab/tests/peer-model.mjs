import assert from 'node:assert/strict'
import {describe,difference,matchPeers,peerIndex} from '../src/peerModel.ts'
import {annualWindow,trajectory} from '../src/trends.ts'

const stock=(ticker,cik,growth,margin,psr,sector='Tech',industry='Chips')=>({
  id:ticker,ticker,finance:{cik},market:{sector,industry,kind:'普通株等'},
  values:{revenue_yoy_pct:growth,operating_margin_pct:margin,psr_derived:psr}
})
const base=stock('A','1',0,0,1)
const rows=[base,stock('AA','1',0,0,1),stock('B','2',0,5,1),stock('BB','2',0,5,10),
  stock('C','3',5,0,2,'Other','Other'),stock('D','4',10,10,null),stock('E','5',15,15,5),
  stock('F','6',20,20,10),stock('G','7',25,25,20),stock('H','8',null,30,2),stock('I',null,0,0,1)]
const index=peerIndex(rows),ids=new Set(rows.map(r=>r.id))
const pool=index.candidates(base,ids)
assert.equal(index.size,8)
assert.equal(pool.length,7)
assert.equal(index.percentile('revenue_yoy_pct',0),100/7)
assert(!pool.some(r=>['A','AA','BB','I'].includes(r.id)))
assert.equal(index.candidates(base,new Set(['AA','BB']))[0].ticker,'BB')
const run=(x,y)=>matchPeers(index,pool,base,[{key:'revenue_yoy_pct',weight:x},{key:'operating_margin_pct',weight:y}])
const {groups}=run(5,1)
assert.equal(groups.any.length,6)
assert.equal(groups.sector.length,5)
assert.equal(groups.any[0].row.ticker,'B')
assert.equal(run(1,5).groups.any[0].row.ticker,'C')
assert.deepEqual(run(1,0).groups.any,[])
assert.deepEqual(describe(groups.any,'psr_derived'),{n:5,low:2,median:5,high:10})
assert.equal(describe(groups.any.slice(0,5),'psr_derived').median,null)
assert.equal(difference(4,8,true),-50)
assert.equal(difference(-3,-6,false),3)
assert.equal(difference(0,0,false),0)
assert.equal(difference(null,6,true),null)

const periods=[[20220630,100,10,null],[20230630,200,15,12],[20240630,100,null,-1],[20250630,800,160,44]]
const ref={ticker:'A',end:'2025-06',form:'10-K',values:{revenue_ttm_usd_m:800}}
const series=y=>annualWindow({network:{h:{A:{y}}}},ref)
assert.deepEqual(trajectory(series(periods).years),{sales_cagr_3y:100,sales_floor_3y:-50,op_change_3y:10,fcf_margin_3y:5})
const modified=(i,k,v)=>{const copy=structuredClone(periods);copy[i][k]=v;return copy}
assert.equal(series(periods.slice(1)),undefined)
assert.equal(series(modified(2,0,20231231)),undefined)
assert.equal(series(modified(0,1,0)),undefined)
assert.equal(series(modified(3,1,777)),undefined)
assert.equal(series(modified(3,0,20250703)).currency,'USD')
assert.equal(series(modified(3,0,20250708)),undefined)
assert.equal(trajectory(series(modified(2,3,null)).years).fcf_margin_3y,null)
assert.equal(trajectory(series(modified(0,2,null)).years).op_change_3y,null)
console.log('Peer ranking, issuer deduplication, coverage and annual windows OK')
