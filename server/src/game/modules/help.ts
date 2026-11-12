/** Real same-zone support dispatch/shortlist. public_list means my dispatched heroes,
 * select_list selected friends, friend_list remaining friend dispatches, use_list consumed supports.
 * 8827 verifies dispatch of the strongest hero, including a hero in the main formation.
 */
import type { GameContext, GameModule, ModuleRegistrar } from '../types.ts';
import { Player } from '../player.ts';
import { getHeroes, findHero, HeroModule, type HeroEntity } from './hero.ts';
import { friendStateKey, type FriendState } from '../services/friendState.ts';
import { ourUnits, type BattleUnit } from '../services/battle.ts';
import { pushMailList } from './mail.ts';
import {recordSevenGoal} from '../services/sevenGoalProgress.ts';

export interface HelpSave {
  sel:Record<string,number>; // Obsolete self-roster selections retained only as historical data.
  dispatched:Record<string,number[]>;
  selectedRoles?:Record<string,number[]>;
  usage?:{day:string;used:Record<string,SupportSnapshot[]>;rewarded:string[]};
}
export function getHelpSave(player:Player):HelpSave {
  const s=player.get<HelpSave>('help',()=>({sel:{},dispatched:{},selectedRoles:{}}));
  s.selectedRoles??={};return s;
}
export interface SupportSnapshot {
  roleId:number; sourceHeroId:number; hero:HeroEntity; fc:number;
  panel:Record<string,unknown>;
  unit:Omit<BattleUnit,'buffs'|'combatAttrs'> & {combatAttrs:[number,number][]};
}
/** The BWXX text specifies friendship-point mail but no quantity; this is a provisional local amount. */
export const SUPPORT_MAIL_POINTS=10;
function usage(ctx:GameContext):NonNullable<HelpSave['usage']> {
  const player=ctx.session.player!,save=getHelpSave(player),day=new Date((ctx.world.now()+8*3600)*1000).toISOString().slice(0,10);
  if(!save.usage||day>save.usage.day){save.usage={day,used:{},rewarded:[]};player.markDirty('help');}
  return save.usage;
}
function usedSupport(ctx:GameContext,type:number,roleId:number,heroId:number):boolean {
  return (usage(ctx).used[String(type)]??[]).some(s=>s.roleId===roleId&&s.sourceHeroId===heroId);
}
/** Run inside the borrower's settlement transaction; mail and usage roll back with the battle. */
export function consumeSupport(ctx:GameContext,type:number,snapshot:SupportSnapshot):void {
  const player=ctx.session.player!,state=usage(ctx);
  if(usedSupport(ctx,type,snapshot.roleId,snapshot.sourceHeroId))throw Error('助战武将今日已出战过');
  (state.used[String(type)]??=[]).push(structuredClone(snapshot));player.markDirty('help');
  // Replacing the dispatch must not farm multiple donor mails from the same borrower on one day.
  const key=type+':'+snapshot.roleId;
  if(!state.rewarded.includes(key)){
    const now=Math.floor(ctx.world.now());ctx.world.deps.repo.addMail({rid:snapshot.roleId,title:'好友支援奖励',
      content:`${player.name}使用了您派遣的支援武将，感谢相助！`,sender:'系统',
      items:JSON.stringify({assets:[],items:[{base_id:10,bind:1,quantity:SUPPORT_MAIL_POINTS}]}),created_at:now,expire_at:now+30*86400});
    state.rewarded.push(key);
    player.afterCommit(()=>pushMailList(ctx.world,snapshot.roleId));
  }
}
function friendIds(ctx:GameContext):number[]{
  const player=ctx.session.player!,raw=ctx.world.deps.repo.getGlobal(friendStateKey(player.row.zone_id));
  if(!raw)return [];
  const state=JSON.parse(raw) as FriendState,own=state.users[String(player.rid)];
  return (own?.friends??[]).filter(id=>{
    const other=state.users[String(id)];
    return other?.friends.includes(player.rid)&&!own.blocked.includes(id)&&!other.blocked.includes(player.rid);
  });
}
function ownerOf(ctx:GameContext,id:number):Player|undefined {
  const own=ctx.session.player!;if(id===own.rid)return own;
  const row=ctx.world.deps.repo.getRole(id);if(!row||row.zone_id!==own.row.zone_id)return;
  return ctx.world.getOnline(id)?.player??new Player(ctx.world.deps.repo,row,()=>ctx.world.now());
}
function dispatches(ctx:GameContext,owner:Player,type:number):HeroEntity[]{
  const ids=getHelpSave(owner).dispatched[String(type)]??[];
  return [...new Set(ids)].map(id=>findHero(owner,id)).filter((h):h is HeroEntity=>!!h);
}
function heroEntry(ctx:GameContext,owner:Player,hero:HeroEntity,pos=1):any {
  const h=new HeroModule().heroToProto(hero,ctx.world.deps.data,owner);
  return {...h,role_id:owner.rid,role_name:owner.name,id:hero.id,pos,return_end_time:0,card_id:0};
}
export function restoreSupport(snapshot:SupportSnapshot):BattleUnit {
  const unit=structuredClone(snapshot.unit);
  return {...unit,buffs:new Map(),combatAttrs:new Map(unit.combatAttrs)};
}
/** Called once at trial entry. The frozen donor stats remain available after donor logout or equipment changes. */
export function resolveSupport(ctx:GameContext,type:number,roleId:number,pos:number):SupportSnapshot {
  const own=ctx.session.player!;
  if (!Number.isInteger(pos) || pos < 1 || pos > 6) throw Error('支援位置无效');
  if(!Number.isSafeInteger(roleId)||roleId===own.rid||!friendIds(ctx).includes(roleId)
    ||!getHelpSave(own).selectedRoles?.[String(type)]?.includes(roleId))throw Error('请先选择有效好友支援');
  const owner=ownerOf(ctx,roleId),hero=owner?dispatches(ctx,owner,type)[0]:undefined;
  if(!owner||!hero)throw Error('好友支援武将已撤回');
  if(usedSupport(ctx,type,roleId,hero.id))throw Error('助战武将今日已出战过');
  const fc=Number(heroEntry(ctx,owner,hero).fc),max=Math.max(0,...getHeroes(own).heroes.map(h=>Number(heroEntry(ctx,own,h).fc)));
  if(type===1&&fc>max*1.2)throw Error('支援武将战力超过自身最高武将的120%');
  if(type===3){
    const cap=Number(ctx.world.deps.data.record<{value:number}>('base_data','1',5)?.value ?? 0);
    if((usage(ctx).used['3']??[]).length>=cap)throw Error('今日四国助战次数已用完');
    const ratio=Number(ctx.world.deps.data.record<{value:number}>('base_data','1',3)?.value ?? 0)/10000;
    if(fc>max*ratio)throw Error('支援武将战力超过自身最高武将上限');
  }
  const donor=ourUnits(ctx,owner,undefined,1,{[String(pos)]:hero.id})[0];
  if(!donor)throw Error('支援武将属性无效');
  let id=2147483647;const existing=new Set(getHeroes(own).heroes.map(h=>h.id));while(existing.has(id))id--;
  const {buffs,combatAttrs,...unit}=donor;unit.id=id;unit.pos=pos;
  return {roleId,sourceHeroId:hero.id,hero:structuredClone(hero),fc,panel:heroEntry(ctx,owner,hero,pos),unit:{...unit,combatAttrs:[...(combatAttrs??new Map())]}};
}
export class HelpModule implements GameModule {
  readonly name='help';
  register(reg:ModuleRegistrar):void {
    for(const cmd of [14020,14021,14022,14023])reg.on(cmd,ctx=>this.handle(ctx));
  }
  private handle(ctx:GameContext):void {
    const player=ctx.session.player;if(!player)return;
    const session=Object.create(ctx.session);
    session.send=(cmd:number,payload:Record<string,unknown>)=>{const copy=structuredClone(payload);player.afterCommit(()=>ctx.session.send(cmd,copy));};
    const local={...ctx,session},type=Number(ctx.data.type);
    try{player.commitMutation(()=>{
      if(!Number.isSafeInteger(type)||![1,2,3].includes(type))throw Error('支援玩法类型无效');
      if(ctx.cmd===14020)this.list(local,type);
      else if(ctx.cmd===14021)this.dispatch(local,type);
      else this.select(local,type,ctx.cmd===14022);
    });}catch(error){
      ctx.world.log.warn(`支援拒绝 rid=${player.rid}: ${String(error)}`);
      if(ctx.cmd===14020)ctx.session.send(14020,{type,select_list:[],friend_list:[],public_list:[],use_list:[]});
      else ctx.session.send(ctx.cmd,{res:0,msg:String(error instanceof Error?error.message:error),type,hero_id:Number(ctx.data.hero_id??0),role_id:Number(ctx.data.role_id??0)});
    }
  }
  private list(ctx:GameContext,type:number):void {
    const own=ctx.session.player!,save=getHelpSave(own),selected=save.selectedRoles?.[String(type)]??[],friends:any[]=[],shortlist:any[]=[];
    const used=usage(ctx).used[String(type)]??[];
    for(const id of friendIds(ctx)){
      const owner=ownerOf(ctx,id);if(!owner)continue;
      for(const hero of dispatches(ctx,owner,type)){
        if(used.some(s=>s.roleId===id&&s.sourceHeroId===hero.id))continue;
        const entry=heroEntry(ctx,owner,hero);
        (selected.includes(id)?shortlist:friends).push(entry);
      }
    }
    for(const ls of [friends,shortlist])ls.sort((a,b)=>b.fc-a.fc);
    ctx.session.send(14020,{type,select_list:shortlist,friend_list:friends,
      public_list:dispatches(ctx,own,type).map((h,i)=>heroEntry(ctx,own,h,i+1)),use_list:used.map(s=>s.panel)});
  }
  private dispatch(ctx:GameContext,type:number):void {
    const player=ctx.session.player!,id=Number(ctx.data.hero_id),hero=Number.isSafeInteger(id)?findHero(player,id):undefined;
    if(!hero)throw Error('武将不存在');
    const save=getHelpSave(player);
    if(type===3){
      const entry=heroEntry(ctx,player,hero),other=dispatches(ctx,player,type).filter(h=>heroEntry(ctx,player,h).realm!==entry.realm);
      save.dispatched[String(type)]=[...other.map(h=>h.id),id];
    }else save.dispatched[String(type)]=[id];
    player.markDirty('help');if(type===1)recordSevenGoal(ctx,'trialDispatch');
    ctx.session.send(14021,{res:1,msg:'',type,hero_id:id});
  }
  private select(ctx:GameContext,type:number,choose:boolean):void {
    const player=ctx.session.player!,roleId=Number(ctx.data.role_id),save=getHelpSave(player);
    if(!Number.isSafeInteger(roleId)||roleId<=0)throw Error('支援角色参数无效');
    const selected=save.selectedRoles![String(type)]??[];
    if(choose){
      if(roleId===player.rid||!friendIds(ctx).includes(roleId))throw Error('只能借用同区好友已派遣的支援');
      const owner=ownerOf(ctx,roleId);if(!owner||!dispatches(ctx,owner,type).length)throw Error('好友尚未派遣支援');
      if(dispatches(ctx,owner,type).every(h=>usedSupport(ctx,type,roleId,h.id)))throw Error('助战武将今日已出战过');
      save.selectedRoles![String(type)]=[...new Set([...selected,roleId])];
    }else save.selectedRoles![String(type)]=selected.filter(id=>id!==roleId);
    player.markDirty('help');ctx.session.send(ctx.cmd,{res:1,msg:'',type,role_id:roleId});
  }
}
