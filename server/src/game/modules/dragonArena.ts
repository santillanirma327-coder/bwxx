import {heroLinkConflict} from '../services/heroLinkState.ts';
import {sendDuanReplay} from '../services/duanMatches.ts';
import {sendMirrorReplay} from '../services/duanMirrorMatches.ts';
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { NProto } from '../../protocol/consts.ts';
import { Player } from '../player.ts';
import { findHero } from './hero.ts';
import { sendError } from './error.ts';
import { ErrorCode } from '../../core/errorCode.ts';
import { buildLooks, computeFightCapacity } from './role.ts';
import { ourUnits, enemyUnitsFromBriefs, makeBattleRecord, type BattleUnit } from '../services/battle.ts';
import { unitHeroes, unitName } from '../services/units.ts';
import { countItem, removeItem } from '../services/item.ts';
import { grantByDesc, pushGainPopup } from '../services/rewards.ts';
import { dragonSave, dragonOpen, dragonUnlocked, dragonValue, dragonRanks, settleDragonSeason, writeDragonSeason, dragonBattleAward, type DragonSeason, type DragonTeam } from '../services/dragonArenaState.ts';

function dragonLooks(p:Player){return buildLooks(p).map(row=>row.key===3&&row.val===0?{...row,val:10501001}:row);}

