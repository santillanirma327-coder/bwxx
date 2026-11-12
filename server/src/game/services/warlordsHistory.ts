/** Read-only original tournament projections. Frozen players and actual published records are never replaced by today's roster. */
import type {World} from '../world.ts';import type {GameContext} from '../types.ts';
import {readWarlordsEvent,type WarlordsEvent,type WarlordsLiveMatch} from './warlordsEvent.ts';import {readWarlordsRoster,warlordsRosterStarts,warlordsRosterHash,type WarlordsRoster} from './warlordsRoster.ts';
import {warlordsTournament,type WarlordsTournamentView} from './warlordsTournament.ts';import {assertWarlordsRecord,warlordsCombatHash} from './warlordsCombat.ts';import {warlordsPurseView} from './warlordsPurse.ts';import {WarlordsRulesError} from './warlordsRules.ts';
type Row=Record<string,any>;
export interface WarlordsJournal {event:WarlordsEvent;roster:WarlordsRoster;view:WarlordsTournamentView}
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=():never=>{throw new WarlordsRulesError('逐鹿历史或已公开战报来源异常');};
const starts=(world:World)=>warlordsRosterStarts(world.deps.repo,world.deps.config.zoneId,world.deps.config.openTime).reverse();
export function warlordsJournal(world:World,start:number):WarlordsJournal|undefined {
 const event=readWarlordsEvent(world,start);if(!event)return;const roster=readWarlordsRoster(world.deps.repo,event.zone,world.deps.config.openTime,start);if(!roster||warlordsRosterHash(roster)!==event.rosterHash)fail();
 return{event,roster,view:warlordsTournament(roster.entrants.map(e=>({id:e.row.rid,rank:e.rank,fc:e.profile.fc})),event.history)};
}
export function warlordsLatestEvent(world:World):WarlordsJournal|undefined {for(const start of starts(world)){const j=warlordsJournal(world,start);if(j)return j;}}
export function warlordsLatestBoard(world:World):WarlordsJournal|undefined {for(const start of starts(world)){const j=warlordsJournal(world,start);if(j?.event.finishedAt)return j;}}
export function warlordsProfiles(j:WarlordsJournal,m:WarlordsLiveMatch):Row[]{
 return[m.left,m.right].filter(Boolean).map(id=>{const e=j.roster.entrants.find(e=>e.row.rid===id);if(!e)fail();return{...structuredClone(e.profile),win:m.games.filter(g=>g.winner===id).length};});
}
export function warlordsOwnMatch(world:World,owner:number){
 const j=warlordsLatestEvent(world),is_join=j?.roster.entrants.some(e=>e.row.rid===owner)?1:0,m=j?.event.phase?.matches.find(m=>m.left===owner||m.right===owner);
 return{list:j&&m?warlordsProfiles(j,m):[],record_id:m?.games.at(-1)?.recordId??0,is_join};
}
export function warlordsGuessPanel(world:World,owner:number){
 const j=warlordsLatestEvent(world),m=j?.event.phase?.matches.find(m=>m.left&&m.right),purse=j?warlordsPurseView(world,j.event.start,owner):undefined;
 return{list:j&&m?warlordsProfiles(j,m):[],guess_coin:purse?.available??0,guess_tar_id:purse?.bet?.target??0,guess_tar_coin:purse?.bet?.stake??0,record_id:m?.games.at(-1)?.recordId??0};
}
/** A synchronous read projection may reuse its freshly verified journal; every selected record still reads fresh SQL/hash/owner. */
export function warlordsPublishedFromJournal(world:World,j:WarlordsJournal,id:number):Row {
 const matches=[...j.event.history.flatMap(r=>r.matches),...(j.event.phase?.matches??[])],match=matches.find(m=>m.games.some(g=>g.recordId===id)),game=match?.games.find(g=>g.recordId===id);if(!match||!game)fail();
 const row=world.deps.repo.db.get<{rid:number;data:string}>('SELECT rid,data FROM battle_record WHERE zone_id=? AND id=?',j.event.zone,id);if(!row)fail();let record:Row;try{record=JSON.parse(row.data);}catch{fail();}
 if(warlordsCombatHash(record)!==(game as Row).hash||row.rid!==record.warlords?.spec?.left)fail();assertWarlordsRecord(j.roster,record.warlords.spec,record,game.winner,j.event.rosterHash);return record;
}
/** Every real same-zone tournament encounter is public; legacy/orphan type11 records are never promoted by their type alone. */
export function warlordsPublishedRecord(world:World,id:number):{record:Row;journal:WarlordsJournal} {
 if(!integer(id,1,Number.MAX_SAFE_INTEGER))fail();const row=world.deps.repo.getBattleRecord(world.deps.config.zoneId,id) as Row|undefined,start=row?.warlords?.spec?.start;if(!integer(start))fail();const j=warlordsJournal(world,start);if(!j)fail();return{record:warlordsPublishedFromJournal(world,j,id),journal:j};
}
export function replayWarlordsRecord(ctx:GameContext,id:number):Row {if(ctx.session.player?.row.zone_id!==ctx.world.deps.config.zoneId)fail();return{...warlordsPublishedRecord(ctx.world,id).record,type:99,record_type:0,is_skip:0};}
export function warlordsHistoryDetail(world:World,stage:unknown,rawOwner:unknown):{his_list:Row[]} {
 const owner=typeof rawOwner==='bigint'?Number(rawOwner):rawOwner;if(!integer(stage,1,6)||!integer(owner,1,Number.MAX_SAFE_INTEGER))fail();const j=warlordsLatestEvent(world);if(!j||!j.roster.entrants.some(e=>e.row.rid===owner))return{his_list:[]};
 const matches=[...j.event.history.filter(r=>r.stage===stage).map(r=>({round:r.round,matches:r.matches})),...(j.event.phase?.stage===stage?[{round:j.event.phase.round,matches:j.event.phase.matches}]:[])],rows:Row[]=[];
 for(const round of matches)for(const m of round.matches){if(m.left!==owner&&m.right!==owner)continue;for(const [i,g]of m.games.entries()){const record=warlordsPublishedFromJournal(world,j,g.recordId);rows.push({loop:stage===1?round.round:i+1,record_id:g.recordId,role_list:record.warlords.profiles.map((p:Row)=>({...structuredClone(p),result:g.winner===p.role_id?1:2}))});}}
 // Native local history has exactly three encounter panels; a qualifier request shows its latest three actual fights.
 return{his_list:stage===1?rows.slice(-3):rows};
}
export function warlordsStats(world:World,owner:number):{rank:number;join:number;win:number;maxRank:number;currentRank:number} {
 let join=0,win=0,maxRank=0,currentRank=0,latest=true;
 for(const start of starts(world)){
  const j=warlordsJournal(world,start);if(!j)continue;const entrant=j.roster.entrants.some(e=>e.row.rid===owner),rank=j.view.standings?.find(e=>e.id===owner)?.rank??0;
  if(entrant)join++;win+=(j.view.wins[owner]??0)+(j.event.phase?.matches.reduce((sum,m)=>sum+m.games.filter(g=>g.winner===owner).length,0)??0);if(rank)maxRank=maxRank?Math.min(maxRank,rank):rank;
  if(latest){currentRank=rank||(entrant?j.view.qualifiers.find(e=>e.id===owner)?.place??0:0);latest=false;}
 }
 if(!integer(join,0,32767)||!integer(win,0,32767))fail();return{rank:maxRank,join,win,maxRank,currentRank};
}
/** Original group-board coordinates are distinct from real server zone IDs and from the chronological phase number. */
export function warlordsBracket(world:World):{list:Row[]} {
 const j=warlordsLatestEvent(world);if(!j)return{list:[]};const rounds=[...j.event.history,...(j.event.phase?[j.event.phase]:[])].filter(r=>r.stage>1),list:Row[]=[],semis=new Map<number,number>();
 for(const round of rounds)for(const m of round.matches){
  if(round.stage===6&&m.id===2)continue; // Bronze is real history/placement, not a second champion branch in the original bracket UI.
  for(const [side,id]of [m.left,m.right].entries()){
   if(!id)continue;const e=j.roster.entrants.find(e=>e.row.rid===id);if(!e)fail();let zone=0,zone_s=0,group=side+1,c_group=0;
   if(round.stage<=4){const per=2**(4-round.stage);zone=Math.floor((m.id-1)/per)+1;zone_s=(m.id-1)%per+1;}
   else if(round.stage===5){c_group=(m.id-1)*2+side+1;semis.set(id,c_group);zone=c_group;zone_s=group;}
   else c_group=semis.get(id)??(side===0?1:3);
   list.push({stage:round.stage,zone,zone_s,group,c_group,id,name:e.row.name,lev:e.row.lev,fc:e.profile.fc,result:m.winner===undefined?0:m.winner===id?1:2,win:m.games.filter(g=>g.winner===id).length,looks:structuredClone(e.profile.looks)});
  }
 }
 if(j.event.finishedAt){const champion=j.view.standings?.find(s=>s.rank===1),e=j.roster.entrants.find(e=>e.row.rid===champion?.id);if(!e)fail();list.push({stage:7,zone:0,zone_s:0,group:0,c_group:semis.get(e.row.rid)??0,id:e.row.rid,name:e.row.name,lev:e.row.lev,fc:e.profile.fc,result:1,win:2,looks:structuredClone(e.profile.looks)});}
 return{list};
}
export function warlordsGuessHistory(world:World,owner:number):{list:Row[]} {
 const j=warlordsLatestEvent(world);if(!j)return{list:[]};const p=warlordsPurseView(world,j.event.start,owner).purse;if(!p)return{list:[]};
 return{list:p.bets.filter(b=>b.settlement).slice().reverse().map(b=>{const a=j.roster.entrants.find(e=>e.row.rid===b.left)!,c=j.roster.entrants.find(e=>e.row.rid===b.right)!;if(!a||!c)fail();return{id1:b.left,zone_id1:j.event.zone,name1:a.row.name,looks1:structuredClone(a.profile.looks),guess_coin1:b.target===b.left?b.stake:0,res1:b.settlement!.winner===b.left?1:2,id2:b.right,zone_id2:j.event.zone,name2:c.row.name,looks2:structuredClone(c.profile.looks),guess_coin2:b.target===b.right?b.stake:0,res2:b.settlement!.winner===b.right?1:2,old_coin:b.before,new_coin:b.settlement!.after,result:b.target===b.settlement!.winner?1:0,time:b.at};})};
}
