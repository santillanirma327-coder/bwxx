/** Shanghai calendar and read-only local guild-war ledgers (language 1104/1106/1114). */
import type {GameData} from '../../data/configLoader.ts';
import type {GameContext} from '../types.ts';
const DAY=86400,OFFSET=8*3600;
export const warDayStart=(t:number)=>Math.floor((t+OFFSET)/DAY)*DAY-OFFSET;
export function warBasic(data:GameData,key:string):unknown{return data.record<any>('guild_war_new_data','guild_newwar_basic',key)?.value;}
export function warNumber(data:GameData,key:string):number{
 const n=Number(warBasic(data,key));if(!Number.isSafeInteger(n)||n<0)throw Error('军团战基础配置无效');return n;
}
export function warSchedule(ctx:GameContext,now=Math.floor(ctx.world.now())){
 const data=ctx.world.deps.data,days=String(warBasic(data,'open_week_day')).match(/\d+/g)?.map(Number)??[];
 const start=warNumber(data,'start_time'),end=warNumber(data,'end_time'),open=Number(ctx.world.deps.config.openTime);
 if(!days.length||days.some(d=>d<0||d>6)||start>=end||end>24||!Number.isSafeInteger(now))throw Error('军团战排期配置无效');
 // Match NetMgr.getTheServerDay(): age uses elapsed days; the weekly window
 // itself uses Shanghai wall time. A partially eligible opening day can play
 // its remaining window without admitting requests before the age gate.
 const first=(Number.isFinite(open)&&open>0?open:now-365*DAY)+(warNumber(data,'open_day')-1)*DAY;
 const day=warDayStart(now),dates:number[]=[];
 for(let off=-8;off<=15;off++){const d=day+off*DAY;if(days.includes(new Date((d+OFFSET)*1000).getUTCDay())&&d+end*3600>first)dates.push(d+start*3600);}
 const past=dates.filter(s=>s<=now).at(-1),next=dates.find(s=>s>now);
 if(!next)throw Error('军团战后续排期缺失');
 const round=past??next,finish=warDayStart(round)+end*3600,boxEnd=warDayStart(dates.find(s=>s>round)??next+7*DAY);
 const waitingAge=now<first&&first<finish;
 return {round,finish,boxEnd,next,open:past!==undefined&&now>=first&&now<finish&&now>=round,
   startTs:waitingAge?Math.max(round,first):past!==undefined&&now<finish?round:next,
   endTs:waitingAge||past!==undefined&&now<finish?finish:warDayStart(next)+end*3600};
}
export interface WarParticipant {guildId:number;guildName:string;name:string;damage:number;count:number;lastRecordId:number}
export interface WarBoxClaim {pos:number;roleId:number;roleName:string;awardId:number}
export interface WarBox {type:number;count:number;claims:WarBoxClaim[]}
export interface WarGlobal {
 version:number;round:string;phase:string;owner:Record<string,{guildId:number;guildName:string}>;
 gDamage:Record<string,Record<string,number>>;rDamage:Record<string,Record<string,number>>;
 participants:Record<string,WarParticipant>;boxes:Record<string,WarBox>;feed:unknown[];seq:number;
 maxSeenAt:number;force?:''|'open';closedUntil?:number;resetSeq?:number;
}
export function warGlobal(ctx:GameContext):WarGlobal {
 const raw=ctx.world.deps.repo.getGlobal('guildWar');let g:any={};
 if(raw){try{g=JSON.parse(raw);}catch{throw Error('军团战存档损坏，请检查后重试');}}
 return {version:0,round:'',phase:'',owner:{},gDamage:{},rDamage:{},participants:{},boxes:{},feed:[],seq:0,maxSeenAt:0,...g};
}
export function warRanks(g:WarGlobal):{id:number;damage:number;cities:number}[]{
 const totals=new Map<number,{id:number;damage:number;cities:number}>();
 for(const rows of Object.values(g.gDamage))for(const [k,d]of Object.entries(rows)){
  const id=Number(k);if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(d)||d<0)continue;
  const row=totals.get(id)??{id,damage:0,cities:0};row.damage+=d;totals.set(id,row);
 }
 for(const owner of Object.values(g.owner)){const row=totals.get(owner.guildId);if(row)row.cities++;}
 return [...totals.values()].filter(r=>r.damage>0||Object.values(g.participants).some(p=>p.guildId===r.id&&p.count>0)).sort((a,b)=>b.cities-a.cities||b.damage-a.damage||a.id-b.id);
}
export function updateWarOwners(g:WarGlobal):void{
 g.owner={};for(const [city,rows]of Object.entries(g.gDamage)){
  const top=Object.entries(rows).filter(([,d])=>d>0).sort((a,b)=>b[1]-a[1]||Number(a[0])-Number(b[0]))[0];if(!top)continue;
  const guildId=Number(top[0]),name=Object.values(g.participants).find(p=>p.guildId===guildId)?.guildName??'';g.owner[city]={guildId,guildName:name};
 }
}
export function prepareWarRound(ctx:GameContext,g:WarGlobal,s:ReturnType<typeof warSchedule>,now:number):void {
 validateWarGlobal(g);
 if(now<Number(g.maxSeenAt??0)||g.round&&s.round<Number(g.round))throw Error('军团战时钟回拨，请恢复时间后重试');
 if(g.version!==2&&(g.feed.length||Object.keys(g.gDamage).length))throw Error('旧军团战台账需单独迁移，请检查后重试');
 if(g.round!==String(s.round))Object.assign(g,{round:String(s.round),phase:new Date((s.round+OFFSET)*1000).toISOString().slice(0,10),owner:{},gDamage:{},rDamage:{},participants:{},boxes:{},feed:[],seq:0});
 g.version=2;g.maxSeenAt=Math.max(now,Number(g.maxSeenAt)||0);
}
export function warSum(a:number,b:number):number{const n=a+b;if(!Number.isSafeInteger(n)||n<0)throw Error('军团战累计数据无效');return n;}
export function validateWarGlobal(g:WarGlobal):void {
 const id=(n:unknown)=>Number.isSafeInteger(Number(n))&&Number(n)>0;
 if(!Number.isSafeInteger(g.maxSeenAt)||g.maxSeenAt<0||g.round!==''&&!id(g.round))throw Error('军团战台账时间无效');
 for(const table of [g.gDamage,g.rDamage]){
  let grand=0;
  if(!table||typeof table!=='object'||Array.isArray(table))throw Error('军团战伤害台账无效');
  for(const [city,rows]of Object.entries(table)){
   if(!id(city)||!rows||typeof rows!=='object'||Array.isArray(rows))throw Error('军团战城池台账无效');let sum=0;
   for(const [k,n]of Object.entries(rows)){if(!id(k)||!Number.isSafeInteger(n)||n<0)throw Error('军团战伤害台账无效');sum=warSum(sum,n);}grand=warSum(grand,sum);
  }
 }
 if(!g.participants||typeof g.participants!=='object'||Array.isArray(g.participants)||!g.boxes||typeof g.boxes!=='object'||Array.isArray(g.boxes))throw Error('军团战参与台账无效');
 for(const [rid,p]of Object.entries(g.participants))if(!id(rid)||!p||!id(p.guildId)||!id(p.count)||!id(p.lastRecordId)||!Number.isSafeInteger(p.damage)||p.damage<0)throw Error('军团战参战记录无效');
 const claimed=new Set<number>();
 for(const [gid,b]of Object.entries(g.boxes)){
  if(!id(gid)||!b||![1,2,3,4].includes(b.type)||!id(b.count)||b.count>32767||!Array.isArray(b.claims))throw Error('军团战宝箱台账无效');
  const positions=new Set<number>();
  for(const c of b.claims){
   if(!id(c.pos)||c.pos>b.count||!id(c.roleId)||!id(c.awardId)||positions.has(c.pos)||claimed.has(c.roleId)||g.participants[c.roleId]?.guildId!==Number(gid))throw Error('军团战宝箱领取记录无效');
   positions.add(c.pos);claimed.add(c.roleId);
  }
 }
}
