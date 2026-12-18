import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const executablePath=process.env.CHROME_BIN||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync)
const browser=await chromium.launch({executablePath,headless:true})
try{
  const page=await browser.newPage({viewport:{width:1920,height:1160}})
  page.setDefaultTimeout(65000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  let quotes=0
  await page.route('**/api/quotes?**',async route=>{
    quotes++
    const symbols=new URL(route.request().url()).searchParams.get('symbols').split(',')
    const quote={price:120,volume:80,stamp:1797368401,day:'2026-12-15',bases:{day:['2026-12-14',110]}}
    await route.fulfill({json:Object.fromEntries(symbols.map(t=>[t,quote]))})
  })
  await page.route('**/api/estimates?**',route=>route.fulfill({json:{}}))
  const button=name=>page.getByRole('button',{name,exact:true}).first()
  const capture=async name=>{
    if(process.env.ATLAS_SCREENSHOTS)await page.screenshot({path:path.join(process.env.ATLAS_SCREENSHOTS,name+'.png')})
  }
  await page.goto(process.argv[2])
  await page.locator('.quote-tools button:enabled').waitFor()
  const count=quotes
  const before=await page.locator('.cp-head h2').innerText()
  assert.equal(before,'AAPL')
  await button('数値表').click()
  assert.doesNotMatch(await page.locator('.cp-table tbody').innerText(),/2026-12-31/)
  await button('決算更新').click()
  await page.locator('.sec-phase').waitFor()
  await page.getByText('確認完了',{exact:true}).waitFor()
  assert.match(await page.locator('.sec-info').innerText(),/5,509 \/ 5,509/)
  assert.match(await page.locator('.sec-files').first().innerText(),/AAPL/)
  await capture('earnings-updates')
  await button('画面に戻る').click()
  await page.locator('.cp-table tbody tr').first().getByText('2026-12-31',{exact:false}).waitFor()
  assert.equal(await page.locator('.cp-head h2').innerText(),before)
  assert.equal(quotes,count,'updating statements must not refetch quotes')
  assert.match(await page.locator('.cp-table tbody tr').first().innerText(),/120\s+30\s+15/)
  assert.match(await page.locator('.cp-links').innerText(),/希薄化後EPS 1.5/)
  await button('四半期').click()
  assert.match(await page.locator('.cp-table tbody tr').first().innerText(),/30\s+8\s+4/)
  await button('数値表').click()
  for(const [width,height] of [[3840,2560],[3072,1940],[2560,1580],[1920,1160],[1536,900],[1280,750]]){
    await page.setViewportSize({width,height})
    await page.waitForTimeout(180)
    const overflow=await page.evaluate(()=>['html','.scope-line','.quote-tools','.sec-tools'].filter(selector=>{
      const e=document.querySelector(selector)
      return e.scrollWidth>e.clientWidth+2||e.getBoundingClientRect().right>innerWidth+2
    }))
    assert.deepEqual(overflow,[],String(width))
    if([3840,1920,1536].includes(width))await capture('earnings-'+width)
  }
  await page.setViewportSize({width:1920,height:1160})
  await page.locator('.dc-toggle').click()
  await page.locator('.dc-controls').waitFor()
  await button('通期').click()
  assert.match(await page.locator('.dc').innerText(),/2026-12\s+通期/)
  assert.equal(await page.getByLabel('基準株価',{exact:true}).inputValue(),'120')
  await page.reload()
  await page.locator('.cp-head').waitFor()
  await button('数値表').click()
  assert.match(await page.locator('.cp-table tbody tr').first().innerText(),/2026-12-31/)
  await button('絞り込み').click()
  const status=page.getByLabel('決算の収録状況',{exact:true})
  await status.selectOption('8')
  assert.equal(await page.locator('.summary-counter strong').first().innerText(),'1')
  assert.match(await page.locator('.table-part tbody').innerText(),/AAPL/)
  await status.selectOption('9')
  assert.equal(await page.locator('.summary-counter strong').first().innerText(),'1')
  assert.match(await page.locator('.table-part tbody').innerText(),/MU/)
  assert.deepEqual(errors,[])
  console.log('SEC earnings update, annual and quarterly charts, DCF, quote isolation and reload OK')
}finally{await browser.close()}
