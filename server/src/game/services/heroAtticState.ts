import {createHmac,randomBytes} from 'node:crypto';import {readFileSync} from 'node:fs';
import type {GameData} from '../../data/configLoader.ts';import type {Player} from '../player.ts';
export const ATTIC_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/hero-attic.json',import.meta.url),'utf8').replace(/^\uFEFF/,'')) as {openLevel:number;maxBatch:number;doubleGrowthPercent:number;tripleGrowthPercent:number;starProgressPolicy:string};
if(!Number.isSafeInteger(ATTIC_LOCAL.openLevel)||ATTIC_LOCAL.openLevel<1||!Number.isSafeInteger(ATTIC_LOCAL.maxBatch)||ATTIC_LOCAL.maxBatch<1||ATTIC_LOCAL.maxBatch>100||!Number.isSafeInteger(ATTIC_LOCAL.doubleGrowthPercent)||ATTIC_LOCAL.doubleGrowthPercent<0||ATTIC_LOCAL.doubleGrowthPercent>100||ATTIC_LOCAL.tripleGrowthPercent!==0||ATTIC_LOCAL.starProgressPolicy!=='preserve-counts-under-raised-original-cap')throw Error('Invalid local attic policy');
export interface AtticEntry {star:number;progress:Record<string,number>}
export interface AtticSave {version:1;seed:string;draws:number;buildings:Record<string,AtticEntry>}
export class AtticError extends Error{}
export function atticInteger(v:unknown,min=0,max=0x7fffffff):number{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new AtticError('武阁参数或存档无效');return v;}
export function atticIds(data:GameData):number[]{return [...new Set(data.records<any>('hero_attic_data','attic_type').map(r=>r.attic_id))].sort((a,b)=>a-b);}
export function atticValue(data:GameData,id:number,star:number,type:number){return data.record<any>('hero_attic_data','attic_value',id*1000+Math.min(5,star+1)*100+type);}
export function atticEntryValid(data:GameData,id:number,e:AtticEntry):boolean{
 if(!e||!Number.isSafeInteger(e.star)||e.star<0||e.star>5||!e.progress||typeof e.progress!=='object'||Array.isArray(e.progress)||Object.keys(e.progress).some(k=>!['1','2','3','4'].includes(k)))return false;
 return [1,2,3,4].every(type=>{const value=e.progress[type]??0,row=atticValue(data,id,e.star,type),prior=e.star?atticValue(data,id,e.star-1,type):undefined;return row&&Number.isSafeInteger(value)&&value>=Number(prior?.max??0)&&value<=row.max;});
}
export function assertAtticSave(data:GameData,raw:unknown):void{
 if(raw===undefined)return;const s=raw as AtticSave;
 if(!s||s.version!==1||typeof s.seed!=='string'||!/^([0-9a-f]{64})$/.test(s.seed)||!Number.isSafeInteger(s.draws)||s.draws<0||!s.buildings||typeof s.buildings!=='object'||Array.isArray(s.buildings)||Object.entries(s.buildings).some(([id,e])=>!atticIds(data).includes(Number(id))||String(Number(id))!==id||!atticEntryValid(data,Number(id),e)))throw new AtticError('武阁存档无效');
}
export function atticState(data:GameData,p:Pick<Player,'read'> & Partial<Pick<Player,'readValidated'>>):AtticSave|undefined{
 if(p.readValidated)return p.readValidated<AtticSave>('heroAttic',raw=>assertAtticSave(data,raw));
 const s=p.read?.<AtticSave>('heroAttic');assertAtticSave(data,s);return s;
}
export function atticEntries(data:GameData,p:Pick<Player,'read'> & {lev?:number}):{id:number;star:number;progress_list:{type:number;val:number;max:number}[]}[]{
 if((p.lev??0)<ATTIC_LOCAL.openLevel)return[];let s:AtticSave|undefined;try{s=atticState(data,p)}catch{return[];}
 return atticIds(data).map(id=>{const e=s?.buildings[id]??{star:0,progress:{}};return{id,star:e.star,progress_list:[1,2,3,4].map(type=>({type,val:e.progress[type]??0,max:Number(atticValue(data,id,e.star,type)?.max??0)}))};});
}
export function atticAttributes(data:GameData,p:Pick<Player,'read'> & {lev?:number},career:number,deployed:boolean):Record<string,number>{
 const list=atticEntries(data,p),out:Record<string,number>={},add=(raw:any)=>{for(const [k,v]of Object.entries(raw??{})){const n=Number(v);if(n&&Number.isFinite(n)&&Number(k)<100)out[k]=(out[k]??0)+n;}};
 const own=list.find(e=>e.id===career);if(own)for(const prog of own.progress_list){const cfg=atticValue(data,own.id,own.star,prog.type),key=({dmg:13,hp_max:11,phy_def:29,spell_def:30}as Record<string,number>)[cfg?.attr_lable];if(key)add({[key]:prog.val*Number(cfg.unit_value)});}
 // Star attributes target deployed heroes; profession cultivation applies to its whole roster.
 if(deployed)for(const e of list)if(e.star)add(data.record<any>('hero_attic_data','attic_star',e.id*100+e.star)?.attr);
 const common=list.length===4?Math.min(...list.map(e=>e.star)):0;if(common)add(data.record<any>('hero_attic_data','attic_common',common)?.attr);return out;
}
export function atticNewSave():AtticSave{return{version:1,seed:randomBytes(32).toString('hex'),draws:0,buildings:{}};}
export function atticDraw(save:AtticSave,rid:number,size:number):number{
 atticInteger(size,1,0x100000000);atticInteger(save.draws,0,Number.MAX_SAFE_INTEGER-1);const limit=0x100000000-0x100000000%size;
 for(let attempt=0;attempt<64;attempt++){const n=createHmac('sha256',save.seed).update('hero-attic-v1:'+rid+':'+save.draws+':'+attempt).digest().readUInt32BE(0);if(n<limit){save.draws++;return n%size;}}
 throw new AtticError('武阁培养抽取失败');
}
