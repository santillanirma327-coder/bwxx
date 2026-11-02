import type {GameContext} from '../types.ts';

export class SiegeOrderStateError extends Error {}
const object=(value:unknown):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const integer=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
function fail():never{throw new SiegeOrderStateError('霸业战令存档异常，请修复后重试');}
function list(value:unknown,max=2147483647):boolean{
  return Array.isArray(value)&&value.every(v=>integer(v)&&v>0&&v<=max)&&new Set(value).size===value.length;
}
function progress(value:unknown):boolean{return object(value)&&Object.values(value).every(integer);}
function day(value:unknown):boolean{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+'T00:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
/** Legacy absent fields are valid. Existing malformed claim evidence never becomes a new default. */
export function assertSiegeOrderContainer(raw:unknown):void{
  if(raw===undefined)return;
  if(!object(raw))fail();
  for(const key of ['emb','act','order'])if(raw[key]!==undefined&&!object(raw[key]))fail();
  if(raw.act){
    if(raw.act.day!==undefined&&raw.act.day!==''&&!day(raw.act.day))fail();
    if(raw.act.p!==undefined&&!progress(raw.act.p))fail();
    for(const key of ['claimed','boxes'])if(raw.act[key]!==undefined&&!list(raw.act[key]))fail();
  }
  const o=raw.order;if(o===undefined)return;
  if(o.lev!==undefined&&(!integer(o.lev)||o.lev<1||o.lev>50))fail();
  if(o.exp!==undefined&&(!integer(o.exp)||o.exp>1000))fail();
  for(const key of ['is_adv','reward_week'])if(o[key]!==undefined&&o[key]!==0&&o[key]!==1)fail();
  for(const key of ['claimed_lev','claimed_adv'])if(o[key]!==undefined&&!list(o[key],50))fail();
  for(const key of ['claimed_daily','claimed_week','claimed_month'])if(o[key]!==undefined&&!list(o[key]))fail();
  for(const key of ['daily','week','month'])if(o[key]!==undefined&&!progress(o[key]))fail();
  if(o.day!==undefined&&o.day!==''&&!day(o.day))fail();
  if(o.month_key!==undefined&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(o.month_key))fail();
  // Older ISO-week keys are migrated without losing already earned or claimed progress.
  if(o.week_key!==undefined&&(typeof o.week_key!=='string'||!/^\d{4}-(?:\d{2}|(?:0[1-9]|1[0-2])-[1-7])$/.test(o.week_key)))fail();
}
/** Guard SQL independently from the player's legitimate pending cache, and opt into later save protection. */
export function assertSiegeOrderState(ctx:GameContext):void{
  const p=ctx.session.player!,repo=ctx.world.deps.repo;
  repo.setModuleValidator('siege',assertSiegeOrderContainer);
  const durable=repo.loadModule<unknown>(p.rid,'siege',undefined);
  if(durable===undefined&&repo.listModules(p.rid).includes('siege'))throw new SiegeOrderStateError('霸业战令持久存档无法读取');
  assertSiegeOrderContainer(durable);assertSiegeOrderContainer(p.read('siege'));
}
