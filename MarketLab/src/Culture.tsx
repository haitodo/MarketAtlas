import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowDown,ArrowLeft,ArrowUp,BookOpen,ChartScatter,ChevronLeft,ChevronRight,Download,ExternalLink,FlaskConical,Lightbulb,MessagesSquare,Pin,PinOff,Search,X} from 'lucide-react'
import {num, type Row} from './model'
import {bucket,category,cellLabel,cultureText,emptyCulture,factorNames,fields,fieldLabel,level,signals,special,techModes,dreamModes,type Cell,type CultureData,type CultureRule,type CultureKey,type Rating,type TechMode,type DreamMode} from './cultureModel'
import {Modal,type StockOrder} from './Panels'
import './culture.css'

type Props={
 data:CultureData,all:Row[],list:Row[],focus:Row,rule:CultureRule,change:(rule:CultureRule)=>void
 pick:(r:Row)=>void,close:()=>void,reset:()=>void,plot:(a:string,b:string)=>void,detail:(person:boolean)=>void
 fixed:string[],setFixed:(v:string[])=>void,ordering:StockOrder,setOrdering:(value:StockOrder)=>void
}
const sampleSource='https://www.kaggle.com/datasets/scrapifier/glassdoor-employee-reviews-top-us-employers'
const archive='https://clickhouse.com/docs/getting-started/example-datasets/github'
const tone=['#5cddc1','#f4b971','#88baff']
const format=(v?:number|null,after='')=>v==null?'—':num(v,1)+after
const labels=(keys:string[])=>keys.map(k=>signals[k]).join('、')
const boardUrl=(s:string)=>'https://boards-api.greenhouse.io/v1/boards/'+s+'/jobs'

function saveTable(rows:Row[],data:CultureData,rule:CultureRule){
 const header=['銘柄','企業','セクター',...fields.map(([,l,u])=>l+'('+u+')'),'技術の根拠','ロマンの根拠','掲載CEO','社員評価取得','掲載社名','社員評価URL','個別口コミの賛否件数','別標本出典','CEO表彰年','部門順位','表彰URL','研究開発費率%','決算月','求人集計日','募集ID数','求人出典','資料公表日','年次資料','年次資料URL','個別確認','個別確認URL']
 const weights={...data.scoring.tech,...data.scoring.dream}
 header.push(...Object.keys(weights).map(k=>factorNames[k]+'換算点'),'技術職の口コミ元','技術職・文化','技術職・成長機会','技術職・開始','技術職・終了','GitHub組織','GitHub期間','Push件数','新規PR件数','複数月参加','スター件数','フォーク件数','GitHub出典','ロマン別標本件数','別標本・推奨率','別標本・文化','会社の社員調査')
 header.push('技術の採点方法','ロマンの採点方法','表示中の技術点','表示中のロマン点','研究配分の前期末','前期の研究配分%','研究配分の当期末','当期の研究配分%','研究配分の比較対象','研究配分の比較企業数','社員調査勤務先','社員調査確認日','社員調査URL')
 const items=rows.map(r=>{
  const c=data.rows[r.ticker],g=c.glass,j=c.jobs
  const v=c.techReview,h=c.github,a=c.staffSample,p=c.allocation,u=c.survey
  return [r.ticker,r.name,r.groups.sector,...fields.map(([k])=>r.values[k]),labels(c.tech),labels(c.dream),g?.ceo,g&&data.profileDate,g?.name,g?.url,c.sample?.n,
   (c.sample||a)&&sampleSource,c.award?.year,c.award?.rank,c.award?.url,c.investment?.ratio,c.investment?.day,j?.day,j?.count,j&&boardUrl(j.board),
   c.sec?.day,c.sec?.form,c.sec?.url,c.note?.text,c.note?.url,...Object.keys(weights).map(k=>c.techScore?.parts[k]??c.dreamScore?.parts[k]),
   v&&sampleSource,v?.culture,v?.career,v?.first,v?.last,h?.org,h&&'2026-04-01 / 2026-06-30 UTC',h?.pushes,h?.opened_pr,h?.repeat,h?.stars,h?.forks,
   h&&'https://github.com/'+h.org,a?.n,a?.recommend,a?.culture,c.pride,
   fieldLabel(rule.tech),fieldLabel(rule.dream),r.values[rule.tech],r.values[rule.dream],p?.priorEnd,p?.prior,p?.currentEnd,p?.current,p?.label,p?.n,u?.name,u?.checked,u?.url]
 })
 const text=[header,...items].map(row=>row.map(v=>typeof v==='string'?'"'+(/^\s*[=@+\-]/.test(v)?"'":'')+v.replaceAll('"','""')+'"':v??'').join(',')).join('\r\n')
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob(['\ufeff',text],{type:'text/csv;charset=utf-8'}))
 a.download='market-atlas-culture-'+data.asOf+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
