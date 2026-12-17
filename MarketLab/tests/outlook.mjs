import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {csvParse} from 'd3'
import {research} from '../src/outlookModel.ts'

const url=process.argv[2]?pathToFileURL(process.argv[2]).href:new URL('../../MarketAtlas.html',import.meta.url).href
const executablePath=process.env.CHROME_BIN||['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync)
const browser=await chromium.launch({executablePath,headless:true})
try{
  const p=await browser.newPage({viewport:{width:3840,height:2560}})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(20000)
  const label=name=>p.getByLabel(name,{exact:true})
  const button=name=>p.getByRole('button',{name,exact:true}).first()
  const symbol=()=>p.locator('.ao-name h2 span').innerText()
  const rows=p.locator('.ao-item')
  await p.goto(url,{timeout:60000})
  await button('AI恩恵・1年').click()
  await p.locator('.ao-analysis').waitFor()
  assert.equal(await symbol(),'AMZN')
  assert.equal(await rows.count(),research.length)
  assert.equal(await p.locator('.ao-highlight').count(),research.length+1)
  for(const [width,height] of [[3840,2560],[3840,2420],[3072,1940],[2560,1580],[2194,1330],[1920,1160],[1751,1000],[1536,900],[1500,800],[1366,768],[1280,760]]){
    await p.setViewportSize({width,height})
    await p.waitForTimeout(200)
    const clipped=await p.evaluate(()=>[...document.querySelectorAll('html,.summary,.ao,.ao-body,.ao-head,.ao-filters,.ao-ranking,.ao-scroll,.ao-line,.ao-analysis,.ao-notes,.ao-results,.ao-bars')].flatMap(el=>{
      const x=el.scrollWidth-el.clientWidth,y=el.scrollHeight-el.clientHeight
      return x>1||(innerWidth>=1500&&y>1&&!el.matches('.ao-scroll,.ao-analysis'))?[[el.className,x,y]]:[]
    }))
    assert.deepEqual(clipped,[],width+' × '+height+' '+JSON.stringify(clipped))
    if(process.env.ATLAS_SCREENSHOTS&&[1920,1536].includes(width))
      await p.screenshot({path:path.join(process.env.ATLAS_SCREENSHOTS,'outlook-'+width+'.png')})
  }
  await p.setViewportSize({width:1920,height:1160})
  await button('採点方法').click()
  await p.getByRole('dialog').waitFor()
  await p.keyboard.press('Escape')
  await rows.first().click()
  await p.keyboard.press('ArrowDown')
  assert.equal(await symbol(),'BBVA')
  assert.match(await p.locator('.ao-alternative').innerText(),/90点・7位/)
  await p.locator('.ao-effects button').filter({hasText:'研究開発'}).click()
  assert.equal(await rows.count(),research.filter(r=>r.effects.includes('研究開発')).length)
  await label('候補の分野').selectOption({label:'医療・科学'})
  await label('候補を検索').fill('IQV')
  assert.equal(await symbol(),'IQV')
  assert((await p.locator('.ao-sources a').first().getAttribute('href')).startsWith('https://'))
  await label('候補を検索').fill('unmatchedTicker')
  assert.equal(await rows.count(),0)
  assert.equal(await p.locator('.ao-analysis').count(),0)
  assert(await button('一覧CSV').isDisabled())
  await button('候補条件を解除').click()
  await label('障壁が最高評価').check()
  await label('提携・共同開発').check()
  await label('定量効果あり').check()
  const count=research.filter(r=>r.scores[1]===5&&r.scores[2]>=4&&r.scores[3]===5).length
  assert.equal(await rows.count(),count)
  await label('候補の並び順').selectOption({label:'増収率が高い順'})
  const event=p.waitForEvent('download')
  await button('一覧CSV').click()
  const csv=csvParse(fs.readFileSync(await (await event).path(),'utf8').slice(1))
  assert.equal(csv.length,count)
  assert.equal(csv[0]['銘柄'],await rows.first().getAttribute('data-symbol'))
  await button('候補条件を解除').click()
  await p.locator('[data-symbol="ABNB"]').click()
  assert.match(await p.locator('.ao-analysis').innerText(),/2,600万ドル/)
  await p.locator('.ao-analysis').getByRole('button',{name:'企業・決算'}).click()
  assert.equal(await p.locator('.cp-head h2').innerText(),'ABNB')
  await p.locator('.finance-tab').click()
  await button('AI恩恵・1年').click()
  assert.equal(await rows.count(),research.length)
  await button('絞り込み').click()
  await label('条件検索').fill('BBVA')
  await p.waitForFunction(()=>document.querySelectorAll('.ao-item').length===1)
  assert.equal(await symbol(),'BBVA')
  await button('リセット').click()
  assert.equal(await rows.count(),research.length)
  await label('AI恩恵ランキングを閉じる').click()
  assert.equal(await p.locator('.ao').count(),0)
  assert.deepEqual(errors,[])
  console.log('AI outlook UI passed, including filters, CSV, scopes, company detail and 11 Windows viewports')
}finally{await browser.close()}