/** Local three-team arena. Robots are configured opponents, never fabricated ranked players. */
export class DragonArenaModule implements GameModule {
 readonly name='dragonArena';
 register(reg:ModuleRegistrar):void {
  reg.on(NProto.S31801,c=>this.info(c));reg.on(NProto.S31802,c=>this.challenge(c));reg.on(NProto.S31804,c=>this.refresh(c));
  reg.on(NProto.S31806,c=>this.claim(c));reg.on(NProto.S31808,c=>this.readLogs(c));reg.on(NProto.S31809,c=>this.logs(c));reg.on(NProto.S31810,c=>this.history(c));
  reg.on(NProto.S31811,c=>this.top(c));reg.on(NProto.S31812,c=>this.like(c));reg.on(NProto.S31813,c=>this.rank(c));
  reg.on(NProto.S31814,c=>this.teams(c));reg.on(NProto.S31815,c=>this.saveTeams(c));reg.on(NProto.S31817,c=>this.swap(c));reg.on(NProto.S31819,c=>this.preview(c));reg.on(NProto.S31820,c=>this.defense(c));
  reg.on(NProto.S14318,c=>this.replay(c));
 }
 private allowed(c:GameContext){return !!c.session.player&&c.session.player.lev>=Number(dragonValue(c.world,'role_lev'))&&dragonUnlocked(c.world);}
 private active(c:GameContext,s:DragonSeason|undefined){return this.allowed(c)&&dragonOpen(c.world).active&&!!s&&!s.settled&&c.world.now()>=s.start&&c.world.now()<s.end;}
 private player(c:GameContext,rid:number){const row=c.world.deps.repo.getRole(rid);return row&&row.zone_id===c.world.deps.config.zoneId?c.world.getOnline(rid)?.player??new Player(c.world.deps.repo,row,()=>c.world.now()):undefined;}
 private score(c:GameContext,s:DragonSeason|undefined,rid:number){return s?.scores[rid]??Number(dragonValue(c.world,'base_score'));}
 private teamUnits(c:GameContext,p:Player,t:DragonTeam){return ourUnits(c,p,undefined,t.type,Object.fromEntries(t.pos_list.map(x=>[String(x.pos),x.id])));}
 private validTeams(c:GameContext,p:Player,teams:DragonTeam[],defense=false):boolean {
  if(!Array.isArray(teams)||teams.length!==3)return false;
  const types=defense?[29,30,31]:[26,27,28],ids=new Set<number>();
  for(const [i,t] of teams.entries()){
   if(t.type!==types[i]||!Array.isArray(t.pos_list)||t.pos_list.length<1||t.pos_list.length>6||![0,1].includes(t.is_hide))return false;
   const positions=new Set<number>(),names=new Set<number>();
   if(heroLinkConflict(c.world.deps.data,p,t.pos_list.map(h=>h.id)))return false;
   for(const h of t.pos_list){
    const hero=findHero(p,h.id);if(!Number.isSafeInteger(h.pos)||h.pos<1||h.pos>6||positions.has(h.pos)||!Number.isSafeInteger(h.id)||!hero||ids.has(h.id)||names.has(hero.base_id))return false;
    positions.add(h.pos);ids.add(h.id);names.add(hero.base_id);
   }
  }
  return true;
 }
 private personRow(c:GameContext,s:DragonSeason|undefined,p:Player,rank=0){return{rank,id:p.rid,name:p.name,lev:p.lev,zone_id:p.row.zone_id,fc:Math.min(0xffffffff,computeFightCapacity(p,c.world.deps.data)),point:this.score(c,s,p.rid),guild_name:p.row.guild_name,looks:dragonLooks(p)};}
 private robotIds(c:GameContext):number[]{return JSON.parse(String(dragonValue(c.world,'unit_list')));}
 private robot(c:GameContext,id:number){return this.robotIds(c).includes(id)?{id,name:unitName(c.world.deps.data,id),lev:Math.max(1,...unitHeroes(c.world.deps.data,id).map(h=>Number(h.lev))),zone_id:0,point:Number(dragonValue(c.world,'base_score')),looks:[{key:1,val:100001,str:''},{key:3,val:10501001,str:''}]}:undefined;}
 private robotTeams(c:GameContext,id:number):BattleUnit[][]{
  const ids=this.robotIds(c),start=ids.indexOf(id);if(start<0)return[];
  return [0,1,2].map(i=>enemyUnitsFromBriefs(c,unitHeroes(c.world.deps.data,ids[(start+i)%ids.length]).map(h=>({base_id:Number(h.hero_base_id),pos:Number(h.pos),lev:Number(h.lev),star:Number(h.star),wake_lev:Number(h.wake_lev)||0})),0,0,0,{enabled:false}));
 }
 private enemyRows(c:GameContext,s:DragonSeason|undefined,ids:number[]){
  return ids.map((id,i)=>{const p=this.player(c,id);if(p)return{...this.personRow(c,s,p),index:i+1,is_robot:0};
   const robot=this.robot(c,id);if(!robot)return undefined;const units=this.robotTeams(c,id);return{...robot,index:i+1,is_robot:1,fc:Math.min(0xffffffff,units.flat().reduce((n,u)=>n+Math.floor(u.atk+3*u.def+3*u.spellDef+0.15*u.hp_max),0))};}).filter(x=>!!x);
 }
 private choose(c:GameContext,s:DragonSeason|undefined):number[]{
  const p=c.session.player!,save=dragonSave(p,c.world.now()),point=this.score(c,s,p.rid);
  const real=c.world.deps.repo.allRoles(p.row.zone_id).filter(r=>r.rid!==p.rid&&r.lev>=Number(dragonValue(c.world,'role_lev'))).map(r=>this.player(c,r.rid)!).filter(other=>this.validTeams(c,other,dragonSave(other,c.world.now()).defense,true)).map(other=>other.rid);
  real.sort((a,b)=>Math.abs(this.score(c,s,a)-point)-Math.abs(this.score(c,s,b)-point)||a-b);
  const robots=this.robotIds(c),num=Number(dragonValue(c.world,'enemy_num'));
  const nearby=real.length?Array.from({length:Math.min(num,real.length)},(_,i)=>real[(save.refreshNo+i)%real.length]):[];
  for(let i=0;nearby.length<num&&i<robots.length;i++)nearby.push(robots[(save.refreshNo*num+i)%robots.length]);
  return nearby;
 }
 private info(c:GameContext):void {
  const p=c.session.player;if(!p)return;const s=settleDragonSeason(c.world),save=dragonSave(p,c.world.now()),w=dragonOpen(c.world),rank=s?dragonRanks(s).indexOf(p.rid)+1:0;
  if(this.allowed(c)&&!save.enemies.length){save.enemies=this.choose(c,s);p.markDirty('dragonArena');}
  c.session.send(NProto.R31801,{point:this.score(c,s,p.rid),status:this.active(c,s)?1:0,open_time:w.next,end_time:w.end,my_rank_lev:rank,history_top_pos:s?.best[p.rid]??0,enemy_list:this.allowed(c)?this.enemyRows(c,s,save.enemies):[],target_awards:[1,3,5].map(num=>({num,status:save.claimed.includes(num)?1:save.count>=num?2:0})),total_num:save.count,log_read_st:s?.logs.some(l=>l.time>=save.readAt&&l.target===p.rid)?0:1});
 }
 private refresh(c:GameContext):void {
  const p=c.session.player;if(!p)return;const s=settleDragonSeason(c.world),save=dragonSave(p,c.world.now());
  if(!this.active(c,s)||c.world.now()-save.refreshAt<Number(dragonValue(c.world,'refresh_cd'))){c.session.send(NProto.R31804,{res:0,msg:'尚未开放或刷新过快'});return;}
  try{p.commitMutation(()=>{save.refreshAt=c.world.now();save.refreshNo++;save.enemies=this.choose(c,s);p.markDirty('dragonArena');});}catch(error){this.fail(c,31804,error);return;}
  c.session.send(NProto.R31804,{res:1,msg:''});c.session.send(NProto.R31805,{enemy_list:this.enemyRows(c,s,save.enemies)});
 }
 private teams(c:GameContext):void {const p=c.session.player;if(!p)return;const type=Number(c.data.type);c.session.send(NProto.R31814,{type,list:this.allowed(c)&&[1,2].includes(type)?dragonSave(p,c.world.now())[type===1?'attack':'defense']:[]});}
 private saveTeams(c:GameContext):void {
  const p=c.session.player;if(!p)return;const type=Number(c.data.type),list=c.data.list as DragonTeam[],s=settleDragonSeason(c.world),rank=s?dragonRanks(s).indexOf(p.rid)+1:0,limit=rank>0&&rank<=20?2:1;
  if(!this.allowed(c)||![1,2].includes(type)||!this.validTeams(c,p,list,type===2)||list.filter(t=>t.is_hide).length>(type===2?limit:0)){c.session.send(NProto.R31815,{res:0,msg:'阵容无效、武将重复或隐藏队伍过多',type});return;}
  try{p.commitMutation(()=>{const save=dragonSave(p,c.world.now());save[type===1?'attack':'defense']=structuredClone(list);p.markDirty('dragonArena');});}catch(error){this.fail(c,31815,error,{type});return;}
  c.session.send(NProto.R31815,{res:1,msg:'',type});
 }
 private swap(c:GameContext):void {
  const p=c.session.player;if(!p)return;const a=Number(c.data.type1),b=Number(c.data.type2),key=a>=29?'defense':'attack',save=dragonSave(p,c.world.now()),teams=save[key],ai=teams.findIndex(t=>t.type===a),bi=teams.findIndex(t=>t.type===b);
  if(!this.allowed(c)||ai<0||bi<0||a===b){c.session.send(NProto.R31817,{res:0,msg:'队伍无效'});return;}
  try{p.commitMutation(()=>{[teams[ai].pos_list,teams[bi].pos_list]=[teams[bi].pos_list,teams[ai].pos_list];p.markDirty('dragonArena');});}catch(error){this.fail(c,31817,error);return;}
  c.session.send(NProto.R31817,{res:1,msg:''});
  c.session.send(NProto.R31820,{type:key==='attack'?1:2,embattle_list:this.embattle(c,p,key==='defense')});
 }
 private summary(units:BattleUnit[]){return units.map(u=>({id:u.id,pos:u.pos,base_id:u.base_id,skin_id:u.skin_id??0,lev:u.lev,star:u.star,wake_lev:u.wake_lev??0,dragon_vein_status:u.dragon_vein_status??0}));}
 private embattle(c:GameContext,p:Player,defense:boolean,hide=false){
  const teams=dragonSave(p,c.world.now())[defense?'defense':'attack'];return teams.map(t=>{const units=this.teamUnits(c,p,t),hidden=hide&&!!t.is_hide;return{type:t.type,s_hero_list:hidden?[]:this.summary(units),fc:Math.min(0xffffffff,computeFightCapacity(p,c.world.deps.data,Object.fromEntries(t.pos_list.map(h=>[String(h.pos),h.id])))),is_hide:t.is_hide};});
 }
 private defense(c:GameContext):void{const p=c.session.player;if(!p)return;const type=Number(c.data.type);c.session.send(NProto.R31820,{type,embattle_list:this.allowed(c)&&[1,2].includes(type)?this.embattle(c,p,type===2):[]});}
 private target(c:GameContext,s:DragonSeason|undefined){
  const p=c.session.player!,save=dragonSave(p,c.world.now()),order=Number(c.data.order),id=Number(c.data.id);
  return Number.isInteger(order)&&order>=1&&order<=save.enemies.length&&save.enemies[order-1]===id?this.enemyRows(c,s,[id])[0]:undefined;
 }
 private preview(c:GameContext):void {
  const p=c.session.player;if(!p)return;const s=settleDragonSeason(c.world),target=this.target(c,s);
  if(!this.active(c,s)||!target){sendError(c,ErrorCode.LIMIT_REACHED);return;}
  const other=this.player(c,target.id),self=this.personRow(c,s,p),their=other?this.embattle(c,other,true,true):this.robotTeams(c,target.id).map((u,i)=>({type:29+i,s_hero_list:this.summary(u),fc:target.fc,is_hide:0}));
  c.session.send(NProto.R31819,{order:Number(c.data.order),id:target.id,combat_list:[{is_atk:1,role_id:p.rid,zone_id:p.row.zone_id,name:p.name,lev:String(p.lev),point:self.point,looks:self.looks,embattle_list:this.embattle(c,p,false)},{is_atk:2,role_id:target.id,zone_id:target.zone_id,name:target.name,lev:String(other?.lev??100),point:target.point,looks:target.looks,embattle_list:their}]});
 }
 private challenge(c:GameContext):void {
  const p=c.session.player;if(!p)return;const s=settleDragonSeason(c.world),save=dragonSave(p,c.world.now()),target=this.target(c,s),item=Number(dragonValue(c.world,'item_id')),cost=Number(dragonValue(c.world,'cost_num'));
  const reject=(msg:string)=>c.session.send(NProto.R31802,{res:0,msg,order:Number(c.data.order)||0,id:Number(c.data.id)||0});
  if(!this.active(c,s)||!s||!target){reject('活动未开启或对手已变化');return;}
  const other=this.player(c,target.id),otherTeams=other&&dragonSave(other,c.world.now()).defense;
  if(!this.validTeams(c,p,save.attack)||other&&(!otherTeams||!this.validTeams(c,other,otherTeams,true))){reject('请先配置三支互不重复的队伍');return;}
  if(countItem(p,item)<cost){reject('演武令不足');return;}
  const enemy=other?otherTeams!.map(t=>this.teamUnits(c,other,t)):this.robotTeams(c,target.id),records:any[]=[];let wins=0,losses=0;
  for(let i=0;i<3;i++){
   const ours=this.teamUnits(c,p,save.attack[i]),foes=enemy[i]?.map((u,index)=>({...u,id:90000+index}));
   if(!ours.length||!foes?.length){reject('阵容缺失');return;}
   const record=makeBattleRecord(c,p,{type:23,stageId:0,sceneId:101,formationSign:26+i,ourUnits:ours,foeUnits:foes,foePlayer:other,foeFormationSign:29+i,foeName:target.name,newbieProtection:false,maxRounds:Number(dragonValue(c.world,'max_round')),timeoutHigherDamage:true});
   record.role_list[1].id=target.id;record.role_list[1].name=target.name;record.role_list[1].zone_id=target.zone_id;
   records.push(record);record.result===1?wins++:losses++;if(wins>=2||losses>=2)break;
  }
  const won=wins>losses,old=this.score(c,s,p.rid),oldTarget=this.score(c,s,target.id);
  // No original score formula is available: use a bounded 20-point local exchange.
  const change=won?Math.min(20,32767-old):0,targetChange=won&&other?-Math.min(20,oldTarget):0,awards=dragonBattleAward(c.world);
  let result:any;
  try{p.commitMutation(()=>{
   if(!removeItem(p,item,cost))throw Error('演武令不足');save.count++;save.enemies=[];p.markDirty('dragonArena');
   s.scores[p.rid]=old+change;if(other)s.scores[other.rid]=oldTarget+targetChange;
   if(!s.entered.includes(p.rid))s.entered.push(p.rid);
   const ranks=dragonRanks(s);for(const [index,rid] of ranks.entries())s.best[rid]=Math.min(s.best[rid]??index+1,index+1);
   const combat=records.map((r,i)=>({record_id:c.world.deps.repo.insertBattleRecord(p.row.zone_id,p.rid,r),result:r.result===1?1:2,index:i+1,fighter_list:r.role_list.map((role:any)=>({zone_id_1:role.zone_id,role_id_1:role.id,name_1:role.name,lev_1:role.group===1?p.lev:other?.lev??this.robot(c,target.id)?.lev??1,fc_1:role.group===1?this.embattle(c,p,false)[i].fc:other?this.embattle(c,other,true)[i].fc:target.fc,group_1:role.group,hero_list_1:this.summary(role.group===1?this.teamUnits(c,p,save.attack[i]):enemy[i].map((u,index)=>({...u,id:90000+index})))}))}));
   result={all_result:won?1:-1,group_1:1,s_role_id:p.rid,s_name:p.name,s_lev:String(p.lev),s_point:old+change,s_point_change:change,s_looks:dragonLooks(p),group_2:2,t_role_id:target.id,t_name:target.name,t_lev:other?.lev??this.robot(c,target.id)?.lev??1,t_point:oldTarget+targetChange,t_point_change:targetChange,t_looks:target.looks,award:awards.map(a=>({base_id:a.base_id,num:a.num})),combat_list:combat};
   s.logs.unshift({id:combat[0].record_id,attacker:p.rid,target:target.id,time:c.world.now(),result});s.logs=s.logs.slice(0,Number(dragonValue(c.world,'log_num'))*Math.max(1,s.entered.length));writeDragonSeason(c.world,s);grantByDesc(p,awards);
  });}catch(error){c.world.log.error('龙战战斗事务失败: '+String(error));reject('保存失败，请重试');return;}
  c.session.send(NProto.R31802,{res:1,msg:'',order:Number(c.data.order),id:target.id});c.session.send(NProto.R31816,{total_num:save.count});c.session.send(NProto.R31803,result);c.session.send(NProto.R31821,{point:old+change,my_rank_lev:dragonRanks(s).indexOf(p.rid)+1});
  if(other){c.world.getOnline(other.rid)?.send(NProto.R31807,{});c.world.getOnline(other.rid)?.send(NProto.R31821,{point:oldTarget+targetChange,my_rank_lev:dragonRanks(s).indexOf(other.rid)+1});}
 }
 private rank(c:GameContext):void {
  const p=c.session.player;if(!p)return;const s=settleDragonSeason(c.world),ranks=s?dragonRanks(s):[],rows=this.allowed(c)?ranks.slice(0,Number(dragonValue(c.world,'rank_all'))).map((rid,i)=>{const other=this.player(c,rid);return other&&this.personRow(c,s,other,i+1);}).filter(x=>!!x):[];
  c.session.send(NProto.R31813,{my_rank:ranks.indexOf(p.rid)+1,my_fc:Math.min(0xffffffff,computeFightCapacity(p,c.world.deps.data)),my_point:this.score(c,s,p.rid),my_name:p.name,my_lev:p.lev,my_max_rank:s?.best[p.rid]??0,my_guild_name:p.row.guild_name,my_looks:dragonLooks(p),rank_list:rows});
 }
 private top(c:GameContext):void {
  const p=c.session.player;if(!p)return;const s=settleDragonSeason(c.world),save=dragonSave(p,c.world.now());
  c.session.send(NProto.R31811,{top_rank_list:this.allowed(c)&&s?dragonRanks(s).slice(0,3).map((rid,i)=>{const other=this.player(c,rid);return other?{...this.personRow(c,s,other,i+1),thumb_num:s.thumbs[rid]??0,is_thumb:save.liked.includes(s.start+':'+rid)?1:0}:undefined;}).filter(x=>!!x):[]});
 }
 private like(c:GameContext):void {
  const p=c.session.player;if(!p)return;const s=settleDragonSeason(c.world),rank=Number(c.data.rank),id=Number(c.data.id),save=dragonSave(p,c.world.now()),token=s?.start+':'+id;
  if(!this.allowed(c)||!s||!Number.isInteger(rank)||rank<1||rank>3||dragonRanks(s)[rank-1]!==id||save.liked.includes(token)||save.liked.length>=Number(dragonValue(c.world,'worship_num'))){c.session.send(NProto.R31812,{res:0,msg:'无效排名或今日已经膜拜',rank:Number.isInteger(rank)?rank:0});return;}
  let got;try{got=p.commitMutation(()=>{save.liked.push(token);p.markDirty('dragonArena');s.thumbs[id]=(s.thumbs[id]??0)+1;writeDragonSeason(c.world,s);return grantByDesc(p,[{type:'gain',label:'item',base_id:72,num:Number(dragonValue(c.world,'worship_gain'))}]);});}catch(error){this.fail(c,31812,error,{rank});return;}
  c.session.send(NProto.R31812,{res:1,msg:'',rank});pushGainPopup(c.session,got);
 }
 private claim(c:GameContext):void {
  const p=c.session.player;if(!p)return;const num=Number(c.data.num),save=dragonSave(p,c.world.now()),tier=c.world.deps.data.record<{award:unknown}>('kf_multiarena_data','targetreward',num);
  if(!this.allowed(c)||![1,3,5].includes(num)||!tier||save.count<num||save.claimed.includes(num)){c.session.send(NProto.R31806,{res:0,msg:'条件不足或已领取',num:num||0,status:0});return;}
  let got;try{got=p.commitMutation(()=>{save.claimed.push(num);p.markDirty('dragonArena');return grantByDesc(p,tier.award);});}catch(error){this.fail(c,31806,error,{num,status:0});return;}
  c.session.send(NProto.R31806,{res:1,msg:'',num,status:1});pushGainPopup(c.session,got);
 }
 private readLogs(c:GameContext):void{const p=c.session.player;if(!p||!this.allowed(c))return;try{p.commitMutation(()=>{dragonSave(p,c.world.now()).readAt=c.world.now()+1;p.markDirty('dragonArena');});}catch(error){c.world.log.error('龙战日志已读保存失败: '+String(error));}}
 private logs(c:GameContext):void {
  const p=c.session.player;if(!p)return;const s=settleDragonSeason(c.world);
  const list=this.allowed(c)?(s?.logs??[]).filter(l=>l.attacker===p.rid||l.target===p.rid).slice(0,Number(dragonValue(c.world,'log_num'))).map(l=>{const r=l.result;return{id:l.id,time:l.time,result:l.attacker===p.rid?r.all_result:-r.all_result,role_list:[{result:r.all_result,role_id:r.s_role_id,name:r.s_name,lev:Number(r.s_lev),point:r.s_point,change_point:r.s_point_change,looks:r.s_looks,zone_id:c.world.deps.config.zoneId},{result:-r.all_result,role_id:r.t_role_id,name:r.t_name,lev:r.t_lev,point:r.t_point,change_point:r.t_point_change,looks:r.t_looks,zone_id:this.player(c,r.t_role_id)?.row.zone_id??0}]};}):[];
  c.session.send(NProto.R31809,{list});
 }
 private history(c:GameContext):void {
  const p=c.session.player;if(!p)return;const s=settleDragonSeason(c.world),log=s?.logs.find(l=>l.id===Number(c.data.id)&&(l.attacker===p.rid||l.target===p.rid));
  c.session.send(NProto.R31810,{his_list:this.allowed(c)&&log?log.result.combat_list.map((battle:any)=>({loop:battle.index,record_id:battle.record_id,time:log.time,role_list:battle.fighter_list.map((r:any)=>({result:r.group_1===1?battle.result:battle.result===1?2:1,role_id:r.role_id_1,zone_id:r.zone_id_1,name:r.name_1,lev:r.lev_1,fc:r.fc_1,index:battle.index,hero_list:r.hero_list_1,pos_list:r.hero_list_1.map((h:any)=>({pos:h.pos,id:h.id})),looks:r.group_1===1?log.result.s_looks:log.result.t_looks}))})):[]});
 }
 private replay(c:GameContext):void {
  const rankedPlayer=c.session.player;if(rankedPlayer){try{const record=rankedPlayer.repo.getBattleRecord(rankedPlayer.row.zone_id,Number(c.data.record_id));if(record&&(record.type===18||record.mirror)){if(record.mirror)sendMirrorReplay(c);else sendDuanReplay(c);return;}}catch(error){c.world.log.error('读取共享战报失败: '+String(error));c.session.send(NProto.R14318,{res:0,msg:'战报读取失败，请重试',record_id:0});return;}}
  const p=c.session.player;if(!p)return;const id=Number(c.data.record_id),s=settleDragonSeason(c.world),allowed=this.allowed(c)&&s?.logs.some(l=>(l.attacker===p.rid||l.target===p.rid)&&l.result.combat_list.some((b:any)=>b.record_id===id));
  const record=allowed?c.world.deps.repo.getBattleRecord(p.row.zone_id,id):undefined;
  if(!record||Number(record.type)!==23){c.session.send(NProto.R14318,{res:0,msg:'战报不存在或无权查看',record_id:id});return;}
  c.session.send(NProto.R14318,{res:1,msg:'',record_id:id});c.session.send(NProto.R14002,{...record,record_type:0,is_skip:0});
 }
 private fail(c:GameContext,cmd:number,error:unknown,extra={}){c.world.log.error('龙战保存失败: '+String(error));c.session.send(cmd,{res:0,msg:'保存失败，请重试',...extra});}
}
