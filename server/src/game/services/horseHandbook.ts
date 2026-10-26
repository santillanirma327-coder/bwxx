/** Read-only handbook eligibility and strict original reward validation. */
import type {Player} from '../player.ts';
import type {GameData} from '../../data/configLoader.ts';
import type {HorseSave} from '../modules/horse.ts';
import {ATTR} from './attrs.ts';
const knownAttrs=new Set<number>(Object.values(ATTR));
export class HorseHandbookError extends Error {}
const integer=(v:unknown,min=1,max=0x7fffffff)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)throw new HorseHandbookError('战马图鉴数据无效');return v;};
export function handbookRow(data:GameData,id:number):any {
 integer(id);const row=data.record<any>('hero_horse_data','hero_horse_handbook',id);
 if(row?.handbook_id!==id)throw new HorseHandbookError('战马图鉴不存在');
 const h1=integer(row.horse_id1),h2=integer(row.horse_id2);if(h1===h2||data.record<any>('item_data','get_data',h1)?.group!==31||data.record<any>('item_data','get_data',h2)?.group!==31)throw new HorseHandbookError('战马图鉴配对配置无效');
 integer(row.power);if(!row.attr||typeof row.attr!=='object'||Array.isArray(row.attr)||!Object.keys(row.attr).length)throw new HorseHandbookError('战马图鉴奖励缺失');
 for(const [key,value]of Object.entries(row.attr)){if(!/^\d+$/.test(key)||!knownAttrs.has(Number(key))||typeof value!=='string'&&typeof value!=='number')throw new HorseHandbookError('战马图鉴属性配置无效');integer(Number(value));}
 return row;
}
export function readHandbook(player:Player,data:GameData):HorseSave {
 const saved=player.read<HorseSave>('horse');if(saved===undefined)return{handbookTaken:{}};
 if(!saved||!saved.handbookTaken||typeof saved.handbookTaken!=='object'||Array.isArray(saved.handbookTaken))throw new HorseHandbookError('战马图鉴领取记录无效');
 for(const [key,taken]of Object.entries(saved.handbookTaken)){
  if(!/^[1-9]\d*$/.test(key)||String(Number(key))!==key||taken!==0&&taken!==1)throw new HorseHandbookError('战马图鉴领取记录无效');
  handbookRow(data,integer(Number(key)));
 }
 return{...saved,handbookTaken:{...saved.handbookTaken}};
}
export function ownedHandbookHorses(player:Player):Set<number>{
 const bag=player.read<any>('bag');if(bag===undefined)return new Set();if(!bag||!Array.isArray(bag.items))throw new HorseHandbookError('背包存档无效');
 const ids=new Set<number>(),owned=new Set<number>();for(const item of bag.items){const id=integer(item.id);integer(item.num);if(ids.has(id))throw new HorseHandbookError('背包实例重复');ids.add(id);owned.add(integer(item.base_id));}return owned;
}
export function handbookPanel(player:Player,data:GameData){
 const save=readHandbook(player,data),owned=ownedHandbookHorses(player),ids=new Set<number>();
 return data.records<any>('hero_horse_data','hero_horse_handbook').map(raw=>{const id=integer(raw.handbook_id);if(ids.has(id))throw new HorseHandbookError('战马图鉴编号重复');ids.add(id);const row=handbookRow(data,id),taken=save.handbookTaken[String(id)]===1,status=taken?2:owned.has(row.horse_id1)&&owned.has(row.horse_id2)?1:0;
  return{handbood_id:id,horse_id:taken||owned.has(row.horse_id1)?row.horse_id1:0,horse_id2:taken||owned.has(row.horse_id2)?row.horse_id2:0,status};
 });
}
