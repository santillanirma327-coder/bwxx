/** Owner-driven durable tournament phases. Queries never start a tournament or flush an unrelated Player. */
import type {World} from '../world.ts';import type {Repo} from '../../db/repo.ts';
import {readWarlordsRoster,warlordsRosterHash,type WarlordsRoster} from './warlordsRoster.ts';import {WarlordsRulesError} from './warlordsRules.ts';
import {prepareWarlordsBatch,assertWarlordsRecord,warlordsCombatHash,type WarlordsCombatSpec} from './warlordsCombat.ts';
import {warlordsTournament,type WarlordsGame,type WarlordsMatchResult,type WarlordsRoundResult,type WarlordsRoundPlan} from './warlordsTournament.ts';
/** Explicit local timing because original client/config does not specify phase seconds. */
export const WARLORDS_PREPARE_SECONDS=60,WARLORDS_BATTLE_SECONDS=30;
const STEP=WARLORDS_PREPARE_SECONDS+WARLORDS_BATTLE_SECONDS;
interface EventGame extends WarlordsGame {hash:string}
export interface WarlordsLiveMatch {id:number;left:number;right:number;games:EventGame[];winner?:number}
export interface WarlordsPhase {stage:number;round:number;openedAt:number;game:number;published:boolean;matches:WarlordsLiveMatch[]}
export interface WarlordsCompletedRound extends WarlordsRoundResult {openedAt:number;closedAt:number;games:number}
export interface WarlordsEvent {version:1;zone:number;start:number;rosterHash:string;observed:number;history:WarlordsCompletedRound[];phase?:WarlordsPhase;finishedAt?:number}
export const warlordsEventKey=(zone:number,start:number)=>`warlords:event:${zone}:${start}`;
/** Independent reference survives a damaged combat body losing its type/marker. Written with the combat and event. */
export const warlordsRecordKey=(zone:number,id:number)=>`warlords:record:${zone}:${id}`;
export function hasWarlordsRecordReference(world:World,id:number):boolean {return world.deps.repo.getGlobal(warlordsRecordKey(world.deps.config.zoneId,id))!==undefined;}
const createdKey=(zone:number,start:number)=>`warlords:event-created:${zone}:${start}`;
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=():never=>{throw new WarlordsRulesError('逐鹿赛事或实际战报账本异常，请保留原档修复');};
const seeds=(r:WarlordsRoster)=>r.entrants.map(e=>({id:e.row.rid,rank:e.rank,fc:e.profile.fc}));
export const warlordsBattleAt=(p:WarlordsPhase)=>p.openedAt+(p.game-1)*STEP+WARLORDS_PREPARE_SECONDS;
export const warlordsPhaseEnd=(p:WarlordsPhase)=>p.openedAt+p.game*STEP;
function phase(plan:WarlordsRoundPlan,openedAt:number):WarlordsPhase {return{stage:plan.stage,round:plan.round,openedAt,game:1,published:false,matches:plan.pairs.map(p=>({...p,games:[],...(!p.left||!p.right?{winner:p.left||p.right}:{})}))};}
// Local fairness policy: best-of-three game2 exchanges sides; the original pair/series identity stays fixed.
function spec(r:WarlordsRoster,p:Pick<WarlordsPhase,'stage'|'round'|'openedAt'>,m:WarlordsLiveMatch,game:number):WarlordsCombatSpec{return{start:r.start,stage:p.stage,round:p.round,game,match:m.id,left:game%2===0?m.right:m.left,right:game%2===0?m.left:m.right,time:p.openedAt+(game-1)*STEP+WARLORDS_PREPARE_SECONDS};}
function recordProof(repo:Repo,r:WarlordsRoster,p:Pick<WarlordsPhase,'stage'|'round'|'openedAt'>,m:WarlordsLiveMatch,seen:Set<number>,rosterHash:string):void {
 for(const [i,g]of m.games.entries()){
  if(!object(g)||!integer(g.recordId,1,Number.MAX_SAFE_INTEGER)||seen.has(g.recordId)||typeof g.hash!=='string'||!/^[a-f0-9]{64}$/.test(g.hash))fail();seen.add(g.recordId);
  if(repo.getGlobal(warlordsRecordKey(r.zone,g.recordId))!==`${r.start}:${rosterHash}:${g.hash}`)fail();
  const row=repo.db.get<{rid:number;data:string}>('SELECT rid,data FROM battle_record WHERE zone_id=? AND id=?',r.zone,g.recordId);if(!row||row.rid!==spec(r,p,m,i+1).left)fail();
  let record:unknown;try{record=JSON.parse(row.data);}catch{fail();}if(g.hash!==warlordsCombatHash(record))fail();assertWarlordsRecord(r,spec(r,p,m,i+1),record,g.winner,rosterHash);
 }
}
function shape(repo:Repo,r:WarlordsRoster,raw:unknown):asserts raw is WarlordsEvent {
 if(!object(raw)||raw.version!==1||raw.zone!==r.zone||raw.start!==r.start||raw.rosterHash!==warlordsRosterHash(r)||!integer(raw.observed,r.observed)||!Array.isArray(raw.history))fail();
 const view=warlordsTournament(seeds(r),raw.history),seen=new Set<number>();let opened=r.observed;
 for(const round of raw.history){
  if(round.openedAt!==opened||!integer(round.games,1,round.stage===1?1:3)||round.games!==Math.max(1,...round.matches.map((m:WarlordsLiveMatch)=>m.games.length))||round.closedAt!==opened+round.games*STEP||round.closedAt>raw.observed)fail();
  for(const m of round.matches)recordProof(repo,r,round,m,seen,raw.rosterHash);opened=round.closedAt;
 }
 if(!view.next){if(raw.phase!==undefined||raw.finishedAt!==opened)fail();return;}
 const p=raw.phase;if(raw.finishedAt!==undefined||!object(p)||p.stage!==view.next.stage||p.round!==view.next.round||p.openedAt!==opened||p.openedAt>raw.observed||!integer(p.game,1,p.stage===1?1:3)||typeof p.published!=='boolean'||!Array.isArray(p.matches)||p.matches.length!==view.next.pairs.length||p.published&&warlordsBattleAt(p)>raw.observed)fail();
 for(const [i,pair]of view.next.pairs.entries()){
  const m=p.matches[i];if(!object(m)||m.id!==pair.id||m.left!==pair.left||m.right!==pair.right||!Array.isArray(m.games))fail();
  if(!m.left||!m.right){if(m.games.length||m.winner!==(m.left||m.right))fail();continue;}
  if(m.games.length>p.game)fail();let a=0,b=0;for(const g of m.games){if(![m.left,m.right].includes(g.winner)||a>=2||b>=2)fail();if(g.winner===m.left)a++;else b++;}
  const winner=p.stage===1?m.games[0]?.winner:a===2?m.left:b===2?m.right:undefined;if(m.winner!==winner)fail();
  if(winner===undefined&&m.games.length!==p.game-(p.published?0:1)||winner!==undefined&&m.games.length>p.game-(p.published?0:1))fail();recordProof(repo,r,p,m,seen,raw.rosterHash);
 }
 if(p.game>1&&p.matches.every((m:WarlordsLiveMatch)=>m.winner!==undefined&&m.games.length<p.game))fail();
}
/** No clock check on queries: committed historical evidence stays readable during rollback. */
export function readWarlordsEvent(world:World,start:number):WarlordsEvent|undefined {
 const {repo,config}=world.deps,key=warlordsEventKey(config.zoneId,start),raw=repo.getGlobal(key),seal=repo.getGlobal(key+':seal'),created=repo.getGlobal(createdKey(config.zoneId,start));
 if(raw===undefined){if(seal!==undefined||created!==undefined)fail();return;}
 const r=readWarlordsRoster(repo,config.zoneId,config.openTime,start);if(!r||r.status!=='ready'||created!==warlordsRosterHash(r))fail();let value:unknown;try{value=JSON.parse(raw);}catch{fail();}if(seal!==warlordsCombatHash(value))fail();shape(repo,r,value);return structuredClone(value);
}
function write(world:World,e:WarlordsEvent):WarlordsEvent {
 const repo=world.deps.repo,key=warlordsEventKey(e.zone,e.start);repo.setGlobal(key,JSON.stringify(e));repo.setGlobal(key+':seal',warlordsCombatHash(e));return readWarlordsEvent(world,e.start)!;
}
/** Advance at most one durable transition. The World scheduler may catch up repeatedly using the frozen original roster. */
export function advanceWarlordsEvent(world:World,start:number):WarlordsEvent|undefined {
 const {repo,config}=world.deps,now=world.now();if(!integer(now)||!integer(start))fail();
 return repo.transaction(()=>{
  const old=readWarlordsEvent(world,start),r=readWarlordsRoster(repo,config.zoneId,config.openTime,start);if(!r||r.status!=='ready')return;if(now<r.observed||old&&now<old.observed)fail();
  if(!old){const e:WarlordsEvent={version:1,zone:r.zone,start,rosterHash:warlordsRosterHash(r),observed:now,history:[],phase:phase(warlordsTournament(seeds(r),[]).next!,r.observed)};repo.setGlobal(createdKey(r.zone,start),e.rosterHash);return write(world,e);}
  if(!old.phase)return old;const p=old.phase;
  if(!p.published){
   if(now<warlordsBattleAt(p))return old;
   const pending=p.matches.filter(m=>m.winner===undefined),preparedBatch=pending.length?prepareWarlordsBatch(world,pending.map(m=>spec(r,p,m,p.game))):[];
   for(const [i,m]of pending.entries()){
    const prepared=preparedBatch[i],recordId=repo.insertBattleRecord(r.zone,prepared.spec.left,prepared.record as unknown as Record<string,unknown>);
    const reference=warlordsRecordKey(r.zone,recordId);if(repo.getGlobal(reference)!==undefined)fail();repo.setGlobal(reference,`${r.start}:${old.rosterHash}:${warlordsCombatHash(prepared.record)}`);
    m.games.push({recordId,winner:prepared.winner,hash:warlordsCombatHash(prepared.record)});
    if(p.stage===1||m.games.filter(g=>g.winner===prepared.winner).length===2)m.winner=prepared.winner;
   }
   p.published=true;old.observed=now;return write(world,old);
  }
  if(now<warlordsPhaseEnd(p))return old;
  if(p.matches.some(m=>m.winner===undefined)){p.game++;p.published=false;}
  else{
   const closedAt=warlordsPhaseEnd(p);old.history.push({stage:p.stage,round:p.round,openedAt:p.openedAt,closedAt,games:p.game,matches:p.matches as WarlordsMatchResult[]});
   const next=warlordsTournament(seeds(r),old.history).next;if(next)old.phase=phase(next,closedAt);else{delete old.phase;old.finishedAt=closedAt;}
  }
  old.observed=now;return write(world,old);
 });
}
