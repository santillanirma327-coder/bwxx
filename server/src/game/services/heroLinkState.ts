/** Read-only reciprocal links and virtual equipment loans. No borrowed item enters a save or backpack. */
import type {GameData} from '../../data/configLoader.ts';
import type {Player} from '../player.ts';
import type {HeroEntity,HeroSave,EquipEntry} from '../modules/hero.ts';
import {getExattr,EquipAttrType,setExattr} from './item.ts';
type Reader=Pick<Player,'read'>;
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=0x7fffffff;
const magic=(data:GameData,h:HeroEntity)=>data.record<any>('hero_data','heroBase',h.base_id)?.realm===5;
function roster(p:Reader):HeroEntity[]{const saved=p.read?.<HeroSave>('hero');return Array.isArray(saved?.heroes)?saved.heroes:[];}
export interface HeroLinkPair {avatar:HeroEntity;donor:HeroEntity}
export function heroLinkPair(data:GameData,p:Reader,id:number):HeroLinkPair|undefined {
 const heroes=roster(p),first=heroes.filter(h=>h.id===id);if(first.length!==1)return;
 const h=first[0];if(!positive(h.id)||!positive(h.link_id))return;const other=heroes.filter(o=>o.id===h.link_id);if(other.length!==1)return;const o=other[0];if(!positive(o.id)||o.link_id!==h.id||h.id===o.id||magic(data,h)===magic(data,o))return;
 const avatar=magic(data,h)?h:o,donor=avatar===h?o:h,base=data.record<any>('hero_data','heroBase',donor.base_id);
 if(!base||!positive(donor.lev)||!Number.isSafeInteger(donor.star)||donor.star<6||donor.star>Number(base.max_star)||
   !Number.isSafeInteger(donor.stage)||donor.stage<0||donor.stage>255||!Number.isSafeInteger(donor.wake_lev)||donor.wake_lev<0||donor.wake_lev>Number(base.wake_lev??0))return;
 if(heroes.some(v=>v.id!==h.id&&v.id!==o.id&&(v.link_id===h.id||v.link_id===o.id)))return;
 return{avatar,donor};
}
export function heroLinkPeer(data:GameData,p:Reader,id:number):number{const pair=heroLinkPair(data,p,id);return pair?(id===pair.avatar.id?pair.donor.id:pair.avatar.id):0;}
/** Even damaged historical references stay protected until repaired; no economic action silently erases them. */
export function storedLinkedIds(p:Reader):Set<number>{const ids=new Set<number>();for(const h of roster(p))if(h.link_id!==undefined&&h.link_id!==0){if(positive(h.id))ids.add(h.id);if(positive(h.link_id))ids.add(h.link_id);}return ids;}
export function heroLinkConflict(data:GameData,p:Reader,ids:Iterable<number>):boolean{const selected=new Set(ids);for(const id of selected){const peer=heroLinkPeer(data,p,id);if(peer&&selected.has(peer))return true;}return false;}
function loan(entry:EquipEntry,avatar:number,kind:number):EquipEntry {
 return{...structuredClone(entry),id:-(1+(avatar*1024+kind*16+entry.pos)%0x7ffffffe)};
}
export function heroLinkEffective(data:GameData,p:Reader,hero:HeroEntity):HeroEntity&{dragon_weapon_lev?:number}{
 if(!magic(data,hero))return hero;const pair=heroLinkPair(data,p,hero.id);
 if(!pair||pair.avatar.base_id!==hero.base_id||pair.avatar.link_id!==hero.link_id)return Number(hero.brave_soul_status)?{...hero,brave_soul_status:0}:hero;
 const donor=pair.donor,equipment=(Array.isArray(donor.eqm_list)?donor.eqm_list:[]).map(e=>loan(e,hero.id,1)),seals=(Array.isArray(donor.seal_list)?donor.seal_list:[]).map(e=>loan(e,hero.id,2));
 const out={...hero,lev:donor.lev,star:donor.star,stage:donor.stage,wake_lev:donor.wake_lev,
  eqm_list:equipment,dragon_eqm_list:equipment,seal_list:seals,dragon_seal_list:[],weapon_list:[]as EquipEntry[],dragon_weapon_lev:0};
 const weapon=donor.weapon_list?.[0],target=data.record<any>('hero_weapon_data','base_info',hero.base_id)?.weapon_id;
 if(weapon&&positive(target)&&data.record('item_data','get_data',target)){
  const saved=p.read<any>('bag')?.items,owned=Array.isArray(saved)?saved.find((i:any)=>i.id===weapon.id&&i.base_id===weapon.base_id&&i.num===1):undefined,progress=owned??weapon;
  const level=progress.lev??getExattr(progress.exattr,EquipAttrType.weaponStren);
  if(typeof level==='number'&&Number.isSafeInteger(level)&&level>=0&&data.record('hero_weapon_data','strengthen',level)){
   const w=loan(weapon,hero.id,3);w.base_id=target;w.lev=level;w.exattr=setExattr(structuredClone(Array.isArray(progress.exattr)?progress.exattr:[]),EquipAttrType.weaponStren,level);out.weapon_list=[w];out.dragon_weapon_lev=level;
  }
 }
 const active=data.record<any>('hero_brave_soul_data','soul_info','active_star')?.val;
 if(!Number.isSafeInteger(active)||out.star<active)out.brave_soul_status=0;
 return out;
}
