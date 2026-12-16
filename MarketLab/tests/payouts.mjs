import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'
import {payoutHistory,payoutRates,payoutSnapshot} from '../src/payoutModel.ts'

const years=[[20241231,null,null,100,null,20],[20251231,null,null,-1,null,0]]
const caps=[[20241231,500,20241231,'end']]
const payouts={USD:{20241231:[20,15,'a','a'],20251231:[0,null,'b',null]},EUR:{20241231:[10,0,'c','c']}}
const [one,two]=payoutHistory(years,'USD',payouts,caps)
assert.deepEqual(payoutRates(one,'net'),[100,75,175])
assert.deepEqual(payoutRates(one,'fcf'),[20,15,35])
assert.deepEqual(payoutRates(one,'cap'),[4,3,7])
assert.deepEqual(two.amounts,[0,null,null])
for(const key of ['net','fcf','cap'])assert.deepEqual(payoutRates(two,key),[null,null,null])
const [local]=payoutHistory(years,'EUR',payouts,caps)
assert.deepEqual(local.amounts,[10,0,10])
assert.deepEqual(payoutRates(local,'cap'),[null,null,null])
const data={profiles:{X:{payouts,caps}},network:{h:{X:{y:years}}}}
const ref={ticker:'X',end:'2025-12',form:'10-K'}
assert.equal(payoutSnapshot(data,ref).total_yield_fy,null)
assert.equal(payoutSnapshot(data,{...ref,end:'2024-12'}),undefined)
assert.equal(payoutSnapshot(data,{...ref,form:'10-Q'}),undefined)

