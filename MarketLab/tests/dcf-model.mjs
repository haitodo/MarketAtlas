import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {hasDcfBasis,initialScenario,invalidScenario,operatingPeriods,project,reverse} from '../src/dcf.ts'
import {annualWindow,trajectory} from '../src/trends.ts'

function near(value,want,tol=1e-7){
  assert.ok(Math.abs(value-want)<tol,JSON.stringify({value,want}))
}
const flat={sales:100,margin:20,shares:10,netDebt:0,other:0,price:15}
const stable={growth:0,target:20,wacc:10,years:10,terminal:0,roic:10,tax:25,turnover:2}
const perpetuity=project(flat,stable)
near(perpetuity.ev,150)
near(perpetuity.nextFCFF,15)
near(perpetuity.price,15)
near(perpetuity.equity,perpetuity.years.reduce((a,y)=>a+y.pv,0)+perpetuity.terminalPV)
near(project({...flat,netDebt:30,other:5},stable).price,12.5)
const growing=project(flat,{...stable,growth:10,target:40,terminal:2})
near(growing.years[0].ebit,24.2)
near(growing.years[0].reinvest,5)
near(growing.years[0].pv,(24.2*.75-5)/1.1)
near(growing.terminalValue,100*1.1**10*.4*.75*1.02*.8/.08)
const declining=project({...flat,margin:-20},{...stable,growth:-10})
near(declining.years[0].nopat,-14.4)
near(declining.years[0].reinvest,0)
for(const change of [{wacc:3,terminal:3},{terminal:2,roic:1},{years:5.1},{growth:Infinity},{turnover:0},{tax:-1}]){
  const invalid={...stable,...change}
  assert.ok(invalidScenario(invalid))
  assert.equal(project(flat,invalid),null)
  assert.equal(reverse(flat,invalid),null)
}
for(const change of [{price:0},{netDebt:null},{sales:-1},{shares:0},{other:NaN}]){
  assert.equal(project({...flat,...change},stable),null)
}
const b={sales:478834,margin:158063/478834*100,shares:14532.259,netDebt:43806,other:100630,price:338.65}
const s=initialScenario({values:{sales_cagr_3y:7.7}},b.margin)
near(project(b,s).price,157.1052632626625)
const answer=reverse(b,s)
near(answer.growth[0],19.178666449254678)
near(answer.target[0],79.41041136747049)
near(answer.wacc[0],5.370925706990759)
for(const key in answer)for(const v of answer[key])near(project(b,{...s,[key]:v}).price,b.price)
assert.deepEqual(reverse({...b,price:1e12},s).growth,[])
const inefficient={...s,target:1,turnover:.7}
const multiple=reverse({...b,price:project(b,inefficient).price},inefficient)
assert.equal(multiple.growth.length,2)
near(multiple.growth[0],7.7)
near(multiple.growth[1],-41.296202,1e-5)
for(const growth of [-50,-10,0,12,100])for(const wacc of [2,10,30])for(const target of [.1,20,100]){
  const example={...stable,growth,wacc,target}
  const quote=project(flat,example).price
  if(quote<=0)continue
  const solved=reverse({...flat,price:quote},example)
  for(const k in solved)near(solved[k][0],example[k],1e-5)
}
const r={ticker:'EX',values:{revenue_ttm_usd_m:100,operating_margin_pct:30},finance:{end:'2025-12'}}
const quarters=[[20251231,25,-1],[20260331,25,0],[20260630,25,5],[20260930,25,6]]
const periods=(q,row=r)=>operatingPeriods(row,{asOf:'2026-12-14',network:{h:{EX:{q}}}})
assert.deepEqual(periods(quarters).ttm,{sales:100,margin:10,end:'2026-09-30'})
assert.equal(periods(quarters.slice(1)).ttm,null)
assert.equal(periods([[20250930,20,3],...quarters.slice(1)]).ttm,null)
assert.equal(periods([[20251231,20,null],...quarters.slice(1)]).ttm,null)
assert.equal(periods([...quarters.slice(0,3),[20260930,31,2]],{...r,finance:{end:'2026-09'}}).ttm,null)
assert.equal(periods(quarters,{...r,finance:{end:'2026-10'}}).ttm,null)
const mismatch=periods([[20250331,25,4],[20250630,25,3],[20250930,25,4],...quarters])
assert.ok(mismatch.conflict)
assert.equal(mismatch.ttm,null)
assert.equal(mismatch.annual.margin,30)
assert.equal(periods([]).annual.margin,30)
console.log('DCF cash flows, inverse solutions, boundaries and input periods OK')

// Round-trip the actual snapshot using the same 3-year growth inputs as the UI.
const html=readFileSync(new URL('../../MarketAtlas.html',import.meta.url),'utf8')
const {finance,market}=JSON.parse(html.split('id="snapshot">')[1].split('</script>')[0])
let eligible=0,trailing=0,checked=0
for(const [i,ref] of finance.rows.entries()){
  const stock=market.rows[i]
  assert.equal(ref.ticker,stock.ticker)
  const hist=annualWindow(finance,ref)
  const row={finance:ref,ticker:ref.ticker,market:{price:null,dailyQuote:stock.dailyQuote},
    values:{...ref.values,...hist?trajectory(hist.years):{}}}
  if(!hasDcfBasis(row,finance))continue
  const {ttm,annual}=operatingPeriods(row,finance)
  const {margin,sales}=ttm??annual
  const {shares,debt,cash,securities=0,otherClaims=0}=ref.dcf
  const base={sales,margin,shares,netDebt:debt-cash,other:securities-otherClaims,price:stock.dailyQuote.price}
  const scenario=initialScenario(row,margin)
  const price=project(base,scenario).price
  const answers=reverse(base,scenario)
  for(const key in answers)for(const value of answers[key]){
    near(project(base,{...scenario,[key]:value}).price,base.price,1e-5)
    checked++
  }
  if(price>0){
    const roundTrip=reverse({...base,price},scenario)
    for(const key in roundTrip)near(roundTrip[key][0],scenario[key],1e-5)
  }
  eligible++
  if(ttm)trailing++
}
assert.deepEqual([eligible,trailing],[1217,1034])
console.log(eligible,'eligible stocks,',trailing,'trailing windows,',checked,'verified solutions')
