import {useMemo} from 'react'
import {BookOpenText,ExternalLink,MessagesSquare,Quote,UsersRound} from 'lucide-react'
import type {Row} from './model'
import './leadership.css'

type Source=[label:string,url:string]
type Entry=[date:string,source:string,summary:string,url:string]
type Translation=[text:string,check:boolean]|null
export type Leader={
 assessmentSources?:Record<string,string>,
 translations?:Record<string,Translation[]>,external?:Entry[],internal?:Entry[],chiefScore?:number,vote?:[string,number,number,string,string],
 name:string,ja?:string,role:string,founder?:boolean,gender?:string,age?:number,birthYear?:number,deathYear?:number,
 reportedAge?:string,reportedOn?:string,terms?:[string,string|null][],months?:number|null,
 qid?:string,org?:string,schools?:string[],employers?:string[],career?:string,philosophy?:string,
 filed?:string,title?:string,filing?:string,chief?:string,reviewed?:boolean,sources?:Source[],
 statements?:Entry[],reviews?:Entry[],extracts?:Entry[],history?:Entry[],bio?:Entry[],board?:Entry[],policy?:Entry[],speech?:Entry[]
}
export type LeadershipData={asOf:string,byCik:Record<string,Leader[]>}

export const leadershipFilters:[string,(p:Leader)=>boolean][]=[
 ['人物情報あり',()=>true],
 ['創業者を収録',p=>!!p.founder],
 ['創業者がCEO',p=>!!p.founder&&['CEO','共同CEO','暫定CEO'].includes(p.role)],
 ['CEO在任期間あり',p=>!!p.terms?.length&&p.role!=='元CEO'],
 ['性別の記載あり',p=>!!p.gender],
 ['年齢・生年あり',p=>!!(p.age||p.birthYear||p.reportedAge)],
 ['経歴・学歴あり',p=>!!(p.career||p.employers?.length||p.schools?.length||p.bio?.length||p.history?.length)],
 ['略歴の原文あり',p=>!!p.bio?.length],
 ['方針に関する発言候補あり',p=>!!p.policy?.length],
 ['自社による評価候補あり',p=>!!p.board?.length],
 ['経営思想・方針あり',p=>!!p.philosophy],
 ['本人の発言あり',p=>!!p.statements?.length],
 ['評価・反応あり',p=>!!(p.reviews?.length||p.external?.length)||p.chiefScore!=null],
 ['第三者の評価・批判あり',p=>!!p.external?.length||p.chiefScore!=null],
 ['取締役選任の投票結果あり',p=>!!p.vote],
 ['開示からの発言候補あり',p=>!!(p.extracts?.length||p.speech?.length||p.policy?.length)],
 ['第三者の論評・受賞等あり',p=>!!p.external?.length],
 ['外部機関の定量評価あり',p=>p.chiefScore!=null],
 ['投資家の反対・棄権理由あり',p=>!!p.external?.some(e=>e[1].startsWith('CCLA'))],
 ['CEO報酬への批判あり',p=>!!p.external?.some(e=>e[1].startsWith('As You Sow'))],
 ['従業員によるCEO選出あり',p=>!!p.external?.some(e=>e[1].startsWith('Comparably'))],
 ['報酬比較以外の第三者評あり',p=>!!p.external?.some(e=>!e[1].startsWith('Simply Wall St'))],
 ['CEO報酬の第三者分析あり',p=>!!p.external?.some(e=>e[1].startsWith('Simply Wall St'))],
 ['経営手腕・人物評の追加調査あり',p=>!!p.assessmentSources],
 ['経営者調査会社の論評あり',p=>!!p.external?.some(e=>e[1].startsWith('Paragon Intel'))],
 ['赤字・大幅減益時の報酬増を指摘',p=>!!p.external?.some(e=>e[1].startsWith('Simply Wall St · 赤字')||e[1].startsWith('Simply Wall St · 大幅減益'))],
]

