/** Mirror reservation/settlement journal. No regular-season or order progress is touched. */
import type {GameContext} from '../types.ts';
import type {DuanBattle} from './duanState.ts';
import {mirrorCompetition,mirrorPanel} from './duanMirrorCompetition.ts';
import {saveMirrorActivity,mirrorSource,mirrorOccurrence,mirrorEventContext,assertMirrorSave,type MirrorTeam} from './duanMirrorState.ts';
import {prepareMirrorCombat,assertMirrorCombat,mirrorMatchingPacket} from './duanMirrorCombat.ts';
import {mirrorProgress} from './duanMirrorRules.ts';
import {duanResultPacket,duanRecordHash,DUAN_LOCAL_MATCH_SECONDS} from './duanMatches.ts';
import {mirrorCutoffClosed} from './duanMirrorClock.ts';
import {grantMirrorSingleReward,saveMirrorSingleReceipt,saveMirrorSingleReservation} from './duanMirrorSingleRewards.ts';import {mirrorSingleAward} from './duanMirrorSingleRewardEvidence.ts';
function panelOpen(ctx:GameContext):boolean {const event=mirrorOccurrence(ctx),now=ctx.world.now();return now>=event.start&&now<event.end&&!mirrorCutoffClosed(ctx.world,event);}
export function startMirrorMatch(ctx:GameContext){
 return ctx.session.player!.commitMutation(()=>{
  const {save,team,competition:s,quota:q,config:c}=mirrorCompetition(ctx),now=ctx.world.now();
  if(typeof ctx.data.type!=='number'||!Number.isInteger(ctx.data.type)||ctx.data.type< -128||ctx.data.type>127||![0,1].includes(ctx.data.is_skip as number))throw Error('匹配参数异常');
  if((now+28800)%86400>=23*3600+30*60)throw Error('每日23:30后停止匹配');
  if(s.match)throw Error('已在匹配中');if(mirrorPendingResult(ctx))throw Error('请先查看上一场战斗');if(q.left<1)throw Error('挑战次数不足');
  if((s.battles?.length??0)>=65535||(s.nonce??0)>=Number.MAX_SAFE_INTEGER)throw Error('镜像战绩已达存储上限');
  const nonce=(s.nonce??0)+1,prepared=prepareMirrorCombat(ctx,nonce);assertMirrorCombat(ctx,prepared);
  if(q.freeUsed<c.free)s.quota.freeUsed++;else s.quota.paidUsed++;
  s.nonce=nonce;s.skip=ctx.data.is_skip as number;s.match={nonce,expires:now+DUAN_LOCAL_MATCH_SECONDS,skip:s.skip,prepared};saveMirrorActivity(ctx,save,team);saveMirrorSingleReservation(ctx.session.player!.repo,prepared.mirrorReward);return s;
 });
}
export function cancelMirrorMatch(ctx:GameContext):void {
 ctx.session.player!.commitMutation(()=>{
  const {save,team,competition:s}=mirrorCompetition(ctx);if(!s.match)throw Error('当前未在匹配');assertMirrorCombat(ctx,s.match.prepared);
  if(ctx.world.now()>=s.match.expires)throw Error('战斗已开始');delete s.match;saveMirrorActivity(ctx,save,team);
 });
}
export function skipMirrorMatch(ctx:GameContext):void {
 if(![0,1].includes(ctx.data.is_skip as number))throw Error('跳过参数异常');
 ctx.session.player!.commitMutation(()=>{const {save,team,competition:s}=mirrorCompetition(ctx);s.skip=ctx.data.is_skip as number;if(s.match){assertMirrorCombat(ctx,s.match.prepared);s.match.skip=s.skip;}saveMirrorActivity(ctx,save,team);});
}
export function settleMirrorMatch(ctx:GameContext,nonce?:number):DuanBattle|undefined {
 const m=mirrorSource(ctx)?.events[mirrorOccurrence(ctx).id]?.competition?.match;if(!m||nonce!==undefined&&nonce!==m.nonce||ctx.world.now()<m.expires)return;
 return ctx.session.player!.commitMutation(()=>{
  const p=ctx.session.player!,{save,team,competition:s}=mirrorCompetition(ctx,true),m=s.match!;assertMirrorCombat(ctx,m.prepared);const prepared=m.prepared,old=structuredClone(s.progress),next=mirrorProgress(ctx.world.deps.data,old,prepared.result);
  grantMirrorSingleReward(ctx,prepared.mirrorReward);
  const record=prepared.records[0],id=p.repo.insertBattleRecord(p.row.zone_id,p.rid,record as unknown as Record<string,unknown>);
  const battle:DuanBattle={nonce:m.nonce,kind:1,opponentId:prepared.opponentId,time:record.start_time,recordIds:[id],recordHashes:[duanRecordHash(record)],old,next:structuredClone(next),win:prepared.result.win};
  if(prepared.mirrorReward)battle.mirrorReward=structuredClone(prepared.mirrorReward);
  s.progress=next;s.battles??=[];s.battles.push(battle);s.playback={nonce:m.nonce,seen:[]};delete s.match;saveMirrorActivity(ctx,save,team);saveMirrorSingleReceipt(p.repo,{id:prepared.event,start:prepared.start,end:prepared.end},battle);return battle;
 });
}
export const mirrorResultPacket=(b:DuanBattle,ids=b.recordIds)=>({...duanResultPacket(b,ids),award:mirrorSingleAward(b.mirrorReward),sys_type:2});
export function mirrorPendingResult(ctx:GameContext){
 const saved=mirrorSource(ctx),events=Object.entries(saved?.events??{}).sort((a,b)=>a[1].end-b[1].end||a[0].localeCompare(b[0]));
 for(const [,event]of events){const s=event.competition,d=s?.playback;if(!d)continue;
  const b=s.battles?.find(b=>b.nonce===d.nonce);if(!b)throw Error('镜像实战投递来源异常');const ids=b.recordIds.filter(id=>!d.seen.includes(id));if(ids.length)return mirrorResultPacket(b,ids);
 }
}
/** History is read-only and remains owned after event expiry. Live delivery commits acknowledgment first. */
export function mirrorOwnedRecord(ctx:GameContext,id:number,eventId:string,team:MirrorTeam,b:DuanBattle):Record<string,any> {
 const p=ctx.session.player!,owner=p.repo.db.get<{rid:number}>('SELECT rid FROM battle_record WHERE zone_id=? AND id=?',p.row.zone_id,id),record=p.repo.getBattleRecord(p.row.zone_id,id) as Record<string,any>|undefined;
 if(owner?.rid!==p.rid||!b.recordIds.includes(id)||!record||record.type!==18||record.duan?.owner!==p.rid||record.duan?.nonce!==b.nonce||record.mirror?.event!==eventId||record.mirror?.start!==team.start||record.mirror?.end!==team.end||duanRecordHash(record)!==b.recordHashes[b.recordIds.indexOf(id)])throw Error('镜像战报来源异常');
 return record;
}
export function replayMirrorRecord(ctx:GameContext,id:number,history=false):Record<string,unknown> {
 if(!Number.isSafeInteger(id)||id<1)throw Error('镜像战报编号异常');const p=ctx.session.player!,saved=mirrorSource(ctx);
 const entry=Object.entries(saved?.events??{}).find(([,e])=>e.competition?.battles?.some(b=>b.recordIds.includes(id))),eventId=entry?.[0],team=entry?.[1],s=team?.competition,b=s?.battles?.find(b=>b.recordIds.includes(id));
 if(!eventId||!team||!s||!b)throw Error('战报不存在或无权查看');
 const record=mirrorOwnedRecord(ctx,id,eventId,team,b);
 const delivery=!history&&s.playback?.nonce===b.nonce&&!s.playback.seen.includes(id);
 if(delivery)p.commitMutation(()=>{const next=structuredClone(mirrorSource(ctx)!),c=next.events[eventId].competition!;if(c.playback?.nonce!==b.nonce)throw Error('镜像实战投递已变化');c.playback.seen.push(id);assertMirrorSave(next,mirrorSource(ctx));p.set('kfLolMirror',next);});
 return{...record,type:delivery?18:105,record_type:0,is_skip:delivery?(s.skip??0):0};
}
export function sendMirrorReplay(ctx:GameContext):void {
 const id=Number(ctx.data.record_id);let record:Record<string,unknown>;
 try{record=replayMirrorRecord(ctx,id);}catch(e){ctx.world.log.error(String(e));ctx.session.send(14318,{res:0,msg:'战报不存在或无权查看',record_id:Number.isSafeInteger(id)&&id>0?id:0});return;}
 ctx.session.send(14318,{res:1,msg:'',record_id:id});ctx.session.send(14002,record);
}
type Scheduler=(action:()=>void,delay:number)=>(()=>void);
/** Owns mirror timers only; regular match timers and order notices remain independent. */
export class MirrorMatchController {
 private timers=new WeakMap<GameContext['world'],Map<string,()=>void>>();
 private schedule:Scheduler;constructor(schedule:Scheduler){this.schedule=schedule;}
 route(ctx:GameContext):boolean {
  if(ctx.data.sys_type!==2||![14301,14302,14303,14304,14319].includes(ctx.cmd))return false;if(!ctx.session.player)return true;
  const notify=(action:()=>void)=>this.notify(ctx,action);
  if([14301,14303].includes(ctx.cmd)){
   try{const open=panelOpen(ctx),available=open||!!mirrorSource(ctx)?.events[mirrorOccurrence(ctx).id]?.competition?.match,completed=available?this.sync(ctx):false;
    if(ctx.cmd===14301){if(open)notify(()=>ctx.reply(14301,mirrorPanel(ctx)));if(!completed){const packet=mirrorPendingResult(ctx);if(packet)notify(()=>ctx.reply(14306,packet));}}else if(open)notify(()=>ctx.reply(14303,mirrorMatchingPacket(ctx)));
   }catch(e){ctx.world.log.error('镜像查询拒绝: '+String(e));this.pending(ctx);}return true;
  }
  try{
   if(ctx.cmd===14302){const s=startMirrorMatch(ctx);notify(()=>ctx.reply(14302,{res:1,msg:'',type:1,is_skip:s.match!.skip,sys_type:2}));notify(()=>ctx.reply(14309,{match_status:1,sys_type:2}));notify(()=>ctx.reply(14303,mirrorMatchingPacket(ctx)));}
   else{if(ctx.cmd===14319)cancelMirrorMatch(ctx);else skipMirrorMatch(ctx);notify(()=>ctx.reply(ctx.cmd,{res:1,msg:'',sys_type:2,...(ctx.cmd===14304?{is_skip:ctx.data.is_skip}:{})}));if(ctx.cmd===14319)notify(()=>ctx.reply(14309,{match_status:0,sys_type:2}));}
  }catch(e){ctx.world.log.error('镜像操作拒绝: '+String(e));ctx.reply(ctx.cmd,{res:0,msg:e instanceof Error?e.message:'保存失败，请重试',sys_type:2,...(ctx.cmd===14302?{type:0,is_skip:ctx.data.is_skip===1?1:0}:ctx.cmd===14304?{is_skip:ctx.data.is_skip===1?1:0}:{})});return true;}
  notify(()=>ctx.reply(14301,mirrorPanel(ctx)));notify(()=>this.arm(ctx));return true;
 }
 onEnter(ctx:GameContext):void {
  const event=mirrorOccurrence(ctx),own={...ctx,data:{sys_type:2}};
  try{const open=panelOpen(own),available=open||!!mirrorSource(own)?.events[event.id]?.competition?.match;
   const completed=available?this.sync(own):false;if(open)this.notify(own,()=>own.reply(14301,mirrorPanel(own)));if(!completed)this.pending(own);
  }catch(e){ctx.world.log.error('镜像登录恢复失败: '+String(e));this.pending(own);}
 }
 private sync(ctx:GameContext,nonce?:number):boolean {
  const battle=settleMirrorMatch(ctx,nonce);if(battle){const event=mirrorOccurrence(ctx),current=mirrorOccurrence({...ctx});
   if(event.id===current.id){if(panelOpen(ctx))this.notify(ctx,()=>ctx.reply(14301,mirrorPanel(ctx)));this.notify(ctx,()=>ctx.reply(14309,{match_status:0,sys_type:2}));}this.pending(ctx);
  }this.arm(ctx);return!!battle;
 }
 private arm(ctx:GameContext):void {
  const world=ctx.world,rid=ctx.session.player!.rid,event=mirrorOccurrence(ctx),key=rid+':'+event.id;let timers=this.timers.get(world);if(!timers){timers=new Map();this.timers.set(world,timers);}timers.get(key)?.();timers.delete(key);
  const m=mirrorSource(ctx)?.events[event.id]?.competition?.match;if(!m)return;const nonce=m.nonce;
  timers.set(key,this.schedule(()=>{timers!.delete(key);const session=world.getOnline?.(rid);if(!session?.player)return;const next=mirrorEventContext({world,session,cmd:14301,data:{sys_type:2},reply:(id,data)=>session.send(id,data)},event);
   try{this.sync(next,nonce);}catch(e){world.log.error('镜像自动结算失败，保留快照: '+String(e));this.notify(next,()=>this.arm(next));}
  },Math.max(1000,Math.min(60000,(m.expires-world.now())*1000))));
 }
 private pending(ctx:GameContext):void {try{const packet=mirrorPendingResult(ctx);if(packet)this.notify(ctx,()=>ctx.reply(14306,packet));}catch(e){ctx.world.log.error('镜像待播来源拒绝: '+String(e));}}
 private notify(ctx:GameContext,action:()=>void):void{try{action();}catch(e){ctx.world.log.error('镜像已保存，通知失败: '+String(e));}}
}
