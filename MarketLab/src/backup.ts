const prefix='atlas.v1.'
export type Settings=Record<string,string>
let server=false
let latest:Settings={}
let queue=Promise.resolve()
export const storedValue=(key:string)=>server?latest[prefix+key]:localStorage.getItem(prefix+key)
export function persistValue(key:string,data:unknown){
 const name=prefix+key,value=JSON.stringify(data)
 if(server){
   latest[name]=value
   void syncSettings({[name]:value}).catch(()=>window.dispatchEvent(new Event('settings-failed')))
 }
 try{localStorage.setItem(name,value)}catch(e){if(!server)throw e}
}
export function syncSettings(changes:Settings,replace=false){
 if(!server)return Promise.resolve()
 const request=queue.then(async()=>{
   const resp=await fetch('/api/settings?replace='+Number(replace),{method:'POST',headers:{'X-MarketAtlas':'settings','Content-Type':'application/json'},body:JSON.stringify(changes)})
   if(!resp.ok)throw Error('設定を更新ファイルに保存できません。')
 })
 queue=request.catch(()=>{})
 return request
}
export async function connectSettings(items?:Settings|null){
 let old:Settings={}
 try{old=settings()}catch{}
 latest=items??old
 server=true
 if(items==null&&Object.keys(old).length)await syncSettings(old)
}
export function settings():Settings{
 if(server)return {...latest}
 const result:Settings={}
 for(let i=0;i<localStorage.length;i++){
   const key=localStorage.key(i)
   if(key?.startsWith(prefix))result[key]=localStorage.getItem(key)!
 }
 return result
}
export async function backup(action:'auto'|'manual'|'restore',name=''){
 await queue
 const resp=await fetch('/api/backups?'+new URLSearchParams({action,name}),{
   method:'POST',headers:{'Content-Type':'application/json','X-MarketAtlas':'backups'},
   body:JSON.stringify(settings())
 })
 if(!resp.ok)throw Error((await resp.json().catch(()=>null))?.detail||'バックアップを作成できません')
 return resp.json() as Promise<{name?:string,settings?:Settings}>
}
export function applySettings(items:Settings){
 const old=settings()
 for(const [key,v] of Object.entries(items)){
   if(!key.startsWith(prefix)||typeof v!=='string')throw Error('設定の形式が違います')
   const data=JSON.parse(v)
   const k=key.slice(prefix.length)
   if((k==='pins'||k.startsWith('comparisonAxes.')||k.startsWith('tableColumns.'))&&data!==null&&
       (!Array.isArray(data)||!data.every(x=>typeof x==='string')))throw Error('列または銘柄の形式が違います')
   if(k==='growth.annual-sales.v1'&&(!data||Array.isArray(data)||typeof data!=='object'))throw Error('予想の形式が違います')
 }
 const write=(values:Settings)=>{
   for(const key of Object.keys(settings()))localStorage.removeItem(key)
   for(const [key,v] of Object.entries(values))localStorage.setItem(key,v)
 }
 if(server){latest={...items};return}
 try{write(items)}catch{write(old);throw Error('設定を保存できません。ブラウザーの空き容量を確認してください。')}
}
export function exportSettings(){
 const blob=new Blob([JSON.stringify({format:'MarketAtlas.settings/1',settings:settings()})],{type:'application/json'})
 const a=document.createElement('a')
 a.href=URL.createObjectURL(blob)
 a.download='MarketAtlas-settings-'+new Date().toISOString().slice(0,10)+'.json'
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
