/** 龙脉的只读有效状态。原等级保存在 hero，驻留等级只在投影中应用。 */
import type { GameData } from '../../data/configLoader.ts';
import type { Player } from '../player.ts';
import type { HeroEntity, HeroSave } from '../modules/hero.ts';
import type { GameContext } from '../types.ts';
import { applyDgnSharing } from './dgnSharing.ts';
import {heroLinkEffective} from './heroLinkState.ts';
import {braveSoulEffective} from './braveSoulState.ts';
import { animalSoulEffective } from './animalSoulState.ts';
import {atticAttributes} from './heroAtticState.ts';
import { heroMethodFlat } from './heroMethodState.ts';

export interface DgnSlot { hero_id: number; cd: number; put_lev: number }
export interface DgnSave { status: number; level: number; unlock: number; slots: Record<string,DgnSlot> }
export const newDgn = ():DgnSave => ({status:1,level:330,unlock:0,slots:{}});
export function dgnConst(data:GameData,key:string):number {
  const n=Number(data.record<{val:unknown}>('dragon_vein_data','base',key)?.val);
  if(!Number.isSafeInteger(n)||n<1)throw Error('龙脉基础配置无效');return n;
}
export function dgnSlotCount(data:GameData,save:DgnSave):number {
  return dgnConst(data,'init_slot_num')+save.unlock+(save.status===2?dgnConst(data,'active_slot_add_num'):0);
}
export function dgnHeroes(p:Pick<Player,'read'>):HeroEntity[]{return p.read?.<HeroSave>('hero')?.heroes??[];}
export function dgnView(data:GameData,p:Pick<Player,'read'>){
  const save=p.read?.<DgnSave>('dgn')??newDgn(),heroes=dgnHeroes(p),byId=new Map(heroes.map(h=>[h.id,h]));
  const rawCount=dgnSlotCount(data,save),count=Number.isSafeInteger(rawCount)?Math.min(dgnConst(data,'max_slot_num'),Math.max(0,rawCount)):0,seen=new Set<number>();
  const slots=Array.from({length:count},(_,i)=>{
    const s=save.slots?.[i+1],h=byId.get(Number(s?.hero_id)),valid=h&&!seen.has(h.id);if(valid)seen.add(h.id);
    // Empty rows clear native heroDt; passively removed heroes have no cooldown.
    return {index:i+1,hero_id:valid?h.id:0,cd:valid?0:h?0:s?.hero_id?0:Number(s?.cd??0),put_lev:valid?Number(s?.put_lev??h.lev):0};
  });
  const n=dgnConst(data,'envoy_num'),linked=linkedIdsFromHeroes(heroes),envoyIds=new Set<number>(),heroBase=data.sheet<any>('hero_data','heroBase');
  const envoys=save.status===2?slots.slice(0,n).filter(s=>s.hero_id).map(s=>({index:s.index,hero_id:s.hero_id})):
    heroes.filter(h=>!seen.has(h.id)&&Number.isSafeInteger(h.id)&&h.id>0&&!linked.has(h.id)&&heroBase[String(h.base_id)]?.realm!==5)
      .sort((a,b)=>b.lev-a.lev||a.id-b.id).filter(h=>{if(envoyIds.has(h.id))return false;envoyIds.add(h.id);return true;})
      .slice(0,n).map((h,i)=>({index:i+1,hero_id:h.id}));
  const level=save.status===2?save.level:envoys.length===n?Math.min(...envoys.map(e=>byId.get(e.hero_id)!.lev)):0;
  return {save,slots,envoys,level,count};
}

