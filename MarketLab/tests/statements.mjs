import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright-core'
import {valuationHistory} from '../src/Valuation.ts'

const quote=[[20251231,100,20251231,'end']]
const half=[[20250630,20,null,null,null,2],[20251231,30,null,null,null,3]]
const ratio=rows=>valuationHistory(rows,true,'USD',quote,true).get(20251231)
assert.equal(ratio(half).per,20)
assert.equal(ratio(half).psr,2)
assert.equal(ratio([[20241231,20,null,null,null,2],half[1]]).per,null)

const url=process.argv[2]||pathToFileURL(path.resolve(import.meta.dirname,'../../MarketAtlas.html')).href
const executablePath=process.env.CHROME_BIN||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync)
const browser=await chromium.launch({executablePath,headless:true})
try{
  const page=await browser.newPage({viewport:{width:1920,height:1160},acceptDownloads:true})
  page.setDefaultTimeout(20000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const el=s=>page.locator(s).first()
  const label=name=>page.getByLabel(name,{exact:true})
  const button=name=>page.getByRole('button',{name,exact:true}).first()
  const click=name=>button(name).click()
  const count=async()=>Number((await el('.summary-counter strong').innerText()).replaceAll(',',''))
  const search=async ticker=>{
    await page.mouse.move(1,1)
    await el('.find input').fill(ticker)
    await el('.drop button').waitFor()
    await page.keyboard.press('Enter')
    await page.waitForFunction(t=>document.querySelector('.instrument strong')?.textContent===t,ticker)
  }
  await page.goto(url,{timeout:65000})
  await el('.cp-charts').waitFor()
  const expected=await page.evaluate(()=>{
    const f=JSON.parse(document.querySelector('#snapshot').textContent).finance
    const totals=Array(8).fill(0)
    for(const {ticker:t} of f.rows){
      const p=f.profiles[t],h=f.network.h[t]
      const y=[...(h?.y||[]),...(p.y?.periods||[])]
      const q=[...(h?.q||[]),...(p.q?.periods||[])]
      const s=p.s?.periods||[]
      const sales=y.some(r=>r[1]!=null)
      const latest=Math.max(...y.map(r=>r[0]))
      const flags=[true,y.length,q.length,s.length,sales,!sales,!y.length&&!q.length&&!s.length,
        sales&&!y.some(r=>r[0]===latest&&r[1]!=null)]
      flags.forEach((flag,i)=>{if(flag)totals[i]++})
    }
    return totals
  })
  assert.equal(expected[0],5571)
  assert(expected[6]<10)
  for(const [width,height] of [[3840,2560],[3072,1940],[2560,1580],[2194,1330],[1920,1160],[1536,900]]){
    await page.setViewportSize({width,height})
    await page.waitForTimeout(200)
    assert(await page.evaluate(()=>[...document.querySelectorAll('.pane-tools .view-group')].every(group=>{
      const panel=document.getElementById(group.getAttribute('aria-controls'))
      const a=group.getBoundingClientRect(),b=panel.getBoundingClientRect()
      return Math.abs(a.x-b.x)<2&&Math.abs(a.width-b.width)<2&&a.bottom<=b.top+1
    })),String(width))
  }
  await page.setViewportSize({width:1920,height:1160})
  await label('指標セット').selectOption('従業員数と売上高')
  assert.equal(await label('指標セット').inputValue(),'従業員数と売上高')
  assert.equal(await label('X軸').inputValue(),'employees')
  assert.equal(await label('Y軸').inputValue(),'revenue_ttm_usd_m')
  assert.equal(await label('分布の指標').inputValue(),'employees')
  await el('.ml-parallel-zone[data-axis="employees"]').waitFor({state:'attached'})
  assert.match(await el('.table-part thead').innerText(),/従業員数/)
  assert.match(await el('[data-card=従業員数]').innerText(),/167,000/)
  if(process.env.ATLAS_SCREENSHOTS){
    await page.waitForTimeout(500)
    await page.screenshot({path:path.join(process.env.ATLAS_SCREENSHOTS,'statement-panels.png')})
  }
  await click('創業者・CEO')
  assert.equal(await button('創業者・CEO').getAttribute('aria-pressed'),'true')
  assert.equal(await label('X軸').inputValue(),'employees')
  await click('企業・決算')
  await click('人員と業績')
  await el('#comparison-pane .prod').waitFor()
  assert.equal(await el('#company-pane .instrument strong').innerText(),'AAPL')
  await click('リセット')
  await click('多軸比較')
  await el('.mx-table').waitFor()
  assert.equal(await page.locator('.pane-tools').count(),0)
  await click('分割表示')
  assert.equal(await label('X軸').inputValue(),'employees')
  await click('絞り込み')
  for(let i=expected.length-1;i>=0;i--){
    await label('決算の収録状況').selectOption(String(i))
    assert.equal(await count(),expected[i])
  }
  await click('絞り込みを閉じる')
  await search('TSM')
  await click('四半期')
  await click('数値表')
  assert.match(await el('.cp-table').innerText(),/TWD/)
  assert.match(await el('.cp-table tbody tr').innerText(),/1,494,243/)
  await el('.cp-table tbody button').click()
  assert(await el('.cp-sources a').count())
  await search('BHP')
  await click('半期')
  assert.match(await el('.cp-table caption').innerText(),/半期/)
  assert.equal(await page.locator('.cp-table tbody tr').count(),10)
  await search('ASBH')
  await click('通期')
  assert.match(await el('.cp-table tbody tr').innerText(),/345\.019/)
  assert.match(await el('.cp-sources a').getAttribute('href'),/api\.fdic\.gov/)
  await search('KOD')
  assert.match(await el('.cp-foot').innerText(),/年次報告書に売上なし/)
  await search('AOMC')
  assert.match(await el('.cp-foot').innerText(),/銘柄変更前/)
  await search('FLSC')
  assert.match(await el('.cp-other-report').innerText(),/-112,569 USD/)
  await search('PWRL')
  assert.match(await el('.cp-other-report').innerText(),/13.14 USD/)
  await el('.finance-tab').click()
  await label('指標セット').selectOption('従業員数と売上高')
  assert.match(await label('X軸').innerText(),/従業員数/)
  await el('.scope-switch button:nth-child(2)').click()
  await label('分布の指標').selectOption('employees')
  assert.equal(await label('分布の指標').inputValue(),'employees')
  assert.deepEqual(errors,[])
  console.log('Statement coverage, sources, standalone headcount and split controls OK',expected)
}finally{await browser.close()}
