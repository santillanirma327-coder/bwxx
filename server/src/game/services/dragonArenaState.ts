import type { World } from '../world.ts';
import type { Player } from '../player.ts';
import { parseDescriptors } from './rewards.ts';
import { pushMailList } from '../modules/mail.ts';

export interface DragonTeam { type:number; pos_list:{pos:number;id:number}[]; is_hide:number }
export interface DragonSave { day:string; count:number; claimed:number[]; liked:string[]; refreshAt:number; refreshNo:number; enemies:number[]; attack:DragonTeam[]; defense:DragonTeam[]; readAt:number }
export interface DragonSeason { start:number; end:number; scores:Record<string,number>; entered:number[]; best:Record<string,number>; thumbs:Record<string,number>; logs:any[]; settled:boolean }
export const dragonDay=(now:number)=>new Date((now+28800)*1000).toISOString().slice(0,10);
export const dragonKey=(world:World)=>'dragonArena:season:'+world.deps.config.zoneId;
export function dragonValue(world:World,key:string):unknown{return world.deps.data.record<{val:unknown}>('kf_multiarena_data','key','kf_multiarena_'+key)?.val;}
export function dragonUnlocked(world:World){return world.deps.config.worldLevel>=Number(dragonValue(world,'world_lev'));}
export function dragonWindow(now:number){
 const d=new Date((now+28800)*1000),day=d.getUTCDay()||7,midnight=Date.parse(dragonDay(now)+'T00:00:00+08:00')/1000,start=midnight-(day-1)*86400;
 return{start,end:start+5*86400+23*3600};
}
export function dragonOpen(world:World){
 const now=world.now(),w=dragonWindow(now),weekday=new Date((now+28800)*1000).getUTCDay();
 const days=JSON.parse(String(dragonValue(world,'week_days'))) as number[];
 let next=Date.parse(dragonDay(now)+'T00:00:00+08:00')/1000;
 while(next<=now||!days.includes(new Date((next+28800)*1000).getUTCDay()))next+=86400;
 return{...w,next,active:dragonUnlocked(world)&&days.includes(weekday)&&now<w.end};
}
export function dragonSave(p:Player,now:number):DragonSave {
 const s=p.get<DragonSave>('dragonArena',()=>({day:dragonDay(now),count:0,claimed:[],liked:[],refreshAt:0,refreshNo:0,enemies:[],attack:[26,27,28].map(type=>({type,pos_list:[],is_hide:0})),defense:[29,30,31].map(type=>({type,pos_list:[],is_hide:0})),readAt:0}));
 const day=dragonDay(now);if(s.day<day){s.day=day;s.count=0;s.claimed=[];s.liked=[];s.enemies=[];p.markDirty('dragonArena');}return s;
}
export function readDragonSeason(world:World):DragonSeason|undefined {const raw=world.deps.repo.getGlobal(dragonKey(world));return raw?JSON.parse(raw):undefined;}
export function writeDragonSeason(world:World,s:DragonSeason){world.deps.repo.setGlobal(dragonKey(world),JSON.stringify(s));}
export function dragonRanks(s:DragonSeason){return s.entered.slice().sort((a,b)=>(s.scores[b]??1000)-(s.scores[a]??1000)||a-b);}
export function settleDragonSeason(world:World):DragonSeason|undefined {
 const now=world.now(),w=dragonWindow(now),repo=world.deps.repo,notices:number[]=[];let s=readDragonSeason(world);
 if(s&&!s.settled&&now>=s.end){
  repo.transaction(()=>{const current=readDragonSeason(world);if(!current||current.settled)return;
   const tiers=world.deps.data.records<{low:number;up:number;award:unknown}>('kf_multiarena_data','rankreward');if(!tiers.length)throw Error('龙战排名奖励配置缺失');
   dragonRanks(current).slice(0,Number(dragonValue(world,'rank_all'))).forEach((rid,index)=>{
    const tier=tiers.find(t=>index+1>=t.low&&index+1<=t.up);if(!tier)return;
    const items=parseDescriptors(tier.award).map(a=>({base_id:Number(a.base_id),bind:Number(a.bind??1),quantity:Number(a.num)}));if(!items.length||items.some(a=>!Number.isSafeInteger(a.quantity)||a.quantity<=0))throw Error('龙战奖励配置无效');
    repo.addMail({rid,title:'龙战于野赛季奖励 '+dragonDay(current.start),content:'本期龙战于野排名第'+(index+1)+'名。',sender:'系统',items:JSON.stringify({assets:[],items}),created_at:now,expire_at:now+30*86400});notices.push(rid);
   });current.settled=true;writeDragonSeason(world,current);
  });s=readDragonSeason(world);
 }
 if(dragonUnlocked(world)&&now<w.end&&(!s||s.start<w.start)){
  s={start:w.start,end:w.end,scores:{},entered:[],best:{...s?.best},thumbs:{},logs:[],settled:false};
  repo.transaction(()=>writeDragonSeason(world,s!));
 }
 for(const rid of notices)try{pushMailList(world,rid);}catch(error){world.log.error('龙战邮件已存，通知失败: '+String(error));}
 return s;
}
export function dragonBattleAward(world:World){
 const raw=String(dragonValue(world,'battle_award')??''),awards=[...raw.matchAll(/\{\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\}/g)].map(m=>({type:'gain',label:'item',base_id:Number(m[1]),bind:Number(m[2]),num:Number(m[3])}));
 if(!awards.length)throw Error('龙战挑战奖励配置无效');return awards;
}
