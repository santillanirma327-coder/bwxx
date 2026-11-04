import { readFileSync } from 'node:fs';
import type { World } from '../world.ts';
import type { Player } from '../player.ts';
import { pctOf,rollWeighted } from '../modules/activity/util.ts';
import { assertLimitedRecruitState } from './limitedRecruitStateValidation.ts';

export const LIMITED_RECRUIT_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/limited-recruit.json',import.meta.url),'utf8')) as {
 weeklyAnchor:string;freeCooldownSeconds:number;minimumLevel:number;dailyDrawLimit:number;stages:{stage:number;items:{base_id:number;quantity:number}[]}[];
};
export interface LimitedRecruitTerm { id:number;activityId:number;entrance:number;start:number;end:number;local:boolean;config:any }
export interface LimitedRecruitSave { start:number;unique:number;total:number;sinceUp:number;freeAt:number;claimed:number[];dailyDay?:string;dailyUsed?:number }
export function limitedRecruitSave(p:Player):LimitedRecruitSave {
 assertLimitedRecruitState(p);
 return p.get<LimitedRecruitSave>('limitedRecruit',()=>({start:0,unique:0,total:0,sinceUp:0,freeAt:0,claimed:[]}));
}
export function limitedRecruitTerm(world:World):LimitedRecruitTerm|undefined {
 const configs=world.deps.data.records<any>('activity_famous_call_data','1');
 const terms=world.deps.data.records<any>('activity_data','2').filter(r=>r.type===11).map(r=>{
  const config=configs.find(c=>c.unique_id===r.id);if(!config)return;
  return{id:r.id,activityId:r.activity_id,entrance:Number(r.entrance)||1,start:Number(r.start_time),end:Number(r.end_time),local:false,config};
 }).filter((t):t is LimitedRecruitTerm=>!!t).sort((a,b)=>a.start-b.start);
 const original=terms.find(t=>world.now()>=t.start&&world.now()<=t.end);if(original)return original;
 const candidates=terms.filter(t=>t.activityId===1103&&[1,3].includes(t.entrance));
 if(!candidates.length||Number(world.deps.config.openTime??0)>0)return;
 const anchor=Date.parse(LIMITED_RECRUIT_LOCAL.weeklyAnchor)/1000,week=Math.floor((world.now()-anchor)/(7*86400)),start=anchor+week*7*86400;
 return{...candidates[((week%candidates.length)+candidates.length)%candidates.length],start,end:start+7*86400-1,local:true};
}
export function limitedRecruitOpen(world:World,p:Player,term=limitedRecruitTerm(world)):boolean {
 try{return !!term&&p.lev>=LIMITED_RECRUIT_LOCAL.minimumLevel&&world.now()>=term.start&&world.now()<=term.end&&limitedRecruitSave(p).start<=term.start;}
 catch{return false;}
}
export function limitedRecruitState(p:Player,term:LimitedRecruitTerm):LimitedRecruitSave {
 const save=limitedRecruitSave(p);return save.start===term.start&&save.unique===term.id?save:
  {start:term.start,unique:term.id,total:0,sinceUp:0,freeAt:0,claimed:[],dailyDay:save.dailyDay,dailyUsed:save.dailyUsed};
}
export function limitedRecruitDaily(world:World,p:Player) {
 const save=limitedRecruitSave(p),today=new Date((world.now()+28800)*1000).toISOString().slice(0,10);
 return{day:save.dailyDay&&save.dailyDay>today?save.dailyDay:today,used:save.dailyDay&&save.dailyDay>=today?save.dailyUsed??0:0};
}
export function limitedRecruitStat(world:World,p:Player) {
 try{return{type:7,today_num:limitedRecruitDaily(world,p).used,max:LIMITED_RECRUIT_LOCAL.dailyDrawLimit};}
 catch{return{type:7,today_num:0,max:0};}
}
export function limitedRecruitStages(save:LimitedRecruitSave) {
 if(!LIMITED_RECRUIT_LOCAL.stages.length)throw Error('限时招募累计配置缺失');
 return LIMITED_RECRUIT_LOCAL.stages.map(r=>({...r,status:save.claimed.includes(r.stage)?2:save.total>=r.stage?1:0}));
}
export function limitedRecruitTail(world:World,p:Player,term:LimitedRecruitTerm) {
 const save=limitedRecruitState(p,term);
 return{left_free_times:limitedRecruitOpen(world,p,term)&&world.now()>=save.freeAt?1:0,next_free_time:save.freeAt,
  left_up_times:Math.max(1,60-save.sinceUp),cur_stage:save.total,stage_list:limitedRecruitStages(save)};
}
export function limitedRecruitPool(world:World,term:LimitedRecruitTerm) {
 const rows=world.deps.data.records<any>('activity_famous_call_data','5').filter(r=>r.unique_id===term.id);
 const groups=world.deps.data.records<any>('activity_famous_call_data','2').filter(r=>r.group===term.config.normal_group);
 if(!rows.length||!groups.length||!rows.some(r=>r.type===1)||groups.some(g=>!Number.isFinite(Number(g.weight))||Number(g.weight)<0)
  ||rows.some(r=>pctOf(r.prob)<=0||!world.deps.data.record('hero_data','heroBase',r.hero_id)))throw Error('限时招募奖池配置无效');
 return{rows,groups};
}
export function limitedRecruitRoll(world:World,term:LimitedRecruitTerm,save:LimitedRecruitSave,minFour=false) {
 const {rows,groups}=limitedRecruitPool(world,term);
 const group=save.sinceUp>=59?groups.find(g=>g.type===1):rollWeighted(groups.filter(g=>!minFour||g.type<=3),g=>Number(g.weight));
 const row=group&&rollWeighted(rows.filter(r=>r.type===group.type),r=>pctOf(r.prob));
 if(!row)throw Error('限时招募分组奖池缺失');
 const star=Number(world.deps.data.record<any>('hero_data','heroBase',row.hero_id)!.star);
 if(!Number.isSafeInteger(star)||star<3||star>5)throw Error('限时招募武将星级配置无效');
 save.sinceUp=row.type===1?0:save.sinceUp+1;
 return{base_id:Number(row.hero_id),star,up:row.type===1};
}
