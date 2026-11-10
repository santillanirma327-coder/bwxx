import type {GameData} from '../../data/configLoader.ts';
import type {GameContext} from '../types.ts';
import type {Player} from '../player.ts';
import type {BagSave} from '../modules/initialSave.ts';
import {parseDescriptors} from './rewards.ts';
import {labelToAttr} from './attrs.ts';
import {assertEconomicRewardState} from './welfareValidation.ts';

export class ArtifactSearchRewardError extends Error {}
function fail():never{throw new ArtifactSearchRewardError('神器搜寻奖励或费用配置异常，请联系管理员修复');}
const scalar=(v:unknown)=>typeof v==='number'||typeof v==='string'&&v.trim()!=='';
const positive=(v:unknown,max=0x7fffffff)=>scalar(v)&&Number.isSafeInteger(Number(v))&&Number(v)>0&&Number(v)<=max;

/** Native search costs are a complete single compass/ingot descriptor, never a first-entry fallback. */
export function artifactSearchCost(data:GameData,raw:unknown,baseId:number):{baseId:number;num:number}{
  const descriptors=parseDescriptors(raw),entries=raw&&typeof raw==='object'?('type' in raw?[raw]:Object.values(raw)):[];
  if(entries.length!==1||descriptors.length!==1)fail();const d=descriptors[0];
  if(d.type!=='loss'||d.label!=='item'||!positive(d.base_id)||Number(d.base_id)!==baseId||!data.record('item_data','get_data',baseId)||
    !positive(d.num,0xffffffff)||d.bind!==undefined&&d.bind!==0&&d.bind!==1)fail();
  return{baseId,num:Number(d.num)};
}

/** All promised bonus entries must be deliverable; malformed entries cannot disappear in the forgiving parser. */
export function validateArtifactSearchBonus(data:GameData,raw:unknown):void{
  const descriptors=parseDescriptors(raw),entries=raw&&typeof raw==='object'?('type' in raw?[raw]:Object.values(raw)):[];
  if(!entries.length||descriptors.length!==entries.length)fail();
  for(const d of descriptors){
    if(d.type!=='gain'||typeof d.label!=='string'||!positive(d.num,0xffffffff))fail();
    if(d.label==='item'){
      if(!positive(d.base_id)||!data.record('item_data','get_data',Number(d.base_id))||d.bind!==undefined&&d.bind!==0&&d.bind!==1)fail();
    }else {const attr=labelToAttr(d.label);if(attr===undefined||attr>=0)fail();}
  }
}

export function artifactSearchPool(data:GameData){
  const rows=data.records<Record<string,unknown>>('search_artifact_data','4');if(!rows.length)fail();
  const pool=rows.map(r=>{
    if(!positive(r.id)||!positive(r.item_id)||!positive(r.number)||!data.record('item_data','get_data',Number(r.item_id)))fail();
    if(!(typeof r.prob==='number'||typeof r.prob==='string'&&/^\s*\d+(?:\.\d+)?%?\s*$/.test(r.prob)))fail();
    const prob=Number(String(r.prob).replace('%',''));if(!Number.isFinite(prob)||prob<0)fail();
    return{id:Number(r.id),item_id:Number(r.item_id),number:Number(r.number),prob};
  });
  const totalWeight=pool.reduce((sum,r)=>sum+r.prob,0);if(!Number.isFinite(totalWeight)||totalWeight<=0)fail();
  return{pool,totalWeight};
}

export function artifactRewardBefore(player:Player){
  return{wallet:{...player.read<{res:Record<string,number>}>('wallet')?.res},quantities:new Map(player.read<BagSave>('bag')?.items.map(i=>[i.id,i.num])??[])};
}
export function assertArtifactSearchReward(ctx:GameContext,before:ReturnType<typeof artifactRewardBefore>):void{
  assertEconomicRewardState(ctx,before.wallet);
  for(const item of ctx.session.player!.peek<BagSave>('bag')?.items??[]){
    if(before.quantities.get(item.id)===item.num)continue;
    if(!Number.isSafeInteger(item.id)||item.id<1||item.id>0x7fffffff||!Number.isSafeInteger(item.num)||item.num<1||item.num>0x7fffffff)
      throw new ArtifactSearchRewardError('神器搜寻奖励超出背包数量或实例上限，请先整理背包后重试');
  }
}
