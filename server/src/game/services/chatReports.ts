/** Original12095 report receipt: actual identities, visible evidence and durable Shanghai-day quota. */
import {createHash} from 'node:crypto';import type {GameContext} from '../types.ts';
export class ChatReportError extends Error{}
const reject=(message:string):never=>{throw new ChatReportError(message);};
const names:Record<number,string>={1:'世界',4:'军团',8:'跨服',13:'招募',14:'同省',15:'攻城战',16:'阵营'};
type Evidence={id:number;channel:number;content:string;guild_id:number;realm:number;created_at:number};

function selectedEvidence(raw:string,targetName:string,rows:Evidence[]):Evidence[]{
 if(!raw)return[];let offset=0;const selected:Evidence[]=[];
 for(const row of rows){
  if(!Number.isSafeInteger(row.id)||row.id<1||!Object.hasOwn(names,row.channel)||!Number.isSafeInteger(row.created_at)||row.created_at<0||
    ![row.guild_id,row.realm].every(n=>Number.isSafeInteger(n)&&n>=0)||typeof row.content!=='string'||!row.content||row.content.length>120||/[\r\n\t]/.test(row.content))reject('聊天证据来源异常，请刷新后重试');
  const text=`[${names[row.channel]}]${targetName}：${row.content}\n`;
  if(raw.startsWith(text,offset)){selected.push({...row});offset+=text.length;}
 }
 if(offset!==raw.length||!selected.length)reject('举报证据已变化或不可见，请刷新后重新选择');
 return selected;
}

/** Identical valid submissions in the same day reuse one receipt (explicit local retry policy). */
export function submitChatReport(ctx:GameContext):number {
 const p=ctx.session.player;if(!p)reject('请先登录');
 const raw=ctx.data.id,rid=typeof raw==='bigint'?Number(raw):raw,type=ctx.data.type,content=ctx.data.content,evidence=ctx.data.evidence,now=ctx.world.now();
 if(typeof rid!=='number'||!Number.isSafeInteger(rid)||rid<1||rid===p.rid||!Number.isInteger(type)||type<1||type>6||
   typeof content!=='string'||content.length>100||typeof evidence!=='string'||Buffer.byteLength(evidence)>65535||
   !Number.isSafeInteger(now)||now<0||now>0x7fffffff)reject('举报参数无效');
 const reason=content.trim();if(!reason&&!evidence)reject('请勾选举报证据或输入理由');
 const repo=ctx.world.deps.repo,start=Math.floor((now+28800)/86400)*86400-28800,end=start+86400;
 return repo.transaction(()=>{
  const reporter=repo.getRole(p.rid),target=repo.getRole(rid);
  if(!reporter||!target||!Number.isSafeInteger(reporter.zone_id)||reporter.zone_id<1||reporter.zone_id!==p.row.zone_id||target.zone_id!==reporter.zone_id||
    ![reporter.guild_id,reporter.realm].every(n=>Number.isSafeInteger(n)&&n>=0))reject('举报对象无效');
  if(!Number.isSafeInteger(reporter.lev)||reporter.lev<20)reject('20级开启举报');
  if(typeof reporter.name!=='string'||!reporter.name||typeof target.name!=='string'||!target.name||/[\r\n\t]/.test(target.name))reject('角色资料异常，请刷新后重试');
  const latest=repo.db.get<{at:number|null}>('SELECT MAX(created_at) at FROM chat_report WHERE zone_id=? AND reporter_rid=?',reporter.zone_id,p.rid)?.at;
  if(latest!==null&&latest!==undefined&&(!Number.isSafeInteger(latest)||latest>now))reject('服务器时间早于已保存举报记录');
  const selected=selectedEvidence(evidence,target.name,evidence?repo.chatReportEvidence({zoneId:reporter.zone_id,rid,guildId:reporter.guild_id,realm:reporter.realm,now}):[]),canonical=JSON.stringify(selected);
  const fingerprint=createHash('sha256').update(JSON.stringify([1,reporter.zone_id,p.rid,rid,target.name,type,reason,selected])).digest('hex');
  const previous=repo.db.get<{id:number;target_rid:number;target_name:string;report_type:number;content:string;evidence:string;created_at:number}>(
   'SELECT id,target_rid,target_name,report_type,content,evidence,created_at FROM chat_report WHERE zone_id=? AND reporter_rid=? AND day_start=? AND fingerprint=?',reporter.zone_id,p.rid,start,fingerprint);
  const used=repo.db.get<{count:number}>('SELECT COUNT(*) count FROM chat_report WHERE zone_id=? AND reporter_rid=? AND created_at>=? AND created_at<?',reporter.zone_id,p.rid,start,end)?.count;
  if(typeof used!=='number'||!Number.isSafeInteger(used)||used<0||used>10)reject('举报次数来源异常');
  if(previous){
   if(!Number.isSafeInteger(previous.id)||previous.id<1||previous.target_rid!==rid||previous.target_name!==target.name||previous.report_type!==type||previous.content!==reason||previous.evidence!==canonical||previous.created_at<start||previous.created_at>=end)reject('举报记录来源异常');
   return previous.id;
  }
  if(used>=10)reject('每日举报上限为10次');
  const id=repo.db.run('INSERT INTO chat_report(zone_id,reporter_rid,target_rid,reporter_name,target_name,report_type,content,evidence,fingerprint,created_at,day_start) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
   reporter.zone_id,p.rid,rid,reporter.name,target.name,type,reason,canonical,fingerprint,now,start).lastInsertRowid;
  if(!Number.isSafeInteger(id)||id<1)reject('举报记录编号异常');return id;
 });
}