const url=process.argv[2]||pathToFileURL(path.resolve(import.meta.dirname,'../../MarketAtlas.html')).href
const exe=process.env.CHROME_BIN||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync)
const browser=await chromium.launch({executablePath:exe,headless:true})
try {
 const page=await browser.newPage({viewport:{width:3840,height:2560}})
 page.setDefaultTimeout(20000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const el=s=>page.locator(s).first()
 const button=name=>page.getByRole('button',{name,exact:true}).first().click()
 const search=async t=>{
   await page.mouse.move(1,1)
   await el('.find input').fill(t)
   await el('.find .drop button').waitFor()
   await page.keyboard.press('Enter')
   await page.waitForFunction(t=>document.querySelector('.instrument strong')?.textContent===t,t)
 }
 const snap=async name=>{
  if(process.env.ATLAS_SCREENSHOTS)await page.screenshot({path:path.join(process.env.ATLAS_SCREENSHOTS,name+'.png')})
 }
 await page.goto(url,{timeout:60000})
 await el('.pay-history').waitFor()
 assert.match(await el('.pay-summary').innerText(),/77\.25%/)
 assert.equal(await page.locator('.pay-history tbody tr').count(),7)
 assert.equal(await page.locator('.pay-history thead button').count(),10)
 assert.match(await el('.table-part .selected').innerText(),/0\.32%.*11\.89%.*2\.06%.*77\.25%/s)
 await snap('payout-overview')
 const screens=[[3840,2560,19],[3072,1940,14],[2560,1580,12],[2194,1330,10],[1920,1160,9],[1536,900,3]]
 for(const [width,height,min] of screens){
   await page.setViewportSize({width,height})
   await page.waitForTimeout(270)
   const stats=await page.evaluate(()=>{
     const rect=s=>document.querySelector(s).getBoundingClientRect()
     const wrap=document.querySelector('.table-wrap')
     return {
       visible:[...wrap.querySelectorAll('tbody tr')].filter(tr=>tr.getBoundingClientRect().bottom<=rect('.table-wrap').bottom+1).length,
       table:wrap.scrollWidth<=wrap.clientWidth,
       fits:rect('.pay-summary').bottom<=rect('.aside-shell').bottom&&rect('.table-wrap').bottom<=innerHeight&&document.documentElement.scrollWidth===innerWidth
     }
   })
   console.log(width,height,stats)
   assert(stats.visible>=min&&stats.table&&stats.fits)
 }
 await page.setViewportSize({width:3840,height:2560})
 await button('株主還元の推移を開く')
 const plot=el('.pay-plot')
 await plot.waitFor()
 await page.waitForTimeout(350)
 await snap('payouts')
 assert.match(await el('.pay-source a').getAttribute('href'),/0000320193-26-000026-index.htm/)
 assert.equal(await page.locator('.pay-plot [data-year]').count(),10)
 await plot.press('ArrowLeft')
 assert.match(await el('.pay-title').innerText(),/2025-09-27/)
 assert.match(await el('.pay-read').innerText(),/154\.21/)
 assert.match(await el('.pay-rates').innerText(),/94\.75%/)
 await el('.pay-title button').click()
 await button('配当支払額だけを表示')
 assert.equal(await page.locator('.pay-plot rect[stroke]').count(),10)
 assert.equal(await page.locator('.pay-plot [data-line]').count(),1)
 await button('配当と自社株買いを両方表示')
 await button('対FCF')
 assert.match(await el('.pay-rates').innerText(),/75\.05%/)
 await button('対時価総額')
 assert.match(await el('.pay-rates').innerText(),/2\.06%/)
 await button('数値表')
 assert.match(await el('.pay .cp-table tbody tr').innerText(),/15,721\s+86,390\s+102,111/)
 await page.getByLabel('決算の表示期間').selectOption('5')
 assert.equal(await page.locator('.pay .cp-table tbody tr').count(),5)
 await page.getByLabel('決算の表示期間').selectOption('0')
 assert((await page.locator('.pay .cp-table tbody tr').count())>10)
 await search('TSM')
 assert.match(await el('.pay .cp-nodata').innerText(),/TWD/)
 await button('対純利益')
 assert.match(await el('.pay .cp-table tbody tr').innerText(),/466,779\.2\s+0\s+466,779\.2/)
 await search('BRK.B')
 assert.match(await page.locator('.pay .cp-table tbody tr').nth(1).innerText(),/—\s+2,918\s+—/)
 await search('FDX')
 assert.match(await el('.pay .cp-table tbody tr').innerText(),/2,170\s+4,433\s+30\.99%.*48\.95%/s)
 assert.match(await page.getByText('純利益の照合資料').getAttribute('href'),/0001048911-26-000105-index.htm/)
 await search('TSLA')
 assert.match(await el('.pay .cp-nodata').innerText(),/未収録/)
 await search('AAPL')
 await button('数値表')
 await page.getByLabel('決算の表示期間').selectOption('10')
 for(const [width,height] of screens){
   await page.setViewportSize({width,height})
   await page.waitForTimeout(250)
   assert(await page.evaluate(()=>{
     const plots=[...document.querySelectorAll('.pay-plot')]
     const panel=document.querySelector('.pay')
     return plots.length===2&&plots[1].getBoundingClientRect().bottom<=document.querySelector('.aside-shell').getBoundingClientRect().bottom
       &&panel.scrollWidth<=panel.clientWidth&&!panel.querySelector('path[d*="NaN"]')
   }), 'Payout layout at '+width)
 }
 await page.setViewportSize({width:2560,height:1580})
 await button('6分割')
 await button('四半期')
 await button('株主還元')
 assert.match(await el('.pay-title').innerText(),/通期/)
 await button('6分割')
 assert.equal(await page.getByRole('button',{name:'四半期',exact:true}).getAttribute('aria-pressed'),'true')
 await el('.finance-tab').click()
 await page.getByLabel('指標セット').selectOption('株主還元')
 assert.match(await page.getByLabel('X軸',{exact:true}).innerText(),/配当利回り/)
 assert.match(await page.getByLabel('Y軸',{exact:true}).innerText(),/配当性向/)
 assert(Number((await el('.display-count').innerText()).replace(/\D/g,''))>800)
 assert.equal(await page.locator('.table-wrap th').count(),10)
 await snap('payout-comparison')
 assert.deepEqual(errors,[])
 console.log('Annual payouts, comparison, missing values, controls and Windows viewports OK')
} finally {await browser.close()}
