import type {Axis, Row} from './model'

type Citation={day:string,text:string,url:string,org?:string}
export type Rating={value:number,parts:Record<string,number>}
export const factorNames:Record<string,string>={
 rd:'同業比の研究開発費率',research:'研究開発人員比',jobs:'技術者求人',techReview:'技術職の口コミ',github:'GitHub活動',
 outlook:'会社の将来に前向き',recommend:'友人に職場を推奨',culture:'企業文化・価値観'
}
export type CultureRecord={
 cik:string|null
 tech:string[]
 dream:string[]
 techScore:Rating|null
 jointScore:number|null
 practiceScore:number|null
 repeatScore:number|null
 missionScore:number|null
 allocation?:{score:number,priorEnd:string,currentEnd:string,prior:number,current:number,floor:number,group:'industry'|'sector'|'all',label:string,n:number}
 dreamScore:Rating|null
 benchmark?:{group:'industry'|'sector'|'all',label:string,median:number,n:number}
 github?:{org:string,score:number|null,participants:number,repeat:number,pushes:number,opened_pr:number,observers:number,stars:number,forks:number}
 techReview?:{name:string,n:number,first:string,last:string,culture:number,career:number,average:number,score:number}
 staffSample?:{name:string,n:number,first:string,last:string,culture:number,recommend:number,outlook:number}
 pride?:string
 note?:Citation
 external?:Citation
 caution?:Citation
 experiment?:string
 teamDetail?:string
 vision?:string
 visionLink?:string
 role?:{label:string,bound:string,share:number}
 investment?:{amount:number|null,day:string,ratio?:number,url:string}
 research?:{count?:number,total?:number,share:number}
 award?:{name:string,rank:number,year:string,url:string}
 engagement?:{participation:number,score:number}
 survey?:{name:string,motivated?:number,invested?:number,stay?:number,url:string,checked:string}
 jobs?:{board:string,employer:string,day:string,count:number,eng:number,share:number,mixed:number}
 glass?:{name:string,url:string,match:string,n:number,rating:number,ceo?:string,approval?:number,
    culture?:number,management?:number,balance?:number,recommend?:number,mission?:string,outlook?:number}
 sample?:{name:string,first:string,last:string,yes:number,n:number,share:number}
 sec?:{day:string,form:string,source:string,url:string,hits:Record<string,string>}
}
export type CultureData={asOf:string,profileDate:string,profileSource:string,rows:Record<string,CultureRecord>,
 scoring:{tech:Record<string,number>,dream:Record<string,number>,baseline:number,repeatBaseline:number|null,version:number}}
