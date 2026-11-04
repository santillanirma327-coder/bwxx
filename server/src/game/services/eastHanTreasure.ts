import { readFileSync } from 'node:fs';
import type { World } from '../world.ts';
import type { Player } from '../player.ts';
import { assertEastHanState } from './eastHanStateValidation.ts';
import { pctOf,rollWeighted } from '../modules/activity/util.ts';
import { parseDescriptors } from './rewards.ts';

export const EAST_HAN_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/east-han-treasure.json',import.meta.url),'utf8')) as {
 weeklyAnchor:string;minimumLevel:number;freeCooldownSeconds:number;dailyDrawLimit:number;
};
export interface EastHanTerm {id:number;activityId:number;entrance:number;start:number;end:number;local:boolean;config:any}
export interface EastHanSave {
 start:number;unique:number;total:number;sinceRed:number;sinceOrange:number;freeAt:number;claimed:number[];
 purchases:Record<string,number>;dailyDay?:string;dailyUsed?:number;
}
export function eastHanSave(p:Player):EastHanSave {
 assertEastHanState(p);
 return p.get<EastHanSave>('eastHanTreasure',()=>({start:0,unique:0,total:0,sinceRed:0,sinceOrange:0,freeAt:0,claimed:[],purchases:{}}));
}
export function eastHanTerm(world:World):EastHanTerm|undefined {
 const configs=world.deps.data.records<any>('activity_east_han_data','1');
 const terms=world.deps.data.records<any>('activity_data','2').filter(r=>r.type===20).map(r=>{
  const config=configs.find(c=>c.unique_id===r.id);if(!config)return;
  return{id:r.id,activityId:r.activity_id,entrance:Number(r.entrance)||1,start:Number(r.start_time),end:Number(r.end_time),local:false,config};
 }).filter((r):r is EastHanTerm=>!!r).sort((a,b)=>a.start-b.start);
 const original=terms.find(t=>world.now()>=t.start&&world.now()<=t.end);if(original)return original;
 // Current SwingGiftMainUi/entrance1 constructs 2001; entrance3 constructs 2003.
 const templates=terms.filter(t=>t.activityId===2001&&world.deps.data.record<any>('activity_data','2',t.id)?.entrance===1);
 if(!templates.length||Number(world.deps.config.openTime??0)>0)return;
 const anchor=Date.parse(EAST_HAN_LOCAL.weeklyAnchor)/1000,week=Math.floor((world.now()-anchor)/(7*86400)),start=anchor+week*7*86400;
 return{...templates[((week%templates.length)+templates.length)%templates.length],start,end:start+7*86400-1,local:true};
}
export function eastHanOpen(world:World,p:Player,t=eastHanTerm(world)):boolean {
 try{return !!t&&p.lev>=EAST_HAN_LOCAL.minimumLevel&&world.now()>=t.start&&world.now()<=t.end&&eastHanSave(p).start<=t.start;}catch{return false;}
}
export function eastHanState(p:Player,t:EastHanTerm):EastHanSave {
 const s=eastHanSave(p);return s.start===t.start&&s.unique===t.id?s:
  {start:t.start,unique:t.id,total:0,sinceRed:0,sinceOrange:0,freeAt:0,claimed:[],purchases:{},dailyDay:s.dailyDay??'',dailyUsed:s.dailyUsed??0};
}
export function eastHanDaily(world:World,p:Player) {
 const s=eastHanSave(p),today=new Date((world.now()+28800)*1000).toISOString().slice(0,10);
 return{day:s.dailyDay&&s.dailyDay>today?s.dailyDay:today,used:s.dailyDay&&s.dailyDay>=today?s.dailyUsed??0:0};
}
export function eastHanStat(world:World,p:Player) {try{return{type:9,today_num:eastHanDaily(world,p).used,max:EAST_HAN_LOCAL.dailyDrawLimit};}catch{return{type:9,today_num:0,max:0};}}
export function eastHanStages(world:World,s:EastHanSave) {
 return world.deps.data.records<any>('activity_east_han_data','4').map(r=>({
  stage:Number(r.times),status:s.claimed.includes(Number(r.times))?2:s.total>=Number(r.times)?1:0,
  items:parseDescriptors(r.award).map(d=>({base_id:Number(d.base_id),quantity:Number(d.num)})),
 }));
}
export function eastHanTail(world:World,p:Player,t:EastHanTerm) {
 const s=eastHanState(p,t);
 return{left_free_times:eastHanOpen(world,p,t)&&world.now()>=s.freeAt?1:0,next_free_time:s.freeAt,
  left_red_times:Math.max(1,100-s.sinceRed),left_orange_times:Math.max(1,30-s.sinceOrange),
  cur_stage:s.total,stage_list:eastHanStages(world,s)};
}
export function eastHanPool(world:World,t:EastHanTerm) {
 const rows=world.deps.data.records<any>('activity_east_han_data','5').filter(r=>r.unique_id===t.id);
 const groups=world.deps.data.records<any>('activity_east_han_data','2').filter(r=>r.group===t.config.normal_group);
 const separateUp=groups.some(g=>g.type===0);
 if(!rows.length||!groups.length||groups.some(g=>!Number.isFinite(Number(g.weight))||Number(g.weight)<0||!rows.some(r=>eastHanGroupMatches(r,g,separateUp)))
  ||rows.some(r=>pctOf(r.prob)<=0||!world.deps.data.record('item_data','get_data',r.item_id)))throw Error('东汉秘宝奖池配置无效');
 return{rows,groups,separateUp};
}
function eastHanGroupMatches(row:any,group:any,separateUp:boolean):boolean {
 // The probability table merges red and UP-red under type1, separated by is_up.
 return group.type<=1?row.type===1&&(!separateUp||Number(row.is_up)===(group.type===0?1:0)):row.type===group.type;
}
export function eastHanRoll(world:World,t:EastHanTerm,s:EastHanSave,minPurple=false) {
 const {rows,groups,separateUp}=eastHanPool(world,t);
 const candidates=groups.filter(g=>s.sinceRed>=99?g.type<=1:s.sinceOrange>=29?g.type===2:!minPurple||g.type<=3);
 const group=rollWeighted(candidates,g=>Number(g.weight)),row=group&&rollWeighted(rows.filter(r=>eastHanGroupMatches(r,group,separateUp)),r=>pctOf(r.prob));
 if(!row)throw Error('东汉秘宝保底奖池缺失');
 s.sinceRed=row.type<=1?0:s.sinceRed+1;s.sinceOrange=row.type<=2?0:s.sinceOrange+1;
 return{base_id:Number(row.item_id),num:1,type:Number(row.type),up:Number(row.is_up)===1};
}
export function eastHanShop(world:World,t:EastHanTerm) {
 return world.deps.data.records<any>('activity_east_han_data','6').filter(r=>r.unique_id===t.id);
}