function Source({url,title}:{url:string,title:string}){
 return <a href={url} target="_blank" rel="noopener noreferrer">{title}<ExternalLink size={12}/></a>
}
function Method({data,close}:{data:CultureData,close:()=>void}){
 return <Modal title="企業風土・技術文化の読み方" close={close}><div className="ct-method">
  <h3>同じ項目で比べる</h3>
  <p>上部の「技術オタク度」と「ロマン」で採点方法を選べます。初期設定から切り替えると、その方法に必要な値がすべて揃う銘柄に絞ります。未確認は空欄です。収録数は全銘柄での件数で、精度を表すものではありません。</p>
  <p><b>技術職と開発継続</b>　技術職の口コミと、GitHubで複数月に参加した割合を各50%で比較します。口コミ5件以上、開発参加5アカウント以上が必要です。少人数の影響を抑えるため、継続率には対象組織の中央値（{format(data.scoring.repeatBaseline,'%')}）を10アカウント分加えます。追加指標「技術職＋GitHub」にはスター・フォークによる反応も含まれます。</p>
  <p><b>2期の研究配分</b>　同じ年次資料で研究開発費を「売上高−営業利益」で割り、2期とも確保した割合（低い方）を使います。通貨・項目・期間が揃い、分母が正で、比率が0〜100%のときに計算します。比較集団で自社より低い企業数に同率の半数を足し、企業数で割って100倍します。20社未満の業種はセクター、次に全体で比較します。費用配分から技術の質は判断できません。</p>
  <p><b>理念と目標</b>　Comparablyの社員調査で、理念が動機になる割合と、会社の目標が明確で自分も力を注いでいる割合を各50%で比較します。「使命で在籍」は一番の在籍理由を選ぶ別の設問です。企業ごとの回答時期・設問別人数は不明です。勤務先がグループの一部の場合があり、僅差や満点は慎重に読んでください。</p>
  <h3>技術オタク度　総合</h3>
  <p>技術を重視する度合いを、研究開発費率25、研究開発人員比25、技術職口コミ20、GitHub活動20、技術者求人10の重みで推定します。取得できた項目で重みを割り直します。数値が1つだけの「参考」は「技術2項目以上」で除外できます。会社ごとに採用項目が違うため、内訳の近い企業同士で比較してください。</p>
  <p>研究開発費率は同業の中央値を50点とし、売上が小さいときの影響を対数で抑えます。正の売上比を持つ発行体が20社未満ならセクター、次に全体を使います。研究開発人員比はそのまま、求人は募集IDが10件以上なら技術者募集の割合を50%方向に補正します。</p>
  <p>技術職口コミは職名から抽出し、企業文化と成長機会に両方回答した5件以上が対象。平均に技術職全体の平均{format(data.scoring.baseline)}点を10件分加えてから、1〜5を0〜100に換算します。技術職から見た職場の評価です。</p>
  <p><Source url={archive} title="GitHub公開イベント / ClickHouse"/>（2026年4〜6月 UTC）。Pushまたは新規PRの参加アカウントが5以上の組織で、複数月に参加した割合に60%、開発参加外のスター・フォーク者数をその数と参加者数の和で割った値に40%を配分。両方とも求人と同じく分子に5、分母に10を加えて少数の影響を抑えます。</p>
  <p>1社につき代表1組織。社外の参加、ボット、収録漏れがあり、所属や技術力、反応の好意までは分かりません。非公開開発を中心とする企業は観測しづらいため、未収録は「—」とします。</p>
  <h3>ロマン　社員の期待</h3>
  <p>社員が将来を前向きに見る割合40%、友人への職場推奨率30%、企業文化・価値観の評価30%で、会社の将来や職場への期待を推定します。文化の評価は1〜5を0〜100に換算。企業別集計がない場合のみ、同じ3問に答えた2026年の口コミ20件以上を「別標本」と明記して使います。</p>
  <p>目標の壮大さや使命への共感は、この点数だけでは判断できません。社員の誇りや使命についての個別調査と会社が掲げる目標も確認してください。旧版の根拠数は追加比較指標に残し、点数には加えていません。年次報告書の冒頭18万文字の機械抽出には文脈違いや見落としがあります。配点は本アプリ独自の試算です。</p>
  <h3>CEOの求心力　社員による支持率</h3>
  <p><Source url={data.profileSource} title="Glassdoor企業別集計 / Scrapifier"/>（{data.profileDate}取得）に掲載されたCEOと支持率です。集計期間と設問別の回答人数は不明です。会社全体の口コミ数を支持率の分母に使うことはできません。現任者や全社員の意見と異なる場合があります。企業文化・経営陣・仕事と生活は5点満点。</p>
  <p><Source url={sampleSource} title="別標本 / Scrapifier"/> は2026年の個別口コミで賛否を明示したものが20件以上の企業に限り、賛成件数を賛否合計で割った参考値です。対象CEOの特定はしていません。別標本・Comparably表彰を支持率の欠損補完には使いません。</p>
  <h3>比較の単位</h3>
  <p>上場銘柄ごとに表示し、同一発行体の別クラスは情報を共有します。研究開発人員比は会社公表値または同じ資料の人数から求めた概算です。各社で職種や雇用形態の範囲が異なり、文系・理系の専攻比率は不明です。求人は同じ募集IDをまとめ、いずれかの職名にEngineerまたはEngineersを含む割合です。在籍社員や採用人数の割合とは異なります。</p>
  <p>SEC原資料の収録元は <Source url="https://huggingface.co/datasets/anonymous-md/EDGAR_FILINGS_DATASET_2022_2026H1" title="SFD v1"/>（Anonymous Authors、抜粋・加工）と <Source url="https://huggingface.co/datasets/lfqian/sec-edgar-feed" title="lfqian / SEC EDGAR feed"/>。個人の非商用調査用です。</p>
  <small>Parsed corpus — CC BY-NC 4.0, non-commercial use only with attribution. Derivative works must keep this notice. <Source url="https://creativecommons.org/licenses/by-nc/4.0/" title="利用条件"/></small>
 </div></Modal>
}
function Distribution({rows,rule,choose,close}:{rows:Row[],rule:CultureRule,choose:(v:Cell)=>void,close:()=>void}){
 const tech=[70,60,50,40,0,null],dream=[0,40,50,60,70,null]
 const bins=tech.map(t=>dream.map(d=>{
   const members=rows.filter(r=>bucket(r.values[rule.tech])===t&&bucket(r.values[rule.dream])===d)
   const ceos=members.map(r=>r.values.ct_ceo).filter((v):v is number=>v!=null).sort((a,b)=>a-b)
   const n=ceos.length
   return {count:members.length,n,median:n?(ceos[Math.floor(n/2)]+ceos[Math.floor((n-1)/2)])/2:null}
 }))
 const peak=Math.max(1,...bins.flat().map(b=>b.count))
 return <Modal title={fieldLabel(rule.tech)+' × '+fieldLabel(rule.dream)+'の分布'} close={close}><div className="ct-distribution">
   <p>現在の条件に合う <b>{num(rows.length)} 銘柄</b>。マスを選ぶとその組み合わせに絞れます。</p>
   <div className="ct-matrix">
    <b>技術 ↓</b>{dream.map(d=><b key={level(d)}>ロマン<br/>{level(d)}</b>)}
    {tech.map((t,i)=><div className="ct-band" key={level(t)}><b>{level(t)}</b>{dream.map((d,k)=>{
     const {count,n,median}=bins[i][k]
     return <button key={level(d)} disabled={!count} onClick={()=>choose([t,d])}
       title={cellLabel([t,d])+'　CEO支持率を収録 '+num(n)+'銘柄'}
       style={{background:'rgba(50, 201, 169, '+(.06+.44*Math.sqrt(count/peak))+')'}}>
       <strong>{num(count)}</strong><span>{format(median,'%')}{n>0&&' ('+num(n)+')'}</span>
     </button>
    })}</div>)}
   </div>
   <small>上段は銘柄数、下段はCEO支持率の中央値（収録銘柄数）。未確認の値は中央値から除きます。色が濃いほど銘柄数が多く、同一社の別クラスもそれぞれ数えます。</small>
 </div></Modal>
}
function Breakdown({rating,weights,color}:{rating:Rating|null,weights:Record<string,number>,color:string}){
 if(!rating)return <small>採点に使える数値がありません。</small>
 const pairs=Object.entries(rating.parts)
 const total=pairs.reduce((a,[k])=>a+weights[k],0)
 return <div className="ct-parts">
   {pairs.length===1&&<small className="ct-caution">参考値　{factorNames[pairs[0][0]]}のみで算出</small>}
   <div><small>採用項目</small><small>換算点</small><small>重み</small></div>
   {pairs.map(([k,v])=><div key={k}><span>{factorNames[k]}</span>
      <i style={{background:'linear-gradient(to right,'+color+' '+v+'%,#2b3e4f 0)'}}/>
      <b>{format(v)}</b><span>{format(100*weights[k]/total,'%')}</span></div>)}
 </div>
}
function Evidence({row,data,detail,inside,rule}:{row:Row,data:CultureData,detail:Props['detail'],inside:boolean,rule:CultureRule}){
 const c=data.rows[row.ticker],g=c.glass,j=c.jobs,s=c.sec,a=c.award,u=c.survey,v=c.sample,invest=c.investment
 const h=c.github,t=c.techReview,b=c.benchmark,staff=c.staffSample,p=c.allocation
 const practice=c.practiceScore!=null&&<div className="ct-cite">
  <b>技術職と開発継続<span>{format(c.practiceScore,' 点')}</span></b>
  <p>技術職の口コミ {format(t?.score)} 点　＋　開発継続 {format(c.repeatScore)} 点</p>
  <small>少数補正後の各50%　スター・フォークは除外</small>
 </div>
 const allocation=p&&<div className="ct-cite">
  <b>2期の研究配分<span>{format(p.score,' 点')}</span></b>
  <p>費用に占める研究開発費<br/>{p.priorEnd}　{format(p.prior,'%')}　→　{p.currentEnd}　{format(p.current,'%')}</p>
  <small>低い方の {format(p.floor,'%')} を {p.label}（{num(p.n)}社）で順位化。{invest&&<Source url={invest.url} title="年次資料"/>}</small>
 </div>
 const survey=u&&<div className="ct-cite ct-survey">
  <b>理念と目標<span>{format(c.missionScore,' 点')}</span></b>
  <p>理念が動機になる <b>{format(u.motivated,'%')}</b><br/>明確な会社目標に力を注ぐ <b>{format(u.invested,'%')}</b></p>
  <small>各50%　設問別の人数・時期は不明</small>
  <p>使命が在籍の主な理由 <b>{format(u.stay,'%')}</b>（点数外）</p>
  <small><Source url={u.url} title={u.name+' · Comparably'}/>　{u.checked} 確認</small>
 </div>
 const clues=Object.entries(s?.hits||{})
 return <aside className="ct-read panel" aria-label="企業別の根拠">
  <div className="ct-title"><div><h2>{row.ticker}</h2><span>{row.groups.sector}</span>{!inside&&<span className="warn">条件外</span>}</div>
   <b>{row.name}</b><div><button onClick={()=>detail(false)}>企業・決算へ ↗</button><button onClick={()=>detail(true)}>創業者・CEOへ ↗</button></div></div>
  <section>
   <h3><FlaskConical size={16}/>技術オタク度<strong>{format(row.values[rule.tech],' / 100')}</strong></h3>
   {rule.tech==='ct_tech'?<Breakdown rating={c.techScore} weights={data.scoring.tech} color={tone[0]}/>:<>
    {rule.tech==='ct_practice'?practice||<small>技術職の口コミと開発継続が揃いません。</small>:allocation||<small>比較できる2期分の研究配分がありません。</small>}
    <details><summary>総合の内訳　{format(c.techScore?.value,' 点')}</summary><Breakdown rating={c.techScore} weights={data.scoring.tech} color={tone[0]}/></details>
   </>}
   <details className="ct-tech-sources" open={rule.dream!=='ct_mission'}>
   <summary>技術の根拠・比較指標{t&&'　口コミ '+num(t.n)+'件'}{h&&'　開発参加 '+num(h.participants)}</summary>
   {rule.tech!=='ct_practice'&&practice}
   {c.jointScore!=null&&<div className="ct-joint"><span>技術職＋GitHub　各50%</span><b>{format(c.jointScore,' 点')}</b></div>}
   {t&&<div className="ct-cite"><b>技術職の口コミ　{t.n}件</b>
     <p>企業文化 {format(t.culture)} / 5　成長機会 {format(t.career)} / 5</p>
     <small><Source url={sampleSource} title={t.name+' · Glassdoor'}/>　{t.first} 〜 {t.last}　少数補正前</small></div>}
   {h&&<div className="ct-cite"><b>GitHub　<Source url={'https://github.com/'+h.org} title={h.org}/></b>
     <p>開発参加 {num(h.participants)}　複数月 {num(h.repeat)}{h.participants>0&&'（'+format(100*h.repeat/h.participants,'%')+'）'}<br/>開発参加外からの反応 {num(h.observers)} アカウント</p>
     <small>Push {num(h.pushes)}　新規PR {num(h.opened_pr)}　スター {num(h.stars)}　フォーク {num(h.forks)}<br/>
      <Source url={archive} title="公開イベント · 2026年4〜6月"/>　社外参加を含む{h.score==null&&'。参加5未満で採点外'}</small></div>}
   {rule.tech!=='ct_allocation'&&allocation}
   {invest&&<p>研究開発費{invest.amount!=null&&' '+num(invest.amount/1e6,1)+' 百万米ドル'}{invest.ratio!=null&&'　売上比 '+format(invest.ratio,'%')}　<Source url={invest.url} title={invest.day+' 決算'}/></p>}
   {b&&<small>比較対象　{b.label}（{num(b.n)}社） 売上比中央値 {format(b.median,'%')}</small>}
   {c.research&&<p>研究開発人員比 <b>約{format(c.research.share,'%')}</b>{c.research.count&&c.research.total?'（'+num(c.research.count)+' / '+num(c.research.total)+'人）':'（会社公表値）'}{!c.note&&s&&<Source url={s.url} title={s.day+' 提出'}/>}</p>}
   {c.role&&<p>{c.role.label}の比率 <b>{c.role.bound==='約'?'約':''}{format(c.role.share,'%')}{c.role.bound==='超'?'超':''}</b>{c.role.bound==='人数から計算'?'（人数から計算）':''}</p>}
   {c.teamDetail&&<p>{c.teamDetail}</p>}
   {c.note&&<p>{c.note.text} <Source url={c.note.url} title={c.note.day+' 会社資料'}/></p>}
   {c.experiment&&<p>{c.experiment}</p>}
   {c.external&&<p>{c.external.text} <Source url={c.external.url} title={c.external.day+' '+c.external.org}/></p>}
   {j&&<p>Engineerを含む求人 <b>{format(j.share,'%')}</b>（{num(j.eng)} / {num(j.count)} 募集ID）<br/><Source url={boardUrl(j.board)} title={j.employer+' · '+j.day}/>{j.mixed>0&&'　職名の混在 '+j.mixed+'件'}</p>}
   {!!c.tech.length&&<div className="ct-tags"><small>旧指標 {c.tech.length}種</small>{c.tech.map(k=><span key={k}>{signals[k]}</span>)}</div>}
   </details>
  </section>
  <section>
   <h3><Lightbulb size={16}/>ロマン<strong>{format(row.values[rule.dream],' / 100')}</strong></h3>
   {rule.dream==='ct_dream'?<>
     <Breakdown rating={c.dreamScore} weights={data.scoring.dream} color={tone[1]}/>
     {survey}
   </>:<>
     {survey||<small>理念と目標の社員調査は未確認です。</small>}
     <details><summary>社員の期待の内訳　{format(c.dreamScore?.value,' 点')}</summary><Breakdown rating={c.dreamScore} weights={data.scoring.dream} color={tone[1]}/></details>
   </>}
   {staff?<small><Source url={sampleSource} title={'別標本 · '+staff.name}/>　3問に回答した{staff.n}件　{staff.first} 〜 {staff.last}</small>:
    g&&<small><Source url={g.url} title="Glassdoor企業別集計"/>　{data.profileDate}　設問別の回答人数は不明</small>}
   {c.pride&&s&&<p>{c.pride} <Source url={s.url} title={'会社開示 · '+s.day}/></p>}
   {!!c.dream.length&&<div className="ct-tags"><small>旧指標 {c.dream.length}種</small>{c.dream.map(k=><span key={k}>{signals[k]}</span>)}</div>}
   {g?.mission&&<><small>企業プロフィールに掲載された使命</small><blockquote lang="en">{g.mission}</blockquote></>}
   {c.vision&&<p>{c.vision}</p>}{c.visionLink&&<p>{c.visionLink}</p>}
   {!c.dream.length&&<small>使命や長期目標に関する記載は未確認です。</small>}
  </section>
  <section>
   <h3><MessagesSquare size={16}/>CEOの求心力<strong>{format(g?.approval,'%')}</strong></h3>
   {g?<><p>{g.ceo?'掲載CEO　'+g.ceo:'掲載CEO不明'}{g.approval==null&&'　支持率未収録'}</p>
    <div className="ct-rating">{[['企業文化',format(g.culture,' / 5')],['経営陣',format(g.management,' / 5')],['仕事と生活',format(g.balance,' / 5')],['友人に推奨',format(g.recommend,'%')]].map(([label,n])=><span key={label}>{label}<b>{n}</b></span>)}</div>
    <small><Source url={g.url} title={g.name}/>　{g.match}で照合<br/><Source url={data.profileSource} title="Glassdoor / Scrapifier"/>　{data.profileDate} 取得<br/>会社全体の口コミ {num(g.n)} 件。設問別人数・期間は不明。掲載CEOが現任者と異なる場合があります。</small></>:<small>企業別のCEO支持率・社員評価は未確認です。</small>}
   {v&&<p><Source url={sampleSource} title={'別標本 · '+v.name}/>　賛成 {v.yes} / 賛否 {v.n} 件（{format(v.share,'%')}）<br/><small>{v.first} 〜 {v.last}　対象CEO未特定</small></p>}
   {a&&<p>{a.name}　社員によるCEO評価で大企業部門 {a.rank} 位。 <Source url={a.url} title={'Comparably '+a.year}/></p>}
   {c.engagement&&<p>社内調査SHAPE　参加率 約{c.engagement.participation}%、仕事の満足度に基づく指数 {c.engagement.score}。</p>}
   {c.caution&&<p className="ct-caution">{c.caution.text} <Source url={c.caution.url} title={c.caution.day+' '+c.caution.org}/></p>}
  </section>
  <section><h3>年次報告書の根拠</h3>
   {s?<><Source url={s.url} title={s.form+' · '+s.day+' 提出 · '+s.source}/><small>　機械抽出・文脈に注意</small>
    {clues.length?clues.map(([k,txt])=><div key={k} className="ct-clue"><b>{signals[k]}</b><blockquote lang="en">{txt}</blockquote></div>):<p>対象範囲に該当表現なし</p>}
   </>:<small>年次報告書の本文は今回の照合対象外です。</small>}
  </section>
 </aside>
}
function Measure({value,unit,color,note}:{value?:number|null,unit:string,color:string,note?:string}){
 if(value==null)return <span className="ct-na">—</span>
 return <span className="ct-meter"><i style={{background:'linear-gradient(to right,'+color+' '+value+'%,#293b4a 0)'}}/><b style={{color}}>{format(value,unit)}</b>{note&&<small>{note}</small>}</span>
}