export const category='企業風土・技術文化'
export const signals:Record<string,string>={
 rd:'研究開発費',team:'技術チーム',output:'特許・発表・認証',lab:'実験・提案の場',jobs:'技術者募集',
 purpose:'使命の明示',alignment:'社員と使命の接点',future:'長期目標',survey:'社員調査',dialogue:'対話の場'
}
export const fields=[
 ['ct_tech','技術オタク度','点','研究開発費率、人員、求人、技術職口コミ、GitHub活動を取得項目で加重平均。1項目だけの場合は参考値。'],
 ['ct_dream','ロマン','点','社員による会社の見通し、職場推奨、企業文化の評価を40:30:30で合成した代理指標。'],
 ['ct_ceo','CEO支持率','%','Glassdoor企業別集計のCEO支持率。掲載時の経営者に対する評価。'],
 ['ct_culture','企業文化','/5','企業文化と価値観の社員評価。'],
 ['ct_practice','技術職と開発継続','点','技術職の口コミとGitHubの複数月参加率を少数補正し、各50%。両方が揃う場合のみ。スターとフォークは含めない。'],
 ['ct_allocation','2期の研究配分','点','研究開発費÷（売上高−営業利益）の2期の低い方を比較。業種内の百分位で同値は中間順位。20社未満はセクター、次に全体。'],
 ['ct_mission','理念と目標','点','理念が動機になる割合と、明確な会社目標に自分も関わっている割合を各50%。社員の回答。設問別人数・時期は不明。'],
 ['ct_motivated','理念が動機','%','会社の使命・ビジョン・価値観に動機づけられると答えた割合。'],
 ['ct_invested','目標への関与','%','会社の目標が明確で、自分もそこに力を注いでいると答えた割合。'],
 ['ct_stay','使命で在籍','%','在籍の一番の理由に会社の使命を選んだ割合。理念と目標の点数には含めない。'],
 ['ct_floor','研究配分の下限','%','売上高から営業利益を引いた額に占める研究開発費の割合。比較可能な通期2期の低い方。'],
 ['ct_repeat','補正後の継続率','%','GitHubの複数月参加率を対象組織の中央値10人分で補正。参加5アカウント以上。'],
 ['ct_joint','技術職＋GitHub','点','技術職口コミとGitHub活動の換算点を50%ずつ。両方を採点できる銘柄だけで比較。'],
 ['ct_github','GitHub活動','点','参加の継続性と開発参加者以外の反応を60対40で合成。開発参加5アカウント以上。'],
 ['ct_continuity','GitHub継続率','%','公開のPushまたは新規PRに2か月以上参加したアカウントの割合。補正前。'],
 ['ct_actors','GitHub参加数','件','公開のPushまたは新規PRを観測したアカウント数。社外の参加者を含む。'],
 ['ct_users','GitHub反応数','件','集計期間に開発参加がなく、スターまたはフォークがあったアカウント数。'],
 ['ct_voice','技術職の評判','/5','技術職の企業文化と成長機会の口コミ平均。5件以上、補正前。'],
 ['ct_reviews','技術職口コミ数','件','対象2設問に回答した技術職の口コミ件数。5件以上。'],
 ['ct_outlook','将来に前向き','%','業績の見通しに前向きな回答の割合。別標本を含む。'],
 ['ct_n','技術の採用項目数','項目','スコアに使った定量項目数。1項目のときは参考値。'],
 ['ct_management','経営陣','/5','経営陣全体の社員評価。'],
 ['ct_balance','仕事と生活','/5','仕事と生活のバランスに関する社員評価。'],
 ['ct_recommend','友人への推奨率','%','友人に職場を勧める割合。'],
 ['ct_count','総口コミ数','件','企業ページ全体の投稿数。各設問の回答者数は不明。'],
 ['ct_research','研究開発人員比','%','会社が開示した研究開発職の割合、または同じ資料の従業員数で割った概算。各社で職種や雇用形態の範囲が異なる。'],
 ['ct_jobs','Engineer求人割合','%','同じ募集IDを統合。職名に単語EngineerまたはEngineersがあるIDの割合。'],
 ['ct_sample','CEO賛成・別標本','%','2026年の個別口コミで賛否を明示した20件以上の標本中の賛成割合。企業別集計とは母集団が異なる。'],
 ['ct_tech_old','技術の旧根拠数','種','旧版の技術に関する手がかりの種類数。新しい点数への加点なし。'],
 ['ct_dream_old','ロマンの旧根拠数','種','旧版の使命や目標に関する手がかりの種類数。新しい点数への加点なし。']
] as const
export type CultureKey=typeof fields[number][0]
export const techModes=['ct_tech','ct_practice','ct_allocation'] as const
export const dreamModes=['ct_dream','ct_mission'] as const
export type TechMode=typeof techModes[number]
export type DreamMode=typeof dreamModes[number]
export const fieldLabel=(key:CultureKey)=>fields.find(f=>f[0]===key)![1]
export const cultureValues=(c:CultureRecord)=>{
 const g=c.glass,h=c.github
 return {ct_tech:c.techScore?.value??null,ct_dream:c.dreamScore?.value??null,ct_ceo:g?.approval??null,
  ct_joint:c.jointScore??null,
  ct_practice:c.practiceScore??null,ct_repeat:c.repeatScore??null,ct_allocation:c.allocation?.score??null,ct_floor:c.allocation?.floor??null,
  ct_mission:c.missionScore??null,ct_motivated:c.survey?.motivated??null,ct_invested:c.survey?.invested??null,ct_stay:c.survey?.stay??null,
  ct_tech_old:c.tech.length||null,ct_dream_old:c.dream.length||null,ct_n:c.techScore?Object.keys(c.techScore.parts).length:null,
  ct_github:h?.score??null,ct_continuity:h?.participants?100*h.repeat/h.participants:null,ct_actors:h?.participants??null,ct_users:h?.observers??null,
  ct_voice:c.techReview?.average??null,ct_reviews:c.techReview?.n??null,ct_outlook:g?.outlook??c.staffSample?.outlook??null,
  ct_culture:g?.culture??null,ct_management:g?.management??null,ct_balance:g?.balance??null,
  ct_recommend:g?.recommend??null,ct_count:g?.n??null,ct_research:c.research?.share??null,ct_jobs:c.jobs?.share??null,ct_sample:c.sample?.share??null}
}
export function cultureAxes(rows:Row[]):Axis[]{
 return fields.map(([key,label,unit,method])=>({key,label,unit,group:category,method,
  source:['ct_mission','ct_motivated','ct_invested','ct_stay'].includes(key)?'Comparably 社員調査（設問別人数・時期不明）':
    ['ct_allocation','ct_floor'].includes(key)?'SEC 年次資料の当期・比較期（SEC・Figurewell）':
    ['ct_joint','ct_practice'].includes(key)?'Glassdoor / Scrapifier・GitHub公開イベント / ClickHouse':key==='ct_jobs'?'Greenhouse 2026-12-16':key==='ct_research'?'各社の年次報告書':
    ['ct_github','ct_repeat','ct_continuity','ct_actors','ct_users'].includes(key)?'GitHub公開イベント / ClickHouse 2026年4〜6月':
    ['ct_tech','ct_n','ct_tech_old','ct_dream_old'].includes(key)?'企業風土・技術文化で出典・計算方法を参照':'Glassdoor / Scrapifier 2026年9月',
  format:(x:number)=>x.toLocaleString('ja-JP',{maximumFractionDigits:1})+unit,count:rows.filter(r=>r.values[key]!=null).length}))
}
export const special:Record<string,string>={
 triple:'3指標が揃う',single:'技術が単独の参考値',github:'GitHub活動を収録',githubScore:'GitHubを採点に使用',
 both:'技術職＋GitHubで比較',techReview:'技術職の口コミあり',pride:'誇り・使命の社員調査',company:'ロマンが企業別集計',staffSample:'ロマンが別標本',
 award:'社員によるCEO表彰',verified:'個別調査あり',voice:'企業別社員評価あり',noVoice:'企業別社員評価なし',
 filing:'年次資料を照合',none:'3指標すべて未確認',survey:'社員調査に言及',dialogue:'対話の場に言及',
 lab:'実験・提案の場',output:'特許・発表・認証',team:'技術チーム',purpose:'使命の明示',alignment:'社員と使命の接点',
 future:'長期目標',research:'研究開発人員比あり',jobs:'求人を収録',sample:'別標本のCEO評価'
}
export type Cell=[number|null,number|null]
export const bucket=(v:number|null)=>v==null?null:v<40?0:v<50?40:v<60?50:v<70?60:70
export const level=(n:number|null)=>n==null?'未確認':n===0?'40未満':n===70?'70以上':n+'点台'
export const cellLabel=([t,d]:Cell)=>'技術 '+level(t)+' × ロマン '+level(d)
export type CultureRule={q:string,sector:string,evidence:string,min:Partial<Record<CultureKey,string>>,cell?:Cell,multi?:boolean,tech:TechMode,dream:DreamMode}
export const emptyCulture:CultureRule={q:'',sector:'',evidence:'',min:{},tech:'ct_tech',dream:'ct_dream'}
export function cultureText(r:CultureRule){
 return [r.q.trim(),r.sector,r.tech!=='ct_tech'&&!r.min[r.tech]&&fieldLabel(r.tech),r.dream!=='ct_dream'&&!r.min[r.dream]&&fieldLabel(r.dream),
   r.multi&&'技術2項目以上',special[r.evidence],r.cell&&cellLabel(r.cell),...fields.map(([k,label,unit])=>r.min[k]?label+' '+r.min[k]+unit+'以上':'')].filter(Boolean).join(' · ')
}
export function cultureMatch(r:Row,c:CultureRecord,rule:CultureRule){
 if(rule.sector&&rule.sector!==r.groups.sector)return false
 const tech=r.values[rule.tech],dream=r.values[rule.dream]
 if((rule.tech!=='ct_tech'&&tech==null)||(rule.dream!=='ct_dream'&&dream==null))return false
 if(rule.multi&&(r.values.ct_n??0)<2)return false
 if(rule.cell&&(rule.cell[0]!==bucket(tech)||rule.cell[1]!==bucket(dream)))return false
 const q=rule.q.trim().normalize('NFKC').toLowerCase()
 if(q&&!r.search.includes(q)&&![c.glass?.name,c.glass?.ceo,c.award?.name,c.survey?.name].some(v=>v?.normalize('NFKC').toLowerCase().includes(q)))return false
 for(const [k,s] of Object.entries(rule.min)){
   const v=r.values[k]
   if(s!==''&&(v==null||v<Number(s)))return false
 }
 switch(rule.evidence){
  case '':return true
  case 'triple':return tech!=null&&dream!=null&&c.glass?.approval!=null
  case 'none':return tech==null&&dream==null&&c.glass?.approval==null
  case 'single':return r.values.ct_n===1
  case 'github':return !!c.github
  case 'githubScore':return c.github?.score!=null
  case 'techReview':return !!c.techReview
  case 'both':return c.jointScore!=null
  case 'pride':return !!(c.pride||c.survey)
  case 'company':return !!c.glass&&!!c.dreamScore
  case 'staffSample':return !!c.staffSample
  case 'voice':return !!c.glass
  case 'noVoice':return !c.glass
  case 'filing':return !!c.sec
  case 'verified':return !!c.note
  case 'award':return !!c.award
  case 'jobs':return !!c.jobs
  case 'research':return !!c.research
  case 'sample':return !!c.sample
  default:return [...c.tech,...c.dream].includes(rule.evidence)||!!c.sec?.hits[rule.evidence]
 }
}