function Link({url,label}:{url:string,label:string}){
 return <a href={url} target="_blank" rel="noopener noreferrer">{label}<ExternalLink size={11} aria-hidden/></a>
}
function role(p:Leader){
 return (p.founder&&p.role!=='創業者'?'創業者・':'')+p.role
}
function age(p:Leader,asOf:string){
 if(p.age!=null)return (p.deathYear?'享年':'')+p.age+'歳'
 if(p.birthYear){
   const upper=(p.deathYear||Number(asOf.slice(0,4)))-p.birthYear
   return (upper-1)+'〜'+upper+'歳'
 }
 return p.reportedAge||'未収録'
}
function tenure(p:Leader,asOf:string){
 if(p.months!=null){
   const m=p.months
   return m===0?'1カ月未満':(m>=12?Math.floor(m/12)+'年':'')+(m%12?m%12+'カ月':'')
 }
 if(!p.terms?.length)return '未収録'
 // Use the middle of each imprecise year only for the rounded display total.
 const index=(ym:string)=>Number(ym.slice(0,4))*12+(ym.length===4?6:Number(ym.slice(5,7))-1)
 const total=p.terms.reduce((sum,[from,to])=>sum+Math.max(0,index(to||p.filed||asOf)-index(from)),0)
 return total>=12?'約'+Math.round(total/12)+'年':'1年未満'
}
const headings={score:'外部機関の定量評価',statements:'本人の発言',external:'第三者の評価・批判',internal:'会社・関係者の評価',reviews:'評価・反応',extracts:'開示からの発言候補',history:'役職の履歴',bio:'経歴の記載候補',board:'自社による評価候補',policy:'経営方針に関する発言候補',speech:'過去の発言候補'}
function Records({kind,items=[],translations,assessments}:{kind:keyof typeof headings,items?:Entry[],translations?:Translation[],assessments?:Record<string,string>}){
 const external=['score','reviews','board','external','internal'].includes(kind),raw=(!external||kind==='board')&&kind!=='statements'
 const Icon=external?MessagesSquare:raw?BookOpenText:Quote
 return <section className={'lead-records '+kind}>
  <h3><Icon size={16} aria-hidden/>{assessments?'経営手腕・人物への第三者評':headings[kind]}<em>{items.length}</em>
   {!!items.length&&<small>{translations?.some(Boolean)?'機械照合・自動翻訳':raw?'機械照合':'要約 · 新しい順'}</small>}</h3>
  {kind==='history'&&<small>同じ提出者番号の役職別の初出日。就任日とは異なります。部門職を含む場合があります。</small>}
  {items.length===0?<p className="lead-empty">{external?'出典を確認した評価は未収録です。':'日付と出典を確認した発言は未収録です。'}</p>:
   items.map(([when,who,body,url],i)=><article key={i}>
    <div><time dateTime={when}>{when}{who.startsWith('Simply Wall St')?' 確認':''}</time><Link url={url} label={who}/></div>
    {who.startsWith('Simply Wall St')&&<small>機械照合・日本語要約。比較は報酬に限り、経営手腕や報酬の妥当性の判定は含みません。</small>}
    {assessments?.[url]&&<details className="lead-original">
      <summary>移転後は記事一覧に転送されます。原題を確認</summary>
      <p lang="en">Colby Howard · {assessments[url]}</p>
     </details>}
    {translations?.[i]?<>
      <p lang="ja">{translations[i][0]}</p>
      <details className="lead-original">
       <summary>英語原文{translations[i][1]?' · 数字や表記は原文も確認してください':''}</summary>
       <p lang="en">{body}</p>
      </details>
    </>:<p lang={raw&&kind!=='history'?'en':'ja'}>{body}</p>}
   </article>)}
 </section>
}
function Vote({vote}:{vote:NonNullable<Leader['vote']>}){
 const [day,yes,no,kind,url]=vote
 const pct=yes/(yes+no)*100
 return <section className="lead-records vote">
  <h3>取締役選任の投票結果<small>機械照合</small></h3>
  <article><div><time>{day}</time><Link label="SEC 8-K · 提出日" url={url}/></div>
  <p>賛成 {yes.toLocaleString('ja-JP')}票　{kind} {no.toLocaleString('ja-JP')}票</p>
  <div className="vote-bar" aria-hidden><i style={{width:pct+'%'}}/></div>
  <small>賛成と{kind}の合計に占める賛成は{pct.toFixed(2)}％。棄権・ブローカー不投票を除きます。{kind==='支持保留'?'支持保留は賛成票を投じなかったことを示します。':''}集計値から個々の投票理由は分かりません。</small></article>
 </section>
}
function Profile({p,asOf}:{p:Leader,asOf:string}){
 const assessments=p.external?.filter(e=>p.assessmentSources?.[e[3]]!==undefined)
 const otherReviews=p.external?.filter(e=>p.assessmentSources?.[e[3]]===undefined)
 const sources:Source[]=[...(p.sources||[])]
 if(p.filing)sources.push(['SEC Form 4 · '+p.filed,p.filing])
 if(p.org)sources.push(['役職・創業者情報','https://www.wikidata.org/wiki/'+p.org])
 if(p.qid)sources.push(['Wikidata · 人物','https://www.wikidata.org/wiki/'+p.qid])
 if(p.chief)sources.push(['就任月 · Chief Index','https://chiefindex.com/ceo/'+encodeURIComponent(p.chief)])
 const extras=[p.employers?.length?'勤務先の記録　'+p.employers.join('、'):'',p.schools?.length?'在籍校の記録　'+p.schools.join('、'):''].filter(Boolean)
 return <div className="lead-grid">
  <section className="lead-bio">
   <header><span>{role(p)}</span><small>{p.reviewed?'個別調査':p.filed?'提出時の役職 · '+p.filed:'公開名簿 · 機械照合'}</small></header>
   <h3>{p.ja||p.name}</h3>
   {p.ja&&p.ja!==p.name&&<div className="lead-en">{p.name}</div>}
   <dl>
    <div><dt>性別</dt><dd>{p.gender||'未収録'}</dd></div>
    <div><dt>{p.deathYear?'没年齢':p.reportedOn?'開示時の年齢':'年齢'}</dt><dd>{age(p,asOf)}</dd></div>
    {p.role!=='創業者'&&<div><dt>CEO在任期間</dt><dd>{tenure(p,asOf)}</dd></div>}
   </dl>
   {p.birthYear&&<small>{p.birthYear}年生 · 誕生日が未確認のため幅を表示</small>}
   {p.deathYear&&<small>{p.deathYear}年没</small>}
   {p.reportedOn&&<small>年齢は {p.reportedOn} の開示値</small>}
   {p.terms&&<div className="lead-terms">{p.terms.map(([from,to],i)=><span key={i}>{from} 〜 {to||(p.filed||asOf).slice(0,7)}</span>)}<small>{p.terms.length>1?'合計 · ':''}{p.months==null?'年単位の概算':'月単位の概算'}{p.chief?' · 二次資料':''}</small></div>}
   {p.title&&<p className="lead-title">開示上の役職　{p.title}</p>}
   <h4>経歴</h4>
   {p.career?<p>{p.career}</p>:extras.length?extras.map(s=><p key={s}>{s}</p>):!p.bio&&!p.history&&<p className="lead-empty">経歴は未収録です。</p>}
   {p.bio&&<Records kind="bio" items={p.bio} translations={p.translations?.bio}/>}
   <h4>経営思想・方針</h4>
   <p className={p.philosophy?'':'lead-empty'}>{p.philosophy||(p.policy?'方針に関する発言候補を参照してください。':'本人の発言に基づく方針の要約は未収録です。')}</p>
   {p.history&&<Records kind="history" items={p.history}/>}
   <div className="lead-sources">{sources.map(([label,url])=><Link key={url} label={label} url={url}/>)}</div>
   {p.chief&&<small>就任月は <Link url="https://chiefindex.com" label="Chief Index"/> の公開名簿を加工。<Link url="https://creativecommons.org/licenses/by/4.0/" label="CC BY 4.0"/></small>}
  </section>
  <div className="lead-feed">
   <div>
    {(p.statements||!(p.policy||p.speech||p.extracts))&&<Records kind="statements" items={p.statements}/>}
    {p.policy&&<Records kind="policy" items={p.policy} translations={p.translations?.policy}/>}
    {p.speech&&<Records kind="speech" items={p.speech} translations={p.translations?.speech}/>}
    {p.extracts&&<Records kind="extracts" items={p.extracts} translations={p.translations?.extracts}/>}
   </div>
   <div>
    {!!assessments?.length&&<Records kind="external" items={assessments} assessments={p.assessmentSources}/>}
    {!!otherReviews?.length&&<Records kind="external" items={otherReviews}/>}
    {p.chiefScore!=null&&p.chief&&<Records kind="score" items={[['2026-12-15','Chief Index · 外部機関の定量評価（CC BY 4.0）',
      `総合スコアは${p.chiefScore.toFixed(1)}点（100点満点）。業種を考慮した株式リターンや資本効率などを使った独自の指標です。市場環境などの影響も含み、経営者個人の貢献度を直接示すものではありません。`,
      'https://chiefindex.com/ceo/'+encodeURIComponent(p.chief)]]}/>}
    {p.vote&&<Vote vote={p.vote}/>}
    {p.internal&&<Records kind="internal" items={p.internal}/>}
    {!p.external&&p.chiefScore==null&&!p.internal&&!p.board&&!p.vote&&<Records kind="reviews" items={p.reviews}/>}
    {p.board&&<Records kind="board" items={p.board} translations={p.translations?.board}/>}
   </div>
  </div>
 </div>
}
type Props={r:Row,selected:string,select:(name:string)=>void,asOf:string,choices:Row[],move:(row:Row)=>void,issuer:string|null}
export default function Leadership({r,selected,select,asOf,choices,move,issuer}:Props){
 const roster=r.leaders||[]
 const choice=Math.max(0,roster.findIndex(p=>p.name===selected))
 const person=roster[choice]
 const featured=useMemo(()=>choices.filter(c=>c.leaders?.some(p=>p.statements||p.reviews||p.external||p.chiefScore!=null||p.extracts||p.policy||p.speech||p.board))
    .sort((a,b)=>a.ticker.localeCompare(b.ticker)),[choices])
 const company=(r.market?.name||r.seed?.name_en||r.name).split(' - ')[0]
 const lookup=(term:string)=>'https://www.google.com/search?q='+encodeURIComponent(company+' '+term)
 const name=person?.name||'CEO'
 return <section className="leadership" aria-label="創業者・CEOの記録">
  <div className="lead-bar">
   <h3><UsersRound size={16} aria-hidden/>創業者・CEO</h3><small>収録版 {asOf}</small>
   {featured.length>0&&<select aria-label="発言や評価のある銘柄へ移動" value="" onChange={e=>{const target=featured.find(c=>c.id===e.target.value);if(target)move(target)}}>
    <option value="" disabled>発言・評価のある銘柄</option>
    {['個別調査・外部評価','開示からの候補'].map((label,i)=><optgroup key={label} label={label}>
      {featured.filter(c=>!!c.leaders?.some(p=>p.reviewed||p.external||p.chiefScore!=null)===(i===0)).map(c=><option key={c.id} value={c.id}>{c.ticker}　{c.leaders?.[0].name}</option>)}
    </optgroup>)}
   </select>}
  </div>
  {person?<><div className="lead-choice" role="group" aria-label="人物の選択">
   {roster.map((p,i)=><button key={i} aria-pressed={i===choice} onClick={()=>select(p.name)}>
    <small>{role(p)}{p.assessmentSources?' · 人物評':''}</small><b>{p.name}</b></button>)}
  </div>
  <Profile p={person} asOf={asOf}/></>:<div className="lead-none"><UsersRound size={25}/><h3>{r.ticker} の人物情報は未収録です</h3>
   <p>{issuer?'下のSEC提出一覧で委任状説明書（DEF 14A）や人事異動の開示（8-K）を確認できます。':'米国上場企業の人物資料と一意に照合できませんでした。'}</p></div>}
  <div className="lead-foot">
   {person&&(person.history||person.board||person.speech||person.bio||person.policy)&&<p>機械照合には同姓の別人や前後の文章が混じる場合があります。自社の評価は会社側の見解です。日付は提出日または報告日です。「SEC検索」は報告日前後の提出資料を開きます。役職分類の出典は <Link label="titer · EDGAR" url="https://huggingface.co/datasets/caiotheodoro/titer-edgar-officers"/> です。</p>}
   <div><b>外部で調べる</b>
    {issuer&&<Link url={issuer} label="SEC提出一覧"/>}
    <Link url={lookup('founders history')} label="創業の経緯"/>
    <Link url={lookup(name+' biography leadership')} label="経歴・役職"/>
    <Link url={lookup(name+' shareholder letter interview')} label="書簡・発言"/>
    <Link url={lookup(name+' leadership criticism news')} label="外部の評価"/>
   </div>
   <p>{person?.filed&&'役職は提出当時の記録です。最新の役職は企業発表でご確認ください。'}創業者・役員は一部のみ収録。{person&&!roster.some(p=>p.founder)&&'創業者の記録は未収録です。'}{person&&!roster.some(p=>p.role.endsWith('CEO')&&p.role!=='元CEO')&&'現任CEOの記録は未収録です。'}年齢は注記がない限り収録版の基準日または没日時点。性別は公開資料の記載に基づきます。{person?.reviews?.length?'評価は掲載した発信者の見解です。':''}</p>
  </div>
 </section>
}
