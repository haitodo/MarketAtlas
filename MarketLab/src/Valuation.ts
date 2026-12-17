import type {Financial} from './Network'
import {num} from './model.ts'

export type Capitalization=[period:number,usdMillions:number,tradingDate:number,basis:'end'|'q'|'y']
export type Valuation={
  per:number|null,psr:number|null,net:number|null,sales:number|null,quote?:Capitalization
}
export const multiple=(n:number|null|undefined)=>n==null?'—':num(n,n<.01?5:2)+'倍'

function epoch(date:number){
  return Date.UTC(Math.floor(date/10000),Math.floor(date/100)%100-1,date%100)/86400000
}
function ttm(rows:Financial[],index:number,field:1|5,half:boolean){
  const start=index-(half?1:3)
  if(start<0)return null
  let sum=0
  for(let i=start;i<=index;i++){
    const amount=rows[i][field]
    if(amount==null)return null
    if(i>start){
      const gap=epoch(rows[i][0])-epoch(rows[i-1][0])
      if(half?gap<164||gap>200:gap<74||gap>105)return null
    }
    sum+=amount
  }
  return sum
}

// Compute on the complete series before cropping the visible range. A missing
// quarter breaks the sum for that field. A loss does not invalidate PSR.
export function valuationHistory(rows:Financial[],quarter:boolean,currency:string,caps?:Capitalization[],half=false){
  const prices=new Map(caps?.map(q=>[q[0],q]))
  const result=new Map<number,Valuation>()
  for(const [i,row] of rows.entries()){
    const quote=currency==='USD'?prices.get(row[0]):undefined
    const sales=quarter?ttm(rows,i,1,half):row[1],net=quarter?ttm(rows,i,5,half):row[5]
    const divide=(n:number|null)=>quote&&quote[1]>0&&n!=null&&n>0?quote[1]/n:null
    result.set(row[0],{quote,net,sales,per:divide(net),psr:divide(sales)})
  }
  return result
}