export function orderByCulture(list:Row[],sort:string,asc:boolean,{tech,dream}:CultureRule){
   const compare=(a:Row,b:Row)=>{
     const x=a.values[sort],z=b.values[sort]
     if(sort==='ticker')return (asc?1:-1)*a.ticker.localeCompare(b.ticker)
     if(x==null&&z!=null)return 1
     if(z==null&&x!=null)return -1
     if(x!=null&&z!=null&&x!==z)return (asc?1:-1)*(x-z)
     if(sort===tech||sort===dream){
       for(const k of [sort===tech?dream:tech,'ct_ceo']){
         const gap=(b.values[k]??-1)-(a.values[k]??-1)
         if(gap)return gap
       }
     }
     return (b.values.cap||0)-(a.values.cap||0)||a.ticker.localeCompare(b.ticker)
   }
   return [...list].sort(compare)
}

export default function Culture({data,all,list,focus,rule,change,pick,close,reset,plot,detail,fixed,setFixed,ordering,setOrdering}:Props){
 const {tech,dream}=rule
 const primary:CultureKey[]=[tech,dream,'ct_ceo']
 const extras=fields.filter(([k])=>!primary.includes(k))
 const custom=tech!=='ct_tech'||dream!=='ct_dream'
 const [extra,metricChange]=useState<CultureKey|undefined>(()=>extras.find(([k])=>rule.min[k])?.[0]??(rule.evidence==='both'?'ct_joint':undefined))
 const metric=extra&&!primary.includes(extra)?extra:dream==='ct_mission'?'ct_stay':tech==='ct_allocation'?'ct_floor':'ct_culture'
 const direct=tech==='ct_practice'&&dream==='ct_mission'
 const sort=ordering[0].startsWith('culture:')?ordering[0].slice(8):''
 const asc=ordering[1]>0
 const order=(key:string,up=false)=>setOrdering(['culture:'+key,up?1:-1])
 const [page,move]=useState(0),[help,explain]=useState(false),[matrix,setMatrix]=useState(false)
 const [y,setY]=useState(custom?'ct_dream':'ct_ceo')
 const tbody=useRef<HTMLDivElement>(null)
 const sectors=useMemo(()=>Array.from(new Set(all.map(r=>r.groups.sector))).sort(),[all])
 const pinned=useMemo(()=>fixed.map(id=>all.find(r=>r.id===id)!).filter(Boolean),[all,fixed])
 const ordered=list
 const counts=useMemo(()=>Object.fromEntries([...techModes,...dreamModes,'ct_ceo'].map(key=>[key,all.filter(r=>r.values[key]!=null).length])),[all])
 const pageSize=60
 const pages=Math.max(1,Math.ceil(ordered.length/pageSize))
 const visiblePage=Math.min(page,pages-1)
 const view=ordered.slice(visiblePage*pageSize,(visiblePage+1)*pageSize)
 const inside=list.includes(focus)
 const visible=!!list.length||pinned.includes(focus)
 useEffect(()=>{
   const i=ordered.indexOf(focus)
   if(i>=0)move(Math.floor(i/pageSize))
 },[ordered,focus])
 useEffect(()=>{
   const el=tbody.current
   if(!el)return
   const row=el.querySelector<HTMLElement>('tr.selected:not(.ct-fixed)')
   if(!row){el.scrollTop=0;return}
   const top=el.getBoundingClientRect().top+(el.querySelector('thead')?.clientHeight??0)
   const box=row.getBoundingClientRect()
   if(box.top<top)el.scrollTop+=box.top-top
   else if(box.bottom>el.getBoundingClientRect().bottom)el.scrollTop+=box.bottom-el.getBoundingClientRect().bottom
 },[ordered,visiblePage,focus])
 function sortBy(k:string){order(k,k===sort?!asc:k==='ticker')}
 const setMin=(k:CultureKey,s:string)=>change({...rule,cell:k===tech||k===dream?undefined:rule.cell,min:{...rule.min,[k]:s}})
 const add=(r:Row)=>setFixed(pinned.includes(r)?fixed.filter(id=>id!==r.id):[...fixed,r.id])
 const patch=(q:Partial<CultureRule>)=>change({...rule,...q})
 function validEvidence(k:string,t:TechMode,d:DreamMode){
   if(k==='none')return t==='ct_tech'&&d==='ct_dream'
   if(k==='single')return t==='ct_tech'
   if(k==='company'||k==='staffSample')return d==='ct_dream'
   return true
 }
 function selectScores(t:TechMode,d:DreamMode){
   const min={...rule.min}
   if(t!==tech)delete min[tech]
   if(d!==dream)delete min[dream]
   patch({tech:t,dream:d,cell:undefined,multi:t==='ct_tech'&&rule.multi,
     evidence:validEvidence(rule.evidence,t,d)?rule.evidence:'',min})
   if(metric===t||metric===d||!min[metric])metricChange(undefined)
   order(t!==tech?t:d);setY('ct_dream')
 }
 const header=(k:string,label:string)=><th key={k} aria-sort={sort===k?(asc?'ascending':'descending'):'none'}>
   <button onClick={()=>sortBy(k)}>{label}{sort===k&&(asc?<ArrowUp/>:<ArrowDown/>)}</button></th>
 const row=(r:Row,locked=false)=><tr key={r.id} className={(r===focus?'selected ':'')+(locked?'ct-fixed':'')} onClick={()=>pick(r)}>
   <td><button className="ct-pin" aria-label={r.ticker+(pinned.includes(r)?'の固定を解除':'を比較に固定')} disabled={!pinned.includes(r)&&fixed.length>=4}
     onClick={e=>{e.stopPropagation();add(r)}}>{pinned.includes(r)?<PinOff size={14}/>:<Pin size={14}/>}</button></td>
   <td><button className="ct-ticker">{r.ticker}</button>{locked&&!list.includes(r)&&<small className="warn"> 条件外</small>}
    <span title={r.name}>{r.name}</span></td>
   {primary.map((k,i)=><td key={k}><Measure value={r.values[k]} unit={i===2?'%':''} color={tone[i]}
     note={k==='ct_tech'&&r.values.ct_n===1?'参考':k==='ct_dream'&&data.rows[r.ticker].staffSample?'別標本':undefined}/></td>)}
   <td>{format(r.values[metric],fields.find(f=>f[0]===metric)?.[2]==='%'?'%':'')}</td>
   <td>{format(r.values.rd_intensity,'%')}</td>
   <td>{r.groups.sector}</td>
 </tr>
 const table=(rows:Row[],locked=false)=><table>
   <thead><tr><th>{locked?'固定':'比較'}</th>{header('ticker','銘柄')}{primary.map(k=>header(k,fieldLabel(k)))}
     {header(metric,fieldLabel(metric))}{header('rd_intensity','研究開発費率')}<th>セクター</th></tr></thead>
   <tbody>{rows.map(r=>row(r,locked))}</tbody></table>
 return <div className="ct-page">
  <div className="ct-top"><div><h2>{category}</h2><small>{data.asOf}　100点満点の試算　·　{custom?'選んだ採点方法の収録銘柄に限定':'参考は技術1項目のみ'}　·　— は未確認</small></div>
   <div><button className="secondary" onClick={()=>explain(true)}><BookOpen size={14}/>指標の読み方</button>
    <button className="secondary" disabled={!ordered.length} onClick={()=>saveTable(ordered,data,rule)}><Download size={14}/>抽出CSV</button>
    <button className="secondary" onClick={close}><ArrowLeft size={14}/>市場に戻る</button></div>
  </div>
  <div className="ct-layout">
   <div className="ct-list panel">
    <div className="ct-primary">{primary.map((key,i)=>{
      const Icon=[FlaskConical,Lightbulb,MessagesSquare][i]
      const l=fields[i][1]
      return <div key={key}>
       <h3 style={{color:tone[i]}}><Icon size={16}/>{i===2?'CEOの求心力':l}<small>収録 {num(counts[key])}</small></h3>
       <div className="ct-threshold">
         {i===2?<label htmlFor={'ct-'+key}>社員の支持率</label>:
           <select aria-label={l+'の採点方法'} value={key} onChange={e=>i===0?selectScores(e.target.value as TechMode,dream):selectScores(tech,e.target.value as DreamMode)}>
             {(i===0?techModes:dreamModes).map(k=><option key={k} value={k}>{k==='ct_tech'?'総合':k==='ct_dream'?'社員の期待':fieldLabel(k)}{key!==k&&'（'+num(counts[k])+'）'}</option>)}
           </select>}
         <input id={'ct-'+key} aria-label={l+'の下限'} type="number" min="0" max="100" step="0.1" placeholder="指定なし"
          value={rule.min[key]||''} onChange={e=>setMin(key,e.target.value)}/>
         {i===2?'% 以上':'点以上'}
       </div>
      </div>
    })}</div>
    <div className="ct-filters">
     <label><Search size={15}/><input aria-label="風土の銘柄検索" placeholder="銘柄・社名・人物" value={rule.q} onChange={e=>patch({q:e.target.value})}/></label>
     <select aria-label="風土のセクター" value={rule.sector} onChange={e=>patch({sector:e.target.value})}>
      <option value="">全セクター</option>{sectors.map(s=><option key={s}>{s}</option>)}</select>
     <select aria-label="風土の根拠" value={rule.evidence} onChange={e=>{
       const evidence=e.target.value
       if(evidence==='both'){
         metricChange('ct_joint');order('ct_joint')
         patch({evidence,min:metric==='ct_joint'?rule.min:{...rule.min,[metric]:''}})
       }else patch({evidence})
     }}>
      <option value="">データの種類を選択</option>{Object.entries(special).filter(([k])=>validEvidence(k,tech,dream)).map(([k,t])=><option value={k} key={k}>{t}</option>)}</select>
     {tech==='ct_tech'&&<button className={'secondary ct-multi '+(rule.multi?'active':'')} aria-pressed={!!rule.multi} onClick={()=>patch({multi:!rule.multi})}>技術2項目以上</button>}
     <button className={'secondary ct-multi '+(direct?'active':'')} aria-pressed={direct} title="技術職の口コミ・GitHub継続率と、理念・目標の社員調査を比較"
      onClick={()=>direct?selectScores('ct_tech','ct_dream'):selectScores('ct_practice','ct_mission')}>技術職 × 理念</button>
     <button className="clear" disabled={!cultureText(rule)} onClick={()=>change(emptyCulture)}><X size={14}/>風土条件を解除</button>
    </div>
    <div className="ct-filters ct-sub">
     <strong>{num(list.length)} 銘柄</strong>
     {rule.cell?<button className="secondary" onClick={()=>patch({cell:undefined})}>{cellLabel(rule.cell)}<X size={12}/></button>:
       <button className="secondary" onClick={()=>setMatrix(true)}>分布表</button>}
     <select aria-label="追加比較指標" value={metric} onChange={e=>{metricChange(e.target.value as CultureKey);if(sort===metric)order(e.target.value,asc);patch({min:{...rule.min,[metric]:''}})}}>
      {extras.map(([k,l,u])=><option key={k} value={k}>{l}（{u}）</option>)}</select>
     <input aria-label="追加指標の下限" type="number" step="any" min="0" placeholder="指定なし" value={rule.min[metric]||''} onChange={e=>setMin(metric,e.target.value)}/> 以上
     {metric==='ct_joint'&&<span>各50%で比較</span>}
     <small>ピンで比較に固定 {fixed.length}/4</small>
     {!!fixed.length&&<button className="clear" onClick={()=>setFixed([])}>全固定を解除</button>}
    </div>
    {pinned.length>0&&<div className="ct-pins">{table(pinned,true)}</div>}
    <div className="ct-scroll" ref={tbody}>{table(view)}
     {!list.length&&<div className="empty">条件に合う銘柄がありません。<button className="secondary" onClick={reset}>全条件を解除</button></div>}
    </div>
    <div className="ct-foot">
     <select aria-label="風土の散布図" value={y} onChange={e=>setY(e.target.value)}>
      <option value="ct_dream">技術 × ロマン</option><option value="ct_ceo">技術 × CEO支持率</option><option value="dream_ceo">ロマン × CEO支持率</option>
      <option value="ct_culture">技術 × 企業文化</option>
     </select>
     <button className="primary" onClick={()=>plot(y==='dream_ceo'?dream:tech,y==='dream_ceo'?'ct_ceo':y==='ct_dream'?dream:y)}><ChartScatter size={15}/>散布図へ</button>
     <span className="spacer"/><button className="icon-action" aria-label="風土の前ページ" disabled={!visiblePage} onClick={()=>move(visiblePage-1)}><ChevronLeft size={16}/></button>
     {visiblePage+1} / {pages}<button className="icon-action" aria-label="風土の次ページ" disabled={visiblePage>=pages-1} onClick={()=>move(visiblePage+1)}><ChevronRight size={16}/></button>
    </div>
   </div>
   {visible?<Evidence key={focus.id+tech+dream} rule={rule} row={focus} inside={inside} data={data} detail={detail}/>:<aside className="ct-read panel empty">銘柄を選択すると根拠を表示します。</aside>}
  </div>
  {help&&<Method data={data} close={()=>explain(false)}/>}
  {matrix&&<Distribution rows={list} rule={rule} close={()=>setMatrix(false)} choose={cell=>{patch({cell});setMatrix(false)}}/>}
 </div>
}
