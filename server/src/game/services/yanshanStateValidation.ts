import type {Player} from '../player.ts';
import type {Repo} from '../../db/repo.ts';
import {nextYanshanReset,YANSHAN_LOCAL} from './yanshanRules.ts';

type Save=Record<string,any>;
const clocks=new WeakMap<object,()=>number>();
function fail():never {throw Error('炎山存档异常，请联系管理员修复');}
function object(value:unknown):asserts value is Save {
  if(!value||typeof value!=='object'||Array.isArray(value))fail();
}
function integer(value:unknown,max:number):void {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>max)fail();
}
function map(raw:unknown,max:number):void {
  if(raw===undefined)return;object(raw);
  for(const [key,value] of Object.entries(raw)){
    if(!/^(?:[1-9]|10)$/.test(key))fail();integer(value,max);
  }
}
function shape(raw:unknown):void {
  if(raw===undefined)return;object(raw);
  if(raw.difficulty!==undefined)integer(raw.difficulty,29);
  for(const key of ['perfect','needReset','opened'])if(raw[key]!==undefined)integer(raw[key],1);
  if(raw.notice!==undefined)integer(raw.notice,4);
  if(raw.nextReset!==undefined){
    integer(raw.nextReset,Number.MAX_SAFE_INTEGER);
    if(raw.nextReset<=0||(raw.nextReset-YANSHAN_LOCAL.reset.anchorUnix)%YANSHAN_LOCAL.reset.periodSeconds!==0)fail();
  }
  if(raw.rounds!==undefined){
    object(raw.rounds);
    for(const [key,round] of Object.entries(raw.rounds)){
      if(!/^(?:[0-9]|[12][0-9])$/.test(key))fail();object(round);
      map(round.stars,3);map(round.passed,1);map(round.firstGot,1);
      if(round.cond!==undefined){
        object(round.cond);
        for(const [barrier,flags] of Object.entries(round.cond)){
          if(!/^(?:[1-9]|10)$/.test(barrier)||!Array.isArray(flags)||flags.length!==3)fail();
          for(const flag of flags)integer(flag,1);
        }
      }
      if(round.starClaimed!==undefined){
        if(!Array.isArray(round.starClaimed)||new Set(round.starClaimed).size!==round.starClaimed.length||round.starClaimed.some((n:unknown)=>![10,20,30].includes(n as number)))fail();
      }
      if(round.passClaimed!==undefined)integer(round.passClaimed,1);
    }
  }
  if(raw.teams!==undefined){
    if(!Array.isArray(raw.teams)||raw.teams.length>2)fail();const types=new Set<number>();
    for(const team of raw.teams){
      object(team);if(![48,49].includes(team.type)||types.has(team.type)||!Array.isArray(team.pos_list)||team.pos_list.length>6)fail();types.add(team.type);
      // Existing battle/team validation handles duplicate positions and shared heroes.
      for(const slot of team.pos_list){object(slot);integer(slot.pos,6);integer(slot.id,Number.MAX_SAFE_INTEGER);if(slot.pos<1)fail();}
    }
  }
}
function perfect(round:Save):boolean {return Array.from({length:10},(_,i)=>round.stars?.[i+1]===3).every(Boolean);}
function unclaimed(round:Save):boolean {
  const stars=Object.values(round.stars??{}).reduce((sum:number,n:any)=>sum+n,0);
  return [10,20,30].some(tier=>stars>=tier&&!round.starClaimed?.includes(tier))||
    (Object.values(round.passed??{}).filter(n=>n===1).length===10&&!round.passClaimed);
}
function empty(round:Save):boolean {
  return ['stars','passed','firstGot'].every(key=>Object.values(round[key]??{}).every(n=>n===0))&&
    Object.values(round.cond??{}).every((flags:any)=>flags.every((n:number)=>n===0))&&!(round.starClaimed?.length)&&!round.passClaimed;
}

/** Compare actual SQL with pending state; only a due, fully settled panel cycle may erase progress. */
export function assertYanshanSave(raw:unknown,previous?:unknown,now=Math.floor(Date.now()/1000)):void {
  shape(raw);shape(previous);if(previous===undefined)return;
  const before=previous as Save,after=(raw??{}) as Save;
  const oldDifficulty=before.difficulty??0,newDifficulty=after.difficulty??0;
  const oldRound=before.rounds?.[oldDifficulty]??{};
  const due=before.nextReset!==undefined&&now>=before.nextReset;
  const next=after.nextReset;
  if(before.nextReset!==undefined&&next!==before.nextReset){
    if(!due||next!==nextYanshanReset(now)||unclaimed(oldRound))fail();
  }else if(before.nextReset===undefined&&next!==undefined&&next!==nextYanshanReset(now))fail();
  if(newDifficulty<oldDifficulty)fail();
  for(const [difficulty,round] of Object.entries(before.rounds??{}) as [string,Save][]){
    const pending=after.rounds?.[difficulty]??{};
    const reset=Number(difficulty)===oldDifficulty&&newDifficulty===oldDifficulty&&due&&
      next===nextYanshanReset(now)&&!unclaimed(round)&&empty(pending);
    if(reset)continue;
    for(const key of ['stars','passed','firstGot'])for(const [barrier,n] of Object.entries(round[key]??{}))if((pending[key]?.[barrier]??0)<(n as number))fail();
    for(const [barrier,flags] of Object.entries(round.cond??{}) as [string,number[]][])for(let i=0;i<flags.length;i++)if((pending.cond?.[barrier]?.[i]??0)<flags[i])fail();
    if((round.starClaimed??[]).some((tier:number)=>!pending.starClaimed?.includes(tier))||(pending.passClaimed??0)<(round.passClaimed??0))fail();
  }
  if(newDifficulty!==oldDifficulty&&!empty(oldRound)&&
    (newDifficulty!==oldDifficulty+1||!perfect(oldRound)||unclaimed(oldRound)))fail();
}

/** Install at Player ownership as well as request entry, including fresh repositories and timer flushes. */
export function installYanshanValidator(repo:Repo,clock?:()=>number):void {
  if(clock&&!clocks.has(repo))clocks.set(repo,clock);
  repo.setModuleValidator('yanshan',(raw,previous)=>assertYanshanSave(raw,previous,clocks.get(repo)?.()));
}
export function assertYanshanState(player:Player,clock?:()=>number):void {
  if(clock)clocks.set(player.repo,clock);installYanshanValidator(player.repo,player.now);
  const durable=player.repo.loadModule<unknown>(player.rid,'yanshan',undefined);
  if(durable===undefined&&player.repo.listModules(player.rid).includes('yanshan'))fail();
  const now=(clocks.get(player.repo)??player.now)();
  assertYanshanSave(durable,undefined,now);assertYanshanSave(player.read('yanshan'),durable,now);
}
