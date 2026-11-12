/** Pending ranked-season storage. Real combat/protocol integration follows this source contract. */
import type {GameContext} from '../types.ts';import type {Repo} from '../../db/repo.ts';
import type {Player} from '../player.ts';
import {isDeepStrictEqual} from 'node:util';
import {duanConfig,duanWindow,duanDay,duanQuota,duanInheritance,duanOrderRows,assertDuanProgress,type DuanProgress,type DuanQuota,type DuanOrderRights} from './duanRules.ts';
import {assertDuanCombatEnvelope,type DuanPrepared} from './duanCombatEvidence.ts';
import {assertDuanSingleBinding} from './duanSingleRewardEvidence.ts';import {assertDuanSingleReceipts} from './duanSingleRewards.ts';
type Row=Record<string,any>;
export interface DuanStats {wins:number;losses:number;kingWins:number;kingLosses:number;streak:number;maxStreak:number;maxDamage:number;maxHero:number;maxPoint:number}
 export interface DuanBattle {nonce:number;kind:1|2;opponentId:number;time:number;recordIds:number[];recordHashes:string[];old:DuanProgress;next:DuanProgress;win:boolean;mirrorReward?:import('./duanMirrorSingleRewardEvidence.ts').MirrorSingleReward;singleReward?:import('./duanSingleRewardEvidence.ts').DuanSingleReward}
