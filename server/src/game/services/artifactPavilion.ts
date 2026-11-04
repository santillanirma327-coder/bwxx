import { readFileSync } from 'node:fs';
import type { World } from '../world.ts';
import type { Player } from '../player.ts';
import { assertArtifactPavilionState } from './artifactPavilionStateValidation.ts';
import { pctOf, rollWeighted } from '../modules/activity/util.ts';
import { resourceLabelOfItem } from './attrs.ts';

export const PAVILION_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/artifact-pavilion.json',import.meta.url),'utf8')) as {
  weeklyAnchor:string;freeCooldownSeconds:number;dailyDrawLimit:number;stages:{stage:number;items:{base_id:number;quantity:number}[]}[];
};
export interface PavilionTerm { id:number;activityId:number;entrance:number;start:number;end:number;local:boolean;config:any }
export interface PavilionSave { start:number;unique:number;total:number;sinceAncient:number;freeAt:number;claimed:number[];dailyDay?:string;dailyUsed?:number }
export function pavilionSave(p:Player):PavilionSave {
  assertArtifactPavilionState(p);
  return p.get<PavilionSave>('artifactPavilion',()=>({start:0,unique:0,total:0,sinceAncient:0,freeAt:0,claimed:[]}));
}
/** Only templates with both a type-25 event and its matching BWXX pool may be restored. */
export function pavilionTerm(world:World):PavilionTerm|undefined {
  const events=world.deps.data.records<any>('activity_data','2').filter(r=>r.type===25);
  const configs=world.deps.data.records<any>('activity_artifact_data','1');
  const terms=events.map(e=>{
    const config=configs.find(c=>c.unique_id===e.id);if(!config)return;
    return{id:e.id,activityId:e.activity_id,entrance:Number(e.entrance)||1,start:Number(e.start_time),
      end:Number(e.end_time),local:false,config};
  }).filter((t):t is PavilionTerm=>!!t).sort((a,b)=>a.start-b.start);
  const now=world.now(),original=terms.find(t=>now>=t.start&&now<=t.end);
  if(original)return original;
  // The shipped legacy page is still reachable as SwingGift tab 27 (2503).
  // Other IDs are queried during login but have no corresponding legacy page constructor.
  const localTerms=terms.filter(t=>t.activityId===2503&&t.entrance===1);
  if(!localTerms.length||Number(world.deps.config.openTime??0)>0)return;
  const anchor=Date.parse(PAVILION_LOCAL.weeklyAnchor)/1000,week=Math.floor((now-anchor)/(7*86400)),start=anchor+week*7*86400;
  return{...localTerms[((week%localTerms.length)+localTerms.length)%localTerms.length],start,end:start+7*86400-1,local:true};
}
export function pavilionOpen(world:World,p:Player,term=pavilionTerm(world)):boolean {
  try{return !!term&&p.lev>=80&&world.now()>=term.start&&world.now()<=term.end&&pavilionSave(p).start<=term.start;}catch{return false;}
}
export function pavilionState(p:Player,term:PavilionTerm):PavilionSave {
  const saved=pavilionSave(p);
  return saved.start===term.start&&saved.unique===term.id?saved:
    {start:term.start,unique:term.id,total:0,sinceAncient:0,freeAt:0,claimed:[],dailyDay:saved.dailyDay,dailyUsed:saved.dailyUsed};
}
export function pavilionDaily(world:World,p:Player) {
  const saved=pavilionSave(p),today=new Date((world.now()+28800)*1000).toISOString().slice(0,10);
  return{day:saved.dailyDay&&saved.dailyDay>today?saved.dailyDay:today,
    used:saved.dailyDay&&saved.dailyDay>=today?saved.dailyUsed??0:0};
}
export function pavilionStat(world:World,p:Player) {
  try{return{type:11,today_num:pavilionDaily(world,p).used,max:PAVILION_LOCAL.dailyDrawLimit};}catch{return{type:11,today_num:0,max:0};}
}
export function pavilionStages(save:PavilionSave) {
  if(PAVILION_LOCAL.stages.length!==5)throw Error('神器宝阁累计奖励配置缺失');
  return PAVILION_LOCAL.stages.map(r=>({...r,status:save.claimed.includes(r.stage)?2:save.total>=r.stage?1:0}));
}
export function pavilionTail(world:World,p:Player,term:PavilionTerm) {
  const save=pavilionState(p,term),open=pavilionOpen(world,p,term);
  return{left_free_times:open&&world.now()>=save.freeAt?1:0,next_free_time:save.freeAt,
    left_artifact_times:Math.max(1,100-save.sinceAncient),cur_stage:save.total,stage_list:pavilionStages(save)};
}
export function pavilionRoll(world:World,term:PavilionTerm,save:PavilionSave):{base_id:number;num:number} {
  const data=world.deps.data,all=data.records<any>('activity_artifact_data','5').filter(r=>r.unique_id===term.id);
  const groups=data.records<any>('activity_artifact_data','2').filter(r=>r.group===term.config.normal_group);
  const ancient=all.find(r=>r.item_id===term.config.show_item&&Number(r.number)===1);
  if(!ancient||!all.length||!groups.length||groups.some(g=>!Number.isFinite(Number(g.weight))||Number(g.weight)<0)
    ||all.some(r=>pctOf(r.prob)<=0||!Number.isSafeInteger(r.number)||r.number<=0
      ||!resourceLabelOfItem(r.item_id)&&!data.record('item_data','get_data',r.item_id)))throw Error('神器宝阁奖池配置无效');
  const group=rollWeighted(groups,r=>Number(r.weight));
  const row=save.sinceAncient>=99?ancient:group&&rollWeighted(all.filter(r=>r.type===group.type),r=>pctOf(r.prob));
  if(!row)throw Error('神器宝阁分组奖池缺失');
  if(row.item_id===term.config.show_item)save.sinceAncient=0;else save.sinceAncient++;
  return{base_id:row.item_id,num:row.number};
}