function linkedIdsFromHeroes(heroes:readonly HeroEntity[]):Set<number>{
  const ids=new Set<number>();
  for(const h of heroes)if(h.link_id!==undefined&&h.link_id!==0){
    if(Number.isSafeInteger(h.id)&&h.id>0&&h.id<=0x7fffffff)ids.add(h.id);
    if(Number.isSafeInteger(h.link_id)&&h.link_id>0&&h.link_id<=0x7fffffff)ids.add(h.link_id);
  }
  return ids;
}
export function dgnMaxLevel(data:GameData,p:Pick<Player,'read'>):number {
  const unique=new Map<number,HeroEntity>();
  for(const h of dgnHeroes(p))if(Number.isSafeInteger(h.wake_lev)&&h.wake_lev>=1&&h.star>=10&&
    h.wake_lev<=Number(data.record<any>('hero_data','heroBase',h.base_id)?.wake_lev??0)){
    const old=unique.get(h.base_id);if(!old||old.wake_lev<h.wake_lev)unique.set(h.base_id,h);
  }
  let cap=dgnConst(data,'active_envoy_init_lev_limit');
  for(const h of unique.values()){
    const row=data.records<any>('dragon_vein_data','levelLimit').filter(r=>Number(r.wake_lev)<=h.wake_lev&&
      (!r.stage_low||h.stage>=Number(r.stage_low))&&(!r.stage_up||h.stage<=Number(r.stage_up)))
      .sort((a,b)=>Number(b.wake_lev)-Number(a.wake_lev)||Number(a.id)-Number(b.id))[0];
    if(row&&Number.isSafeInteger(Number(row.add_lev))&&Number(row.add_lev)>0)cap+=Number(row.add_lev);
  }
  // update[599] pays for level 600; its key is the current level.
  const configured=data.records<any>('dragon_vein_data','update').map(r=>Number(r.lev)+1).filter(Number.isSafeInteger);
  return Math.min(cap,Math.max(dgnConst(data,'active_envoy_init_lev_limit'),...configured));
}
export function dgnMembership(data:GameData,p:Pick<Player,'read'>,id:number):{slot:number;kind:number}{
  return membershipOf(data,dgnView(data,p),id);
}
function membershipOf(data:GameData,view:ReturnType<typeof dgnView>,id:number):{slot:number;kind:number}{
  const slot=view.slots.find(s=>s.hero_id===id)?.index??0;
  if(slot)return {slot,kind:view.save.status===2&&slot<=dgnConst(data,'envoy_num')?1:2};
  return {slot:0,kind:view.envoys.some(e=>e.hero_id===id)?1:0};
}

/** One synchronous roster response shares its dragon view, never effective hero results or clocks. */
export function createDgnProjection(data:GameData,p:Pick<Player,'read'>) {
  let view:ReturnType<typeof dgnView>|undefined;
  const readView=()=>view??=dgnView(data,p);
  return {membership:(id:number)=>membershipOf(data,readView(),id),
    effective:(hero:HeroEntity)=>effectiveHero(data,p,hero,readView)};
}
export function dgnResidentIds(p:Pick<Player,'read'>):number[]{
  return Object.values(p.read?.<DgnSave>('dgn')?.slots??{}).map(s=>Number(s.hero_id)).filter(n=>Number.isSafeInteger(n)&&n>0);
}
/** Ordinary residents cannot train borrowed strength; envoy donors can. */
export function denyDgnAction(ctx:GameContext,id:number,ordinaryOnly=false):boolean {
  const p=ctx.session.player;if(!p)return false;
  const m=dgnMembership(ctx.world.deps.data,p,id);
  if(!m.slot||(ordinaryOnly&&m.kind!==2))return false;
  const raw=dgnHeroes(p).find(h=>h.id===id);
  ctx.session.send(ctx.cmd,{res:0,msg:'请先将武将移出龙脉槽位',id,hero_id:id,pos:Number(ctx.data.pos)||0,
    lev:raw?.lev??0,stage:raw?.stage??0,new_lev:0,attr_list:[],base_id:0});return true;
}
export function dgnEffectiveHero(data:GameData,p:Pick<Player,'read'>,hero:HeroEntity):HeroEntity&{dragon_weapon_lev?:number;method_attrs:Record<string,number>;attic_attrs:Record<string,number>} {
  return effectiveHero(data,p,hero,()=>dgnView(data,p));
}

