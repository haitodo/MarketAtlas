import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
const server=http.createServer()
const executablePath=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync)
const browser=await chromium.launch({executablePath,headless:true})
try{
 const page=await browser.newPage({viewport:{width:3840,height:2560}})
 const errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error(e)})
 let price=110,requests=0,forecastRequests=0
 const dataset=fs.readFileSync(process.argv[2])
 server.on('request',(req,res)=>{
   const url=new URL(req.url,'http://127.0.0.1')
   if(url.pathname==='/api/dataset')return res.end(dataset)
   if(url.pathname==='/api/estimates'){
     forecastRequests++
     if(url.searchParams.get('symbols')!=='AAPL'||forecastRequests>1)return res.writeHead(429).end()
     const a={currency:'USD',growth:10,n:10}
     return res.end(JSON.stringify({AAPL:{observed:'2026-12-16',current:{...a,base:100,avg:110},next:{...a,base:110,avg:121}}}))
   }
   if(url.pathname==='/api/quotes'){
     requests++
     if(!price)return res.writeHead(429).end()
     const q={price,stamp:1797368401,day:'2026-12-15',volume:100,bases:{day:['2026-12-14',100],week:['2026-12-11',80],month:['2026-11-30',50],year:['2025-12-31',40],'5y':['2021-12-15',20]}}
     return res.end(JSON.stringify(Object.fromEntries(url.searchParams.get('symbols').split(',').map(t=>[t,q]))))
   }
   if(url.pathname!=='/'&&!/^\/assets\/[a-zA-Z0-9_.-]+$/.test(url.pathname))return res.writeHead(404).end()
   res.setHeader('content-type',url.pathname==='/'?'text/html':url.pathname.endsWith('.css')?'text/css':'text/javascript')
   fs.createReadStream(path.join('dist',url.pathname==='/'?'index.html':url.pathname)).pipe(res)
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 await page.goto('http://127.0.0.1:'+server.address().port+'/')
 const ready=()=>page.locator('.quote-tools button:enabled').waitFor({timeout:90000})
 const detail=()=>page.locator('.detail-head').first().innerText()
 await ready()
 console.log(requests,await detail())
 assert.ok(requests>290)
 assert.match(await detail(),/10%/)
 for(const [width,height] of [[3840,2560],[1920,1160],[1536,920],[1280,750]]){
   await page.setViewportSize({width,height})
   await page.waitForTimeout(350)
   const rect=await page.locator('.quote-tools').boundingBox()
   console.log(width,rect)
   assert.ok(rect.x>=0&&rect.x+rect.width<=width+1)
 }
 await page.setViewportSize({width:1920,height:1200})
 const period=page.locator('.quote-tools select')
 await period.selectOption('week')
 assert.match(await detail(),/37\.5%/)
 await period.selectOption('5y')
 await ready()
 assert.match(await detail(),/450%/)
 await page.locator('.mx-toggle').click()
 await page.locator('.mx-table tbody').waitFor()
 const comparisons=await page.locator('button.mx-group-row').allInnerTexts()
 const peers=await page.locator('.mx-table tbody button').allTextContents()
 assert.equal(peers.length,10)
 price=120
 await page.locator('.quote-tools button').click()
 await ready()
 assert.deepEqual(await page.locator('button.mx-group-row').allInnerTexts(),comparisons)
 assert.deepEqual(await page.locator('.mx-table tbody button').allTextContents(),peers)
 await page.locator('.mx-toggle').click()
 assert.match(await detail(),/500%/)
 await page.locator('.dc-toggle').click()
 const quote=page.getByLabel('基準株価',{exact:true})
 const growth=page.getByLabel('売上成長率の入力',{exact:true})
 const implied=()=>page.locator('.dc-implied button').first().innerText()
 assert.equal(await quote.inputValue(),'120')
 assert.match(await page.locator('.dc-summary').innerText(),/Yahoo Finance .*JST/)
 await growth.fill('12.5')
 const before=await implied()
 price=130
 await page.locator('.quote-tools button').click()
 await ready()
 assert.equal(await quote.inputValue(),'130')
 assert.notEqual(await implied(),before)
 assert.equal(await growth.inputValue(),'12.5')
 await quote.fill('160')
 price=120
 await page.locator('.quote-tools button').click()
 await ready()
 assert.equal(await quote.inputValue(),'160')
 await page.getByRole('button',{name:'基準株価を自動に戻す'}).click()
 assert.equal(await quote.inputValue(),'120')
 await page.locator('.dc-toggle').click()
 await page.locator('.gx-toggle').click()
 assert.match(await page.locator('.gx-evidence').innerText(),/\$120.*Yahoo Finance .*JST/)
 await page.getByRole('button',{name:'売上予想を補充'}).click()
 const update=page.locator('dialog button').filter({hasText:'AAPL を更新'})
 await update.click()
 await page.locator('dialog p[role=status]').filter({hasText:'完了'}).waitFor()
 assert.equal(forecastRequests,1)
 assert.equal(await page.locator('.gx-facts b').nth(4).innerText(),'10%')
 await update.click()
 await page.locator('dialog p[role=status]').filter({hasText:'利用制限'}).waitFor()
 await page.locator('dialog [aria-label="閉じる"]').click()
 assert.equal(await page.locator('.gx-facts b').nth(4).innerText(),'10%')
 await page.locator('.gx-toggle').click()
 price=0
 await page.locator('.quote-tools button').click()
 await ready()
 assert.match(await detail(),/500%/)
 assert.match(await page.locator('.quote-tools').innerText(),/利用制限/)
 assert.deepEqual(errors,[])
 console.log('Quotes OK')
}finally{server.close();await browser.close()}
