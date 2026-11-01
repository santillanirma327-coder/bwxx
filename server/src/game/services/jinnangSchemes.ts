import {readFileSync} from 'node:fs';
import { highestEquipmentId } from './equipmentIds.ts';
import type {GameData} from '../../data/configLoader.ts';
import type {Player} from '../player.ts';
import type {HeroEntity,HeroSave,EquipEntry} from '../modules/hero.ts';
import type {BagSave,ItemStack} from '../modules/initialSave.ts';
import {jinnangInfo,isJinnangItem,validateJinnangPlacement} from '../modules/jinnang.ts';

export const SCHEME_LOCAL=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/jinnang-schemes.json',import.meta.url),'utf8')) as {expandGold:number;nameMaxCodePoints:number};
if(!Number.isSafeInteger(SCHEME_LOCAL.expandGold)||SCHEME_LOCAL.expandGold<0||SCHEME_LOCAL.expandGold>0x7fffffff||!Number.isSafeInteger(SCHEME_LOCAL.nameMaxCodePoints)||SCHEME_LOCAL.nameMaxCodePoints<1||SCHEME_LOCAL.nameMaxCodePoints>100)throw Error('Invalid local jinnang scheme policy');
export class SchemeError extends Error{}
export function schemeInt(v:unknown,min=1,max=0x7fffffff):number{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new SchemeError('方案参数无效');return v;}
export interface SchemeSlot{id:number;pos:number}
export interface JinnangScheme{id:number;name:string;time:string;slots:SchemeSlot[]}
export interface SchemeSave{version:1;limit:number;nextId:number;schemes:JinnangScheme[]}
export function schemeBounds(data:GameData):{initial:number;max:number}{const initial=schemeInt(data.record<any>('base_data','1',301)?.value,1,20),max=schemeInt(data.record<any>('base_data','1',302)?.value,initial,20);return{initial,max};}
export function schemeName(v:unknown):string{if(typeof v!=='string'||!v.trim()||[...v].length>SCHEME_LOCAL.nameMaxCodePoints||/[\x00-\x1f\x7f<>]/u.test(v))throw new SchemeError('方案名称需为1～'+SCHEME_LOCAL.nameMaxCodePoints+'字且不能包含控制符或标签');return v.trim();}
export function schemeState(data:GameData,p:Player):SchemeSave{
 const {initial,max}=schemeBounds(data),s=p.read<SchemeSave>('jinnangSchemes');if(s===undefined)return{version:1,limit:initial,nextId:1,schemes:[]};
 if(!s||typeof s!=='object'||Array.isArray(s))throw new SchemeError('方案存档异常');
 if(s.version!==1||!Array.isArray(s.schemes)||s.schemes.length>schemeInt(s.limit,initial,max))throw new SchemeError('方案存档异常');schemeInt(s.nextId);const ids=new Set<number>();
 for(const row of s.schemes){schemeInt(row.id);if(ids.has(row.id)||row.id>=s.nextId||schemeName(row.name)!==row.name||typeof row.time!=='string'||row.time.length>32||!Array.isArray(row.slots)||!row.slots.length||row.slots.length>10)throw new SchemeError('方案存档异常');ids.add(row.id);const items=new Set(),positions=new Set();for(const e of row.slots){schemeInt(e.id);schemeInt(e.pos,1,10);if(items.has(e.id)||positions.has(e.pos))throw new SchemeError('方案物品重复');items.add(e.id);positions.add(e.pos);}}
 return s;
}
export interface OwnedSilk{entry:EquipEntry|ItemStack;hero?:HeroEntity;pos:number}
/** Scan real ownership, including otherwise unrelated equipment references, before moving anything. */
/**
 * ★ 2026-10-29：兜底的 `max_num` 从 **0 改成 100** ——
 * 与 `hero.ts` 的 `getHeroes()` 工厂保持一致。
 *
 * 原因：本函数的 `roster` 会被 `schemeEquipPlan` **写回存档**（`p.set('hero', …)`），
 * 兜底值 0 会让"完全没有武将存档"的边界情况下把上限写成 0
 * （`heroCapacity` 的 `max(buy_count, max_num - 100)` 虽然能兜住，
 *  但存一个和工厂不一致的值没必要）✓
 *
 * ⚠️ 上限的**权威算法**是 `hero.ts` 的 `heroCapacity(player)`，不是这个字段 ✓
 */
