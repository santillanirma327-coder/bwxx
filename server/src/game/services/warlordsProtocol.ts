/** Original wire projections. Reading status never freezes entrants or advances a fight. */
import type {World} from '../world.ts';
import {warlordsSchedule} from './warlordsRules.ts';
import {warlordsLatestEvent,warlordsLatestBoard} from './warlordsHistory.ts';
import {warlordsBattleAt,warlordsPhaseEnd} from './warlordsEvent.ts';
export const WARLORDS_NOTICE_SECONDS=1800; // Explicit local notice window; original timing is unavailable.
export function warlordsStatus(world:World){
 const now=world.now(),schedule=warlordsSchedule(world.deps.config.openTime,now),j=warlordsLatestEvent(world),phase=j?.event.phase;
 const empty={stage:0,battle_status:0,battle_status_end_time:0,trial_loop:0,battle_loop:0};
 if(phase){
  const real=phase.matches.some(m=>m.left&&m.right),battle=phase.published&&real;
  return{status:1,stage:phase.stage,battle_status:battle?2:1,battle_status_end_time:phase.published?warlordsPhaseEnd(phase):warlordsBattleAt(phase),trial_loop:phase.stage===1?phase.round:0,battle_loop:real?phase.game:0,end_time:Math.min(schedule.next,j!.roster.observed+22*90)};
 }
 return{status:now>=schedule.eligibleAt&&schedule.next-now<=WARLORDS_NOTICE_SECONDS?3:2,...empty,end_time:schedule.next};
}
export function warlordsEndPacket(world:World){
 const j=warlordsLatestBoard(world);return{top_list:j?.view.standings!.slice(0,3).map(rank=>{const e=j.roster.entrants.find(e=>e.row.rid===rank.id)!;return{pos:rank.rank,role_id:rank.id,name:e.row.name,lev:e.row.lev,fc:e.profile.fc,looks:structuredClone(e.profile.looks)};})??[]};
}
/** Native type9 labels are qualifying points and fighting power, not final placement or arena score. */
export function warlordsQualifierRank(world:World,owner:number,page:number,num:number){
 const j=warlordsLatestEvent(world),rows=j?.view.qualifiers.map(score=>{
  const e=j.roster.entrants.find(e=>e.row.rid===score.id)!;
  return{rank:score.place,id:score.id,role_id:score.id,name:e.row.name,zone_id:j.roster.zone,platform:'',lev:e.row.lev,career:e.row.career,sex:e.row.sex,image:0,looks:structuredClone(e.profile.looks),val1:score.points,val2:e.profile.fc,val3:0,val4:0,desc:'',extra:[]};
 })??[],own=rows.find(row=>row.id===owner);
 return{type:9,page,num,total:rows.length,list:rows.slice((page-1)*num,page*num),self_rank:own?.rank??0,self_val1:own?.val1??0,self_val2:own?.val2??0,self_val3:0,self_val4:0,desc:'',is_worship:1};
}