export interface DuanSettlement {cutoff:number;level:number;mailId:number;attachmentHash:string}
export interface DuanSnapshot {version:1;season:ReturnType<typeof duanWindow>&{anchor:number};progress:DuanProgress;quota:DuanQuota;order:DuanOrderRights;stats:DuanStats;rewards:number[];records:number[];settledHalf:boolean;settledEnd:boolean;metadata?:unknown;battles?:DuanBattle[];initialLevel?:number;observedAt?:number;settlements?:{half?:DuanSettlement;end?:DuanSettlement}}
export interface DuanSave extends DuanSnapshot {teams:Record<string,Record<string,number>>;archive:DuanSnapshot[];lastNonce?:number;skip?:number;playback?:{nonce:number;seen:number[]};match?:{nonce:number;kind:number;opponentId:number;expires:number;skip:number;prepared:DuanPrepared}}
const clocks=new WeakMap<Repo,()=>number>();
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
function fail():never{throw Error('段位赛存档来源异常，请联系管理员修复');}
function integer(v:unknown,min=0,max=0x7fffffff):void{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<min||v>max)fail();}
function list(v:unknown,min=0,max=0x7fffffff):asserts v is number[]{if(!Array.isArray(v)||new Set(v).size!==v.length)fail();for(const n of v)integer(n,min,max);}
function snapshotShape(value:unknown):asserts value is DuanSnapshot {
 if(!object(value)||value.version!==1)fail();const s=value.season,p=value.progress,o=value.order,stats=value.stats;
 if(!object(s)||!object(p)||!object(o)||!object(stats))fail();integer(s.anchor);integer(s.start);const window=duanWindow(s.anchor,s.start);for(const key of ['id','start','half','king','end'] as const)if(s[key]!==window[key])fail();
 integer(p.level,1,22);integer(p.maxLevel,p.level,22);integer(p.exp,0,32767);integer(p.cache,0,32767);integer(p.point,0,32767);
 if(!Array.isArray(p.adv)||p.adv.length>3||p.adv.some((n:unknown)=>![0,1,2].includes(n as number))||!object(value.quota))fail();duanQuota(value.quota,s.start);
 if(o.term!==Math.min(4,s.id)||typeof o.advanced!=='boolean')fail();integer(o.played,0,65535);integer(o.wins,0,o.played);list(o.normal,0,32767);list(o.premium,0,32767);if(!o.advanced&&o.premium.length)fail();
 for(const key of ['wins','losses','streak','maxStreak'])integer(stats[key],0,65535);for(const key of ['kingWins','kingLosses'])integer(stats[key],0,255);
 integer(stats.maxDamage,0,Number.MAX_SAFE_INTEGER);integer(stats.maxHero);integer(stats.maxPoint,0,32767);
 if(stats.streak>stats.maxStreak||o.wins!==stats.wins+stats.kingWins||o.played!==stats.wins+stats.losses+stats.kingWins+stats.kingLosses)fail();
 list(value.rewards,2,22);list(value.records,1,Number.MAX_SAFE_INTEGER);if(typeof value.settledHalf!=='boolean'||typeof value.settledEnd!=='boolean')fail();
 if(value.initialLevel!==undefined){integer(value.initialLevel,1,p.maxLevel);if(value.rewards.some((n:number,i:number)=>n!==value.initialLevel+i+1||n>p.maxLevel))fail();}
 if(value.observedAt!==undefined)integer(value.observedAt,s.start,s.end-1);
 if(value.settlements!==undefined){if(!object(value.settlements)||Object.keys(value.settlements).some(k=>!['half','end'].includes(k)))fail();for(const key of ['half','end'] as const){const receipt=value.settlements[key];if(receipt!==undefined){if(!object(receipt)||receipt.cutoff!==s[key]||!value[key==='half'?'settledHalf':'settledEnd']||typeof receipt.attachmentHash!=='string'||!/^[a-f0-9]{64}$/.test(receipt.attachmentHash))fail();integer(receipt.level,1,p.maxLevel);integer(receipt.mailId,1,Number.MAX_SAFE_INTEGER);}}}
 if(value.battles!==undefined){
  if(!Array.isArray(value.battles)||value.battles.length>o.played)fail();const nonces=new Set<number>(),recordIds=new Set<number>();
  for(const b of value.battles){
   if(!object(b)||![1,2].includes(b.kind)||typeof b.win!=='boolean'||!object(b.old)||!object(b.next))fail();integer(b.nonce,1,Number.MAX_SAFE_INTEGER);integer(b.opponentId,0,Number.MAX_SAFE_INTEGER);integer(b.time,s.start,s.end-1);
   if(nonces.has(b.nonce))fail();nonces.add(b.nonce);list(b.recordIds,1,Number.MAX_SAFE_INTEGER);
   if(!b.recordIds.length||b.recordIds.length>(b.kind===1?1:3)||!Array.isArray(b.recordHashes)||b.recordHashes.length!==b.recordIds.length||b.recordHashes.some((hash:unknown)=>typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash)))fail();
   for(const id of b.recordIds){if(!value.records.includes(id)||recordIds.has(id))fail();recordIds.add(id);}
   if(b.singleReward!==undefined)assertDuanSingleBinding(b.singleReward,b.singleReward.owner,b.nonce,b.kind,s);if(b.mirrorReward!==undefined)fail();
  }
 }
}
function shape(value:unknown):asserts value is DuanSave|undefined {
 if(value===undefined)return;snapshotShape(value);const v=value as DuanSave;
 if(!object(v.teams)||!Array.isArray(v.archive))fail();const ids=new Set<number>();
 for(const [type,positions]of Object.entries(v.teams)){if(!['20','21'].includes(type)||!object(positions)||Object.keys(positions).length>6)fail();for(const [pos,id]of Object.entries(positions)){if(!/^[1-6]$/.test(pos))fail();integer(id,1);if(ids.has(id))fail();ids.add(id);}}
 const seasons=new Set<number>();for(const a of v.archive){snapshotShape(a);if(a.season.anchor!==v.season.anchor||a.season.id>=v.season.id||seasons.has(a.season.id))fail();seasons.add(a.season.id);}
 if(v.match!==undefined){if(!object(v.match)||![1,2].includes(v.match.kind)||![0,1].includes(v.match.skip))fail();integer(v.match.nonce,1,Number.MAX_SAFE_INTEGER);integer(v.match.opponentId,0,Number.MAX_SAFE_INTEGER);integer(v.match.expires,1);}
 if(v.match){const m=v.match,p=m.prepared;assertDuanCombatEnvelope(p);if(m.nonce!==p.nonce||m.kind!==p.kind||m.opponentId!==p.opponentId||v.lastNonce!==p.nonce||p.season!==v.season.id||!isDeepStrictEqual(p.old,v.progress)||p.records.some(r=>r.start_time<v.season.start||r.start_time>=v.season.end))fail();if(p.singleReward)assertDuanSingleBinding(p.singleReward,p.owner,p.nonce,p.kind,v.season);}
 if(v.lastNonce!==undefined)integer(v.lastNonce,0,Number.MAX_SAFE_INTEGER);if(v.skip!==undefined&&![0,1].includes(v.skip))fail();
 if(v.playback!==undefined){if(!object(v.playback))fail();integer(v.playback.nonce,1,Number.MAX_SAFE_INTEGER);list(v.playback.seen,1,Number.MAX_SAFE_INTEGER);const b=[...v.archive.flatMap(a=>a.battles??[]),...(v.battles??[])].find(b=>b.nonce===v.playback!.nonce);if(!b||v.playback.seen.some(id=>!b.recordIds.includes(id)))fail();}
}
function retained(before:DuanSnapshot,after:DuanSnapshot):void {
 if(before.settledHalf&&!after.settledHalf||before.settledEnd&&!after.settledEnd)fail();
 retainSettlements(before,after);
 if(!isDeepStrictEqual({...before,settledHalf:false,settledEnd:false,settlements:undefined},{...after,settledHalf:false,settledEnd:false,settlements:undefined}))fail();
}
function retainSettlements(before:DuanSnapshot,after:DuanSnapshot):void {for(const key of ['half','end'] as const)if(before.settlements?.[key]&&!isDeepStrictEqual(before.settlements[key],after.settlements?.[key]))fail();}
const archiveOf=(s:DuanSave):DuanSnapshot=>{const {teams,archive,match,lastNonce,skip,playback,...snapshot}=structuredClone(s);return snapshot;};
/** Forward transitions cannot erase claims, committed results or still-owed settlement journals. */
export function assertDuanSave(raw:unknown,previous?:unknown,now=Math.floor(Date.now()/1000)):void {
 shape(raw);shape(previous);if(previous===undefined)return;if(raw===undefined)fail();const before=previous,after=raw;
 if(after.season.anchor!==before.season.anchor||after.season.id<before.season.id)fail();
 if((after.lastNonce??0)<(before.lastNonce??0))fail();
 for(const old of before.archive){const next=after.archive.find(a=>a.season.id===old.season.id);if(!next)fail();retained(old,next);}
 if(after.season.id!==before.season.id){
  if(now<before.season.end||after.season.id!==duanWindow(before.season.anchor,now).id)fail();const archived=after.archive.find(a=>a.season.id===before.season.id);if(!archived)fail();retained(archiveOf(before),archived);return;
 }
 if(!isDeepStrictEqual(after.season,before.season)||after.progress.maxLevel<before.progress.maxLevel)fail();
 if(before.initialLevel!==undefined&&after.initialLevel!==before.initialLevel)fail();
 if(before.observedAt!==undefined&&after.observedAt!==before.observedAt)fail();
 retainSettlements(before,after);
 for(const b of before.battles??[])if(!isDeepStrictEqual(b,after.battles?.find(n=>n.nonce===b.nonce)))fail();
 if(before.playback&&after.playback?.nonce===before.playback.nonce&&before.playback.seen.some(id=>!after.playback!.seen.includes(id)))fail();
 for(const key of ['wins','played'])if(after.order[key]<before.order[key])fail();if(before.order.advanced&&!after.order.advanced)fail();
 for(const key of ['normal','premium'] as const)if(before.order[key].some(n=>!after.order[key].includes(n)))fail();
 for(const key of ['wins','losses','kingWins','kingLosses','maxStreak','maxDamage','maxPoint'] as const)if(after.stats[key]<before.stats[key])fail();
 if(before.rewards.some(n=>!after.rewards.includes(n))||before.records.some(n=>!after.records.includes(n))||before.settledHalf&&!after.settledHalf||before.settledEnd&&!after.settledEnd)fail();
 const today=duanDay(now),q=after.quota,old=before.quota;
 if(q.day<old.day||q.day!==old.day&&q.day!==today)fail();
 const reset=old.day<today&&q.day===today;if(!reset)for(const key of ['freeUsed','bought','paidUsed'] as const)if(q[key]<old[key])fail();
}
export function installDuanValidator(repo:Repo,clock?:()=>number):void {
 if(clock&&!clocks.has(repo))clocks.set(repo,clock);repo.setModuleValidator('kfLol',(value,previous)=>{assertDuanSave(value,previous,clocks.get(repo)?.());assertDuanSingleReceipts(repo,value,undefined,undefined,previous!==undefined);});
}
/** Safe before binding a role: no new season, team or default module is created. */
export function assertDuanSource(p:Player,clock=p.now){
 const repo=p.repo,now=clock();installDuanValidator(repo,clock);
 const durable=repo.loadModule<unknown>(p.rid,'kfLol',undefined);if(durable===undefined&&repo.listModules(p.rid).includes('kfLol'))fail();assertDuanSave(durable,undefined,now);
 const pending=p.read<DuanSave>('kfLol');assertDuanSave(pending,durable,now);p.assertModuleSource('kfLol');
 for(const source of [durable,pending])if(source?.match?.prepared&&source.match.prepared.owner!==p.rid)fail();assertDuanSingleReceipts(repo,pending,p.rid,p.row.zone_id);return{durable,pending};
}
function fresh(anchor:number,now:number):DuanSave {
 const season={...duanWindow(anchor,now),anchor};return{version:1,season,initialLevel:1,observedAt:now,progress:{level:1,exp:0,cache:0,maxLevel:1,point:1000,adv:[]},quota:{day:duanDay(now),freeUsed:0,bought:0,paidUsed:0},order:{term:Math.min(4,season.id),wins:0,played:0,advanced:false,normal:[],premium:[]},stats:{wins:0,losses:0,kingWins:0,kingLosses:0,streak:0,maxStreak:0,maxDamage:0,maxHero:0,maxPoint:1000},rewards:[],records:[],settledHalf:false,settledEnd:false,teams:{},archive:[]};
}
/** Detached projection: new/default/daily/season effects become durable only in a successful owning action. */
export function duanState(ctx:GameContext):DuanSave {
 const p=ctx.session.player!,repo=p.repo,now=ctx.world.now(),data=ctx.world.deps.data,c=duanConfig(data),anchor=ctx.world.deps.config.openTime;
 clocks.set(repo,()=>ctx.world.now());installDuanValidator(repo,p.now);
 const {durable,pending}=assertDuanSource(p,()=>ctx.world.now());let state=structuredClone(pending??fresh(anchor,now));
 // Validate both real sources before rollover can archive or replace a bad progression.
 for(const source of [durable,pending])if(source)for(const snapshot of [source,...source.archive]){assertDuanProgress(data,snapshot.progress);for(const b of snapshot.battles??[]){assertDuanProgress(data,b.old);assertDuanProgress(data,b.next);}}
 if(state.season.anchor!==anchor||now<state.season.start)fail();const window=duanWindow(anchor,now);
 // A reserved match must settle in its owning season before inheritance/archiving.
 if(window.id>state.season.id&&!state.match){
  const archived=archiveOf(state),history=[...state.archive,archived];let level=state.progress.level;for(let i=state.season.id;i<window.id&&level>1;i++)level=duanInheritance(level);
  const next=fresh(anchor,now);next.initialLevel=level;next.progress.level=level;next.progress.maxLevel=level;next.progress.point=c.basePoint;next.stats.maxPoint=c.basePoint;next.archive=history;next.teams=state.teams;if(state.metadata!==undefined)next.metadata=state.metadata;if(state.lastNonce!==undefined)next.lastNonce=state.lastNonce;if(state.skip!==undefined)next.skip=state.skip;if(state.playback)next.playback=state.playback;state=next;
 }
 const quota=duanQuota(state.quota,now,c.free,c.buy);state.quota={day:quota.day,freeUsed:quota.freeUsed,bought:quota.bought,paidUsed:quota.paidUsed};
 const rows=duanOrderRows(data);for(const snapshot of [state,...state.archive]){
  const tiers=rows.filter(r=>r.term_id===snapshot.order.term),count=tiers[0]?.condi===0?snapshot.order.wins:snapshot.order.played;
  if([...snapshot.order.normal,...snapshot.order.premium].some(n=>!tiers.some(r=>r.win_num===n)||n>count))fail();
 }
 assertDuanSave(state,pending,now);return state;
}
/** Caller owns the transaction; no success or side effect may precede that commit. */
export function duanSave(ctx:GameContext,next:DuanSave):void {
 installDuanValidator(ctx.session.player!.repo,()=>ctx.world.now());assertDuanSave(next,ctx.session.player!.read('kfLol'),ctx.world.now());ctx.session.player!.set('kfLol',next);
}
