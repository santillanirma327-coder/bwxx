/** Local guild war: real battles, stable rounds and guild-scoped ranking boxes. */
import type {GameContext,GameModule,ModuleRegistrar} from '../types.ts';
import {guildOf,findGuild} from './guild.ts';
import {makeBattleRecord,ourUnits} from '../services/battle.ts';
import {getFormationFor} from './formation.ts';
import {unitHeroes} from '../services/units.ts';
import {grantByDesc,parseDescriptors,pushGainPopup,pushNotice,type Descriptor} from '../services/rewards.ts';
import {labelToAttr} from '../services/attrs.ts';
import {pushRoleData} from './role.ts';
import {prepareWarRound,updateWarOwners,validateWarGlobal,warBasic,warDayStart,warGlobal,warNumber,warRanks,warSchedule,warSum,type WarGlobal,type WarBox} from '../services/guildWarState.ts';

interface WarSave {phase:string;usedTimes:number;damage:Record<string,number>;claimed:number[];lastRecordId?:number}
const fresh=(phase:string):WarSave=>({phase,usedTimes:0,damage:{},claimed:[]});
function integer(v:unknown):number{const n=Number(v);if(!['number','string'].includes(typeof v)||!Number.isSafeInteger(n)||n<1)throw Error('军团战参数无效');return n;}
function current(ctx:GameContext){
 const now=Math.floor(ctx.world.now()),g=warGlobal(ctx),base=warSchedule(ctx,now),gm=g as WarGlobal&{forceStart?:number;forceEnd?:number;forceBoxEnd?:number};
 const s=g.force==='open'&&Number(gm.forceStart)>0&&now>=Number(gm.forceStart)&&now<Number(gm.forceEnd)?
  {...base,round:Number(gm.forceStart),finish:Number(gm.forceEnd),boxEnd:Number(gm.forceBoxEnd),open:true,startTs:Number(gm.forceStart),endTs:Number(gm.forceEnd)}:base;
 if(Number(g.closedUntil)>now)s.open=false;
 return {now,g,s};
}
function key(g:WarGlobal,s:ReturnType<typeof warSchedule>):string{return String(s.round)+'#'+(Number(g.resetSeq)||0);}
function personal(ctx:GameContext,g:WarGlobal,s:ReturnType<typeof warSchedule>):WarSave{
 const save=ctx.session.player!.read<WarSave>('guildWar');return save?.phase===key(g,s)?structuredClone(save):fresh(key(g,s));
}
function eligible(ctx:GameContext,s:ReturnType<typeof warSchedule>):boolean{
 const p=ctx.session.player!,g=guildOf(p),m=g?.members[String(p.rid)];
 return !!g&&!!m&&Number.isSafeInteger(g.createTime)&&g.createTime<s.round&&Number.isSafeInteger(m.enterTime)&&m.enterTime<s.round;
}
function cities(ctx:GameContext):any[]{return ctx.world.deps.data.records('guild_war_new_data','guild_newwar_city');}
function city(ctx:GameContext,id:number):any{return cities(ctx).find(c=>Number(c.city_id)===id);}
function combat(ctx:GameContext,c:any,round:number):number{
 const raw=String(c.unit_list??''),matches=[...raw.matchAll(/\{(\d+),(\d+)\}/g)];
 if(!matches.length||matches.map(m=>m[0]).join(',')!==raw)throw Error('军团战守军配置无效');
 const pool=matches.map(m=>({id:Number(m[1]),weight:Number(m[2])}));
 if(pool.some(e=>{const hs=unitHeroes(ctx.world.deps.data,e.id);return !Number.isSafeInteger(e.weight)||e.weight<1||hs.length<Number(c.city_hero)||hs.length>6||
  new Set(hs.map(h=>Number(h.pos))).size!==hs.length||hs.some(h=>!Number.isSafeInteger(Number(h.pos))||Number(h.pos)<1||Number(h.pos)>6);}))throw Error('军团战守军阵容缺失');
 const total=pool.reduce((n,e)=>n+e.weight,0);if(!Number.isSafeInteger(total))throw Error('军团战守军权重无效');
 // Stable selection per city/round is a local policy; units/weights are original.
 let n=((Math.imul(round,1103515245)^Math.imul(Number(c.city_id),2654435761))>>>0)%total;
 for(const e of pool){if(n<e.weight)return e.id;n-=e.weight;}throw Error('军团战守军选择失败');
}
function gains(ctx:GameContext,raw:unknown):Descriptor[]{
 const entries=raw&&typeof raw==='object'?('type'in raw?[raw]:Object.values(raw)):[],ds=parseDescriptors(raw);
 if(!ds.length||entries.length!==ds.length)throw Error('军团战奖励配置缺失');
 for(const d of ds)if(d.type!=='gain'||!Number.isSafeInteger(Number(d.num))||Number(d.num)<1||
  (d.label==='item'?!ctx.world.deps.data.record('item_data','get_data',integer(d.base_id)):labelToAttr(d.label)===undefined))throw Error('军团战奖励配置无效');
 return ds;
}
function grant(ctx:GameContext,ds:Descriptor[]){
 const got=grantByDesc(ctx.session.player!,ds);if(got.items.length+got.assets.length!==ds.length)throw Error('军团战奖励发放不完整');return got;
}
function draw(ctx:GameContext,type:number){
 const rows=ctx.world.deps.data.records<any>('guild_war_new_data','guild_newwar_award').filter(r=>Number(r.type)===type);
 const pool=rows.map(r=>({id:integer(r.award_id),weight:integer(r.ratio),rewards:gains(ctx,r.award)})),total=pool.reduce((n,r)=>n+r.weight,0);
 if(!pool.length||!Number.isSafeInteger(total))throw Error('军团战宝箱奖池缺失');let n=Math.random()*total;
 for(const r of pool){n-=r.weight;if(n<0)return r;}throw Error('军团战宝箱抽取失败');
}
function visible(g:WarGlobal,s:ReturnType<typeof warSchedule>):WarGlobal{
 return g.round===String(s.round)?g:{...g,owner:{},gDamage:{},rDamage:{},participants:{},boxes:{}};
}
function box(ctx:GameContext,g:WarGlobal,s:ReturnType<typeof warSchedule>,now:number):WarBox|undefined{
 const guild=guildOf(ctx.session.player!);if(!guild||now<s.finish||now>=s.boxEnd||g.round!==String(s.round))return;
 const members=Object.values(g.participants).filter(p=>p.guildId===guild.id&&p.count>0),rank=warRanks(g).findIndex(r=>r.id===guild.id)+1;
 if(!members.length||!rank)return;
 return g.boxes[guild.id]??{type:Math.min(rank,4),count:members.length,claims:[]};
}
function roles(g:WarGlobal,cityId?:number){
 const totals=new Map<number,number>();for(const rows of cityId?[g.rDamage[cityId]??{}]:Object.values(g.rDamage))for(const [rid,n]of Object.entries(rows)){
  if(Number.isSafeInteger(n)&&n>=0)totals.set(Number(rid),(totals.get(Number(rid))??0)+n);
 }return [...totals].sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
}
export class GuildWarModule implements GameModule {
 readonly name='guildWar';
 register(reg:ModuleRegistrar):void{for(let cmd=18125;cmd<=18135;cmd++)reg.on(cmd,ctx=>this.handle(ctx));}
 private handle(ctx:GameContext):void{
  if(!ctx.session.player)return;if(ctx.cmd===18132||ctx.cmd===18133)return this.mutate(ctx);
  try{this.query(ctx);}catch(error){
   ctx.world.log.error('军团战查询失败: '+String(error));
   // R18125 has no error field. Preserve a real future countdown on corrupt saves.
   if(ctx.cmd===18125){const s=warSchedule(ctx);ctx.session.send(18125,{is_cls:0,status:0,challenge_stime:s.next,challenge_etime:s.next+(warNumber(ctx.world.deps.data,'end_time')-warNumber(ctx.world.deps.data,'start_time'))*3600,challenge_times:0,box_etime:s.boxEnd});}
   else ctx.session.send(ctx.cmd,{code:1,msg:'军团战数据读取失败，请重试',city_occupy:[],city_guild_rank:[],city_role_rank:[],guild_rank:[],role_rank:[],award_list:[],zone_list:[]});
  }
 }
 private query(ctx:GameContext):void{
  const p=ctx.session.player!,{now,g:raw,s}=current(ctx),g=visible(raw,s),guild=guildOf(p),zone=Number(p.row.zone_id),cmd=ctx.cmd;
  if(cmd===18125){ctx.session.send(cmd,{is_cls:0,status:s.open?1:0,challenge_stime:s.startTs,challenge_etime:s.endTs,challenge_times:personal(ctx,g,s).usedTimes,box_etime:s.boxEnd});return;}
  if(cmd===18126){ctx.session.send(cmd,{city_occupy:cities(ctx).map(c=>({city_id:Number(c.city_id),guild_id:BigInt(g.owner[c.city_id]?.guildId??0),guild_name:g.owner[c.city_id]?.guildName??'',combat_id:combat(ctx,c,s.round),zone_id:zone}))});return;}
  if(cmd===18131){const b=box(ctx,g,s,now);ctx.session.send(cmd,{all_num:b?.count??0,type:b?.type??4,award_list:(b?.claims??[]).map(c=>({pos:c.pos,role_id:BigInt(c.roleId),role_name:c.roleName,award_id:c.awardId}))});return;}
  if(cmd===18134){const b=box(ctx,g,s,now),m=g.participants[p.rid];ctx.session.send(cmd,{is_before:eligible(ctx,s)?1:0,has_box:b&&eligible(ctx,s)&&m?.guildId===guild?.id&&!b.claims.some(c=>c.roleId===p.rid)?1:0});return;}
  if(cmd===18135){ctx.session.send(cmd,{my_zone_id:zone,zone_list:[{zone_id:zone}]});return;}
  const cityId=cmd===18127||cmd===18128?Number(ctx.data.city_id):undefined;
  if(cmd===18127||cmd===18129){
   const ranks=cityId!==undefined?Object.entries(g.gDamage[cityId]??{}).map(([id,damage])=>({id:Number(id),damage,cities:0})).filter(r=>r.damage>0).sort((a,b)=>b.damage-a.damage||a.id-b.id):warRanks(g);
   const list=ranks.map((r,i)=>({rank_lev:i+1,guild_id:BigInt(r.id),guild_members_num:Object.keys(findGuild(r.id)?.members??{}).length,guild_name:findGuild(r.id)?.name??Object.values(g.participants).find(p=>p.guildId===r.id)?.guildName??'',damage:BigInt(r.damage),zone_id:zone,occupy_cities:r.cities}));
   const mine=ranks.find(r=>r.id===guild?.id);ctx.session.send(cmd,{[cmd===18127?'city_guild_rank':'guild_rank']:list,city_id:cityId??0,my_rank:mine?ranks.indexOf(mine)+1:0,my_gmb_num:Object.keys(guild?.members??{}).length,my_city_num:mine?.cities??0,my_gdamage:BigInt(mine?.damage??0),my_zone_id:zone});return;
  }
  const ranks=roles(g,cityId),mine=ranks.find(r=>r[0]===p.rid);
  const list=ranks.map(([rid,n],i)=>{const row=ctx.world.deps.repo.getRole(rid);return {rank_lev:i+1,role_id:BigInt(rid),role_name:g.participants[rid]?.name??row?.name??'',damage:BigInt(n),vip:row?.vip_lev??0,zone_id:row?.zone_id??zone};});
  ctx.session.send(cmd,{[cmd===18128?'city_role_rank':'role_rank']:list,city_id:cityId??0,my_rank:mine?ranks.indexOf(mine)+1:0,my_damage:BigInt(mine?.[1]??0),my_zone_id:zone});
 }
 private mutate(ctx:GameContext):void{
  const p=ctx.session.player!,original=ctx.session,session=Object.create(original);
  session.send=(cmd:number,value:Record<string,unknown>)=>{const copy=structuredClone(value);p.afterCommit(()=>original.send(cmd,copy));};ctx={...ctx,session};
  try{p.commitMutation(()=>{if(ctx.cmd===18133)this.challenge(ctx);else this.claim(ctx);pushRoleData(session);});}
  catch(error){ctx.world.log.error('军团战结算失败: '+String(error));original.send(ctx.cmd,{code:1,msg:error instanceof Error&&!/SQL|database|sqlite|write/i.test(error.message)?error.message:'军团战保存失败，请重试',damage:0n,pos:Number(ctx.data.pos)||0,role_id:BigInt(p.rid),role_name:p.name,award_id:0});}
 }
 private challenge(ctx:GameContext):void{
  const p=ctx.session.player!,{now,g,s}=current(ctx);if(!s.open)throw Error('当前不在军团战挑战阶段');if(!eligible(ctx,s))throw Error('需在挑战阶段开始前创建并加入军团');
  const id=integer(ctx.data.city_id),c=city(ctx,id);if(!c)throw Error('城池不存在');
  const next=personal(ctx,g,s),limit=warNumber(ctx.world.deps.data,'role_times');if(!Number.isSafeInteger(next.usedTimes)||next.usedTimes<0||next.usedTimes>=limit)throw Error('军团战挑战次数已用完');
  prepareWarRound(ctx,g,s,now);const guild=guildOf(p)!,prior=g.participants[p.rid];if(prior&&prior.guildId!==guild.id)throw Error('本轮已代表其他军团参战');
  const pos=getFormationFor(p,11),ours=ourUnits(ctx,p,undefined,11,pos);if(!ours.length)throw Error('请先保存军团战阵容');
  const combatId=combat(ctx,c,s.round),foes=unitHeroes(ctx.world.deps.data,combatId).map(h=>({base_id:Number(h.hero_base_id),lev:Number(h.lev),star:Number(h.star),wake_lev:Number(h.wake_lev)||0,pos:Number(h.pos)}));
  const record=makeBattleRecord(ctx,p,{type:19,stageId:combatId,sceneId:101,formationSign:11,positions:pos,ourUnits:ours,foes,newbieProtection:false,maxRounds:warNumber(ctx.world.deps.data,'max_round'),foeName:String(c.city_name)});
  const damage=(record.hero_stat as any[]).filter(h=>h.group===1).reduce((n,h)=>n+Number(h.total_dmg),0)+(record.ga_stat as any[]).filter(h=>h.group===1).reduce((n,h)=>n+Number(h.total_dmg),0);
  if(!Number.isSafeInteger(damage)||damage<0)throw Error('军团战伤害结算异常');
  const reward=grant(ctx,gains(ctx,warBasic(ctx.world.deps.data,'win_award'))),recordId=ctx.world.deps.repo.insertBattleRecord(p.row.zone_id,p.rid,record as unknown as Record<string,unknown>);
  next.usedTimes++;next.damage[id]=warSum(next.damage[id]??0,damage);next.lastRecordId=recordId;
  g.gDamage[id]??={};g.rDamage[id]??={};g.gDamage[id][guild.id]=warSum(g.gDamage[id][guild.id]??0,damage);g.rDamage[id][p.rid]=warSum(g.rDamage[id][p.rid]??0,damage);
  g.participants[p.rid]={guildId:guild.id,guildName:guild.name,name:p.name,damage:warSum(prior?.damage??0,damage),count:warSum(prior?.count??0,1),lastRecordId:recordId};updateWarOwners(g);
  p.set('guildWar',next);ctx.world.deps.repo.setGlobal('guildWar',JSON.stringify(g));
  ctx.session.send(18133,{code:0,msg:'',damage:BigInt(damage)});this.query({...ctx,cmd:18125});this.query({...ctx,cmd:18126});
  pushNotice(ctx.session,[...reward.items,...reward.assets]);ctx.session.send(14002,record as unknown as Record<string,unknown>);
 }
 private claim(ctx:GameContext):void{
  const p=ctx.session.player!,{now,g,s}=current(ctx),pos=integer(ctx.data.pos),guild=guildOf(p);
  validateWarGlobal(g);
  if(!guild||!eligible(ctx,s)||g.participants[p.rid]?.guildId!==guild.id)throw Error('只有本军团本轮参战成员可以开启战果宝箱');
  if(now<Number(g.maxSeenAt??0))throw Error('军团战时钟回拨，请恢复后重试');
  const pool=box(ctx,g,s,now);if(!pool)throw Error('战果宝箱尚未产生或已过期');
  if(pos>pool.count||pool.claims.some(c=>c.pos===pos))throw Error('宝箱不存在或已被开启');if(pool.claims.some(c=>c.roleId===p.rid))throw Error('每人每轮只能开启一个战果宝箱');
  const award=draw(ctx,pool.type),got=grant(ctx,award.rewards);pool.claims.push({pos,roleId:p.rid,roleName:p.name,awardId:award.id});g.boxes[guild.id]=pool;g.maxSeenAt=Math.max(now,g.maxSeenAt);
  const next=personal(ctx,g,s);next.claimed=[pos];p.set('guildWar',next);ctx.world.deps.repo.setGlobal('guildWar',JSON.stringify(g));
  ctx.session.send(18132,{code:0,msg:'',pos,role_id:BigInt(p.rid),role_name:p.name,award_id:award.id});pushGainPopup(ctx.session,got);this.query({...ctx,cmd:18131});this.query({...ctx,cmd:18134});
 }
}
export function gmGuildWarForce(ctx:GameContext,mode:''|'open'|'end'):string{
 const {now,g,s}=current(ctx),state=g as WarGlobal&{forceStart?:number;forceEnd?:number;forceBoxEnd?:number};
 if(mode==='open'){
  if(Object.values(g.boxes).some(b=>b.claims.length))throw Error('本轮战果已领取，不能重新开启挑战');
  state.force='open';state.closedUntil=0;state.forceStart=Math.min(s.round,now);
  state.forceEnd=Math.max(s.finish,warDayStart(now)+warNumber(ctx.world.deps.data,'end_time')*3600);
  if(state.forceEnd<=now)state.forceEnd+=86400;
  let next=warSchedule(ctx,state.forceEnd+1).next;while(warDayStart(next)<=state.forceEnd)next=warSchedule(ctx,next+1).next;state.forceBoxEnd=warDayStart(next);
 }
 else{state.force='';if(mode==='end')state.closedUntil=s.finish;}
 ctx.world.deps.repo.transaction(()=>ctx.world.deps.repo.setGlobal('guildWar',JSON.stringify(state)));return '军团战状态已更新';
}
export function gmGuildWarResetTimes(ctx:GameContext):string{const g=warGlobal(ctx);g.resetSeq=(Number(g.resetSeq)||0)+1;ctx.world.deps.repo.transaction(()=>ctx.world.deps.repo.setGlobal('guildWar',JSON.stringify(g)));return '军团战次数已重置';}
export function gmGuildWarStatus(ctx:GameContext):string{const {g,s}=current(ctx);return JSON.stringify({open:s.open,round:s.round,end:s.finish,reset:g.resetSeq??0});}
