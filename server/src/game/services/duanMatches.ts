/** One durable match reservation, one settlement journal. Protocol/timer effects belong to the caller. */
import {createHash} from 'node:crypto';
import type {GameContext} from '../types.ts';
import {duanState,duanSave,type DuanBattle,type DuanSave} from './duanState.ts';
import {duanConfig,duanQuota,duanProgress,duanAdvList} from './duanRules.ts';
import {prepareDuanCombat,assertDuanCombat} from './duanCombat.ts';
import {duanMasterRecord} from './duanRanking.ts';
import {saveDuanSingleReservation,grantDuanSingleReward,saveDuanSingleReceipt} from './duanSingleRewards.ts';import {duanSingleAward} from './duanSingleRewardEvidence.ts';

export const DUAN_LOCAL_MATCH_SECONDS=3;
export const duanRecordHash=(record:unknown)=>createHash('sha256').update(JSON.stringify(record,(_key,v)=>typeof v==='bigint'?v.toString():v)).digest('hex');
function checkMatch(ctx:GameContext,s:DuanSave):void {
 const m=s.match;if(!m?.prepared||m.nonce!==m.prepared.nonce||m.kind!==m.prepared.kind||m.opponentId!==m.prepared.opponentId||m.nonce!==s.lastNonce)throw Error('段位赛匹配来源异常');
 assertDuanCombat(m.prepared,ctx,s);
}
export function startDuanMatch(ctx:GameContext):DuanSave {
 const p=ctx.session.player!;return p.commitMutation(()=>{
  const s=duanState(ctx),now=ctx.world.now(),c=duanConfig(ctx.world.deps.data),q=duanQuota(s.quota,now,c.free,c.buy);
  // Original KfMatUi sends its pre-match field_end_time (0) as the type hint.
  if(typeof ctx.data.type!=='number'||!Number.isInteger(ctx.data.type)||ctx.data.type< -128||ctx.data.type>127||![0,1].includes(ctx.data.is_skip as number))throw Error('匹配参数异常');
  if((now+28800)%86400>=23*3600+30*60)throw Error('每日23:30后停止匹配');
  if(s.match)throw Error('已在匹配中');if(q.left<1)throw Error('挑战次数不足');
  if(now<Math.max(s.observedAt??s.season.start,s.battles?.at(-1)?.time??s.season.start))throw Error('服务器时间早于段位赛已记录的时间');
  if(s.order.played>=65535)throw Error('本赛季战绩已达存储上限');
  const nonce=(s.lastNonce??0)+1,prepared=prepareDuanCombat(ctx,s,nonce);assertDuanCombat(prepared,ctx,s);
  const counter=prepared.kind===2?prepared.result.win?'kingWins':'kingLosses':prepared.result.win?'wins':'losses';
  if(s.stats[counter]>=(prepared.kind===2?255:65535))throw Error('本赛季战绩已达存储上限');
  if(q.freeUsed<c.free)s.quota.freeUsed++;else s.quota.paidUsed++;
  s.lastNonce=nonce;s.skip=ctx.data.is_skip as number;s.match={nonce,kind:prepared.kind,opponentId:prepared.opponentId,expires:now+DUAN_LOCAL_MATCH_SECONDS,skip:s.skip,prepared};
  duanSave(ctx,s);saveDuanSingleReservation(p.repo,prepared.singleReward);return s;
 });
}
/** An opponent has already been paired, so cancellation does not refund that match opportunity. */
export function cancelDuanMatch(ctx:GameContext):void {
 ctx.session.player!.commitMutation(()=>{const s=duanState(ctx);checkMatch(ctx,s);if(ctx.world.now()>=s.match!.expires)throw Error('战斗已开始');delete s.match;duanSave(ctx,s);});
}
export function skipDuanMatch(ctx:GameContext):void {
 ctx.session.player!.commitMutation(()=>{if(![0,1].includes(ctx.data.is_skip as number))throw Error('跳过参数异常');const s=duanState(ctx);s.skip=ctx.data.is_skip as number;if(s.match){checkMatch(ctx,s);s.match.skip=s.skip;}duanSave(ctx,s);});
}
export function settleDuanMatch(ctx:GameContext,nonce?:number):DuanBattle|undefined {
 const p=ctx.session.player!,projected=duanState(ctx);if(!projected.match||nonce!==undefined&&projected.match.nonce!==nonce||ctx.world.now()<projected.match.expires)return;
 return p.commitMutation(()=>{
  const s=duanState(ctx);checkMatch(ctx,s);const match=s.match!,prepared=match.prepared!,old=structuredClone(s.progress),next=duanProgress(ctx.world.deps.data,old,prepared.result);
  grantDuanSingleReward(ctx,prepared.singleReward);
  const recordIds=prepared.records.map(record=>p.repo.insertBattleRecord(p.row.zone_id,p.rid,record as unknown as Record<string,unknown>));
  const battle:DuanBattle={nonce:match.nonce,kind:prepared.kind,opponentId:prepared.opponentId,time:prepared.records[0].start_time,recordIds,recordHashes:prepared.records.map(duanRecordHash),old,next:structuredClone(next),win:prepared.result.win};
  if(prepared.singleReward)battle.singleReward=structuredClone(prepared.singleReward);
  s.progress=next;s.order.played++;if(battle.win)s.order.wins++;
  const key=battle.kind===2?battle.win?'kingWins':'kingLosses':battle.win?'wins':'losses';s.stats[key]++;
  s.stats.streak=battle.win?s.stats.streak+1:0;s.stats.maxStreak=Math.max(s.stats.maxStreak,s.stats.streak);s.stats.maxPoint=Math.max(s.stats.maxPoint,next.point);
  const damage=new Map<number,{base:number;damage:number}>();for(const r of prepared.records)for(const h of r.hero_stat??[])if(h.group===1&&Number(h.id)>0){const n=damage.get(Number(h.id))??{base:Number(h.base_id),damage:0};n.damage+=Number(h.total_dmg);damage.set(Number(h.id),n);}
  for(const {base,damage:total}of damage.values())if(total>s.stats.maxDamage){s.stats.maxDamage=total;s.stats.maxHero=base;}
  s.records.push(...recordIds);s.battles??=[];s.battles.push(battle);s.playback={nonce:match.nonce,seen:[]};delete s.match;duanSave(ctx,s);saveDuanSingleReceipt(p.repo,s,battle);return battle;
 });
}
export function duanResultPacket(b:DuanBattle,ids=b.recordIds){return{result:b.win?1:2,record_ids:ids.map(id=>({id})),old_level:b.old.level,new_level:b.next.level,old_exp:b.old.exp,new_exp:b.next.exp,old_point:b.old.point,new_point:b.next.point,old_cache_exp:b.old.cache,new_cache_exp:b.next.cache,adv_res_list:duanAdvList(b.next.adv),award:duanSingleAward(b.singleReward),match_type:b.kind,sys_type:1};}
export function duanPendingResult(ctx:GameContext):ReturnType<typeof duanResultPacket>|undefined {
 const s=duanState(ctx),delivery=s.playback;if(!delivery)return;const b=[...(s.battles??[]),...s.archive.flatMap(a=>a.battles??[])].find(b=>b.nonce===delivery.nonce);if(!b)return;
 const ids=b.recordIds.filter(id=>!delivery.seen.includes(id));return ids.length?duanResultPacket(b,ids):undefined;
}
/** Ranked14318 owns its references, database owner, type and exact recorded content. Never settles a battle. */
export function replayDuanRecord(ctx:GameContext,id:number,history=false):Record<string,unknown> {
 if(!Number.isSafeInteger(id)||id<1)throw Error('战报编号异常');const p=ctx.session.player!,s=duanState(ctx),snapshots=[s,...s.archive];
 const snapshot=snapshots.find(a=>a.battles?.some(b=>b.recordIds.includes(id))),battle=snapshot?.battles?.find(b=>b.recordIds.includes(id));
 if(!snapshot||!battle){if(history)return duanMasterRecord(ctx,id);throw Error('战报不存在或无权查看');}
 const owner=p.repo.db.get<{rid:number}>('SELECT rid FROM battle_record WHERE zone_id=? AND id=?',p.row.zone_id,id),record=p.repo.getBattleRecord(p.row.zone_id,id) as Record<string,any>|undefined,index=battle.recordIds.indexOf(id);
 if(owner?.rid!==p.rid||!record||record.type!==18||record.duan?.owner!==p.rid||record.duan?.nonce!==battle.nonce||record.duan?.season!==snapshot.season.id||duanRecordHash(record)!==battle.recordHashes[index])throw Error('段位赛战报来源异常');
 const delivery=!history&&s.playback?.nonce===battle.nonce&&!s.playback.seen.includes(id);
 if(delivery)p.commitMutation(()=>{const next=duanState(ctx);if(!next.playback||next.playback.nonce!==battle.nonce)throw Error('段位赛回放状态已变化');next.playback.seen.push(id);duanSave(ctx,next);});
 return{...record,type:delivery?18:101,record_type:0,is_skip:delivery?(s.skip??0):0};
}
/** Shared14318 route. DragonArena keeps the sole protocol registration for both actual battle types. */
export function sendDuanReplay(ctx:GameContext):void {
 const id=Number(ctx.data.record_id);let record:Record<string,unknown>;
 try{record=replayDuanRecord(ctx,id);}catch(error){ctx.world.log.error(`段位赛回放拒绝: ${String(error)}`);ctx.session.send(14318,{res:0,msg:'战报不存在或无权查看',record_id:Number.isSafeInteger(id)&&id>0?id:0});return;}
 ctx.session.send(14318,{res:1,msg:'',record_id:id});ctx.session.send(14002,record);
}
