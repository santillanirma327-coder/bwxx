import {readFileSync} from 'node:fs';
import type {World} from '../world.ts';
import type {Player} from '../player.ts';
import type {GameData} from '../../data/configLoader.ts';
import {assertArtifactChooseState} from './artifactChooseStateValidation.ts';
import {pctOf,rollWeighted} from '../modules/activity/util.ts';
import {resourceLabelOfItem} from './attrs.ts';

export const ARTIFACT_CHOOSE_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/artifact-choose.json',import.meta.url),'utf8')) as {
 weeklyAnchor:string;minimumLevel:number;freeCooldownSeconds:number;dailyDrawLimit:number;paidForgeStonesPerDraw:number;
 stages:{stage:number;base_id?:number;quantity?:number;selectedFragments?:number}[];
};
export interface ArtifactChooseTerm {id:number;activityId:number;entrance:number;start:number;end:number;local:boolean;config:any}
export interface ArtifactChooseSave {start:number;unique:number;selected:number;total:number;sinceAncient:number;freeAt:number;claimed:number[];dailyDay?:string;dailyUsed?:number;viewed?:boolean}
export function artifactChooseSave(p:Player,data:GameData):ArtifactChooseSave{assertArtifactChooseState(p,data);return p.get('artifactChoose',()=>({start:0,unique:0,selected:0,total:0,sinceAncient:0,freeAt:0,claimed:[],dailyDay:'',dailyUsed:0,viewed:false}));}
export function artifactChooseTerm(world:World):ArtifactChooseTerm|undefined{
 const configs=world.deps.data.records<any>('activity_artifact_choose_data','1');
 const terms=world.deps.data.records<any>('activity_data','2').filter(r=>r.type===51).map(r=>{
  const config=configs.find(c=>c.unique_id===r.id);if(!config)return;
  return{id:r.id,activityId:r.activity_id,entrance:Number(r.entrance)||1,start:Number(r.start_time),end:Number(r.end_time),local:false,config};
 }).filter((r):r is ArtifactChooseTerm=>!!r).sort((a,b)=>a.start-b.start);
 const original=terms.find(r=>world.now()>=r.start&&world.now()<=r.end);if(original)return original;
 const templates=terms.filter(r=>r.activityId===5101&&r.entrance===1);if(!templates.length||Number(world.deps.config.openTime??0)>0)return;
 const anchor=Date.parse(ARTIFACT_CHOOSE_LOCAL.weeklyAnchor)/1000,week=Math.floor((world.now()-anchor)/(7*86400)),start=anchor+week*7*86400;
 return{...templates[((week%templates.length)+templates.length)%templates.length],start,end:start+7*86400-1,local:true};
}
export function artifactChooseChoices(world:World,t:ArtifactChooseTerm,level=Infinity){
 const rows=world.deps.data.records<any>('activity_artifact_choose_data','6').filter(r=>r.unique_id===t.id);
 if(rows.length!==4||new Set(rows.map(r=>r.artifact_id)).size!==4||rows.some(r=>!world.deps.data.record('item_data','get_data',r.artifact_id)||!Number.isSafeInteger(r.lev)||r.lev<=0))throw Error('自选神器配置无效');
 // One historical jade pool (1055004) omits the complete-item row. Do not expose an impossible guarantee.
 const rewards=world.deps.data.records<any>('activity_artifact_choose_data','5');
 return rows.filter(r=>r.lev<=level&&rewards.some(p=>p.unique_id===t.id&&p.artifact_id===r.artifact_id&&p.item_id===r.artifact_id&&p.number===1));
}
export function artifactChooseState(world:World,p:Player,t:ArtifactChooseTerm):ArtifactChooseSave{
 const s=artifactChooseSave(p,world.deps.data);return s.start===t.start&&s.unique===t.id?s:
 {start:t.start,unique:t.id,selected:artifactChooseChoices(world,t)[0].artifact_id,total:0,sinceAncient:0,freeAt:0,claimed:[],dailyDay:s.dailyDay,dailyUsed:s.dailyUsed,viewed:false};
}
export function artifactChooseOpen(world:World,p:Player,t=artifactChooseTerm(world)){
 try{return !!t&&p.lev>=ARTIFACT_CHOOSE_LOCAL.minimumLevel&&world.now()>=t.start&&world.now()<=t.end&&artifactChooseSave(p,world.deps.data).start<=t.start;}catch{return false;}
}
export function artifactChooseDaily(world:World,p:Player){
 const s=artifactChooseSave(p,world.deps.data),today=new Date((world.now()+28800)*1000).toISOString().slice(0,10);
 return{day:s.dailyDay&&s.dailyDay>today?s.dailyDay:today,used:s.dailyDay&&s.dailyDay>=today?s.dailyUsed??0:0};
}
export function artifactChooseStat(world:World,p:Player){try{return{type:15,today_num:artifactChooseDaily(world,p).used,max:ARTIFACT_CHOOSE_LOCAL.dailyDrawLimit};}catch{return{type:15,today_num:0,max:0};}}
export function artifactChooseStages(s:ArtifactChooseSave){return ARTIFACT_CHOOSE_LOCAL.stages.map(r=>({stage:r.stage,status:s.claimed.includes(r.stage)?2:s.total>=r.stage?1:0,
 items:[{base_id:r.selectedFragments?s.selected+1000000:Number(r.base_id),quantity:r.selectedFragments??Number(r.quantity)}]}));}
export function artifactChooseTail(world:World,p:Player,t:ArtifactChooseTerm){const s=artifactChooseState(world,p,t);return{
 left_free_times:artifactChooseOpen(world,p,t)&&world.now()>=s.freeAt?1:0,next_free_time:s.freeAt,left_artifact_times:Math.max(1,100-s.sinceAncient)};}
export function artifactChoosePool(world:World,t:ArtifactChooseTerm,selected:number){
 const choice=artifactChooseChoices(world,t).find(r=>r.artifact_id===selected);if(!choice)throw Error('本期不可选择此神器');
 const groups=world.deps.data.records<any>('activity_artifact_choose_data','2').filter(r=>r.group===choice.normal_group);
 const rows=world.deps.data.records<any>('activity_artifact_choose_data','5').filter(r=>r.unique_id===t.id&&r.artifact_id===selected);
 const ancient=rows.find(r=>r.item_id===selected&&r.number===1);
 if(!ancient||!groups.length||!rows.length||groups.some(g=>!Number.isFinite(Number(g.weight))||Number(g.weight)<=0||!rows.some(r=>r.type===g.type))
  ||rows.some(r=>pctOf(r.prob)<=0||!Number.isSafeInteger(r.number)||r.number<=0||!resourceLabelOfItem(r.item_id)&&!world.deps.data.record('item_data','get_data',r.item_id)))throw Error('自选神器奖池配置无效');
 return{rows,groups,ancient};
}
export function artifactChooseRoll(world:World,t:ArtifactChooseTerm,s:ArtifactChooseSave){
 const {rows,groups,ancient}=artifactChoosePool(world,t,s.selected),group=rollWeighted(groups,g=>Number(g.weight));
 const row=s.sinceAncient>=99?ancient:group&&rollWeighted(rows.filter(r=>r.type===group.type),r=>pctOf(r.prob));if(!row)throw Error('自选神器分组缺失');
 s.sinceAncient=row.item_id===s.selected?0:s.sinceAncient+1;return{base_id:Number(row.item_id),num:Number(row.number)};
}
