import { readFileSync } from 'node:fs';
import type { World } from '../world.ts';
import type { Player } from '../player.ts';
import { assertNewHeroRecruitState } from './newHeroRecruitStateValidation.ts';
import { pctOf,rollWeighted } from '../modules/activity/util.ts';
export const NEW_HERO_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/new-hero-recruit.json',import.meta.url),'utf8')) as {
 weeklyAnchor:string;minimumLevel:number;freeCooldownSeconds:number;dailyDrawLimit:number;dailyGoldDrawLimit:number;
 stages:{stage:number;items:{base_id:number;quantity:number}[]}[];
};
export interface NewHeroRecruitTerm {id:number;activityId:number;entrance:number;start:number;end:number;local:boolean;config:any}
export interface NewHeroRecruitSave {start:number;unique:number;total:number;sinceUp:number;freeAt:number;claimed:number[];
 dailyDay?:string;dailyUsed?:number;goldDay?:string;goldUsed?:number}
export function newHeroRecruitSave(p:Player):NewHeroRecruitSave {
 assertNewHeroRecruitState(p);
 return p.get<NewHeroRecruitSave>('newHeroRecruit',()=>({start:0,unique:0,total:0,sinceUp:0,freeAt:0,claimed:[]}));
}
export function newHeroRecruitTerm(world:World):NewHeroRecruitTerm|undefined {
 const configs=world.deps.data.records<any>('activity_new_hero_call_data','1');
 const terms=world.deps.data.records<any>('activity_data','2').filter(r=>r.type===28).map(r=>{
  const config=configs.find(c=>c.unique_id===r.id);
  // Current page needs a configured model. Old whole-hero and demon variants have different rules.
  if(!config||!Number(config.hero_id)||Number(world.deps.data.record<any>('hero_data','heroBase',config.hero_id)?.realm)>4)return;
  return{id:r.id,activityId:r.activity_id,entrance:Number(r.entrance)||1,start:Number(r.start_time),end:Number(r.end_time),local:false,config};
 }).filter((r):r is NewHeroRecruitTerm=>!!r).sort((a,b)=>a.start-b.start);
 const original=terms.find(t=>world.now()>=t.start&&world.now()<=t.end);if(original)return original;
 const templates=terms.filter(t=>t.activityId===2801&&world.deps.data.record<any>('activity_data','2',t.id)?.entrance===1);
 if(!templates.length||Number(world.deps.config.openTime??0)>0)return;
 const anchor=Date.parse(NEW_HERO_LOCAL.weeklyAnchor)/1000,week=Math.floor((world.now()-anchor)/(7*86400)),start=anchor+week*7*86400;
 return{...templates[((week%templates.length)+templates.length)%templates.length],start,end:start+7*86400-1,local:true};
}
export function newHeroRecruitOpen(world:World,p:Player,t=newHeroRecruitTerm(world)):boolean {
 try { return !!t&&p.lev>=NEW_HERO_LOCAL.minimumLevel&&world.now()>=t.start&&world.now()<=t.end&&newHeroRecruitSave(p).start<=t.start; } catch { return false; }
}
export function newHeroRecruitState(p:Player,t:NewHeroRecruitTerm):NewHeroRecruitSave {
 const s=newHeroRecruitSave(p);return s.start===t.start&&s.unique===t.id?s:
 {start:t.start,unique:t.id,total:0,sinceUp:0,freeAt:0,claimed:[],dailyDay:s.dailyDay??'',dailyUsed:s.dailyUsed??0,goldDay:s.goldDay??'',goldUsed:s.goldUsed??0};
}
export function newHeroRecruitDaily(world:World,p:Player) {
 const s=newHeroRecruitSave(p),today=new Date((world.now()+28800)*1000).toISOString().slice(0,10);
 return{day:s.dailyDay&&s.dailyDay>today?s.dailyDay:today,used:s.dailyDay&&s.dailyDay>=today?s.dailyUsed??0:0};
}
export function newHeroRecruitGold(world:World,p:Player) {
 const s=newHeroRecruitSave(p),today=new Date((world.now()+28800)*1000).toISOString().slice(0,10);
 return{day:s.goldDay&&s.goldDay>today?s.goldDay:today,used:s.goldDay&&s.goldDay>=today?s.goldUsed??0:0};
}
export function newHeroRecruitStat(world:World,p:Player) {try{return{type:8,today_num:newHeroRecruitDaily(world,p).used,max:NEW_HERO_LOCAL.dailyDrawLimit};}catch{return{type:8,today_num:0,max:0};}}
export function newHeroRecruitStages(s:NewHeroRecruitSave) {
 return NEW_HERO_LOCAL.stages.map(r=>({...r,status:s.claimed.includes(r.stage)?2:s.total>=r.stage?1:0}));
}
export function newHeroRecruitTail(world:World,p:Player,t:NewHeroRecruitTerm) {
 const s=newHeroRecruitState(p,t);return{left_free_times:newHeroRecruitOpen(world,p,t)&&world.now()>=s.freeAt?1:0,next_free_time:s.freeAt,
  left_up_times:Math.max(1,100-s.sinceUp),cur_stage:s.total,stage_list:newHeroRecruitStages(s)};
}
export function newHeroRecruitPool(world:World,t:NewHeroRecruitTerm) {
 const rows=world.deps.data.records<any>('activity_new_hero_call_data','5').filter(r=>r.unique_id===t.id),
  groups=world.deps.data.records<any>('activity_new_hero_call_data','2').filter(r=>r.group===t.config.normal_group);
 if(!rows.length||!groups.length||!rows.some(r=>r.type===1)||groups.some(g=>!Number.isFinite(Number(g.weight))||Number(g.weight)<0||!rows.some(r=>r.type===g.type))
  ||rows.some(r=>pctOf(r.prob)<=0||!Number.isSafeInteger(Number(r.item_num))||Number(r.item_num)<=0||!world.deps.data.record('item_data','get_data',r.item_id)))
  throw Error('新将招募奖池配置无效');
 return{rows,groups};
}
export function newHeroRecruitRoll(world:World,t:NewHeroRecruitTerm,s:NewHeroRecruitSave) {
 const {rows,groups}=newHeroRecruitPool(world,t),group=s.sinceUp>=99?groups.find(g=>g.type===1):rollWeighted(groups,g=>Number(g.weight)),
  row=group&&rollWeighted(rows.filter(r=>r.type===group.type),r=>pctOf(r.prob));
 if(!row)throw Error('新将招募分组奖池缺失');
 s.sinceUp=row.type===1?0:s.sinceUp+1;return{base_id:Number(row.item_id),num:Number(row.item_num),up:row.type===1};
}