/** Reuse the roster view only inside one synchronous calculation, never across requests. */
export function dgnEffectiveHeroes(data:GameData,p:Pick<Player,'read'>,heroes:readonly HeroEntity[]):ReturnType<typeof dgnEffectiveHero>[] {
  let view:ReturnType<typeof dgnView>|undefined;
  const readView=()=>view??=dgnView(data,p);
  return heroes.map(hero=>effectiveHero(data,p,hero,readView));
}

function effectiveHero(data:GameData,p:Pick<Player,'read'>,hero:HeroEntity,readView:()=>ReturnType<typeof dgnView>):ReturnType<typeof dgnEffectiveHero> {
  return {...animalSoulEffective(data,p,braveSoulEffective(data,dragonGrowthHero(data,p,hero,readView))),method_attrs:heroMethodFlat(data,p),attic_attrs:atticAttributes(data,p,Number(data.record<any>('hero_data','heroBase',hero.base_id)?.career??0),Object.values(p.read?.<any>('formation')?.pos??{}).includes(hero.id))};
}

function dragonGrowthHero(data:GameData,p:Pick<Player,'read'>,hero:HeroEntity,readView:()=>ReturnType<typeof dgnView>):HeroEntity&{dragon_weapon_lev?:number} {
  if(data.record<any>('hero_data','heroBase',hero.base_id)?.realm===5)return heroLinkEffective(data,p,hero);
  const view=readView(),slot=view.slots.find(s=>s.hero_id===hero.id);
  if(!slot||view.level<=0)return hero;
  const rows=data.records<any>('hero_data','lev_limit').filter(r=>Number(r.star)===hero.star&&Number(r.wake_lev??0)===hero.wake_lev);
  const qualityCap=Math.max(0,...rows.map(r=>Number(r.star_lev_limit)||0));
  const highestStar=Math.max(...Object.keys(data.sheet('hero_data','star')).map(Number));
  const cap=view.save.status===2&&hero.star>=highestStar?Number(data.record<any>('hero_data','star',highestStar)?.lev_limit):qualityCap;
  const lev=cap>0?Math.min(view.level,cap):hero.lev;
  const out={...hero,lev:Math.max(hero.lev,lev)};
  return view.save.status===2&&slot.index<=dgnConst(data,'envoy_num')?out:applyDgnSharing(data,p,out,view);
}
/** Reject corrupt economic state rather than rewriting or discarding it. */
export function validateDgn(data:GameData,p:Pick<Player,'read'>,save:DgnSave):void {
  const max=dgnConst(data,'max_unlock_num')-dgnConst(data,'init_slot_num');
  if(![1,2].includes(save.status)||!Number.isSafeInteger(save.level)||save.level<1||
    !Number.isSafeInteger(save.unlock)||save.unlock<0||save.unlock>max||!save.slots||typeof save.slots!=='object'||Array.isArray(save.slots))throw Error('龙脉存档无效，请检查后重试');
  const ids=new Set<number>(),count=dgnSlotCount(data,save);
  for(const [k,s] of Object.entries(save.slots)){
    const i=Number(k);
    if(!Number.isSafeInteger(i)||String(i)!==k||i<1||i>count||!s||
      !Number.isSafeInteger(s.hero_id)||s.hero_id<0||!Number.isSafeInteger(s.cd)||s.cd<0||
      !Number.isSafeInteger(s.put_lev)||s.put_lev<0||(s.hero_id>0&&ids.has(s.hero_id)))throw Error('龙脉槽位存档无效，请检查后重试');
    if(s.hero_id)ids.add(s.hero_id);
  }
  const heroes=dgnHeroes(p);if(new Set(heroes.map(h=>h.id)).size!==heroes.length)throw Error('武将存档重复，请检查后重试');
}
