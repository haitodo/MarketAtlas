import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const executablePath=process.env.CHROME_BIN||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync)
const browser=await chromium.launch({executablePath,headless:true})
const url=process.argv[2]
try{
 const errors=[]
 const page=await browser.newPage({viewport:{width:1920,height:1160}})
 page.setDefaultTimeout(100000)
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('favicon.ico'))errors.push(r.url()+':'+r.status())})
 await page.route('**/api/quotes?**',r=>r.abort())
 await page.route('**/api/estimates?**',r=>r.abort())
 await page.goto(url+'?saved=1')
 for(const path of ['earnings/results','quotes?symbols=AAPL&period=day','estimates?symbols=AAPL']){
   const response=await page.request.get(url+'api/'+path,{headers:{'X-MarketAtlas-Revision':'older-list'}})
   assert.equal(response.status(),409,path)
 }
 const button=name=>page.getByRole('button',{name,exact:true}).first()
 await page.locator('.quote-tools button:enabled').waitFor()
 await button('データ管理').click()
 await page.locator('.op summary').filter({hasText:'バックアップと復元'}).click()
 await button('今すぐ保存').waitFor()
 for(const [width,height] of [[3840,2460],[3072,1940],[2560,1580],[1920,1160],[1536,900],[1280,750]]){
   await page.setViewportSize({width,height})
   await page.waitForTimeout(260)
   const bad=await page.evaluate(()=>['html','.scope-line','.quote-tools','.op-tools','.op','dialog'].filter(s=>{
     const el=document.querySelector(s)
     return el.scrollWidth>el.clientWidth+2||el.getBoundingClientRect().right>innerWidth+2
   }))
   assert.deepEqual(bad,[],String(width))
   if(width===1920&&process.env.ATLAS_SCREENSHOTS)await page.screenshot({path:process.env.ATLAS_SCREENSHOTS+'/data-manager.png'})
 }
 await page.setViewportSize({width:1920,height:1160})
 const toggle=page.getByRole('checkbox',{name:/起動時に期限/})
 await toggle.check()
 await button('今すぐ保存').click()
 await page.getByText('保存しました。',{exact:true}).waitFor()
 await toggle.uncheck()
 page.on('dialog',dialog=>dialog.accept())
 await button('この時点に復元').click()
 await page.waitForURL(/restored=/)
 await page.locator('.quote-tools button:enabled').waitFor()
 await button('データ管理').click()
 assert.equal(await toggle.isChecked(),true)
 await page.locator('.op details summary').filter({hasText:'評価を保留'}).click()
 assert.ok((await page.locator('.op-items b').count())>0)
 const before=await (await page.request.get(url+'api/operations')).json()
 await page.locator('.op tr').filter({hasText:'上場名簿・株数照合'}).getByRole('button',{name:'更新'}).click()
 await page.locator('.op p').filter({hasText:'SEC発行体一覧を取得できず'}).waitFor()
 const after=await (await page.request.get(url+'api/operations')).json()
 assert.equal(after.total,before.total+1)
 assert.notEqual(after.revision,before.revision)
 const stale=await page.request.get(url+'api/earnings/results',{headers:{'X-MarketAtlas-Revision':before.revision}})
 assert.equal(stale.status(),409)
 await page.goto(new URL(await page.locator('.op-apply a').getAttribute('href'),url).href)
 await page.locator('.quote-tools button:enabled').waitFor()
 await button('データ管理').click()
 await page.locator('.op details summary').filter({hasText:'評価を保留'}).click()
 await page.locator('.op-items b').filter({hasText:'ATLASIPO'}).waitFor()
 await page.locator('dialog [aria-label="閉じる"]').click()
 await page.goto(url+'?archive=1')
 await page.getByText('収録時点の固定データ',{exact:true}).waitFor()
 assert.equal(await button('株価更新').count(),0)
 assert.deepEqual(errors,[])
 console.log('Operations dialog, 6 viewports, backup/restore, directory refresh, old-tab rejection and original mode OK')
}finally{await browser.close()}
