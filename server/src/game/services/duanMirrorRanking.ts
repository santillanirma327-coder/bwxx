/** Event-scoped local standings and public replays from actual earned mirror journals. */
import type {GameContext} from '../types.ts';import {Player} from '../player.ts';
import {mirrorOccurrence,mirrorSource,mirrorEventContext} from './duanMirrorState.ts';
import {mirrorJournal} from './duanMirrorHistory.ts';import {duanProfiles} from './duanHistory.ts';
import type {DuanRankEntry} from './duanRanking.ts';import type {DuanBattle} from './duanState.ts';
interface Source {rid:number;entry:DuanRankEntry;battles:DuanBattle[];records:Map<number,Record<string,any>>}
const fail=():never=>{throw Error('镜像段位赛排行或公开战报来源异常');};
const compare=(a:DuanRankEntry,b:DuanRankEntry)=>b.level-a.level||b.point-a.point||a.at-b.at||a.rid-b.rid;
function sources(ctx:GameContext):Source[]{
 const {world}=ctx,{repo,config}=world.deps,event=mirrorOccurrence(ctx),result:Source[]=[];
 for(const {rid}of repo.db.all<{rid:number}>("SELECT m.rid FROM role_module m JOIN role r ON r.rid=m.rid WHERE m.module='kfLolMirror' AND r.zone_id=? ORDER BY m.rid",config.zoneId)){
  const row=repo.getRole(rid);if(!row)fail();const online=world.getOnline?.(rid),player=ctx.session.player?.rid===rid?ctx.session.player:online?.player&&!online.isClosed?online.player:world.createPlayer?.(row)??new Player(repo,row,()=>world.now());
  const own=mirrorEventContext({...ctx,session:{world,player} as GameContext['session'],data:{sys_type:2}},event),team=mirrorSource(own)?.events[event.id];if(!team)continue;if(team.start!==event.start||team.end!==event.end)fail();
  const {s,battles,records}=mirrorJournal(own),last=battles.at(-1);if(!last)continue;const profile=duanProfiles(records.get(last.nonce)!,last)[0];
  if(profile.role_id!==rid||profile.zone_id!==row.zone_id||!Number.isSafeInteger(profile.fc)||profile.fc<0||profile.fc>0xffffffff||!Number.isSafeInteger(profile.lev)||profile.lev<0||profile.lev>32767)fail();
  result.push({rid,battles,records,entry:{rid,zone_id:row.zone_id,name:profile.name,lev:profile.lev,level:s.progress.level,point:s.progress.point,fc:profile.fc,looks:profile.looks,at:last.time,rank:0}});
 }
 return result.sort((a,b)=>compare(a.entry,b.entry)).map((s,i)=>({...s,entry:{...s.entry,rank:i+1}}));
}
/** Earned tier, points, latest result time, then rid are an explicit local ordering policy. */
export function mirrorStandings(ctx:GameContext):DuanRankEntry[]{return sources(ctx).map(s=>s.entry);}
export function mirrorPanelRank(ctx:GameContext):number {try{const rank=mirrorStandings(ctx).find(e=>e.rid===ctx.session.player!.rid)?.rank??0;return rank<=255?rank:0;}catch(e){ctx.world.log.error('镜像名次暂不可用，保留其他实战通知: '+String(e));return 0;}}
/** Mirror top200/latest3 is a local publication policy; the original mirror selection rule is unknown. */
export function mirrorMasterMatches(ctx:GameContext){
 const all=sources(ctx),ranks=new Map(all.map(s=>[s.rid,s.entry.rank]));return{ranks,matches:all.slice(0,200).flatMap(s=>s.battles.slice(-3).map(battle=>({id:battle.recordIds[0],battle,record:s.records.get(battle.nonce)!}))).sort((a,b)=>b.battle.time-a.battle.time||b.id-a.id)};
}
/** A published older reference stays readable while its owner qualifies in this same explicit event. */
export function mirrorPublicMatch(ctx:GameContext,id:number){
 if(!Number.isSafeInteger(id)||id<1)fail();for(const s of sources(ctx).slice(0,200)){const battle=s.battles.find(b=>b.recordIds[0]===id);if(battle)return{battle,record:s.records.get(battle.nonce)!};}throw Error('镜像大师录像不存在或当前未公开');
}
export function mirrorMasterRecord(ctx:GameContext,id:number):Record<string,unknown>{return{...mirrorPublicMatch(ctx,id).record,type:105,record_type:0,is_skip:0};}
