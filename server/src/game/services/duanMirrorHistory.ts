/** Owned mirror history is reconstructed from actual, hash-verified single-fight journals. */
import {isDeepStrictEqual} from 'node:util';
import type {GameContext} from '../types.ts';
import {mirrorCompetition} from './duanMirrorCompetition.ts';
import {mirrorOwnedRecord} from './duanMirrorMatches.ts';
import {mirrorLocalResult} from './duanMirrorCombat.ts';
import {mirrorProgress,mirrorConfig} from './duanMirrorRules.ts';
import {duanProfiles} from './duanHistory.ts';
import {mirrorStandings,mirrorMasterMatches,mirrorPublicMatch} from './duanMirrorRanking.ts';
const fail=():never=>{throw Error('镜像历史战报来源异常');};
export function mirrorJournal(ctx:GameContext){
 const {event,team,competition:s}=mirrorCompetition(ctx,true),battles=[...(s.battles??[])].sort((a,b)=>a.nonce-b.nonce),records=new Map<number,Record<string,any>>();
 let progress={level:1,maxLevel:1,exp:0,cache:0,point:mirrorConfig(ctx.world.deps.data).basePoint,adv:[] as number[]},lastTime=0;
 for(const b of battles){
  const r=mirrorOwnedRecord(ctx,b.recordIds[0],event.id,team,b),profiles=duanProfiles(r,b),win=r.result===1;
  if(!isDeepStrictEqual(r.mirror,{event:event.id,start:event.start,end:event.end})||b.time<lastTime||!isDeepStrictEqual(b.old,progress)||profiles[0].level!==b.old.level||r.start_time!==b.time||win!==b.win||!isDeepStrictEqual(b.next,mirrorProgress(ctx.world.deps.data,b.old,mirrorLocalResult(ctx,b.old,win,profiles[1].level,profiles[0].fc,profiles[1].fc))))fail();
  records.set(b.nonce,r);progress=b.next;lastTime=b.time;
 }
 if(!isDeepStrictEqual(progress,s.progress))fail();return{s,battles,records};
}
export function mirrorHistoryList(ctx:GameContext){
 if(![1,2].includes(ctx.data.type as number))fail();const type=ctx.data.type;let selected:{id:number;battle:import('./duanState.ts').DuanBattle;record:Record<string,any>}[],ranks:Map<number,number>;
 if(type===2){const masters=mirrorMasterMatches(ctx);selected=masters.matches;ranks=masters.ranks;}else{const {battles,records}=mirrorJournal(ctx);selected=battles.slice(-20).reverse().map(b=>({id:b.nonce,battle:b,record:records.get(b.nonce)!}));try{ranks=new Map(mirrorStandings(ctx).map(e=>[e.rid,e.rank]));}catch(e){ctx.world.log.error('镜像历史名次暂不可用: '+String(e));ranks=new Map();}}
 return{type,sys_type:2,list:selected.map(({id,battle:b,record:r})=>({id,match_type:1,time:b.time,role_list:duanProfiles(r,b).map((r,i)=>({result:(i===0?b.win:!b.win)?1:2,zone_id:r.zone_id,role_id:r.role_id,name:r.name,lev:r.lev,level:r.level,rank:(ranks.get(r.role_id)??0)<=32767?(ranks.get(r.role_id)??0):0,looks:r.looks}))}))};
}
export function mirrorHistoryDetail(ctx:GameContext){
 if(![1,2].includes(ctx.data.type as number))fail();const id=typeof ctx.data.id==='bigint'?Number(ctx.data.id):ctx.data.id;if(!Number.isSafeInteger(id)||Number(id)<1)fail();let b:import('./duanState.ts').DuanBattle,r:Record<string,any>;
 if(ctx.data.type===2){const match=mirrorPublicMatch(ctx,Number(id));b=match.battle;r=match.record;}else{const {battles,records}=mirrorJournal(ctx),own=battles.find(b=>b.nonce===id);if(!own)fail();b=own;r=records.get(b.nonce)!;}
 return{sys_type:2,his_list:[{loop:1,role_list:duanProfiles(r,b).map((p,i)=>({result:(i===0?b.win:!b.win)?1:2,zone_id:p.zone_id,role_id:p.role_id,name:p.name,lev:p.lev,fc:p.fc,hero_list:p.hero_list,looks:p.looks,pos_list:p.pos_list,index:1})),record_id:b.recordIds[0],time:b.time}]};
}
export function mirrorHistoryStats(ctx:GameContext){
 if(ctx.cmd===14315&&ctx.data.season_id!==1)fail();const {s,battles,records}=mirrorJournal(ctx);let wins=0,losses=0,streak=0,maxStreak=0,maxDamage=0,maxHero=0,maxPoint=battles[0]?.old.point??s.progress.point;
 for(const b of battles){if(b.win)wins++;else losses++;streak=b.win?streak+1:0;maxStreak=Math.max(maxStreak,streak);maxPoint=Math.max(maxPoint,b.next.point);for(const h of (records.get(b.nonce)!.hero_stat??[]) as any[])if(h.group===1&&Number(h.total_dmg)>maxDamage){maxDamage=Number(h.total_dmg);maxHero=Number(h.base_id);}}
 const latest=battles.at(-1),fc=latest?duanProfiles(records.get(latest.nonce)!,latest)[0].fc:0,p=ctx.session.player!;
 return{...(ctx.cmd===14315?{season_id:1}:{}),max_level:s.progress.maxLevel,max_point:maxPoint,regular_win:wins,regular_fail:losses,king_win:0,king_fail:0,max_dmg:maxDamage,max_hero_base_id:maxHero,role_id:p.rid,zone_id:p.row.zone_id,name:p.name,fc_list:fc?[{fc}]:[],level:s.progress.level,point:s.progress.point,max_win_streak:maxStreak,sys_type:2};
}
export function routeMirrorHistory(ctx:GameContext):boolean {
 if(ctx.data.sys_type!==2||![14307,14308,14314,14315].includes(ctx.cmd))return false;if(!ctx.session.player)return true;
 try{ctx.reply(ctx.cmd,ctx.cmd===14307?mirrorHistoryList(ctx):ctx.cmd===14308?mirrorHistoryDetail(ctx):mirrorHistoryStats(ctx));}catch(e){ctx.world.log.error('镜像历史查询拒绝: '+String(e));}return true;
}
