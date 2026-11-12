/** Real text-only guild mail: one shared daily allowance, payment and every recipient commit together. */
import {createHash} from 'node:crypto';import {isDeepStrictEqual} from 'node:util';
import {Player} from '../player.ts';import type {GameContext} from '../types.ts';import type {Repo} from '../../db/repo.ts';
import type {GuildRecord} from './guildState.ts';import {GUILD_POST} from './guildState.ts';import {guildRecruitDay} from './guildRecruitState.ts';
import {assertEconomicState} from './welfareValidation.ts';import {previewPlayer} from './previewPlayer.ts';import {costRes,ResType,type WalletSave} from './wallet.ts';
const MAX=5,COST=50,TTL=15*86400;
interface Counter{version:1;createdAt:number;day:string;count:number;observed:number;receipts:string[]}
export const guildMailKey=(zone:number,guild:number,createdAt:number)=>`guild:mail:${zone}:${guild}:${createdAt}`;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const integer=(v:unknown,min=0,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
function counter(repo:Repo,zone:number,g:GuildRecord,now:number):Counter{
 if(!integer(now,0,0xffffffff-TTL)||!integer(g.createTime,0,now))throw Error('军团邮件时间异常');
 const key=guildMailKey(zone,g.id,g.createTime),raw=repo.getGlobal(key),day=guildRecruitDay(now);
 const empty:Counter={version:1,createdAt:g.createTime,day,count:0,observed:now,receipts:[]};
 if(raw===undefined){if(repo.db.get('SELECT k FROM global_kv WHERE k LIKE ? LIMIT 1',key+':receipt:%'))throw Error('军团邮件次数凭据缺失');return empty;}
 const q=JSON.parse(raw) as Counter,at=typeof q?.day==='string'?Date.parse(q.day+'T00:00:00+08:00')/1000:NaN;
 if(!q||q.version!==1||q.createdAt!==g.createTime||!integer(at,0,0xffffffff)||guildRecruitDay(at)!==q.day||q.day>day||!integer(q.count,1,MAX)||!integer(q.observed,at,now)||guildRecruitDay(q.observed)!==q.day||!Array.isArray(q.receipts)||q.receipts.length!==q.count)throw Error('军团邮件次数存档异常或时钟回拨');
 const rows=repo.db.all<{k:string;v:string}>('SELECT k,v FROM global_kv WHERE k LIKE ? ORDER BY k',key+':receipt:'+q.day+':%');
 if(rows.length!==q.count||rows.some((row,i)=>row.k!==key+':receipt:'+q.day+':'+(i+1)||hash(JSON.parse(row.v))!==q.receipts[i]))throw Error('军团邮件次数凭据异常');
 return q.day===day?structuredClone(q):empty;
}
export function guildMailCount(repo:Repo,zone:number,g:GuildRecord,now:number):number{
 try{return counter(repo,zone,g,now).count;}catch{return MAX;} // A broken/future counter must not advertise another free mail.
}
function text(value:unknown,max:number,label:string):string{
 if(typeof value!=='string')throw Error(label+'无效');const out=value.trim();
 if(!out||[...out].length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/u.test(out))throw Error(label+'为空、超长或含无效字符');return out;
}
function authority(ctx:GameContext,g:GuildRecord){
 const p=ctx.session.player!,repo=ctx.world.deps.repo,actor=repo.getRole(p.rid),stored=repo.getGuild(g.id),zone=ctx.world.deps.config.zoneId;
 if(!actor||!stored||actor.zone_id!==zone||p.row.zone_id!==zone||actor.guild_id!==g.id||p.row.guild_id!==g.id||stored.create_time!==g.createTime||stored.leader_id!==g.leaderId)throw Error('军团邮件归属已变化');
 const members=JSON.parse(stored.members);if(!members||Array.isArray(members)||!isDeepStrictEqual(members,g.members)||![GUILD_POST.vice,GUILD_POST.leader].includes(members[String(p.rid)]?.post))throw Error('没有发送军团邮件的权限或成员来源已变化');
 const rows=Object.entries(members).map(([id,m]:[string,any])=>{
  const rid=Number(id),row=repo.getRole(rid);if(!integer(rid,1)||String(rid)!==id||!m||m.rid!==rid||!integer(m.post,0,2)||!row||row.zone_id!==zone||row.guild_id!==g.id)throw Error('军团成员来源异常');return row;
 });
 if(!members[String(g.leaderId)]||members[String(g.leaderId)].post!==GUILD_POST.leader)throw Error('军团团长来源异常');
 return{actor,stored,members,recipients:rows.filter(row=>row.rid!==p.rid).map(row=>row.rid)};
}
export function sendGuildMail(ctx:GameContext,g:GuildRecord):{recipients:number[];count:number}{
 const p=ctx.session.player!,repo=ctx.world.deps.repo,now=ctx.world.now(),zone=p.row.zone_id;
 const title=text(ctx.data.title,30,'邮件标题'),content=text(ctx.data.content,200,'邮件内容'),source=authority(ctx,g);
 if(source.actor.lev<18)throw Error('18级开放军团邮件');if(!source.recipients.length)throw Error('军团暂无其他收件成员');
 const configured=ctx.world.deps.data.records<any>('guild_data','cfg').find(row=>row.remark==='军团邮件消耗元宝');if(configured?.val!==COST)throw Error('军团邮件费用配置异常');
 const key=guildMailKey(zone,g.id,g.createTime),previous=repo.getGlobal(key),q=counter(repo,zone,g,now);if(q.count>=MAX)throw Error('军团每日发送数量已达上限');
 const fee=q.count===0?0:COST;let wallet:WalletSave|undefined;
 if(fee){assertEconomicState(ctx,['wallet']);p.assertModuleSource('wallet');const view=previewPlayer(p);if(!costRes(view,ResType.gold,fee))throw Error('发送军团邮件需要50元宝');wallet=view.read<WalletSave>('wallet')!;}
 const receiptKey=key+':receipt:'+q.day+':'+(q.count+1);
 Player.commitModuleBatch(repo,wallet?[{player:p,modules:{wallet}}]:[],()=>{
  if(repo.getGlobal(key)!==previous||repo.getGlobal(receiptKey)!==undefined||!isDeepStrictEqual(authority(ctx,g),source))throw Error('军团邮件权限或次数已变化');
  const ids=source.recipients.map(rid=>repo.addMail({rid,title,content,sender:source.actor.name,items:JSON.stringify({assets:[],items:[]}),created_at:now,expire_at:now+TTL}));
  const receipt={version:1,zone,guild:g.id,createdAt:g.createTime,day:q.day,sequence:q.count+1,sender:p.rid,recipients:source.recipients,mails:ids,title,content,fee,at:now};
  repo.setGlobal(receiptKey,JSON.stringify(receipt));repo.setGlobal(key,JSON.stringify({...q,count:q.count+1,observed:now,receipts:[...q.receipts,hash(receipt)]}));
  if(counter(repo,zone,g,now).count!==q.count+1||!isDeepStrictEqual(authority(ctx,g),source))throw Error('军团邮件保存后来源异常');
  for(let i=0;i<ids.length;i++){const mail=repo.getMail(ids[i],source.recipients[i]);if(!mail||mail.title!==title||mail.content!==content||mail.sender!==source.actor.name||mail.items!==JSON.stringify({assets:[],items:[]})||mail.claim_at||mail.created_at!==now||mail.expire_at!==now+TTL)throw Error('军团邮件保存不完整');}
 });
 return{recipients:source.recipients,count:q.count+1};
}
