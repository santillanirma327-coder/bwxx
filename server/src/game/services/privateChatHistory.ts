/** Accepted private messages have two SQL-owned copies, never public moderation evidence. */
import fs from 'node:fs';import {randomUUID} from 'node:crypto';import {isDeepStrictEqual} from 'node:util';import type {GameContext} from '../types.ts';import type {Schema} from '../../net/codec.ts';import {encodeFrame,decode,ByteReader} from '../../net/codec.ts';import {friendStateKey} from './friendState.ts';
const standardSchema=JSON.parse(fs.readFileSync(new URL('../../../data/protocol/recv.json',import.meta.url),'utf8'))[10402] as Schema;
const reject=():never=>{throw Error('私聊历史来源或参数异常');};
const validTime=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=0xffffffff;
const validRid=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
type Stored={id:number;message_key:string;zone_id:number;platform:string;owner_rid:number;peer_rid:number;sender_rid:number;target_rid:number;packet:string;created_at:number};

function owner(ctx:GameContext){
 const p=ctx.session.player;if(!p)reject();const row=ctx.world.deps.repo.getRole(p.rid);
 if(!row||!validRid(row.zone_id)||row.zone_id!==p.row.zone_id||typeof ctx.world.deps.config.platform!=='string'||!ctx.world.deps.config.platform)reject();
 return row;
}
function preflight(ctx:GameContext,packet:Record<string,unknown>):void {
 const protocol=ctx.world.deps.protocol,schema=typeof protocol.recvSchema==='function'?protocol.recvSchema(10402):standardSchema;
 if(!schema)reject();const frame=encodeFrame(10402,schema,packet,{fillDefaults:false});
 // The shared writer intentionally clamps numeric fields. A saved transcript must
 // round-trip exactly, so it cannot later repaint coerced identities or profiles.
 if(!isDeepStrictEqual(decode(schema,new ByteReader(frame.subarray(6))),packet))reject();
}
function permission(ctx:GameContext,zone:number,a:number,b:number):void {
 const raw=ctx.world.deps.repo.getGlobal(friendStateKey(zone));if(raw===undefined)return;
 const value=JSON.parse(raw),users=value?.users;if(!users||typeof users!=='object'||Array.isArray(users))reject();
 for(const[rid,other]of[[a,b],[b,a]]){
  const node=users[String(rid)];if(node===undefined)continue;
  if(!node||typeof node!=='object'||!Array.isArray(node.blocked)||!node.blocked.every(validRid)||new Set(node.blocked).size!==node.blocked.length||node.blocked.includes(other))reject();
 }
}

export function commitPrivateMessage(ctx:GameContext,targetRid:number,payload:Record<string,unknown>):Record<string,unknown>{
 const repo=ctx.world.deps.repo,now=ctx.world.now();if(!validTime(now)||!validRid(targetRid))reject();
 return repo.transaction(()=>{
  const sender=owner(ctx),target=repo.getRole(targetRid);if(!target||target.rid===sender.rid||target.zone_id!==sender.zone_id)reject();
  const online=ctx.world.getOnline(targetRid);if(!online?.player||online.isClosed||online.player.rid!==targetRid||online.player.row.zone_id!==target.zone_id)reject();
  permission(ctx,sender.zone_id,sender.rid,targetRid);
  const platform=ctx.world.deps.config.platform,packet={...payload,rid:BigInt(sender.rid),t_id:BigInt(targetRid),platform,t_platform:platform,zone_id:sender.zone_id,t_zone_id:target.zone_id,name:sender.name,sex:sender.sex,classes:sender.career,lev:sender.lev,guild:sender.guild_name??''};
  if(typeof packet.msg!=='string'||!packet.msg||packet.msg.length>120||/[\r\n\t]/.test(packet.msg))reject();preflight(ctx,packet);
  const raw=JSON.stringify(packet,(_key,value)=>typeof value==='bigint'?value.toString():value),key=randomUUID();
  for(const[rid,peer]of[[sender.rid,targetRid],[targetRid,sender.rid]]){
   const clock=repo.db.get<{observed_at:number}>('SELECT observed_at FROM private_chat_clock WHERE zone_id=? AND platform=? AND rid=?',sender.zone_id,platform,rid);
   const last=repo.db.get<{created_at:number}>('SELECT created_at FROM private_chat_history WHERE zone_id=? AND platform=? AND owner_rid=? ORDER BY created_at DESC,id DESC LIMIT 1',sender.zone_id,platform,rid);
   if(clock&&(!validTime(clock.observed_at)||clock.observed_at>now)||last&&(!clock||!validTime(last.created_at)||last.created_at>now||clock.observed_at<last.created_at))reject();
   repo.db.run('INSERT INTO private_chat_history(message_key,zone_id,platform,owner_rid,peer_rid,sender_rid,target_rid,packet,created_at) VALUES (?,?,?,?,?,?,?,?,?)',key,sender.zone_id,platform,rid,peer,sender.rid,targetRid,raw,now);
   repo.db.run('INSERT INTO private_chat_clock(zone_id,platform,rid,observed_at) VALUES (?,?,?,?) ON CONFLICT(zone_id,platform,rid) DO UPDATE SET observed_at=excluded.observed_at',sender.zone_id,platform,rid,now);
   repo.db.run('DELETE FROM private_chat_history WHERE zone_id=? AND platform=? AND owner_rid=? AND created_at<?',sender.zone_id,platform,rid,now-30*86400);
   repo.db.run('DELETE FROM private_chat_history WHERE zone_id=? AND platform=? AND owner_rid=? AND id NOT IN (SELECT id FROM private_chat_history WHERE zone_id=? AND platform=? AND owner_rid=? ORDER BY id DESC LIMIT 100)',sender.zone_id,platform,rid,sender.zone_id,platform,rid);
  }
  return packet;
 });
}

