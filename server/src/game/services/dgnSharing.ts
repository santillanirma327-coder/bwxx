/** Read-only equipment loans. No virtual instance is ever written into a bag. */
import type { GameData } from '../../data/configLoader.ts';
import type { Player } from '../player.ts';
import type { EquipEntry, HeroEntity } from '../modules/hero.ts';
import { parseDescriptors } from './rewards.ts';
import { dgnConst, dgnHeroes, dgnMaxLevel, dgnView } from './dgnState.ts';

type Reader=Pick<Player,'read'>&{readonly lev?:number};
export function dgnPanel(data:GameData,p:Reader):Record<string,unknown>{
  const v=dgnView(data,p);
  return {...dgnSharing(data,p,v).panel,dragon_level:v.level,max_dragon_level:v.save.status===2?dgnMaxLevel(data,p):v.level,active_status:v.save.status,
    slot_num:v.count,player_unlock_num:v.save.unlock,envoy_list:v.envoys,slot_hero_list:v.slots};
}
function exattr(e:EquipEntry,type:number):number{return Math.max(0,Number(e.exattr?.find(a=>a.type===type)?.value)||0);}
function sealLev(h:HeroEntity,e:EquipEntry,destiny=false):number {
  const d=h.dragon_seal_list?.find(s=>s.pos===e.pos);
  return Math.max(0,Number(destiny?d?.dragon_destiny_lev:d?.dragon_seal_lev)||exattr(e,destiny?11:3));
}
function budget(data:GameData,color:number,lev:number):number|null {
  if(!Number.isSafeInteger(lev)||lev<0)return null;
  const row=data.record<any>('hero_seal_destiny_data','3',color*10000+lev);if(!row)return null;
  if(lev===0)return 0;
  const ds=parseDescriptors(row.return);
  if(ds.length!==1||ds[0].type!=='gain'||ds[0].label!=='item'||Number(ds[0].base_id)!==76||!Number.isSafeInteger(Number(ds[0].num))||Number(ds[0].num)<1)return null;
  return Number(ds[0].num);
}
export function dgnSharing(data:GameData,p:Reader,view=dgnView(data,p)){
  const heroes=dgnHeroes(p),donors=view.envoys.map(e=>heroes.find(h=>h.id===e.hero_id)!).filter(Boolean),full=donors.length===dgnConst(data,'envoy_num');
  const panel={share_weapon_status:0,weapon_hero_id:0,weapon_lev:0,all_weapon_lev:0,share_eqm_status:0,eqm_hero_id:0,eqm_color:0,eqm_star:0,reason:full?1:0,reason2:full?1:0,
    share_seal_lev_status:0,seal_hero_id:0,seal_lev:0,reason3:full?1:0,share_destiny_status:0,destiny_hero_id:0,destiny_lev_list:[] as {color:number;lev:number}[],reason4:full?1:0};
  const equipment:EquipEntry[]=[];
  if(!full)return {panel,equipment};
  const gear=donors.flatMap(h=>[1,2,3,4].map(pos=>({h,e:h.eqm_list?.find(e=>e.pos===pos)})));
  const validGear=new Set(gear.map(({e})=>e?.id)).size===gear.length&&gear.every(({e})=>e&&Number.isSafeInteger(e.id)&&e.id>0&&Number(data.record<any>('item_data','get_data',e.base_id)?.group)===3&&Number(data.record<any>('item_data','get_data',e.base_id)?.type)===e.pos);
  if(validGear){
    const lowest=gear.map(({h,e})=>({h,row:data.record<any>('item_data','get_data',e!.base_id)!})).sort((a,b)=>a.row.color-b.row.color||a.row.star-b.row.star||a.h.id-b.h.id)[0];
    const items=Object.entries(data.sheet<any>('item_data','get_data'));
    for(let pos=1;pos<=4;pos++){
      const entry=items.find(([,r])=>Number(r.group)===3&&Number(r.type)===pos&&Number(r.color)===Number(lowest.row.color)&&Number(r.star)===Number(lowest.row.star));
      if(entry)equipment.push({id:0,base_id:Number(entry[0]),pos,lev:0,star:Number(lowest.row.star),bind:1,exattr:[]});
    }
    if(equipment.length===4)Object.assign(panel,{share_eqm_status:1,eqm_hero_id:lowest.h.id,eqm_color:Number(lowest.row.color),eqm_star:Number(lowest.row.star),reason:0});
    else equipment.length=0;
  }
  const weapons=donors.map(h=>({h,e:h.weapon_list?.find(e=>Number(e.base_id)===Number(data.record<any>('hero_weapon_data','base_info',h.base_id)?.weapon_id))}));
  if(weapons.every(({e})=>e&&Number.isSafeInteger(e.lev??0)&&Number(e.lev??0)>=0&&data.record('hero_weapon_data','strengthen',e.lev??0))){
    const low=weapons.sort((a,b)=>Number(a.e!.lev??0)-Number(b.e!.lev??0)||a.h.id-b.h.id)[0];
    Object.assign(panel,{share_weapon_status:1,weapon_hero_id:low.h.id,weapon_lev:Number(low.e!.lev??0),all_weapon_lev:Number(low.e!.lev??0),reason2:0});
  }
  const seals=donors.flatMap(h=>[1,2].map(pos=>({h,e:h.seal_list?.find(e=>e.pos===pos)})));
  if(seals.every(({e})=>e&&data.record('hero_seal_data','1',e.base_id)&&Number(data.record<any>('item_data','get_data',e.base_id)?.type)===e.pos)){
    const strengthGate=Number(data.record<any>('base_data','1',31)?.value),destinyGate=Number(data.record<any>('base_data','1',32)?.value);
    const low=seals.slice().sort((a,b)=>sealLev(a.h,a.e!)-sealLev(b.h,b.e!)||a.h.id-b.h.id)[0];
    if(Number.isFinite(strengthGate)&&Number(p.lev??0)>=strengthGate)Object.assign(panel,{share_seal_lev_status:1,seal_hero_id:low.h.id,seal_lev:sealLev(low.h,low.e!),reason3:0});
    const destiny=seals.map(({h,e})=>({h,e:e!,budget:budget(data,Number(data.record<any>('item_data','get_data',e!.base_id)?.color),sealLev(h,e!,true))}));
    if(Number.isFinite(destinyGate)&&Number(p.lev??0)>=destinyGate&&destiny.every(s=>s.budget!==null)){
      const low=destiny.sort((a,b)=>a.budget!-b.budget!||a.h.id-b.h.id)[0];
      const rows=data.records<any>('hero_seal_destiny_data','3');
      for(const color of Object.keys(data.sheet('hero_seal_destiny_data','4')).map(Number).sort((a,b)=>a-b)){
        const lev=Math.max(0,...rows.filter(r=>r.color===color&&budget(data,color,Number(r.lev))!==null&&budget(data,color,Number(r.lev))!<=low.budget!).map(r=>Number(r.lev)));
        panel.destiny_lev_list.push({color,lev});
      }
      Object.assign(panel,{share_destiny_status:1,destiny_hero_id:low.h.id,reason4:0});
    }
  }
  return {panel,equipment};
}
export function applyDgnSharing(data:GameData,p:Reader,hero:HeroEntity,view?:ReturnType<typeof dgnView>):HeroEntity&{dragon_weapon_lev?:number}{
  const {panel,equipment}=dgnSharing(data,p,view),weaponId=Number(data.record<any>('hero_weapon_data','base_info',hero.base_id)?.weapon_id);
  const eligible=hero.weapon_list.some(w=>w.base_id===weaponId);
  const out={...hero,dragon_eqm_list:equipment,eqm_list:equipment.length?equipment:hero.eqm_list,
    weapon_list:hero.weapon_list.map(w=>({...w,lev:panel.share_weapon_status&&w.base_id===weaponId?Math.max(Number(w.lev??0),panel.weapon_lev):w.lev})),
    dragon_seal_list:structuredClone(hero.dragon_seal_list??[]),dragon_weapon_lev:panel.share_weapon_status&&eligible?panel.weapon_lev:0};
  for(const e of hero.seal_list??[]){
    const item=data.record<any>('item_data','get_data',e.base_id),info=data.record<any>('hero_seal_data','1',e.base_id);if(!item||!info)continue;
    const ownStrength=sealLev(hero,e),ownDestiny=sealLev(hero,e,true);
    const strength=panel.share_seal_lev_status?Math.max(ownStrength,Math.min(panel.seal_lev,Number(info.max_lev)||0)):ownStrength;
    const destiny=panel.share_destiny_status?Math.max(ownDestiny,panel.destiny_lev_list.find(v=>v.color===Number(item.color))?.lev??0):ownDestiny;
    const old=out.dragon_seal_list.find(s=>s.pos===e.pos),s={pos:e.pos,dragon_seal_lev:strength,dragon_destiny_lev:destiny};
    if(old)Object.assign(old,s);else out.dragon_seal_list.push(s);
  }
  return out;
}