export function schemeInventory(data:GameData,p:Player):{roster:HeroSave;bag:BagSave;owned:Map<number,OwnedSilk>}{
 const rawRoster=p.read<HeroSave>('hero'),rawBag=p.read<BagSave>('bag');
 if(rawRoster!==undefined&&(!rawRoster||typeof rawRoster!=='object'||Array.isArray(rawRoster))||rawBag!==undefined&&(!rawBag||typeof rawBag!=='object'||Array.isArray(rawBag)))throw new SchemeError('锦囊物品存档异常');
 let roster=rawRoster??{heroes:[],next_id:1,max_num:100,buy_count:0};
 if(Array.isArray(roster.heroes)&&roster.heroes.some(h=>h&&h.jinnang_list===undefined))roster={...roster,heroes:roster.heroes.map(h=>h&&h.jinnang_list===undefined?{...h,jinnang_list:[]}:h)};
 let bag=rawBag;if(bag===undefined){const high=Math.max(999,highestEquipmentId(roster));if(high>=0x7fffffff)throw new SchemeError('背包实例编号已满');bag={next_id:high+1,items:[]};}
 if(!Array.isArray(roster.heroes)||!Array.isArray(bag.items))throw new SchemeError('锦囊物品存档异常');
 const owned=new Map<number,OwnedSilk>(),bagIds=new Set<number>(),other=new Set<number>(),heroIds=new Set<number>();
 const validEntry=(e:EquipEntry|ItemStack)=>{schemeInt(e.id);schemeInt(e.base_id);if(e.bind!==undefined&&e.bind!==0&&e.bind!==1||e.lev!==undefined&&(!Number.isSafeInteger(e.lev)||e.lev<0||e.lev>0x7fffffff)||e.exattr!==undefined&&(!Array.isArray(e.exattr)||e.exattr.length>100))throw new SchemeError('锦囊实例属性异常');for(const a of (e.exattr??[])as any[]){if(!a||typeof a!=='object'||!Number.isSafeInteger(a.type)||a.type<1||a.type>0x7fffffff||!Number.isSafeInteger(a.value)||Math.abs(a.value)>0x7fffffff||a.target!==undefined&&(!Number.isSafeInteger(a.target)||Math.abs(a.target)>0x7fffffff)||a.desc!==undefined&&(typeof a.desc!=='string'||a.desc.length>4096))throw new SchemeError('锦囊附加属性异常');}};
 for(const e of bag.items){schemeInt(e.id);if(bagIds.has(e.id))throw new SchemeError('背包实例重复');bagIds.add(e.id);if(!isJinnangItem(data,e.base_id))continue;validEntry(e);schemeInt(e.num,1,0xffffffff);if(e.num>1&&((e.lev??0)!==0||(e.exattr?.length??0)!==0))throw new SchemeError('带属性锦囊不能堆叠');owned.set(e.id,{entry:e,pos:0});}
 for(const h of roster.heroes){schemeInt(h.id);if(heroIds.has(h.id)||!Array.isArray(h.jinnang_list))throw new SchemeError('武将锦囊存档异常');heroIds.add(h.id);const positions=new Set<number>();
  for(const [key,list]of Object.entries(h))if(key.endsWith('_list')&&key!=='jinnang_list'&&key!=='field_list'&&Array.isArray(list))for(const e of list)if(e?.id)other.add(e.id);
  for(const e of h.jinnang_list){validEntry(e);schemeInt(e.pos,1,12);if(!isJinnangItem(data,e.base_id)||!jinnangInfo(data,e.base_id)||owned.has(e.id)||bagIds.has(e.id)||positions.has(e.pos))throw new SchemeError('锦囊归属或孔位重复');positions.add(e.pos);owned.set(e.id,{entry:e,hero:h,pos:e.pos});}}
 for(const id of owned.keys())if(other.has(id))throw new SchemeError('锦囊实例被其他装备引用');return{roster,bag,owned};
}
export function schemeHero(inv:ReturnType<typeof schemeInventory>,id:unknown):HeroEntity{const h=inv.roster.heroes.find(h=>h.id===schemeInt(id));if(!h)throw new SchemeError('武将不存在');return h;}
export function schemeNormal(data:GameData,e:OwnedSilk):boolean{return jinnangInfo(data,e.entry.base_id)?.type===1&&(!e.hero||e.pos<=10);}
function heroName(data:GameData,h?:HeroEntity):string{return h?String(data.record<any>('hero_data','heroBase',h.base_id)?.name??'武将'+h.base_id):'';}
export function schemeList(data:GameData,p:Player,inv=schemeInventory(data,p)):{limit:number;next_cost:number;scheme_list:any[]}{const save=schemeState(data,p);return{limit:save.limit,next_cost:save.limit<schemeBounds(data).max?SCHEME_LOCAL.expandGold:0,scheme_list:save.schemes.map(s=>({id:s.id,name:s.name,time:s.time,use_hero_id:0,jinnang_list:s.slots.map(slot=>{const o=inv.owned.get(slot.id),valid=o&&schemeNormal(data,o);return{id:slot.id,base_id:valid?o.entry.base_id:0,pos:slot.pos,hero_id:valid?o.hero?.id??0:0,hero_name:valid?heroName(data,o.hero):'',src_type:valid&&o.hero?1:0,src_hero_id:valid?o.hero?.id??0:0,src_pos:valid?o.pos:0};})}))};}
export function schemeCandidates(data:GameData,p:Player,heroId:unknown):any[]{const inv=schemeInventory(data,p);schemeHero(inv,heroId);const s=schemeState(data,p);return[...inv.owned.values()].filter(e=>schemeNormal(data,e)).map(o=>({id:o.entry.id,base_id:o.entry.base_id,src_hero_id:o.hero?.id??0,src_pos:o.pos,hero_name:heroName(data,o.hero),src_type:o.hero?1:0,apply_list:s.schemes.filter(s=>s.slots.some(e=>e.id===o.entry.id)).map(s=>({name:s.name}))}));}
export function schemeRequestedSlots(data:GameData,p:Player,raw:unknown,inv=schemeInventory(data,p)):SchemeSlot[]{
 if(!Array.isArray(raw)||!raw.length||raw.length>10)throw new SchemeError('方案内需包含1～10个普通锦囊');const items=new Set(),positions=new Set(),bases=new Set();return raw.map(e=>{const id=schemeInt(e?.id),pos=schemeInt(e?.pos,1,10),src=schemeInt(e?.src_hero_id,0),srcPos=schemeInt(e?.src_pos,0,12),o=inv.owned.get(id),condition=data.record<any>('hero_jinnang_data','pos',pos);
 if(!o||!schemeNormal(data,o)||!condition||p.lev<condition.need_role_lev)throw new SchemeError('锦囊不存在或孔位未开启');if((o.hero?.id??0)!==src||o.pos!==srcPos)throw new SchemeError('锦囊位置已改变，请刷新方案');if(items.has(id)||positions.has(pos)||bases.has(o.entry.base_id))throw new SchemeError('方案不可重复使用实例、孔位或同款锦囊');items.add(id);positions.add(pos);bases.add(o.entry.base_id);return{id,pos};}).sort((a,b)=>a.pos-b.pos);
}
/** Clone, remove all moving instances together, return displaced items, then validate the final roster. */
export function schemeEquipPlan(data:GameData,p:Player,heroId:unknown,slots:SchemeSlot[],removeSpecial=false):{roster:HeroSave;bag:BagSave;slots:SchemeSlot[]}{
 const inv=schemeInventory(data,p),target=schemeHero(inv,heroId),roster=structuredClone(inv.roster),bag=structuredClone(inv.bag),h=roster.heroes.find(h=>h.id===target.id)!,chosen=new Set<number>(),bases=new Set<number>(),positions=new Set<number>(),sources:OwnedSilk[]=[];
 for(const slot of slots){schemeInt(slot.id);schemeInt(slot.pos,1,10);const o=inv.owned.get(slot.id);if(!o||!schemeNormal(data,o)||chosen.has(slot.id)||bases.has(o.entry.base_id)||positions.has(slot.pos))throw new SchemeError('方案锦囊已失效或重复');chosen.add(slot.id);bases.add(o.entry.base_id);positions.add(slot.pos);sources.push(o);}
 const removed=h.jinnang_list.filter(e=>removeSpecial||e.pos<=10);for(const r of roster.heroes)r.jinnang_list=r.jinnang_list.filter(e=>!chosen.has(e.id)&&!(r.id===h.id&&(removeSpecial||e.pos<=10)));
 for(const old of removed)if(!chosen.has(old.id)){const {pos,...entry}=old;bag.items.push({...entry,num:1,bind:old.bind??1});}
 const occupied=new Set<number>([...inv.owned.keys(),...bag.items.map(e=>e.id)]);for(const r of roster.heroes)for(const [key,list]of Object.entries(r))if(key!=='field_list'&&key.endsWith('_list')&&Array.isArray(list))for(const e of list)if(e?.id>0)occupied.add(e.id);
 const updated:SchemeSlot[]=[];let splitFloor:number|undefined;
 for(let n=0;n<slots.length;n++){const slot=slots[n],o=sources[n];let entry=structuredClone(o.entry);if(!o.hero){const i=bag.items.findIndex(i=>i.id===slot.id),item=bag.items[i];if(!item)throw new SchemeError('锦囊背包归属异常');if(item.num>1){splitFloor??=highestEquipmentId(inv.roster,inv.bag);schemeInt(bag.next_id);if(bag.next_id<=splitFloor||occupied.has(bag.next_id)||bag.next_id===0x7fffffff)throw new SchemeError('背包实例编号冲突或已满');item.num--;entry={...item,id:bag.next_id++,num:1};occupied.add(entry.id);}else bag.items.splice(i,1);}
  const {num,...gear}=entry as ItemStack;h.jinnang_list.push({...gear,bind:entry.bind??1,pos:slot.pos});updated.push({id:entry.id,pos:slot.pos});}
 for(const e of h.jinnang_list.filter(e=>e.pos<=10))validateJinnangPlacement(data,p,h,e.pos,e.base_id,[{hero:h.id,pos:e.pos}],roster.heroes);
 return{roster,bag,slots:updated};
}
/** Local auto policy only fills empty normal slots from the bag; every candidate uses shared placement checks. */
export function schemeAutoSlots(data:GameData,p:Player,heroId:unknown):SchemeSlot[]{const inv=schemeInventory(data,p),h=schemeHero(inv,heroId),slots=h.jinnang_list.filter(e=>e.pos<=10).map(e=>({id:e.id,pos:e.pos})),bag=[...inv.owned.values()].filter(o=>!o.hero&&schemeNormal(data,o)).sort((a,b)=>(jinnangInfo(data,b.entry.base_id)?.fc??0)-(jinnangInfo(data,a.entry.base_id)?.fc??0)||a.entry.base_id-b.entry.base_id||a.entry.id-b.entry.id);let added=0;
 for(let pos=1;pos<=10;pos++){if(slots.some(s=>s.pos===pos))continue;for(const o of bag){if(slots.some(s=>inv.owned.get(s.id)?.entry.base_id===o.entry.base_id))continue;try{schemeEquipPlan(data,p,h.id,[...slots,{id:o.entry.id,pos}]);slots.push({id:o.entry.id,pos});added++;break;}catch{ /* Incompatible/gated candidates cannot prevent other valid items from filling a slot. */ }}}
 if(!added)throw new SchemeError('背包中暂无该武将可适用且可穿戴的锦囊');return slots;
}
