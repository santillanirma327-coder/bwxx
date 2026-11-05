import type {GameData} from '../../data/configLoader.ts';
import type {GameContext} from '../types.ts';
import {labelToAttr,resourceLabelOfItem} from './attrs.ts';
import {grantByDesc,parseDescriptors} from './rewards.ts';
import {assertEconomicState,assertEconomicRewardState} from './welfareValidation.ts';
import type {BagSave} from '../modules/initialSave.ts';

/** Verify real SQL as well as pending economics before simulation or a debit. */
export function assertHardTowerEconomy(ctx:GameContext):void {
  assertEconomicState(ctx,ctx.cmd===11307?['wallet']:['wallet','bag']);
}

function fail():never {throw Error('困难塔奖励配置异常，请联系管理员修复');}
const scalar=(value:unknown)=>typeof value==='number'||typeof value==='string'&&value.trim()!=='';

/** Required rewards must be complete; the forgiving shared parser cannot prove entitlement delivery. */
export function validateHardTowerRewards(data:GameData,raw:unknown):void {
  if(!raw||typeof raw!=='object')return fail();
  const entries='type' in raw?[raw]:Object.values(raw),descriptors=parseDescriptors(raw),totals=new Map<string,number>();
  if(!entries.length||entries.length!==descriptors.length)return fail();
  for(const d of descriptors){
    const amount=Number(d.num),id=Number(d.base_id);
    if(d.type!=='gain'||typeof d.label!=='string'||!scalar(d.num)||!Number.isSafeInteger(amount)||amount<=0||amount>0xffffffff)return fail();
    if(d.label==='item'&&(!scalar(d.base_id)||!Number.isSafeInteger(id)||id<1||id>0x7fffffff||!data.record('item_data','get_data',id)
      ||d.bind!==undefined&&d.bind!==0&&d.bind!==1))return fail();
    const label=d.label==='item'?resourceLabelOfItem(id):d.label,attr=label===undefined?undefined:labelToAttr(label);
    if(d.label!=='item'&&(typeof attr!=='number'||!Number.isSafeInteger(attr)||attr>=0))return fail();
    const key=attr===undefined?`item:${id}:${d.bind??1}`:`res:${attr}`,total=(totals.get(key)??0)+amount;
    if(!Number.isSafeInteger(total)||total>0xffffffff)return fail();
    totals.set(key,total);
  }
}

/** Caller owns the transaction; a partial delivery must roll back its progress/claim/quota too. */
export function grantHardTowerRewards(ctx:GameContext,raw:unknown){
  validateHardTowerRewards(ctx.world.deps.data,raw);
  const player=ctx.session.player!;
  const wallet={...player.read<{res:Record<string,number>}>('wallet')?.res};
  const quantities=new Map(player.read<BagSave>('bag')?.items.map(item=>[item.id,item.num])??[]);
  const got=grantByDesc(player,raw);
  if(got.items.length+got.assets.length!==parseDescriptors(raw).length)return fail();
  assertEconomicRewardState(ctx,wallet);
  // R17000/R17001 encode both instance ID and quantity as signed int32. Preserve
  // untouched legacy entries, but never create or increase an unrenderable one.
  for(const item of player.peek<BagSave>('bag')?.items??[]){
    if(quantities.get(item.id)===item.num)continue;
    if(!Number.isSafeInteger(item.id)||item.id<1||item.id>0x7fffffff||!Number.isSafeInteger(item.num)||item.num<1||item.num>0x7fffffff)
      throw Error('困难塔奖励道具超出数量或实例上限，请先整理背包后重试');
  }
  return got;
}

/** The normal type-1 tower uses the same descriptor grammar and wire limits. */
export const validateNormalTowerRewards = validateHardTowerRewards;
export function grantNormalTowerRewards(ctx:GameContext,raw:unknown){
  return grantHardTowerRewards(ctx,raw);
}

export function hardTowerPurchaseCost(raw:unknown):number {
  const cost=Number(raw);
  if(!scalar(raw)||!Number.isSafeInteger(cost)||cost<=0||cost>0xffffffff)throw Error('困难塔购买价格配置异常，请联系管理员修复');
  return cost;
}
