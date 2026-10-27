/** Original same-camp conversion. All hero/item identities are planned before any fee or sacrifice. */
import type {GameContext} from '../types.ts';
import type {HeroSave,HeroEntity,EquipEntry} from '../modules/hero.ts';
import {isHeroReplacing} from '../modules/general.ts';
import {parseDescriptors} from './rewards.ts';
import {BAG_VOLUME} from '../modules/bag.ts';
import {getExattr,EquipAttrType} from './item.ts';
export class HeroConversionError extends Error {}
function integer(value:unknown,min=1,max=0x7fffffff):number{if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min||value>max)throw new HeroConversionError('武将转化参数或存档无效');return value;}
export function heroConversionPlan(ctx:GameContext,protectedIds:Set<number>){
 const p=ctx.session.player!,data=ctx.world.deps.data,id=integer(ctx.data.id),target=integer(ctx.data.obj_base_id),raw=ctx.data.consume_list;
 if(!Number.isSafeInteger(p.lev)||p.lev<70)throw new HeroConversionError('70级开启武将转化');
 const save=p.read<HeroSave>('hero');if(!save||!Array.isArray(save.heroes))throw new HeroConversionError('武将不存在');const heroes=new Map<number,HeroEntity>();for(const h of save.heroes){const key=integer(h.id);if(heroes.has(key))throw new HeroConversionError('武将实例重复');heroes.set(key,h);}
 const source=heroes.get(id),base=source&&data.record<any>('hero_data','heroBase',source.base_id),next=data.record<any>('hero_data','heroBase',target);
 if(!source||!base||!next||base.realm===5||next.realm!==base.realm||next.max_star!==15||target===source.base_id)throw new HeroConversionError('请选择同阵营的其他可升至最高星级的武将');
 if(source.lock_status||source.arena_status||source.replace_status||isHeroReplacing(p,id)||protectedIds.has(id)||Number((source as any).link_id)||save.heroes.some(h=>Number((h as any).link_id)===id))throw new HeroConversionError('请先解除锁定、出战、援助、置换或链接');
 integer(source.star,7,15);integer(source.lev);integer(source.stage,0,255);integer(source.wake_lev,0,255);if(source.star>base.max_star||source.star>next.max_star||source.wake_lev>Number(base.wake_lev??0)||source.wake_lev>Number(next.wake_lev??0))throw new HeroConversionError('目标武将无法继承当前养成');
 const recipes=Object.values<any>(data.sheet('hero_change_data','hero_change_data')).filter(r=>r?.realm===base.realm&&r.star===source.star&&r.wake_lev===source.wake_lev);if(recipes.length!==1)throw new HeroConversionError('武将转化原配方缺失或重复');const row=recipes[0],count=integer(row.five_num,1,100);
 if(!Array.isArray(raw)||raw.length!==count)throw new HeroConversionError('请精确选择所需数量的目标五星武将');
 const consumed=new Set<number>(),materials:HeroEntity[]=[];for(const r of raw){const key=integer(r?.id),h=heroes.get(key);if(!h||key===id||consumed.has(key)||h.base_id!==target||h.star!==5||h.wake_lev!==0)throw new HeroConversionError('材料必须为同一种目标五星武将');if(h.lock_status||h.arena_status||h.replace_status||isHeroReplacing(p,key)||protectedIds.has(key)||Number((h as any).link_id)||save.heroes.some(v=>Number((v as any).link_id)===key))throw new HeroConversionError('不能消耗锁定、出战、援助、置换或链接中的材料武将');consumed.add(key);materials.push(h);}
 const feeRaw=row.loss,feeEntries=feeRaw&&typeof feeRaw==='object'?('type'in feeRaw?[feeRaw]:Object.values(feeRaw)):[],fees=parseDescriptors(feeRaw);if(!fees.length||fees.length!==feeEntries.length)throw new HeroConversionError('武将转化费用缺失');let pills=0;for(const fee of fees){if(fee.type!=='loss'||fee.label!=='item'||fee.base_id!==1001120)throw new HeroConversionError('武将转化费用无效');pills=integer(pills+integer(fee.num));}
 if(!data.record('item_data','get_data',1001120))throw new HeroConversionError('转化丹原配置缺失');
 const bag=p.read<any>('bag');if(!bag||!Array.isArray(bag.items))throw new HeroConversionError('转化丹不足');const stock=new Map<number,any>();let maxId=0;for(const item of bag.items){const key=integer(item.id);integer(item.base_id);integer(item.num);integer(item.bind,0,1);if(stock.has(key))throw new HeroConversionError('背包实例重复');stock.set(key,item);maxId=Math.max(maxId,key);}
 const references=new Map<number,{hero:number;key:string;e:EquipEntry}[]>();for(const h of save.heroes)for(const [key,list]of Object.entries(h)){if(!key.endsWith('_list')||key==='field_list')continue;if(!Array.isArray(list))throw new HeroConversionError('武将装备存档无效');if(['tactics_list','soul_list'].includes(key))continue;for(const e of list){const eid=integer(e?.id);integer(e?.base_id);const a=references.get(eid)??[];a.push({hero:h.id,key,e});references.set(eid,a);maxId=Math.max(maxId,eid);}}
 const nextId=integer(bag.next_id);if(nextId<=maxId)throw new HeroConversionError('背包与装备实例序号冲突');
 const feesById=new Map<number,number>();let left=pills;for(const item of [...bag.items].sort((a,b)=>b.bind-a.bind||a.id-b.id)){if(item.base_id!==1001120||references.has(item.id)||Number(item.lev??0)!==0||!Array.isArray(item.exattr??[])||(item.exattr??[]).some((a:any)=>Number(a?.value)!==0))continue;const n=Math.min(left,item.num);if(n){feesById.set(item.id,n);left-=n;}if(!left)break;}if(left)throw new HeroConversionError('转化丹数量不足');
 const returns:EquipEntry[]=[];for(const key of ['jinnang_list','horse_list']as const)for(const e of source[key]){if(references.get(e.id)?.length!==1)throw new HeroConversionError('退回装备实例有重复引用');const existing=stock.get(e.id);if(key==='horse_list'&&existing){if(existing.base_id!==e.base_id||existing.num!==1)throw new HeroConversionError('战马背包引用冲突');}else{if(existing)throw new HeroConversionError('退回锦囊实例已在背包');returns.push(e);}}
 let weaponTarget:number|undefined,weaponLevel:number|undefined;if(source.weapon_list.length){if(source.weapon_list.length!==1)throw new HeroConversionError('神兵装备存档无效');const e=source.weapon_list[0],oldWeapon=integer(data.record<any>('hero_weapon_data','base_info',source.base_id)?.weapon_id);weaponTarget=integer(data.record<any>('hero_weapon_data','base_info',target)?.weapon_id);const c=data.record<any>('item_data','get_data',weaponTarget),owned=stock.get(e.id);if(e.base_id!==oldWeapon||references.get(e.id)?.length!==1||c?.group!==11||owned&&(owned.base_id!==oldWeapon||owned.num!==1))throw new HeroConversionError('神兵转化原配置或实例无效');
  const progress=owned??e;if(!Array.isArray(progress.exattr??[]))throw new HeroConversionError('神兵培养存档无效');weaponLevel=integer(progress.lev??getExattr(progress.exattr,EquipAttrType.weaponStren),0,100);if(!data.record('hero_weapon_data','strengthen',weaponLevel))throw new HeroConversionError('神兵培养等级无法继承');
  // Native weapons stay in the bag while worn. Old removed-bag saves can retain the same historical ID too.
  if(!owned)returns.push(e);
 }
 if(source.brave_soul_status||source.brave_soul_lev){const soul=data.record<any>('hero_brave_soul_data','soul_data',target),str=data.record<any>('hero_brave_soul_data','soul_str',next.career*1000+Number(source.brave_soul_lev??0));if(soul?.is_open!==1||!str)throw new HeroConversionError('目标英魂配置无法继承，请先选择其他武将');}
 let depleted=0;for(const [key,n]of feesById)if(stock.get(key).num===n)depleted++;
 // Equipped fodder is returned by the existing hero material lifecycle; count its slots in advance too.
 let materialSlots=0;for(const h of materials)for(const e of h.eqm_list){if(stock.has(e.id)||references.get(e.id)?.length!==1)throw new HeroConversionError('材料武将装备实例冲突');materialSlots++;}
 if(bag.items.length-depleted+returns.length+materialSlots+BAG_VOLUME>32767)throw new HeroConversionError('背包空间不足，请先整理物品');
 return{save,source,target,next,materials,consumed,feesById,weaponTarget,weaponLevel,returns};
}
