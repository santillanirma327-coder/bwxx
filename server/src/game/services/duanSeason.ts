/** Personal half/end rank awards. Current progress is never substituted for an earlier cutoff. */
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {GameContext} from '../types.ts';
import {duanState,duanSave,type DuanSnapshot} from './duanState.ts';
import {duanGains} from './duanRules.ts';
import {duanRecordHash,settleDuanMatch} from './duanMatches.ts';
import {labelToAttr,resourceLabelOfItem} from './attrs.ts';
import {pushMailList} from '../modules/mail.ts';
import type {World} from '../world.ts';
import {settleDuanLegends} from './duanRanking.ts';
const fail=():never=>{throw Error('段位赛赛季结算来源异常，请保留原档修复');};
const hash=(raw:string)=>createHash('sha256').update(raw).digest('hex');
const receiptKey=(rid:number,season:number,key:'half'|'end')=>`duan:settlement:${rid}:${season}:${key}`;
const cutoffText=(at:number)=>new Date((at+28800)*1000).toISOString().slice(0,16).replace('T',' ');
function progressAt(ctx:GameContext,s:DuanSnapshot,cutoff:number):DuanSnapshot['progress'] {
 const battles=[...(s.battles??[])].sort((a,b)=>a.nonce-b.nonce);
 if(battles.length!==s.order.played)fail();let progress=battles[0]?.old??s.progress,atCutoff=progress,lastTime=s.season.start,wins=0;
 if(s.initialLevel!==undefined&&progress.level!==s.initialLevel)fail();
 for(const b of battles){
  if(b.time<lastTime||!isDeepStrictEqual(b.old,progress))fail();lastTime=b.time;
  let ourTeam=1,foeTeam=1;
  for(const [index,id]of b.recordIds.entries()){
   const repo=ctx.session.player!.repo,owner=repo.db.get<{rid:number}>('SELECT rid FROM battle_record WHERE zone_id=? AND id=?',ctx.session.player!.row.zone_id,id),r=repo.getBattleRecord(ctx.session.player!.row.zone_id,id) as Record<string,any>|undefined;
   if(owner?.rid!==ctx.session.player!.rid||!r||r.type!==18||!Array.isArray(r.round_list)||!r.round_list.length||![0,1].includes(r.result)||duanRecordHash(r)!==b.recordHashes[index]||!isDeepStrictEqual(r.duan,{owner:ctx.session.player!.rid,nonce:b.nonce,season:s.season.id,kind:b.kind,index:index+1,ourTeam,foeTeam}))fail();
   if(r.result===1)foeTeam++;else ourTeam++;
  }
  if(ourTeam<=b.kind&&foeTeam<=b.kind||b.win!==(foeTeam>b.kind))fail();if(b.win)wins++;
  progress=b.next;if(b.time<cutoff)atCutoff=progress;
 }
 if(!isDeepStrictEqual(progress,s.progress)||wins!==s.order.wins)fail();return structuredClone(atCutoff);
}
function attachment(ctx:GameContext,level:number):string {
 const row=ctx.world.deps.data.record<Record<string,unknown>>('kfdan_data','2',level),ds=duanGains(ctx.world.deps.data,row?.new_blance_award);
 if(!ds.length)fail();const assets=new Map<number,number>(),items:{base_id:number;bind:number;quantity:number}[]=[];
 for(const d of ds){const label=resourceLabelOfItem(d.base_id!),type=label&&labelToAttr(label);if(label){if(type===undefined||type>=0)fail();const num=(assets.get(type)??0)+d.num!;if(!Number.isSafeInteger(num)||num>0xffffffff)fail();assets.set(type,num);}else items.push({base_id:d.base_id!,bind:d.bind??1,quantity:d.num!});}
 return JSON.stringify({assets:[...assets].map(([type,val])=>({type,val})),items});
}
function checkReceipts(ctx:GameContext,s:DuanSnapshot):void {
 const p=ctx.session.player!;
 for(const key of ['half','end'] as const){const receipt=s.settlements?.[key],global=p.repo.getGlobal(receiptKey(p.rid,s.season.id,key));if(!receipt){if(global!==undefined||s[key==='half'?'settledHalf':'settledEnd'])fail();continue;}const mail=p.repo.getMail(receipt.mailId,p.rid);if(global!==JSON.stringify(receipt)||mail&&hash(mail.items)!==receipt.attachmentHash)fail();}
}
/** At least one actual ranked match before the cutoff qualifies a player. */
export function settleDuanPersonalSeason(ctx:GameContext):number[] {
 const p=ctx.session.player!;
 if(p.read('kfLol')===undefined){duanState(ctx);return[];}
 const projected=duanState(ctx),now=ctx.world.now(),snapshots=[...projected.archive,projected];
 for(const s of snapshots)checkReceipts(ctx,s);
 const eligible=(s:DuanSnapshot,save:typeof projected,key:'half'|'end')=>{
  const cutoff=s.season[key];if(s.observedAt!==undefined&&s.observedAt>=cutoff)return false;
  if(s.order.played!==(s.battles?.length??0)&&now>=cutoff)fail();
  return !!s.battles?.some(b=>b.time<cutoff)||s.season.id===save.season.id&&!!save.match&&save.match.prepared.records[0].start_time<cutoff;
 };
 const due=snapshots.some(s=>now>=s.season.half&&!s.settledHalf&&eligible(s,projected,'half')||now>=s.season.end&&!s.settledEnd&&eligible(s,projected,'end'));if(!due)return[];
 const ids=p.commitMutation(()=>{
  const s=duanState(ctx),ids:number[]=[];
  for(const period of [...s.archive,s])for(const key of ['half','end'] as const){
   const flag=key==='half'?'settledHalf':'settledEnd',cutoff=period.season[key];if(now<cutoff||period[flag]||!eligible(period,s,key))continue;
   if(s.match&&period.season.id===s.season.id&&s.match.prepared.records[0].start_time<cutoff)throw Error('请先结算跨越赛季边界的比赛');
   const storage=receiptKey(p.rid,period.season.id,key);if(p.repo.getGlobal(storage)!==undefined)fail();
   const level=progressAt(ctx,period,cutoff).level,items=attachment(ctx,level),name=ctx.world.deps.data.record<{name:string}>('kfdan_data','2',level)?.name;
   if(!name)fail();
   const mailId=p.repo.addMail({rid:p.rid,title:`段位赛第${period.season.id}季${key==='half'?'上半':'下半'}结算奖励`,content:`截至${cutoffText(cutoff)}（北京时间），您的段位为${name}。`,sender:'系统',items,created_at:now,expire_at:now+15*86400});
   period[flag]=true;period.settlements??={};period.settlements[key]={cutoff,level,mailId,attachmentHash:hash(items)};ids.push(mailId);
   p.repo.setGlobal(storage,JSON.stringify(period.settlements[key]));
  }
  duanSave(ctx,s);return ids;
 });
 if(ids.length)p.afterCommit(()=>{try{pushMailList(ctx.world,p.rid);}catch(error){ctx.world.log.error(`段位赛季奖励邮件已保存，通知失败: ${String(error)}`);}});return ids;
}

/** Sweep only existing ranked saves. A malformed player never delays other players' mail. */
export function settleDuanWorld(world:World):boolean {
 const {repo,config}=world.deps;let failed=false;
 const rows=repo.db.all<{rid:number}>("SELECT m.rid FROM role_module m JOIN role r ON r.rid=m.rid WHERE m.module='kfLol' AND r.zone_id=? ORDER BY m.rid",config.zoneId);
 for(const {rid} of rows)try{
  const row=repo.getRole(rid);if(!row)continue;
  const online=world.getOnline(rid),live=online?.player&&!online.isClosed?online:undefined,player=live?.player??world.createPlayer(row);
  const ctx={world,session:live??{player,world},cmd:14301,data:{sys_type:1},reply(){}} as GameContext;
  // Online timers own live battle notifications. Offline matches still count at their original cutoff.
  if(!live)settleDuanMatch(ctx);
  settleDuanPersonalSeason(ctx);
 }catch(error){failed=true;world.log.error(`段位赛结算待重试 rid=${rid}：${String(error)}`);}
 if(!failed)try{settleDuanLegends(world);}catch(error){failed=true;world.log.error(`段位赛前六与称号结算待重试：${String(error)}`);}
 return !failed;
}
