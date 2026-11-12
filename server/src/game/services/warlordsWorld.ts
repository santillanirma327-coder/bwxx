/** World-owned lifecycle. Durable services own each atomic transition; notifications never authorize money. */
import type {World} from '../world.ts';
import {freezeWarlordsRoster,warlordsRosterStarts} from './warlordsRoster.ts';
import {advanceWarlordsEvent,readWarlordsEvent} from './warlordsEvent.ts';
import {settleWarlordsPurse,warlordsPurseOwners} from './warlordsPurse.ts';
import {settleWarlordsRankAwards,settleWarlordsCoinAward} from './warlordsAwards.ts';
import {reconcileWarlordsHonors} from './warlordsHonors.ts';
import {warlordsOwnMatch,warlordsGuessPanel} from './warlordsHistory.ts';
import {warlordsStatus,warlordsEndPacket} from './warlordsProtocol.ts';
import {warlordsCombatHash} from './warlordsCombat.ts';
const announced=new WeakMap<World,string>(); // Notification coalescing only, never an authority/receipt cache.
function attempt(world:World,label:string,action:()=>void):void {try{action();}catch(error){world.log.error(`逐鹿${label}失败，将重试并保留原档: ${String(error)}`);}}
function audience(world:World){return[...world.onlineByRid.values()].filter(s=>!s.isClosed&&s.player?.row.zone_id===world.deps.config.zoneId&&s.player.lev>=8);}
export function settleWarlordsWorld(world:World):void {
 if(!world.modules.some(m=>m.name==='warlords'))return;
 attempt(world,'称号到期处理',()=>{reconcileWarlordsHonors(world);});
 attempt(world,'资格冻结',()=>{freezeWarlordsRoster(world);});
 const {repo,config}=world.deps;
 // A bad period must not prevent another independently verified period from recovering.
 for(const start of warlordsRosterStarts(repo,config.zoneId,config.openTime))attempt(world,`赛程推进 ${start}`,()=>{
  const before=readWarlordsEvent(world,start);let event=before;
  // Seven qualifiers plus five BO3 rounds need at most45 transitions, including initial creation.
  for(let step=0;step<48;step++){
   const next=advanceWarlordsEvent(world,start);if(!next)break;
   const unchanged=event&&warlordsCombatHash(event)===warlordsCombatHash(next);event=next;
   if(unchanged||!event.phase)break;
  }
  if(!event)return;
  for(const owner of warlordsPurseOwners(repo,config.zoneId,start))attempt(world,`竞猜结算 ${owner}`,()=>{
   const session=world.getOnline(owner),onPayout=(credit:number)=>{if(credit&&session&&!session.isClosed)attempt(world,'竞猜到账通知',()=>session.send(14252,{coin:credit}));};
   // Final payout and conversion mail share the award service's transaction, including retries after a mail fault.
   if(event!.finishedAt)settleWarlordsCoinAward(world,start,owner,{onPayout});
   else {const paid=settleWarlordsPurse(world,start,owner);onPayout(paid.settled.reduce((n,b)=>n+b.settlement!.credit,0));}
  });
  if(event.finishedAt)attempt(world,'名次奖励',()=>{settleWarlordsRankAwards(world,start);});
  const freshStart=!before&&event.phase&&world.now()-event.start<=30;
  const freshEnd=before?.phase&&event.finishedAt&&world.now()-event.finishedAt<=30;
  if(freshStart||freshEnd)for(const session of audience(world))attempt(world,'赛事通知',()=>{
   if(freshStart)session.send(14240,{});
   if(freshEnd)session.send(14251,warlordsEndPacket(world));
  });
 });
 const status=warlordsStatus(world),signature=JSON.stringify(status);
 if(announced.get(world)===signature)return;
 // Failed sends are retried next sweep. Already committed economic actions remain idempotent.
 let sent=true;
 for(const session of audience(world))try{
  session.send(14241,status);
  const own=warlordsOwnMatch(world,session.player!.rid),guess=warlordsGuessPanel(world,session.player!.rid);
  session.send(14242,own);session.send(14243,guess);
  if(status.battle_status===2&&guess.record_id)session.send(14250,{list:guess.list});
 }catch(error){sent=false;world.log.error(`逐鹿阶段通知失败: ${String(error)}`);}
 if(sent)announced.set(world,signature);
}
