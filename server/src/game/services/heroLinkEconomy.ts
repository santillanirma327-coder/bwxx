/** Canonical ownership and economic plans for native dimensional links. */
import type {GameContext} from '../types.ts';
import type {Player} from '../player.ts';
import type {HeroEntity,HeroSave,EquipEntry} from '../modules/hero.ts';
import {heroLinkPair} from './heroLinkState.ts';
import {dgnResidentIds} from './dgnState.ts';
export class HeroLinkError extends Error {}
export const HERO_LINK_UNLINK_GOLD=100; // language 5639 and native 5643 / DgnDmt both specify 100.
export function linkInteger(value:unknown,min=1,max=0x7fffffff):number{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw new HeroLinkError('羁绊链接参数或存档无效');return value;}
const gearKeys=['eqm_list','weapon_list','seal_list','jinnang_list','jade_list','horse_list']as const;
function heroes(ctx:GameContext):HeroEntity[]{const rows=ctx.session.player!.read<HeroSave>('hero')?.heroes;if(!Array.isArray(rows))throw new HeroLinkError('武将存档无效');const ids=new Set<number>();for(const h of rows){const id=linkInteger(h.id);if(ids.has(id))throw new HeroLinkError('武将实例重复');ids.add(id);if(!ctx.world.deps.data.record('hero_data','heroBase',h.base_id))throw new HeroLinkError('武将原配置不存在');if(h.link_id!==undefined&&h.link_id!==0&&!heroLinkPair(ctx.world.deps.data,ctx.session.player!,id))throw new HeroLinkError('已有羁绊链接存档无效，请检查后重试');}return rows;}
/** Every persisted local team is checked before creating a pair; later team saves must use the same conflict rule. */
export function storedHeroTeams(p:Pick<Player,'read'>):number[][]{
 const f=p.read<any>('formation'),teams:any[]=[f?.pos,f?.trial,...Object.values(f?.bySign??{})],d=p.read<any>('dungeon');if(d?.endlessRun?.positions)teams.push(d.endlessRun.positions);
 for(const key of ['yanshan','mingzhao'])for(const t of p.read<any>(key)?.teams??[])teams.push(Object.fromEntries((t.pos_list??[]).map((q:any)=>[q.pos,q.id])));
 for(const key of ['attack','defense'])for(const t of p.read<any>('dragonArena')?.[key]??[])teams.push(Object.fromEntries((t.pos_list??[]).map((q:any)=>[q.pos,q.id])));
 for(const t of Object.values<any>(p.read<any>('siege')?.emb??{}))teams.push(t.pos);
 return teams.filter(v=>v&&typeof v==='object'&&!Array.isArray(v)).map(v=>Object.values(v).map(Number).filter(n=>Number.isSafeInteger(n)&&n>0));
}
function checkPending(p:Player,id:number){const pending=p.read<any>('general')?.pending;if(pending?.[String(id)]!==undefined)throw new HeroLinkError('请先保存或取消武将置换');}
function checkAvatarBaseline(h:HeroEntity){if(h.lev!==1||h.star!==5||h.stage!==0||h.wake_lev!==0||h.exp!==0)throw new HeroLinkError('魔武将历史培养存档需先核对，不能覆盖已有成长');}
export function heroLinkCreatePlan(ctx:GameContext){
 const p=ctx.session.player!,data=ctx.world.deps.data,rows=heroes(ctx),donorId=linkInteger(ctx.data.hero_id),avatarId=linkInteger(ctx.data.link_hero_id),donor=rows.find(h=>h.id===donorId),avatar=rows.find(h=>h.id===avatarId);
 if(!donor||!avatar||donorId===avatarId||data.record<any>('hero_data','heroBase',avatar.base_id)?.realm!==5||data.record<any>('hero_data','heroBase',donor.base_id)?.realm===5)throw new HeroLinkError('请选择自己的魔武将及另一名普通武将');
 checkAvatarBaseline(avatar);
 if(!Number.isSafeInteger(donor.star)||donor.star<6)throw new HeroLinkError('被链接武将需达到6星');if(avatar.link_id||donor.link_id)throw new HeroLinkError('武将已有羁绊链接，请先解除');
 checkPending(p,donorId);checkPending(p,avatarId);if(avatar.replace_status||donor.replace_status)throw new HeroLinkError('置换中的武将不能建立链接');
 if(dgnResidentIds(p).some(id=>id===avatarId||id===donorId))throw new HeroLinkError('请先将武将移出龙脉槽位');
 if(storedHeroTeams(p).some(ids=>ids.includes(donorId)&&ids.includes(avatarId)))throw new HeroLinkError('建立羁绊链接的武将不可同时上阵');
 // Validate the complete prospective relation without ever mutating the real roster.
 const shadowRows=structuredClone(rows);shadowRows.find(h=>h.id===avatarId)!.link_id=donorId;shadowRows.find(h=>h.id===donorId)!.link_id=avatarId;
 const reader={read:(key:string)=>key==='hero'?{heroes:shadowRows}:p.read(key)}as Pick<Player,'read'>;if(!heroLinkPair(data,reader,avatarId))throw new HeroLinkError('被链接武将的成长存档无效');
 for(const key of ['jinnang_list','jade_list']as const)for(const e of avatar[key]??[]){const r=key==='jinnang_list'?data.record<any>('hero_jinnang_data','pos',e.pos):data.record<any>('hero_jade_data','hero_jade_pos',e.pos);if(!r||donor.star<Number(r.need_star??0))throw new HeroLinkError('自身装备需要更高的链接星级，请先卸下');}
 if(avatar.rune_id&&donor.star<Number(data.record<any>('hero_rune_data','1','hero_star_limit')?.val??10))throw new HeroLinkError('自身兵符需要更高的链接星级，请先卸下');
 if(avatar.horse_list?.some(e=>e.pos===2)&&donor.star<Number(data.record<any>('hero_horse_data','hero_horse_key','second_hero_star')?.val??12))throw new HeroLinkError('二号位战马需要更高的链接星级，请先卸下');
 // Check the real donor references too; only the avatar returns are actually applied.
 heroOwnedGearReturns(ctx,donor,['eqm_list','weapon_list','seal_list']);
 return{avatar,donor,returns:heroOwnedGearReturns(ctx,avatar,['eqm_list','weapon_list','seal_list'])};
}
export function heroLinkRemovePlan(ctx:GameContext){
 const p=ctx.session.player!,data=ctx.world.deps.data;heroes(ctx);const id=linkInteger(ctx.data.hero_id),pair=heroLinkPair(data,p,id);if(!pair||pair.avatar.id!==id)throw new HeroLinkError('该魔武将没有可解除的羁绊链接');
 checkAvatarBaseline(pair.avatar);
 const balance=linkInteger(p.read<any>('wallet')?.res?.['-3']??0,0,0xffffffff);if(balance<HERO_LINK_UNLINK_GOLD)throw new HeroLinkError('解除羁绊链接需要100元宝');
 const soulItems:number[]=[],positions=new Set<number>();for(const st of pair.avatar.soul_list??[]){const bid=linkInteger(st?.soul_base_id),pos=linkInteger(st?.pos,1,6);if(positions.has(pos)||!data.record('hero_rune_data','5',bid)||!data.record('item_data','get_data',bid))throw new HeroLinkError('自身魂石存档无效');positions.add(pos);soulItems.push(bid);}
 if(pair.avatar.rune_id&&!p.read<any>('rune')?.runes?.includes(pair.avatar.rune_id))throw new HeroLinkError('自身兵符拥有记录无效');
 if(pair.avatar.rune_id&&p.read<HeroSave>('hero')!.heroes.some(h=>h.id!==id&&h.rune_id===pair.avatar.rune_id))throw new HeroLinkError('自身兵符穿戴记录重复');
 return{...pair,soulItems,returns:heroOwnedGearReturns(ctx,pair.avatar,gearKeys)};
}
function heroOwnedGearReturns(ctx:GameContext,hero:HeroEntity,keys:readonly typeof gearKeys[number][]):EquipEntry[]{
 const p=ctx.session.player!,bag=p.read<any>('bag');if(!bag||!Array.isArray(bag.items))throw new HeroLinkError('装备背包存档无效');const stock=new Map<number,any>();let maximum=0;for(const item of bag.items){const id=linkInteger(item.id);linkInteger(item.base_id);linkInteger(item.num);linkInteger(item.bind,0,1);if(stock.has(id))throw new HeroLinkError('背包实例重复');stock.set(id,item);maximum=Math.max(maximum,id);}
 const refs=new Map<number,number>();for(const h of p.read<HeroSave>('hero')?.heroes??[])for(const key of gearKeys){if(!Array.isArray(h[key]))throw new HeroLinkError('自身装备存档无效');for(const e of h[key]){const id=linkInteger(e.id);linkInteger(e.base_id);refs.set(id,(refs.get(id)??0)+1);maximum=Math.max(maximum,id);}}
 if(linkInteger(bag.next_id)<=maximum)throw new HeroLinkError('背包与装备序号冲突');const returns:EquipEntry[]=[];
 for(const key of keys){const positions=new Set<number>();for(const entry of hero[key]){linkInteger(entry.pos,1,12);if(positions.has(entry.pos)||entry.bind!==undefined&&![0,1].includes(entry.bind)||entry.lev!==undefined&&(!Number.isSafeInteger(entry.lev)||entry.lev<0)||entry.exattr!==undefined&&(!Array.isArray(entry.exattr)||entry.exattr.some(e=>!Number.isSafeInteger(e.type)||!Number.isFinite(e.value))))throw new HeroLinkError('自身装备培养或孔位存档无效');positions.add(entry.pos);if(refs.get(entry.id)!==1||!ctx.world.deps.data.record('item_data','get_data',entry.base_id))throw new HeroLinkError('自身装备身份或引用无效');const owned=stock.get(entry.id);if((key==='weapon_list'||key==='horse_list')&&owned){if(owned.base_id!==entry.base_id||owned.num!==1)throw new HeroLinkError('自身装备背包引用冲突');}else{if(owned)throw new HeroLinkError('自身装备已在背包，不能重复返还');returns.push(entry);}}}
 return returns;
}
