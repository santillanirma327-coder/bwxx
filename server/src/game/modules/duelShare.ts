import {readFileSync} from 'node:fs';
import type {GameContext} from '../types.ts';

const policy=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/duel-share.json',import.meta.url),'utf8'));
if(![policy.keepSeconds,policy.cooldownSeconds].every(n=>Number.isSafeInteger(n)&&n>0))throw Error('Invalid duel share policy');
const tokenPattern=/^\{qiecuo_share,([1-9]\d*),([^,{}]+),([^,{}]+)\}$/;
export const hasDuelShareToken=(msg:string)=>msg.includes('{qiecuo_share');

/** Only the original live-duel initiator may publish a token built from that record's names. */
export function publishDuelChat(ctx:GameContext,entry:Record<string,any>,beforeCommit?:()=>void):void {
 const p=ctx.session.player!,token=entry.msg.match(tokenPattern),recordId=Number(token?.[1]);
 if(!token||!Number.isSafeInteger(recordId)||recordId<=0||![1,4,8].includes(entry.channel)||
    (entry.channel===4&&!p.row.guild_id))throw Error('Invalid duel share token');
 ctx.world.deps.repo.publishDuelShare({zoneId:p.row.zone_id,platform:ctx.world.deps.config.platform,
  rid:p.rid,recordId,sourceName:token[2],targetName:token[3],channel:entry.channel,
  guildId:entry.channel===4?p.row.guild_id:0,message:entry,now:ctx.world.now(),
  keepSeconds:policy.keepSeconds,cooldownSeconds:policy.cooldownSeconds},beforeCommit);
}

/** Filters expired in-memory copies too; history reads never delete publications or battle records. */
export function duelChatVisible(ctx:GameContext,entry:Record<string,any>):boolean {
 const token=entry.msg.match(tokenPattern),recordId=Number(token?.[1]);
 if(!token||!Number.isSafeInteger(recordId)||recordId<=0)return false;
 return ctx.world.deps.repo.duelSharePublished({zoneId:ctx.session.player!.row.zone_id,
  platform:ctx.world.deps.config.platform,rid:Number(entry.rid),recordId,channel:entry.channel,
  guildId:entry.channel===4?entry._guildId:0,msg:entry.msg,now:ctx.world.now()});
}