export function readPrivateHistory(ctx:GameContext):Record<string,unknown>[] {
 const viewer=owner(ctx),now=ctx.world.now();if(!validTime(now))reject();const platform=ctx.world.deps.config.platform;
 const rows=ctx.world.deps.repo.db.all<Stored>('SELECT * FROM private_chat_history WHERE zone_id=? AND platform=? AND owner_rid=? AND created_at>=? AND created_at<=? ORDER BY id DESC LIMIT 100',viewer.zone_id,platform,viewer.rid,now-30*86400,now).reverse();
 return rows.map(row=>{
  if(!validRid(row.id)||!validRid(row.peer_rid)||row.owner_rid!==viewer.rid||row.zone_id!==viewer.zone_id||row.platform!==platform||!validTime(row.created_at)||
    ![row.sender_rid,row.target_rid].every(validRid)||row.sender_rid===row.target_rid||row.owner_rid!==row.sender_rid&&row.owner_rid!==row.target_rid||row.peer_rid!==(row.owner_rid===row.sender_rid?row.target_rid:row.sender_rid)||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(row.message_key))reject();
  const packet=JSON.parse(row.packet);if(!packet||typeof packet!=='object'||Array.isArray(packet)||packet.rid!==String(row.sender_rid)||packet.t_id!==String(row.target_rid)||
    packet.zone_id!==viewer.zone_id||packet.t_zone_id!==viewer.zone_id||packet.platform!==platform||packet.t_platform!==platform||typeof packet.msg!=='string'||!packet.msg||packet.msg.length>120||/[\r\n\t]/.test(packet.msg))reject();
  packet.rid=BigInt(packet.rid);packet.t_id=BigInt(packet.t_id);preflight(ctx,packet);
  // Existing offline-send rejection remains. This is saved history of accepted online traffic.
  return{...packet,sendtime:row.created_at,is_offline:0};
 });
}

export function clearPrivateHistory(ctx:GameContext,peerRid:unknown,channel:unknown):void {
 const rid=typeof peerRid==='bigint'?Number(peerRid):peerRid;if(!validRid(rid)||channel!==5)reject();const repo=ctx.world.deps.repo;
 repo.transaction(()=>{
  const viewer=owner(ctx);if(rid===viewer.rid)reject();const peer=repo.getRole(rid);if(peer&&peer.zone_id!==viewer.zone_id)reject();
  repo.db.run('DELETE FROM private_chat_history WHERE zone_id=? AND platform=? AND owner_rid=? AND peer_rid=?',viewer.zone_id,ctx.world.deps.config.platform,viewer.rid,rid);
 });
}
