import type {GameData} from '../../data/configLoader.ts';
import type {GameContext} from '../types.ts';
import type {BagSave} from '../modules/initialSave.ts';
import {parseDescriptors,type Descriptor} from './rewards.ts';
import {assertEconomicRewardState} from './welfareValidation.ts';
import type {artifactRewardBefore} from './artifactSearchRewards.ts';

export class ArtifactCultivationError extends Error {}
function fail():never{throw new ArtifactCultivationError('神器培养费用或返还配置异常，请联系管理员修复');}
/** Numeric config strings remain supported; booleans, blanks and unsafe quantities never become prices. */
export function cultivationInteger(value:unknown,min=1,max=0x7fffffff):number {
  if(!(typeof value==='number'||typeof value==='string'&&value.trim()!==''))fail();
  const n=Number(value);if(!Number.isSafeInteger(n)||n<min||n>max)fail();return n;
}

/** Require every original material family, including both high-star costs/refunds; never filter unknown entries. */
export function cultivationItems(data:GameData,raw:unknown,type:'loss'|'gain',ids:readonly number[],multiplier=1):Descriptor[] {
  if(!ids.length){if(raw!=='')fail();return[];}
  cultivationInteger(multiplier);
  if(!raw||typeof raw!=='object'||Array.isArray(raw))fail();
  const entries='type' in raw?[raw]:Object.values(raw),descriptors=parseDescriptors(raw);
  if(entries.length!==ids.length||descriptors.length!==ids.length)fail();
  const seen=new Set<number>();
  return descriptors.map(d=>{
    const id=cultivationInteger(d.base_id),num=cultivationInteger(d.num,1,0xffffffff)*multiplier;
    if(d.type!==type||d.label!=='item'||!ids.includes(id)||seen.has(id)||!data.record('item_data','get_data',id)||d.bind!==undefined&&d.bind!==0&&d.bind!==1)fail();
    cultivationInteger(num,1,0xffffffff);seen.add(id);return{...d,base_id:id,num};
  });
}

/** Run inside the owning transaction, before any queued success or inventory notification is released. */
export function assertCultivationRewards(ctx:GameContext,before:ReturnType<typeof artifactRewardBefore>):void {
  try {assertEconomicRewardState(ctx,before.wallet);}
  catch(error){throw new ArtifactCultivationError(error instanceof Error?error.message:'神器返还资源超出上限');}
  for(const item of ctx.session.player!.peek<BagSave>('bag')?.items??[]){
    if(before.quantities.get(item.id)===item.num)continue;
    if(!Number.isSafeInteger(item.id)||item.id<1||item.id>0x7fffffff||!Number.isSafeInteger(item.num)||item.num<1||item.num>0x7fffffff)
      throw new ArtifactCultivationError('神器返还或合成超出背包数量或实例上限，请先整理背包后重试');
  }
}
