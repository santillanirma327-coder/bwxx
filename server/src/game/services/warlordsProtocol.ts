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
