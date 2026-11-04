import { readFileSync } from 'node:fs';
import type {World} from '../world.ts';
import type {Player} from '../player.ts';
import type {GameData} from '../../data/configLoader.ts';
import {pctOf,rollWeighted} from '../modules/activity/util.ts';
import {assertHeroChooseState} from './heroChooseStateValidation.ts';
export const HERO_CHOOSE_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/hero-choose-recruit.json',import.meta.url),'utf8')) as {
 weeklyAnchor:string;minimumLevel:number;freeCooldownSeconds:number;dailyDrawLimit:number;experiencePerDraw:number;
 stages:{stage:number;base_id?:number;quantity?:number;selectedFragments?:number}[];
};
export interface HeroChooseTerm {id:number;activityId:number;entrance:number;start:number;end:number;local:boolean;config:any}
export interface HeroChooseSave {start:number;unique:number;selected:number;total:number;sinceUp:number;freeAt:number;claimed:number[];dailyDay?:string;dailyUsed?:number}
export function heroChooseSave(p:Player,data:GameData):HeroChooseSave{assertHeroChooseState(p,data);return p.get('heroChooseRecruit',()=>({start:0,unique:0,selected:0,total:0,sinceUp:0,freeAt:0,claimed:[],dailyDay:'',dailyUsed:0}));}
export function heroChooseTerm(world:World):HeroChooseTerm|undefined{
 const configs=world.deps.data.records<any>('activity_new_hero_choose_data','1');
 const terms=world.deps.data.records<any>('activity_data','2').filter(r=>r.type===44&&r.activity_id===4401).map(r=>{
  const config=configs.find(c=>c.unique_id===r.id);if(!config)return;
  return{id:r.id,activityId:r.activity_id,entrance:Number(r.entrance)||1,start:Number(r.start_time),end:Number(r.end_time),local:false,config};
 }).filter((r):r is HeroChooseTerm=>!!r).sort((a,b)=>a.start-b.start);
 const original=terms.find(r=>world.now()>=r.start&&world.now()<=r.end);if(original)return original;
 const templates=terms.filter(r=>r.entrance===1);if(!templates.length||Number(world.deps.config.openTime??0)>0)return;
 const anchor=Date.parse(HERO_CHOOSE_LOCAL.weeklyAnchor)/1000,week=Math.floor((world.now()-anchor)/(7*86400)),start=anchor+week*7*86400;
 return{...templates[((week%templates.length)+templates.length)%templates.length],start,end:start+7*86400-1,local:true};
}
export function heroChooseChoices(world:World,t:HeroChooseTerm){
 const rows=world.deps.data.records<any>('activity_new_hero_choose_data','6').filter(r=>r.unique_id===t.id);
 if(rows.length!==4||new Set(rows.map(r=>r.uphero_id)).size!==4||rows.some(r=>!world.deps.data.record('hero_data','heroBase',r.uphero_id)))throw Error('自选新将配置无效');
 return rows;
}
export function heroChooseState(world:World,p:Player,t:HeroChooseTerm):HeroChooseSave{
 const s=heroChooseSave(p,world.deps.data);return s.start===t.start&&s.unique===t.id?s:
 {start:t.start,unique:t.id,selected:heroChooseChoices(world,t)[0].uphero_id,total:0,sinceUp:0,freeAt:0,claimed:[],dailyDay:s.dailyDay,dailyUsed:s.dailyUsed};
}
export function heroChooseOpen(world:World,p:Player,t=heroChooseTerm(world)){
 try{return !!t&&p.lev>=HERO_CHOOSE_LOCAL.minimumLevel&&world.now()>=t.start&&world.now()<=t.end&&heroChooseSave(p,world.deps.data).start<=t.start;}catch{return false;}
}
export function heroChooseDaily(world:World,p:Player){
 const s=heroChooseSave(p,world.deps.data),today=new Date((world.now()+28800)*1000).toISOString().slice(0,10);
 return{day:s.dailyDay&&s.dailyDay>today?s.dailyDay:today,used:s.dailyDay&&s.dailyDay>=today?s.dailyUsed??0:0};
}
export function heroChooseStat(world:World,p:Player){try{return{type:14,today_num:heroChooseDaily(world,p).used,max:HERO_CHOOSE_LOCAL.dailyDrawLimit};}catch{return{type:14,today_num:0,max:0};}}
export function heroChooseStages(s:HeroChooseSave){return HERO_CHOOSE_LOCAL.stages.map(r=>({stage:r.stage,status:s.claimed.includes(r.stage)?2:s.total>=r.stage?1:0,
 items:[{base_id:r.selectedFragments?s.selected:Number(r.base_id),quantity:r.selectedFragments??Number(r.quantity)}]}));}
export function heroChooseTail(world:World,p:Player,t:HeroChooseTerm){const s=heroChooseState(world,p,t);return{
 left_free_times:heroChooseOpen(world,p,t)&&world.now()>=s.freeAt?1:0,next_free_time:s.freeAt,left_up_times:Math.max(1,100-s.sinceUp)};}
export function heroChoosePool(world:World,t:HeroChooseTerm,selected:number){
 const choice=heroChooseChoices(world,t).find(r=>r.uphero_id===selected);if(!choice)throw Error('本期不可选择此武将');
 const groups=world.deps.data.records<any>('activity_new_hero_choose_data','2').filter(r=>r.group===choice.normal_group);
 const rows=world.deps.data.records<any>('activity_new_hero_choose_data','5').filter(r=>r.unique_id===t.id&&r.uphero_id===selected);
 if(!groups.length||!rows.length||!rows.some(r=>r.type===1&&r.hero_id===selected)||groups.some(g=>!Number.isFinite(Number(g.weight))||Number(g.weight)<=0||!rows.some(r=>r.type===g.type))
  ||rows.some(r=>pctOf(r.prob)<=0||!world.deps.data.record('hero_data','heroBase',r.hero_id)))throw Error('自选新将奖池配置无效');
 return{rows,groups};
}
export function heroChooseRoll(world:World,t:HeroChooseTerm,s:HeroChooseSave,minFour=false){
 const {rows,groups}=heroChoosePool(world,t,s.selected),group=s.sinceUp>=99?groups.find(g=>g.type===1):rollWeighted(groups.filter(g=>!minFour||g.type<=3),g=>Number(g.weight));
 const row=group&&rollWeighted(rows.filter(r=>r.type===group.type),r=>pctOf(r.prob));if(!row)throw Error('自选新将分组缺失');
 const star=Number(world.deps.data.record<any>('hero_data','heroBase',row.hero_id)!.star);if(!Number.isSafeInteger(star)||star<3||star>5)throw Error('自选新将星级无效');
 s.sinceUp=row.hero_id===s.selected?0:s.sinceUp+1;return{base_id:Number(row.hero_id),star};
}
