import type {Player} from '../player.ts';
import type {Repo} from '../../db/repo.ts';
import {todayKey} from './artifactState.ts';
import {isDeepStrictEqual} from 'node:util';

type Save=Record<string,any>;
const clocks=new WeakMap<Repo,()=>number>();
function fail():never{throw Error('神器搜寻存档异常，请联系管理员修复');}
const object=(v:unknown):v is Save=>!!v&&typeof v==='object'&&!Array.isArray(v);
const inventoryInteger=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=0x7fffffff;

/** Same inventory shape already enforced by native dismantling, including safe optional legacy fields. */
function inventory(raw:Save):void{
  for(const key of ['owned','progress','equips'])if(raw[key]!==undefined&&!object(raw[key]))fail();
  for(const [id,count] of Object.entries(raw.owned??{}))if(!/^[1-9]\d*$/.test(id)||!inventoryInteger(Number(id))||!inventoryInteger(count))fail();
  const progress=(value:unknown)=>{
    if(!object(value))fail();
    for(const key of ['lev','star','change_lev'])if(value[key]!==undefined&&!inventoryInteger(value[key]))fail();
  };
  for(const [id,value] of Object.entries(raw.progress??{})){if(!/^[1-9]\d*$/.test(id)||!inventoryInteger(Number(id)))fail();progress(value);}
  for(const [pos,eq] of Object.entries(raw.equips??{})){
    if(!/^[1-6]$/.test(pos)||!object(eq)||!inventoryInteger(eq.id)||eq.help_id!==undefined&&!inventoryInteger(eq.help_id))fail();progress(eq);
  }
}
function day(value:unknown):value is string{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const time=Date.parse(value+'T00:00:00Z');return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}
function shape(raw:unknown):void{
  if(raw===undefined)return;if(!object(raw))fail();
  inventory(raw);
  for(const key of ['free_used','buy_used','next_free_time','total_draws']){
    const n=raw[key],max=key==='total_draws'?Number.MAX_SAFE_INTEGER:0x7fffffff;
    if(n!==undefined&&(typeof n!=='number'||!Number.isSafeInteger(n)||n<0||n>max))fail();
  }
  if(raw.active!==undefined&&raw.active!==0&&raw.active!==1)fail();
  if(raw.day!==undefined&&!day(raw.day))fail();
}

/** Only a due Shanghai world-day reset may clear daily use, never the lifetime cursor. */
export function assertArtifactSearchSave(raw:unknown,previous?:unknown,today=todayKey()):void{
  shape(raw);shape(previous);if(previous===undefined)return;
  const before=previous as Save,after=(raw??{}) as Save;
  if((after.total_draws??0)<(before.total_draws??0))fail();
  if(before.day!==undefined){
    if(after.day===undefined||after.day<before.day)fail();
    if(after.day!==before.day&&(before.day>=today||after.day!==today))fail();
  }else if(after.day!==undefined&&after.day!==today)fail();
  const reset=before.day!==undefined&&before.day<today&&after.day===today;
  if(!reset&&(['free_used','buy_used'] as const).some(key=>(after[key]??0)<(before[key]??0)))fail();
}

export function installArtifactSearchValidator(repo:Repo,clock?:()=>number):void{
  if(clock&&!clocks.has(repo))clocks.set(repo,clock);
  repo.setModuleValidator('artifact',(raw,previous)=>assertArtifactSearchSave(raw,previous,todayKey((clocks.get(repo)?.()??Math.floor(Date.now()/1000))*1000)));
}
export function assertArtifactSearchState(player:Player,clock?:()=>number):void{
  if(clock)clocks.set(player.repo,clock);installArtifactSearchValidator(player.repo,player.now);
  const durable=player.repo.loadModule<unknown>(player.rid,'artifact',undefined);
  if(durable===undefined&&player.repo.listModules(player.rid).includes('artifact'))fail();
  const today=todayKey((clocks.get(player.repo)??player.now)()*1000);
  assertArtifactSearchSave(durable,undefined,today);assertArtifactSearchSave(player.read('artifact'),durable,today);
}

/** Explicit administrator reset keeps the lifetime stream and restores the normal save guard immediately. */
export function resetArtifactSearchQuota(player:Player,clock?:()=>number):void{
  assertArtifactSearchState(player,clock);
  const before=player.read<Save>('artifact');if(!before)return;
  const reset={...structuredClone(before),day:todayKey((clocks.get(player.repo)??player.now)()*1000),free_used:0,buy_used:0,next_free_time:0};
  player.repo.setModuleValidator('artifact',(value,previous)=>{
    if(previous===undefined){assertArtifactSearchSave(value);return;}
    if(!isDeepStrictEqual(value,reset))fail();
    shape(value);shape(previous);
    if(((value as Save).total_draws??0)!==((previous as Save|undefined)?.total_draws??0))fail();
  });
  try{player.commitMutation(()=>player.set('artifact',reset));}
  finally{installArtifactSearchValidator(player.repo);}
}
