import type { World } from '../world.ts';
import type { Player } from '../player.ts';
import { parseDescriptors } from './rewards.ts';
import { pushMailList } from '../modules/mail.ts';

export interface SwordSeason { start: number; end: number; ranks: number[]; best: Record<string, number>; thumbs: Record<string, number>; logs: Record<string, unknown>[]; settled: boolean }
export interface SwordSave { day: string; used: number; bought: number; liked: string[] }
export const swordKey=(world:World)=>`sword:season:${world.deps.config.zoneId}`;
export const swordDay=(now:number)=>new Date((now+28800)*1000).toISOString().slice(0,10);
export function swordValue(world:World,key:string):unknown{return world.deps.data.record<{val:unknown}>('kf_arena_data','primary',key)?.val;}
export function swordUnlocked(world:World):boolean{return world.deps.config.worldLevel>=Number(swordValue(world,'kf_arena_world_lev'));}
export function swordWindow(now:number){
 const date=new Date((now+28800)*1000),weekday=date.getUTCDay(),midnight=Date.parse(swordDay(now)+'T00:00:00+08:00')/1000;
 const start=midnight-((weekday+1)%7)*86400;return{start,end:start+47*3600,next:start+7*86400};
}
export function getSwordSave(player:Player,now:number):SwordSave{
 const save=player.get<SwordSave>('sword',()=>({day:swordDay(now),used:0,bought:0,liked:[]})),day=swordDay(now);
 if(save.day<day){save.day=day;save.used=0;save.bought=0;save.liked=[];player.markDirty('sword');}return save;
}
export function readSwordSeason(world:World):SwordSeason|undefined{const raw=world.deps.repo.getGlobal(swordKey(world));return raw?JSON.parse(raw):undefined;}
export function writeSwordSeason(world:World,season:SwordSeason):void{world.deps.repo.setGlobal(swordKey(world),JSON.stringify(season));}

/** Local competition uses actual enrolled arena roles; no fabricated remote rankings. */
export function settleSwordSeason(world:World):SwordSeason|undefined{
 const repo=world.deps.repo,now=world.now(),window=swordWindow(now);let season=readSwordSeason(world);const notices:number[]=[];
 if(season&&!season.settled&&now>=season.end){
  repo.transaction(()=>{
   const current=readSwordSeason(world);if(!current||current.settled)return;
   const tiers=world.deps.data.records<{low:number;up:number;award:unknown}>('kf_arena_data','rank');if(!tiers.length)throw Error('剑门排名奖励配置缺失');
   current.ranks.forEach((rid,index)=>{const tier=tiers.find(t=>index+1>=t.low&&index+1<=t.up);if(!tier)return;
    const items=parseDescriptors(tier.award).filter(d=>d.type==='gain'&&d.label==='item').map(d=>({base_id:Number(d.base_id),bind:Number(d.bind??1),quantity:Number(d.num)}));
    if(!items.length||items.some(i=>!Number.isSafeInteger(i.quantity)||i.quantity<=0))throw Error('剑门排名奖励无效');
    repo.addMail({rid,title:`剑门蜀道排名奖励 ${swordDay(current.start)}`,content:`本期剑门蜀道最终排名第${index+1}名。`,sender:'系统',items:JSON.stringify({assets:[],items}),created_at:now,expire_at:now+30*86400});notices.push(rid);});
   current.settled=true;writeSwordSeason(world,current);
  });season=readSwordSeason(world);
 }
 if(swordUnlocked(world)&&now>=window.start&&now<window.end&&(!season||season.start<window.start)){
  const entrants=repo.allRoles(world.deps.config.zoneId).map(row=>{const player=world.getOnline(row.rid)?.player;
   const arena=player?.peek<{point:number}>('arena')??repo.loadModule<{point:number}|null>(row.rid,'arena',null);return{rid:row.rid,point:Number(arena?.point??0),lev:row.lev};})
   .filter(row=>row.lev>=10&&row.point>0).sort((a,b)=>b.point-a.point||a.rid-b.rid).slice(0,100);
  season={start:window.start,end:window.end,ranks:entrants.map(r=>r.rid),best:Object.fromEntries(entrants.map((r,i)=>[r.rid,i+1])),thumbs:{},logs:[],settled:false};
  repo.transaction(()=>writeSwordSeason(world,season!));
 }
 for(const rid of notices)try{pushMailList(world,rid);}catch(error){world.log.error(`剑门邮件已保存，通知失败 rid=${rid}: ${String(error)}`);}
 return season;
}

/** Configured Erlang-style item tuples, also used by the original native model. */
export function swordAward(world:World,key:string){
 const raw=String(swordValue(world,key)??'');const awards=[...raw.matchAll(/\{\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\}/g)].map(m=>({type:'gain',label:'item',base_id:Number(m[1]),bind:Number(m[2]),num:Number(m[3])}));
 if(!awards.length)throw Error(`剑门奖励配置无效: ${key}`);return awards;
}
