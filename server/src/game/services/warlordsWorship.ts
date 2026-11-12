/** Actual daily podium worship. Wallet, own daily evidence, indexed receipt and its independent paid seal commit together. */
import {isDeepStrictEqual} from 'node:util';import {Player} from '../player.ts';import type {GameContext} from '../types.ts';import type {World} from '../world.ts';
import {warlordsPersonal,type WarlordsSave} from './warlordsState.ts';import {warlordsLatestBoard,warlordsStats} from './warlordsHistory.ts';import {warlordsCalendarObserved} from './warlordsRoster.ts';import {warlordsCombatHash} from './warlordsCombat.ts';import {WarlordsRulesError,WARLORDS_RULES} from './warlordsRules.ts';
import {assertEconomicState} from './welfareValidation.ts';import {previewPlayer} from './previewPlayer.ts';import {addRes,notifyWalletChange,type WalletSave} from './wallet.ts';import {RES_ATTR} from './attrs.ts';
export const WARLORDS_WORSHIP_PRESTIGE=50; // Explicit local reward policy, matching existing local rank worship; original amount is unconfirmed.
interface Receipt {version:1;zone:number;day:number;actor:number;pos:number;target:number;start:number;at:number;reward:50;boardHash:string}
type SqlRow={zone_id:number;day:number;actor:number;pos:number;target:number;start:number;at:number;reward:number;data:string};
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=(message='逐鹿膜拜来源、每日凭据或奖励余额异常'):never=>{throw new WarlordsRulesError(message);};
const day=(at:number)=>Math.floor((at+28800)/86400);
const date=(at:number)=>new Date((at+28800)*1000).toISOString().slice(0,10);
export const warlordsWorshipKey=(zone:number,day:number,actor:number,pos:number)=>`warlords:worship-paid:${zone}:${day}:${actor}:${pos}`;
function receipt(world:World,row:SqlRow):Receipt {
 let r:Receipt;try{r=JSON.parse(row.data);}catch{fail();}
 const expected={version:1,zone:row.zone_id,day:row.day,actor:row.actor,pos:row.pos,target:row.target,start:row.start,at:row.at,reward:row.reward,boardHash:r?.boardHash};
 if(!r||!isDeepStrictEqual(r,expected)||!integer(r.zone,1)||!integer(r.actor,1,Number.MAX_SAFE_INTEGER)||!integer(r.target,1,Number.MAX_SAFE_INTEGER)||!integer(r.pos,1,4)||!integer(r.at)||!integer(r.start,0,r.at)||r.day!==day(r.at)||r.reward!==50||typeof r.boardHash!=='string'||!/^[a-f0-9]{64}$/.test(r.boardHash)||world.deps.repo.getGlobal(warlordsWorshipKey(r.zone,r.day,r.actor,r.pos))!==warlordsCombatHash(r))fail();return r;
}
function ownDay(ctx:GameContext,save:WarlordsSave):{day:number;positions:number[];legacy:number[];legacyFuture:boolean} {
 const p=ctx.session.player!,now=ctx.world.now();if(!integer(now))fail();const current=day(now),rows=p.repo.db.all<SqlRow>('SELECT * FROM warlords_worship WHERE zone_id=? AND actor=? AND day=? ORDER BY pos',p.row.zone_id,p.rid,current),positions=rows.map(row=>receipt(ctx.world,row).pos),q=save.worship;
 if(q?.day===current&&!isDeepStrictEqual([...q.positions].sort(),positions)||(!q||q.day<current)&&positions.length)fail();
 const old=save.legacy as any,label=date(now),legacy=old?.worshipDay===label?(old.worshipPos??[]).filter((n:number)=>n>=1&&n<=4):[];
 // Retain old claimed marks only as a conservative denial; they never create received counts or currency.
 return{day:current,positions,legacy,legacyFuture:typeof old?.worshipDay==='string'&&old.worshipDay>label};
}
export function warlordsReceivedWorship(world:World,owner:number):number {
 const rows=world.deps.repo.db.all<SqlRow>('SELECT * FROM warlords_worship WHERE zone_id=? AND target=?',world.deps.config.zoneId,owner);for(const row of rows)receipt(world,row);if(!integer(rows.length))fail();return rows.length;
}
/** Pure original14246 projection, including true received totals, four real podiums and actual daily availability. */
export function warlordsWorshipPanel(ctx:GameContext):Record<string,unknown> {
 const p=ctx.session.player!,save=warlordsPersonal(ctx),quota=ownDay(ctx,save),board=warlordsLatestBoard(ctx.world),stats=warlordsStats(ctx.world,p.rid),blocked=new Set([...quota.positions,...quota.legacy]);
 // Original WarlMainUi opens its recent-result popup on0; no prior event must not trigger that popup.
 return{rank:stats.currentRank,max_rank:stats.maxRank,worship:warlordsReceivedWorship(ctx.world,p.rid),top_list:board?.view.standings!.slice(0,4).map(rank=>{const e=board.roster.entrants.find(e=>e.row.rid===rank.id)!;return{pos:rank.rank,role_id:rank.id,name:e.row.name,lev:e.row.lev,fc:e.profile.fc,looks:structuredClone(e.profile.looks),worship:warlordsReceivedWorship(ctx.world,rank.id),is_worship:blocked.has(rank.rank)||quota.legacyFuture?1:0};})??[],is_recent_record:1};
}
export function worshipWarlords(ctx:GameContext,pos:unknown):Receipt {
 const p=ctx.session.player!,world=ctx.world,repo=world.deps.repo,now=world.now();if(!integer(pos,1,4)||!integer(now)||p.row.zone_id!==world.deps.config.zoneId||p.lev<WARLORDS_RULES.openLevel)fail('膜拜位置或开放条件无效');
 const row=repo.getRole(p.rid);if(!row||row.zone_id!==p.row.zone_id)fail();const board=warlordsLatestBoard(world),target=board?.view.standings?.find(r=>r.rank===pos),observed=warlordsCalendarObserved(repo,p.row.zone_id,world.deps.config.openTime);
 if(!board||!target)fail('该名次没有真实逐鹿获胜者');if(now<board.event.observed||observed!==undefined&&now<observed)fail('服务器时间早于已观察逐鹿赛事');const save=warlordsPersonal(ctx),quota=ownDay(ctx,save);if(now<save.observed||save.worship&&quota.day<save.worship.day||quota.legacyFuture)fail('服务器时间早于已保存膜拜记录');if(quota.positions.includes(pos)||quota.legacy.includes(pos))fail('今日已膜拜该名次');
 const key=warlordsWorshipKey(p.row.zone_id,quota.day,p.rid,pos);if(repo.getGlobal(key)!==undefined)fail();assertEconomicState(ctx,['wallet']);p.assertModuleSource('wallet');const view=previewPlayer(p);addRes(view,RES_ATTR.prestige,WARLORDS_WORSHIP_PRESTIGE);const wallet=view.read<WalletSave>('wallet')!;
 // This fixed currency reward has no bag dependency. Only its changed resource must fit original12011 uint32.
 if(!integer(wallet.res[String(RES_ATTR.prestige)],0,0xffffffff))fail('膜拜名望奖励超出客户端资源范围');
 save.worship={day:quota.day,positions:[...quota.positions,pos].sort()};save.observed=now;const r:Receipt={version:1,zone:p.row.zone_id,day:quota.day,actor:p.rid,pos,target:target.id,start:board.event.start,at:now,reward:50,boardHash:warlordsCombatHash(board.event)};
 Player.commitModuleBatch(repo,[{player:p,modules:{warlords:save,wallet}}],()=>{
  const fresh=warlordsLatestBoard(world);if(!fresh||warlordsCombatHash(fresh.event)!==r.boardHash||fresh.view.standings?.find(rank=>rank.rank===pos)?.id!==target.id||repo.getGlobal(key)!==undefined)fail();
  repo.db.run('INSERT INTO warlords_worship(zone_id,day,actor,pos,target,start,at,reward,data) VALUES (?,?,?,?,?,?,?,?,?)',r.zone,r.day,r.actor,r.pos,r.target,r.start,r.at,r.reward,JSON.stringify(r));repo.setGlobal(key,warlordsCombatHash(r));
  const inserted=repo.db.get<SqlRow>('SELECT * FROM warlords_worship WHERE zone_id=? AND day=? AND actor=? AND pos=?',r.zone,r.day,r.actor,r.pos);if(!inserted)fail();receipt(world,inserted);
  if(!isDeepStrictEqual(repo.loadModule(p.rid,'wallet',undefined),wallet)||!isDeepStrictEqual(repo.loadModule(p.rid,'warlords',undefined),save))fail();
  const final=warlordsLatestBoard(world);if(!final||warlordsCombatHash(final.event)!==r.boardHash)fail();
 });
 try{notifyWalletChange(p);}catch(error){world.log.error(`逐鹿膜拜已保存，资源通知待重试: ${String(error)}`);}return structuredClone(r);
}
