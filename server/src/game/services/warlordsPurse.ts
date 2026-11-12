/** Period-local original guessing coins, not ingots or bag grants. All payouts derive from committed actual series. */
import type {World} from '../world.ts';import type {Player} from '../player.ts';import type {Repo} from '../../db/repo.ts';
import {readWarlordsEvent,warlordsBattleAt,type WarlordsEvent} from './warlordsEvent.ts';
import {warlordsGuessBalance,WarlordsRulesError,WARLORDS_RULES} from './warlordsRules.ts';import {warlordsCombatHash} from './warlordsCombat.ts';
export interface WarlordsBet {stage:number;round:number;match:number;left:number;right:number;target:number;stake:number;before:number;afterStake:number;at:number;settlement?:{winner:number;after:number;credit:number;at:number}}
export interface WarlordsPurse {version:1;zone:number;start:number;owner:number;rosterHash:string;observed:number;balance:number;bets:WarlordsBet[]}
export const warlordsPurseKey=(zone:number,start:number,owner:number)=>`warlords:purse:${zone}:${start}:${owner}`;
const marker=(key:string)=>key+':created';
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fail=(message='逐鹿竞猜余额或真实赛果来源异常'):never=>{throw new WarlordsRulesError(message);};
const ordinal=(stage:number,round:number)=>stage===1?round-1:stage+5;
const designated=(matches:{left:number;right:number}[])=>matches.find(m=>m.left>0&&m.right>0);
function role(world:World,p:Player):void {
 const row=world.deps.repo.getRole(p.rid);if(!row||row.zone_id!==world.deps.config.zoneId||p.row.zone_id!==row.zone_id||p.lev<WARLORDS_RULES.openLevel)fail('未达到群雄逐鹿开放条件');
}
function shape(world:World,e:WarlordsEvent,raw:unknown,owner:number):asserts raw is WarlordsPurse {
 if(!object(raw)||raw.version!==1||raw.zone!==e.zone||raw.start!==e.start||raw.owner!==owner||raw.rosterHash!==e.rosterHash||!integer(raw.observed)||!integer(raw.balance,0,32767)||!Array.isArray(raw.bets)||!raw.bets.length||raw.bets.length>12)fail();
 const row=world.deps.repo.getRole(owner);if(!row||row.zone_id!==e.zone)fail();let balance=100,last=-1;
 for(const [i,b]of raw.bets.entries()){
  if(!object(b)||!integer(b.stage,1,6)||!integer(b.round,1,b.stage===1?7:1)||!integer(b.match,1,64)||!integer(b.target,1,Number.MAX_SAFE_INTEGER)||!integer(b.stake,1,32767)||!integer(b.at,0,raw.observed)||ordinal(b.stage,b.round)<=last)fail();last=ordinal(b.stage,b.round);
  const round=e.history.find(r=>r.stage===b.stage&&r.round===b.round)??(e.phase?.stage===b.stage&&e.phase.round===b.round?e.phase:undefined),match=round&&designated(round.matches);
  if(!round||!match||b.match!==(match as any).id||b.left!==match.left||b.right!==match.right||![b.left,b.right].includes(b.target)||b.at<round.openedAt||b.at>=round.openedAt+60||b.before!==Math.max(100,balance)||b.afterStake!==b.before-b.stake||b.stake>b.before)fail();
  balance=b.afterStake;
  if(b.settlement!==undefined){
   const s=b.settlement,closed=e.history.find(r=>r.stage===b.stage&&r.round===b.round),actual=closed?.matches.find(m=>m.id===b.match);
   if(!object(s)||!closed||!actual||s.winner!==actual.winner||!integer(s.at,closed.closedAt,raw.observed))fail();const after=warlordsGuessBalance(b.before,b.stake,b.target===s.winner);if(s.after!==after||s.credit!==after-b.afterStake)fail();balance=after;
  }else if(i!==raw.bets.length-1)fail();
 }
 if(raw.balance!==balance)fail();
}
function read(world:World,e:WarlordsEvent,owner:number):WarlordsPurse|undefined {
 if(!integer(owner,1,Number.MAX_SAFE_INTEGER))fail();const repo=world.deps.repo,key=warlordsPurseKey(e.zone,e.start,owner),raw=repo.getGlobal(key),seal=repo.getGlobal(key+':seal'),created=repo.getGlobal(marker(key));
 if(raw===undefined){if(seal!==undefined||created!==undefined)fail();return;}if(created!==e.rosterHash)fail();let value:unknown;try{value=JSON.parse(raw);}catch{fail();}if(seal!==warlordsCombatHash(value))fail();shape(world,e,value,owner);return structuredClone(value);
}
function write(world:World,e:WarlordsEvent,p:WarlordsPurse):WarlordsPurse {
 const repo=world.deps.repo,key=warlordsPurseKey(p.zone,p.start,p.owner);repo.setGlobal(key,JSON.stringify(p));repo.setGlobal(key+':seal',warlordsCombatHash(p));const fresh=readWarlordsEvent(world,e.start);if(!fresh||warlordsCombatHash(fresh)!==warlordsCombatHash(e))fail();return read(world,fresh,p.owner)!;
}
function projected(e:WarlordsEvent,p:WarlordsPurse,now:number):WarlordsBet[] {
 const newly:WarlordsBet[]=[];for(const bet of p.bets){if(bet.settlement)continue;const round=e.history.find(r=>r.stage===bet.stage&&r.round===bet.round);if(!round||now<round.closedAt)continue;const match=round.matches.find(m=>m.id===bet.match);if(!match)fail();const after=warlordsGuessBalance(bet.before,bet.stake,bet.target===match.winner);bet.settlement={winner:match.winner,after,credit:after-bet.afterStake,at:now};p.balance=after;newly.push(bet);}return newly;
}
/** Detached query projection: never creates purse/coin, pays mail or flushes a Player. */
export function warlordsPurseView(world:World,start:number,owner:number):{purse?:WarlordsPurse;balance:number;available:number;bet?:WarlordsBet} {
 const e=readWarlordsEvent(world,start);if(!e)return{balance:0,available:0};const p=read(world,e,owner),copy=p&&structuredClone(p);if(copy&&projected(e,copy,world.now()).length)copy.observed=Math.max(copy.observed,world.now());const current=e.phase,bet=copy?.bets.find(b=>b.stage===current?.stage&&b.round===current.round),balance=copy?.balance??100;
 return{purse:copy,balance,available:current?.game===1&&!current.published&&!bet?Math.max(100,balance):balance,bet};
}
/** The only owning bet action: one designated actual match, one immutable stake, committed before success. */
export function placeWarlordsBet(world:World,p:Player,start:number,targetRaw:unknown,stake:unknown):WarlordsPurse {
 const target=typeof targetRaw==='bigint'?Number(targetRaw):targetRaw;if(!integer(target,1,Number.MAX_SAFE_INTEGER)||!integer(stake,1,32767))fail('竞猜目标或金额无效');role(world,p);
 return world.deps.repo.transaction(()=>{
  const now=world.now(),e=readWarlordsEvent(world,start),phase=e?.phase;
  if(!integer(now)||!e||!phase||phase.game!==1||phase.published||now<e.observed||now<phase.openedAt||now>=warlordsBattleAt(phase))fail('本轮竞猜已关闭');const match=designated(phase.matches) as {id:number;left:number;right:number}|undefined;if(!match||![match.left,match.right].includes(target))fail('不是本轮指定竞猜对阵');
  const old=read(world,e,p.rid);if(old&&now<old.observed)fail('服务器时间早于已保存竞猜');
  const next:WarlordsPurse=old??{version:1,zone:e.zone,start,owner:p.rid,rosterHash:e.rosterHash,observed:now,balance:100,bets:[]};projected(e,next,now);
  if(next.bets.some(b=>b.stage===phase.stage&&b.round===phase.round))fail('本轮已竞猜，不能更改');const before=Math.max(100,next.balance),afterStake=warlordsGuessBalance(before,stake,false);
  next.bets.push({stage:phase.stage,round:phase.round,match:match.id,left:match.left,right:match.right,target,stake,before,afterStake,at:now});next.balance=afterStake;next.observed=now;
  if(!old)world.deps.repo.setGlobal(marker(warlordsPurseKey(e.zone,start,p.rid)),e.rosterHash);return write(world,e,next);
 });
}
/** Actual completed-series payout; repeated calls do not duplicate coin and may run independently per real owner. */
export function settleWarlordsPurse(world:World,start:number,owner:number):{purse?:WarlordsPurse;settled:WarlordsBet[]} {
 return world.deps.repo.transaction(()=>settleWarlordsPurseInTransaction(world,start,owner));
}
/** Caller owns the synchronous transaction when period conversion and mail must commit with the final coin payout. */
export function settleWarlordsPurseInTransaction(world:World,start:number,owner:number):{purse?:WarlordsPurse;settled:WarlordsBet[]} {
  const e=readWarlordsEvent(world,start);if(!e)return{settled:[]};const p=read(world,e,owner);if(!p)return{settled:[]};const now=world.now();if(!integer(now)||now<p.observed||now<e.observed)fail('服务器时间早于已保存竞猜');const settled=projected(e,p,now);if(!settled.length)return{purse:p,settled};p.observed=now;return{purse:write(world,e,p),settled};
}
/** Only persisted owners, never all roles, receive a purse payout/settlement opportunity. */
export function warlordsPurseOwners(repo:Repo,zone:number,start:number):number[]{
 const prefix=`warlords:purse:${zone}:${start}:`,keys=repo.db.all<{k:string}>('SELECT k FROM global_kv WHERE k LIKE ? ORDER BY k',prefix+'%'),owners=new Set<number>();
 for(const {k}of keys){const suffix=k.slice(prefix.length).replace(/:(seal|created)$/,'');if(!/^[1-9]\d*$/.test(suffix)||!integer(Number(suffix),1,Number.MAX_SAFE_INTEGER))fail();owners.add(Number(suffix));}return [...owners].sort((a,b)=>a-b);
}
