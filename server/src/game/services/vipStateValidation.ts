import type {GameContext} from '../types.ts';
import {assertEconomicState} from './welfareValidation.ts';
import {vipTaskIdsOf} from './rechargeState.ts';
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
/** Validate persisted claim evidence and the actual task's progress sources before using cached eligibility. */
export function assertVipState(ctx:GameContext):void {
  const p=ctx.session.player!,repo=ctx.world.deps.repo;
  assertEconomicState(ctx,ctx.cmd===12403?['recharge','wallet']:['recharge']);
  if(ctx.cmd===12405)return;
  const taken=p.read<{task_taken?:number[]}>('recharge')?.task_taken??[];
  const ids=ctx.cmd===12403?[Number(ctx.data.task_id)]:vipTaskIdsOf(ctx.world.deps.data,p.row.vip_lev);
  const keys=new Set<string>();
  for(const row of ctx.world.deps.data.records<Record<string,unknown>>('vip_data','3')){
    if(!ids.includes(Number(row.task_id))||taken.includes(Number(row.task_id)))continue;
    const trigger=Number(row.trigger_type);
    if(trigger===138)keys.add('hangup');
    if([122,123,11].includes(trigger))keys.add('hero');
    if(trigger===130)keys.add('dungeon');
    if(trigger===11){keys.add('formation');keys.add('bag');}
  }
  if(keys.has('bag')){assertEconomicState(ctx,['bag']);keys.delete('bag');}
  for(const key of keys){
    const durable=repo.loadModule<unknown>(p.rid,key,undefined);
    if(durable===undefined&&repo.listModules(p.rid).includes(key))throw Error('VIP进度持久存档无法读取');
    for(const raw of [durable,p.read(key)]){
      if(raw===undefined)continue;
      if(!object(raw))throw Error('VIP进度存档异常');
      if(key==='hangup'&&raw.passCount!==undefined&&!integer(raw.passCount))throw Error('VIP征战进度异常');
      if(key==='hero'&&(!Array.isArray(raw.heroes)||raw.heroes.some((h:unknown)=>!object(h)||!integer(h.id)||!integer(h.base_id)
        ||h.lev!==undefined&&!integer(h.lev)||h.star!==undefined&&!integer(h.star))))throw Error('VIP武将进度异常');
      if(key==='formation'&&raw.pos!==undefined&&(!object(raw.pos)||Object.values(raw.pos).some(v=>!integer(v))))throw Error('VIP阵容进度异常');
      if(key==='dungeon'&&raw.his!==undefined&&(!object(raw.his)||Object.values(raw.his).some(v=>!object(v)||v.count!==undefined&&!integer(v.count))))throw Error('VIP塔进度异常');
    }
  }
}
