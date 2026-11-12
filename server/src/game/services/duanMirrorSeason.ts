/** One activity-end mail, with independent role/global receipts and actual battle evidence. */
import {createHash} from 'node:crypto';
import type {GameContext} from '../types.ts';import type {World} from '../world.ts';
import {mirrorSource,mirrorOccurrence,mirrorEventContext,saveMirrorActivity,type MirrorTeam} from './duanMirrorState.ts';
import {observeMirrorCutoff} from './duanMirrorClock.ts';
import {settleMirrorMatch} from './duanMirrorMatches.ts';import {mirrorJournal} from './duanMirrorHistory.ts';
import {duanGains} from './duanRules.ts';import {labelToAttr,resourceLabelOfItem} from './attrs.ts';
import {prepareMailItem} from './mailItems.ts';import {pushMailList} from '../modules/mail.ts';
const hash=(raw:string)=>createHash('sha256').update(raw).digest('hex');
const fail=():never=>{throw Error('镜像活动结算收据或战报来源异常，请保留原档修复');};
export const mirrorReceiptKey=(ctx:GameContext,event:string)=>`mirror:settlement:${ctx.session.player!.row.zone_id}:${ctx.session.player!.rid}:${event}`;
function receipt(ctx:GameContext,id:string,team:MirrorTeam):void {
 const p=ctx.session.player!,r=team.competition?.settlement,global=p.repo.getGlobal(mirrorReceiptKey(ctx,id));
 if(!r){if(global!==undefined)fail();return;}
 const mail=p.repo.getMail(r.mailId,p.rid),owner=p.repo.db.get<{rid:number}>('SELECT rid FROM mail WHERE id=?',r.mailId);
 if(global!==JSON.stringify(r)||owner&&owner.rid!==p.rid||mail&&hash(mail.items)!==r.attachmentHash)fail();
}
/** Mail claims must not turn a changed system attachment into a new promise. No unrelated mail is rewritten. */
export function assertMirrorMailReceipts(ctx:GameContext,ids:readonly number[]):void {
 const selected=new Set(ids),saved=mirrorSource(ctx);for(const [id,team]of Object.entries(saved?.events??{}))if(team.competition?.settlement&&selected.has(team.competition.settlement.mailId))receipt(ctx,id,team);
}
function attachment(ctx:GameContext,level:number):string {
 const ds=duanGains(ctx.world.deps.data,ctx.world.deps.data.record<Record<string,unknown>>('act_kfdan_data','2',level)?.blance_award);if(!ds.length)fail();
 const assets=new Map<number,number>(),items:{base_id:number;bind:number;quantity:number}[]=[];
 for(const d of ds){const label=resourceLabelOfItem(d.base_id!),type=label&&labelToAttr(label);
  if(label){if(type===undefined||type>=0)fail();const count=(assets.get(type)??0)+d.num!;if(!Number.isSafeInteger(count)||count>0xffffffff)fail();assets.set(type,count);}
  else{const item={base_id:d.base_id!,bind:d.bind??1,quantity:d.num!};prepareMailItem(ctx,item);items.push(item);}
 }
 return JSON.stringify({assets:[...assets].map(([type,val])=>({type,val})),items});
}
/** Closing a real reserved fight is independent of its mail. A failed mail never erases the earned result. */
export function settleMirrorPersonalEvents(ctx:GameContext):number[] {
 const p=ctx.session.player;if(!p)return[];const source=mirrorSource(ctx);if(!source)return[];const now=ctx.world.now(),ids:number[]=[];
 observeMirrorCutoff(ctx.world,mirrorOccurrence(ctx));
 const events=Object.entries(source.events).sort((a,b)=>a[1].end-b[1].end||a[0].localeCompare(b[0]));
 for(const [id,original]of events){
  receipt(ctx,id,original);if(original.competition?.settlement){observeMirrorCutoff(ctx.world,{id,start:original.start,end:original.end},true);continue;}if(now<original.end)continue;
  observeMirrorCutoff(ctx.world,{id,start:original.start,end:original.end});
  const own=mirrorEventContext(ctx,{id,start:original.start,end:original.end});
  if(original.competition?.match){if(now<original.competition.match.expires)continue;settleMirrorMatch(own);}
  const before=mirrorSource(own)!.events[id];if(!before.competition?.battles?.length)continue;
  const mailId=p.commitMutation(()=>{
   const saved=structuredClone(mirrorSource(own)!),team=saved.events[id],s=team.competition!;receipt(own,id,team);if(s.settlement)return undefined;if(s.match)throw Error('请先完成镜像活动截止前已配对的比赛');
   const {s:earned}=mirrorJournal(own),level=earned.progress.level,items=attachment(own,level),name=ctx.world.deps.data.record<{name:string}>('act_kfdan_data','2',level)?.name;if(!name)fail();
   const mailId=p.repo.addMail({rid:p.rid,title:'镜像段位赛结算奖励',content:`镜像段位赛活动已结束，您的最终段位为${name}。请领取对应奖励。`,sender:'系统',items,created_at:now,expire_at:now+15*86400});
   s.settlement={cutoff:team.end,level,mailId,attachmentHash:hash(items)};p.repo.setGlobal(mirrorReceiptKey(own,id),JSON.stringify(s.settlement));saveMirrorActivity(own,saved,team);return mailId;
  });
  if(mailId!==undefined)ids.push(mailId);
 }
 if(ids.length)p.afterCommit(()=>{try{pushMailList(ctx.world,p.rid);}catch(e){ctx.world.log.error('镜像奖励邮件已保存，通知失败: '+String(e));}});return ids;
}
/** Sweep existing saves only; one malformed role never prevents another role's valid event closure. */
export function settleMirrorWorld(world:World):boolean {
 observeMirrorCutoff(world,mirrorOccurrence({world} as GameContext));
 const {repo,config}=world.deps,rows=repo.db.all<{rid:number}>("SELECT m.rid FROM role_module m JOIN role r ON r.rid=m.rid WHERE m.module='kfLolMirror' AND r.zone_id=? ORDER BY m.rid",config.zoneId);let failed=false;
 for(const {rid}of rows)try{const row=repo.getRole(rid);if(!row)continue;const online=world.getOnline(rid),live=online?.player&&!online.isClosed?online:undefined,player=live?.player??world.createPlayer(row);
  settleMirrorPersonalEvents({world,session:live??{world,player},cmd:14301,data:{sys_type:2},reply(){}} as GameContext);
 }catch(e){failed=true;world.log.error(`镜像活动结算待重试 rid=${rid}: ${String(e)}`);}return!failed;
}
