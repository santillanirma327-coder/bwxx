/** Original combat logs and statistics, projected only from owned, hash-verified ranked records. */
import {isDeepStrictEqual} from 'node:util';
import type {GameContext} from '../types.ts';
import {duanState,type DuanSnapshot,type DuanBattle} from './duanState.ts';
import {duanRecordHash} from './duanMatches.ts';
import {duanMasterMatches,duanStandings} from './duanRanking.ts';
type Row=Record<string,any>;
const fail=():never=>{throw Error('段位赛历史战报来源异常');};
function kind(ctx:GameContext):number {if(![1,2].includes(ctx.data.type as number))fail();return ctx.data.type as number;}
/** Reads every encounter without acknowledging playback, settling, flushing or creating module defaults. */
export function duanBattleRecords(ctx:GameContext,s:DuanSnapshot,b:DuanBattle):Row[]{
 const p=ctx.session.player!,repo=p.repo;let ourTeam=1,foeTeam=1;
 const records=b.recordIds.map((id,index)=>{
  const owner=repo.db.get<{rid:number}>('SELECT rid FROM battle_record WHERE zone_id=? AND id=?',p.row.zone_id,id),r=repo.getBattleRecord(p.row.zone_id,id) as Row|undefined;
  if(owner?.rid!==p.rid||!r||r.type!==18||!Array.isArray(r.round_list)||!r.round_list.length||![0,1].includes(r.result)||duanRecordHash(r)!==b.recordHashes[index]||!isDeepStrictEqual(r.duan,{owner:p.rid,nonce:b.nonce,season:s.season.id,kind:b.kind,index:index+1,ourTeam,foeTeam})||Number(r.role_list?.[0]?.id)!==p.rid||Number(r.role_list?.[1]?.id)!==b.opponentId||r.start_time!==b.time)fail();
  if(r.result===1)foeTeam++;else ourTeam++;return r;
 });
 if(ourTeam<=b.kind&&foeTeam<=b.kind||b.win!==(foeTeam>b.kind))fail();return records;
}
/** Validate the complete results chain and its derived statistics before exposing any counter. */
export function duanJournal(ctx:GameContext,s:DuanSnapshot){
 const battles=[...(s.battles??[])].sort((a,b)=>a.nonce-b.nonce),all=new Map<number,Row[]>();
 if(battles.length!==s.order.played)fail();let progress=battles[0]?.old??s.progress,lastTime=s.season.start;
 const stats={wins:0,losses:0,kingWins:0,kingLosses:0,streak:0,maxStreak:0,maxDamage:0,maxHero:0,maxPoint:progress.point};
 if(battles.length&&s.initialLevel!==undefined&&progress.level!==s.initialLevel)fail();
 for(const b of battles){
  if(b.time<lastTime||!isDeepStrictEqual(b.old,progress))fail();lastTime=b.time;progress=b.next;
  const records=duanBattleRecords(ctx,s,b);all.set(b.nonce,records);
  stats[b.kind===2?b.win?'kingWins':'kingLosses':b.win?'wins':'losses']++;
  stats.streak=b.win?stats.streak+1:0;stats.maxStreak=Math.max(stats.maxStreak,stats.streak);stats.maxPoint=Math.max(stats.maxPoint,progress.point);
  const damage=new Map<number,{base:number;damage:number}>();
  for(const r of records)for(const h of r.hero_stat??[])if(h.group===1&&Number(h.id)>0){const n=damage.get(Number(h.id))??{base:Number(h.base_id),damage:0};if(!Number.isSafeInteger(h.total_dmg)||h.total_dmg<0)fail();n.damage+=h.total_dmg;if(!Number.isSafeInteger(n.damage))fail();damage.set(Number(h.id),n);}
  for(const {base,damage:total}of damage.values())if(total>stats.maxDamage){stats.maxDamage=total;stats.maxHero=base;}
 }
 if(!isDeepStrictEqual(progress,s.progress)||!isDeepStrictEqual(stats,s.stats))fail();return{battles,all};
}
/** Older WIP records have no role-level/looks/power evidence. Keep unknowns empty; never read today's roster. */
export function duanProfiles(r:Row,b:DuanBattle):Row[]{
 return r.role_list.map((role:Row,index:number)=>{
  const snapshot=r.duanProfiles?.[index];
  if(snapshot)return structuredClone(snapshot);
  return{role_id:Number(role.id),name:role.name,lev:0,zone_id:role.zone_id,level:index===0?b.old.level:0,fc:0,looks:role.looks??[],hero_list:role.hero_list.map((h:Row)=>({...h})),pos_list:role.hero_list.map((h:Row)=>({id:h.id,pos:h.pos})),index:index===0?r.duan.ourTeam:r.duan.foeTeam};
 });
}
export function duanHistoryList(ctx:GameContext){
 const type=kind(ctx),s=duanState(ctx),{battles,all}=duanJournal(ctx,s);
 const masters=type===2?duanMasterMatches(ctx.world):[],ranks=masters[0]?.ranks??new Map(duanStandings(ctx.world).map(e=>[e.rid,e.rank]));
 const selected=type===1?battles.slice(-20).reverse().map(b=>({id:b.nonce,b,records:all.get(b.nonce)!})):masters.map(m=>({id:m.id,b:m.battle,records:m.records}));
 const list=selected.map(({id,b,records})=>({id,match_type:b.kind,time:b.time,role_list:duanProfiles(records[0],b).map((r,index)=>({result:(index===0?b.win:!b.win)?1:2,zone_id:r.zone_id,role_id:r.role_id,name:r.name,lev:r.lev,level:r.level,rank:(ranks.get(r.role_id)??0)<=32767?(ranks.get(r.role_id)??0):0,looks:r.looks}))}));
 return{type,list,sys_type:1};
}
export function duanHistoryDetail(ctx:GameContext){
 const type=kind(ctx),raw=ctx.data.id,id=typeof raw==='bigint'?Number(raw):raw;if(typeof id!=='number'||!Number.isSafeInteger(id)||id<1)fail();
 if(type===2){const match=duanMasterMatches(ctx.world).find(m=>m.id===id);if(!match)fail();return detailPacket(match.battle,match.records);}
 const s=duanState(ctx),snapshot=[s,...s.archive].find(s=>s.battles?.some(b=>b.nonce===id));if(!snapshot)fail();
 const {battles,all}=duanJournal(ctx,snapshot),b=battles.find(b=>b.nonce===id)!;
 return detailPacket(b,all.get(b.nonce)!);
}
function detailPacket(b:DuanBattle,records:Row[]){return{his_list:records.map((r,index)=>({loop:index+1,role_list:duanProfiles(r,b).map((p,side)=>({result:(side===0?r.result===1:r.result!==1)?1:2,zone_id:p.zone_id,role_id:p.role_id,name:p.name,lev:p.lev,fc:p.fc,hero_list:p.hero_list,looks:p.looks,pos_list:p.pos_list,index:p.index})),record_id:b.recordIds[index],time:r.start_time})),sys_type:1};}
export function duanHistoryStats(ctx:GameContext,season?:unknown){
 const s=duanState(ctx),isSeason=ctx.cmd===14315;
 if(isSeason&&(typeof season!=='number'||!Number.isSafeInteger(season)||season<1||season>s.season.id||season>65535))fail();
 const periods=isSeason?[s,...s.archive].filter(p=>p.season.id===season):[...s.archive,s];
 let wins=0,losses=0,kingWins=0,kingLosses=0,maxDamage=0,maxHero=0,maxPoint=0,maxLevel=0,maxStreak=0;let latest:Row|undefined;
 for(const period of periods){const {battles,all}=duanJournal(ctx,period),stats=period.stats;wins+=stats.wins;losses+=stats.losses;kingWins+=stats.kingWins;kingLosses+=stats.kingLosses;maxPoint=Math.max(maxPoint,stats.maxPoint);maxLevel=Math.max(maxLevel,period.progress.maxLevel);maxStreak=Math.max(maxStreak,stats.maxStreak);if(stats.maxDamage>maxDamage){maxDamage=stats.maxDamage;maxHero=stats.maxHero;}const b=battles.at(-1);if(b)latest=duanProfiles(all.get(b.nonce)!.at(-1)!,b)[0];}
 if(wins>65535||losses>65535||kingWins>255||kingLosses>255)throw Error('累计战绩超出原协议范围');
 const current=isSeason?periods[0]:s,p=ctx.session.player!;
 // The last immutable match captured both original teams and their power, including an unused second team.
 const fc=latest?.teamFcs??(latest?.fc?[latest.fc]:[]);
 return{...(isSeason?{season_id:season}:{}),max_level:maxLevel,max_point:maxPoint,regular_win:wins,regular_fail:losses,king_win:kingWins,king_fail:kingLosses,max_dmg:maxDamage,max_hero_base_id:maxHero,role_id:p.rid,zone_id:p.row.zone_id,name:p.name,fc_list:fc.map((fc:number)=>({fc})),level:current?.progress.level??0,point:current?.progress.point??0,max_win_streak:maxStreak,sys_type:1};
}
