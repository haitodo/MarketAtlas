import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compare,estimateIssue,filterList,forecastRates,prepareStock,solve,standardTerms,standardView} from '../src/growthModel.ts'
import {annualWindow,trajectory} from '../src/trends.ts'
import {project,reverse} from '../src/dcf.ts'

const close=(a,b,tol=1e-6)=>assert(Math.abs(a-b)<tol,a+' != '+b)
const current={currency:'USD',avg:110,base:100,n:10,growth:10}
const next={currency:'USD',avg:144,base:110,n:2,growth:100*(144/110-1)}
const e={current,next,observed:'2026-12-16'}
for(const year of [2027,2030,2035]){
  const observed=year+'-04-01', forecast={...e,observed,periodEnd:year+'-12-31'}
  assert.equal(estimateIssue(forecast,year+'-05-16',year+'-03-01',(year-1)+'-12'),'')
  assert.equal(estimateIssue(forecast,year+'-05-17'),'予想が期限切れ')
  assert.equal(estimateIssue(forecast,year+'-04-15',year+'-04-12'),'通期提出前の予想')
  assert.equal(estimateIssue(forecast,year+'-04-15',undefined,year+'-12'),'予想対象期が終了')
  assert.equal(estimateIssue({...forecast,periodEnd:year+'-03-31'},year+'-04-01'),'予想対象期が終了')
}
close(forecastRates(e).two,20)
close(forecastRates({...e,next:{...next,high:169}}).upper,30)
assert.equal(forecastRates(e).upper,null)
assert.equal(forecastRates({current}).two,null)
assert.equal(forecastRates({current,next:{...next,currency:'EUR'}}).two,null)
assert.equal(forecastRates({current,next:{...next,base:12}}).two,null)
const doc=readFileSync(new URL('../../MarketAtlas.html',import.meta.url),'utf8')
const {finance:f,market:m}=JSON.parse(doc.split('id="snapshot">')[1].split('</script>')[0])
const stocks=f.rows.map((r,i)=>{
  const win=annualWindow(f,r)
  const market={...m.rows[i],price:m.rows[i].dailyQuote?.price??null}
  return prepareStock({id:'us:'+r.ticker,ticker:r.ticker,finance:r,market,
    values:{...r.values,...win?trajectory(win.years):{}},groups:{sector:market.sector}},f)
})
const list=stocks.map(s=>solve(s,standardTerms))
const ap=list.find(r=>r.ticker==='AAPL')
const q=(r,ref='both',est=f.estimates[r.ticker],n=3)=>compare(r,ref,est,n,false,false)
close(ap.required,19.178666449)
close(q(ap,'two',e,1).gap,ap.required-20)
assert.equal(q(ap,'both',e).why,'予想人数不足')
assert.equal(q(ap,'current',e).count,10)
assert.equal(q(ap,'both',{current}).gap,null)
assert.equal(q(ap,'past',{current}).count,null)
close(q(ap,'past',e).gap,ap.required-ap.past)
close(q(ap,'both',e,1).benchmark,20)
close(q({...ap,past:25},'both',e,1).benchmark,25)
const noDebt=stocks.find(s=>s.ticker==='CRWD')
assert.equal(solve(noDebt,standardTerms).base,null)
const approximate=solve(noDebt,{...standardTerms,zeroDebt:true})
assert(approximate.assumed)
assert.equal(approximate.base.netDebt,0)
assert.equal(solve(ap,{...standardTerms,wacc:2,terminal:2}).required,null)
const all=list.map(r=>q(r))
assert.equal(all.length,5571)
assert.equal(list.filter(e=>e.base).length,1319)
const {sorted,ready,excess,stress}=filterList(all,standardView)
assert(ready.length>100&&excess.length>0&&stress.length>0)
assert(stress.every(e=>e.gap>=5&&e.relaxedGap>=5))
for(const [i,r] of sorted.entries()){
  assert(!i||r.gap<=sorted[i-1].gap)
  close(r.gap,Math.min(r.required-r.past,r.required-r.two))
  assert(r.count>=3)
  close(project(r.base,{...r.scenario,growth:r.required}).price,r.base.price,1e-4)
  close(reverse(r.base,r.scenario).growth[0],r.required)
  if(r.relaxed!=null)close(project(r.base,{...r.scenario,growth:r.relaxed,wacc:8,target:r.target+3}).price,r.base.price,1e-4)
}
const unavailable=filterList(all,{...standardView,mode:'incomplete'}).sorted
assert.equal(unavailable.length+ready.length,all.length)
assert(unavailable.every(r=>r.why&&r.gap==null))
assert.equal(filterList(all,{...standardView,region:new Set([ap.id])}).sorted[0].id,ap.id)
assert.equal(filterList(all,{...standardView,mode:'all'}).sorted.length,all.length)
console.log('Growth gaps and annual rates OK',ready.length,'comparable,',excess.length,'over threshold,',stress.length,'under both scenarios')
