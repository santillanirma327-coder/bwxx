/** Real completed-tournament mails and temporary honors, with independent durable receipts and claim-time source checks. */
import {isDeepStrictEqual} from 'node:util';import type {World} from '../world.ts';import type {GameContext} from '../types.ts';import {Player} from '../player.ts';import type {TitleSave} from '../modules/title.ts';
import {readWarlordsEvent,type WarlordsEvent} from './warlordsEvent.ts';import {readWarlordsRoster,warlordsRosterHash,type WarlordsRoster} from './warlordsRoster.ts';import {warlordsTournament} from './warlordsTournament.ts';
import {warlordsPrize,warlordsSchedule,WarlordsRulesError} from './warlordsRules.ts';import {warlordsCombatHash} from './warlordsCombat.ts';import {RES_ATTR,resourceLabelOfItem,labelToAttr} from './attrs.ts';
import {settleWarlordsPurseInTransaction,warlordsPurseView} from './warlordsPurse.ts';import {pushMailList} from '../modules/mail.ts';import {syncTitleAttributes} from './titleAttributeSync.ts';
type Kind='rank'|'coins';
export interface WarlordsAward {version:1;zone:number;start:number;owner:number;kind:Kind;rosterHash:string;eventHash:string;items:string;mailId:number;at:number;rank?:number;coins?:number;title?:{id:number;expire:number}}
interface Source {r:WarlordsRoster;e:WarlordsEvent;eventHash:string;ranks:{id:number;rank:number}[]}
interface Spec {items:string;rank?:number;coins?:number;title?:{id:number;expire:number}}
export const WARLORDS_RANK_MAIL='群雄逐鹿赛事名次奖励',WARLORDS_COIN_MAIL='群雄逐鹿竞猜结算';
export const warlordsAwardKey=(zone:number,start:number,owner:number,kind:Kind)=>`warlords:award:${zone}:${start}:${owner}:${kind}`;
const mailKey=(zone:number,id:number)=>`warlords:mail:${zone}:${id}`;
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fail=():never=>{throw new WarlordsRulesError('逐鹿名次、奖励邮件或收据来源异常，请保留原档修复');};
function source(world:World,start:number):Source|undefined {
 const e=readWarlordsEvent(world,start);if(!e?.finishedAt)return;const r=readWarlordsRoster(world.deps.repo,e.zone,world.deps.config.openTime,start);if(!r||e.rosterHash!==warlordsRosterHash(r))fail();
 const ranks=warlordsTournament(r.entrants.map(e=>({id:e.row.rid,rank:e.rank,fc:e.profile.fc})),e.history).standings;if(!ranks)fail();return{r,e,eventHash:warlordsCombatHash(e),ranks};
}
function expected(world:World,s:Source,owner:number,kind:Kind):Spec|undefined {
 if(kind==='coins'){
  const purse=warlordsPurseView(world,s.r.start,owner).purse;if(!purse)return;const coins=purse.balance;if(purse.bets.some(b=>!b.settlement)||!integer(coins,0,32767))fail();
  return{coins,items:JSON.stringify({assets:coins?[{type:RES_ATTR.prestige,val:coins}]:[],items:[]})}; // Explicit local1:1 conversion; no original conversion rate was found.
 }
 const rank=s.ranks.find(r=>r.id===owner)?.rank;if(!rank)return;const prize=warlordsPrize(s.r.prizes,rank);if(!prize)fail();
 const assets=prize.awards.map(d=>{const label=resourceLabelOfItem(d.base_id!),type=label&&labelToAttr(label);if(type===undefined||type>=0||!integer(d.num,1))fail();return{type,val:d.num};});
 return{rank,items:JSON.stringify({assets,items:[]}),...(prize.title?{title:{id:prize.title.id,expire:warlordsSchedule(s.r.anchor,s.r.start).next}}:{})};
}
function read(world:World,s:Source,owner:number,kind:Kind,spec=expected(world,s,owner,kind)):WarlordsAward|undefined {
 const repo=world.deps.repo,key=warlordsAwardKey(s.r.zone,s.r.start,owner,kind),raw=repo.getGlobal(key),seal=repo.getGlobal(key+':seal'),paid=repo.getGlobal(key+':paid');
 if(raw===undefined){if(seal!==undefined||paid!==undefined||repo.db.get('SELECT k FROM global_kv WHERE k LIKE ? AND v=? LIMIT 1',`warlords:mail:${s.r.zone}:%`,key))fail();return;}
 let v:unknown;try{v=JSON.parse(raw);}catch{fail();}if(!spec||!object(v)||v.version!==1||v.zone!==s.r.zone||v.start!==s.r.start||v.owner!==owner||v.kind!==kind||v.rosterHash!==s.e.rosterHash||v.eventHash!==s.eventHash||v.items!==spec.items||v.rank!==spec.rank||v.coins!==spec.coins||!isDeepStrictEqual(v.title,spec.title)||!integer(v.at,s.e.finishedAt!)||!integer(v.mailId,0,Number.MAX_SAFE_INTEGER)||seal!==warlordsCombatHash(v)||paid!==seal)fail();
 const hasItems=JSON.parse(spec.items).assets.length>0;if(hasItems!==!!v.mailId)fail();const row=repo.getRole(owner);if(!row||row.zone_id!==s.r.zone)fail();
 if(v.mailId){const mail=repo.getMail(v.mailId,owner),actual=repo.db.get<{rid:number}>('SELECT rid FROM mail WHERE id=?',v.mailId);if(repo.getGlobal(mailKey(s.r.zone,v.mailId))!==key||actual&&actual.rid!==owner||mail&&(mail.items!==v.items||mail.title!==(kind==='rank'?WARLORDS_RANK_MAIL:WARLORDS_COIN_MAIL)||mail.sender!=='系统'||mail.created_at!==v.at||mail.expire_at!==v.at+15*86400))fail();}
 return structuredClone(v) as WarlordsAward;
}
function unchanged(world:World,s:Source):void {const fresh=source(world,s.r.start);if(!fresh||fresh.eventHash!==s.eventHash||warlordsRosterHash(fresh.r)!==s.e.rosterHash)fail();}
function write(world:World,s:Source,owner:number,kind:Kind,spec:Spec,now:number):WarlordsAward {
 if(read(world,s,owner,kind,spec))fail();const repo=world.deps.repo,assets=JSON.parse(spec.items).assets,mailId=assets.length?repo.addMail({rid:owner,title:kind==='rank'?WARLORDS_RANK_MAIL:WARLORDS_COIN_MAIL,content:kind==='rank'?`本期群雄逐鹿已结束，您获得第${spec.rank}名，请领取名次奖励。`:`本期群雄逐鹿竞猜已结束，剩余${spec.coins}竞猜金币按1:1换为名望，请领取结算奖励。`,sender:'系统',items:spec.items,created_at:now,expire_at:now+15*86400}):0;
 const v:WarlordsAward={version:1,zone:s.r.zone,start:s.r.start,owner,kind,rosterHash:s.e.rosterHash,eventHash:s.eventHash,items:spec.items,mailId,at:now,...(spec.rank?{rank:spec.rank}:{}),...(spec.coins!==undefined?{coins:spec.coins}:{}),...(spec.title?{title:spec.title}:{})};
 const key=warlordsAwardKey(v.zone,v.start,owner,kind),digest=warlordsCombatHash(v);repo.setGlobal(key,JSON.stringify(v));repo.setGlobal(key+':seal',digest);repo.setGlobal(key+':paid',digest);if(mailId)repo.setGlobal(mailKey(v.zone,mailId),key);return read(world,s,owner,kind,spec)!;
}
function titleSource(p:Player):TitleSave {
 const validate=(v:unknown)=>{if(v===undefined)return;if(!object(v)||v.owned!==undefined&&!object(v.owned))fail();for(const [key,row]of Object.entries(v.owned??{})){if(!/^[1-9]\d*$/.test(key)||!object(row)||!integer(row.expire,0,0xffffffff)||typeof row.permanent!=='boolean')fail();}};
 const existing=p.readValidated<TitleSave>('title',validate);p.assertModuleSource('title');const next=structuredClone(existing??{owned:{}});next.owned??={};return next;
}
function notify(world:World,receipts:WarlordsAward[],titles:Player[],enabled:boolean):void {
 if(!enabled)return;for(const r of receipts)if(r.mailId)try{pushMailList(world,r.owner);}catch(error){world.log.error(`逐鹿奖励邮件已保存，列表通知待重试 rid=${r.owner}: ${String(error)}`);}
 for(const p of titles){const session=world.getOnline?.(p.rid);if(session?.player===p&&!session.isClosed)try{syncTitleAttributes(session,{force:true});}catch(error){world.log.error(`逐鹿称号已保存，属性通知待重试 rid=${p.rid}: ${String(error)}`);}}
}
/** Fresh authoritative receipt projection for rankings and expiry reconciliation; no mail/title/default is created. */
export function readWarlordsAward(world:World,start:number,owner:number,kind:Kind):WarlordsAward|undefined {const s=source(world,start);return s&&read(world,s,owner,kind);}
/** All true placement mails and four temporary title grants commit together; no unrelated pending modules are included. */
export function settleWarlordsRankAwards(world:World,start:number,options:{notify?:boolean}={}):WarlordsAward[]{
 const s=source(world,start);if(!s)return[];const now=world.now(),plans:{player:Player;modules:{title:TitleSave}}[]=[],pending:{owner:number;spec:Spec}[]=[];
 for(const {id:owner}of s.ranks){const spec=expected(world,s,owner,'rank')!;if(read(world,s,owner,'rank',spec))continue;const row=world.deps.repo.getRole(owner);if(!row||row.zone_id!==s.r.zone)fail();pending.push({owner,spec});
  if(spec.title&&spec.title.expire>now){const p=world.getOnline?.(owner)?.player??world.createPlayer(row);if(p.rid!==owner||p.row.zone_id!==row.zone_id)fail();const title=titleSource(p);title.owned[spec.title.id]={expire:spec.title.expire,permanent:false};plans.push({player:p,modules:{title}});}
 }
 if(!pending.length)return[];if(!integer(now,s.e.observed)||now<s.e.finishedAt!)fail();const receipts:WarlordsAward[]=[];
 Player.commitModuleBatch(world.deps.repo,plans,()=>{unchanged(world,s);for(const {owner,spec}of pending)receipts.push(write(world,s,owner,'rank',spec,now));for(const p of plans)if(!isDeepStrictEqual(world.deps.repo.loadModule(p.player.rid,'title',undefined),p.modules.title))fail();unchanged(world,s);for(const r of receipts)read(world,s,r.owner,r.kind);});
 notify(world,receipts,plans.map(p=>p.player),options.notify!==false);return receipts;
}
/** One actual bettor's final coin payout, conversion mail and both receipt directions share a single transaction. */
export function settleWarlordsCoinAward(world:World,start:number,owner:number,options:{notify?:boolean;onPayout?:(credit:number)=>void}={}):WarlordsAward|undefined {
 let credit=0;
 const award=world.deps.repo.transaction(()=>{
  const s=source(world,start);if(!s)return;const existing=read(world,s,owner,'coins');if(existing)return;const now=world.now();if(!integer(now,s.e.observed)||now<s.e.finishedAt!)fail();
  const settled=settleWarlordsPurseInTransaction(world,start,owner);if(!settled.purse)return;credit=settled.settled.reduce((n,b)=>n+b.settlement!.credit,0);const spec=expected(world,s,owner,'coins');if(!spec)fail();const award=write(world,s,owner,'coins',spec,now);unchanged(world,s);return award;
 });
 if(award){notify(world,[award],[],options.notify!==false);if(credit&&options.onPayout)try{options.onPayout(credit);}catch(error){world.log.error(`逐鹿结算已保存，竞猜到账通知失败: ${String(error)}`);}}return award;
}
/** Only selected system mails are guarded. Unrelated mail requests do not load tournament defaults or configuration. */
export function assertWarlordsMailReceipts(ctx:GameContext,ids:readonly number[]):void {
 const p=ctx.session.player!,repo=ctx.world.deps.repo,cache=new Map<number,Source>();
 for(const id of ids){const key=repo.getGlobal(mailKey(p.row.zone_id,id)),mail=repo.getMail(id,p.rid);if(key===undefined){if(mail&&[WARLORDS_RANK_MAIL,WARLORDS_COIN_MAIL].includes(mail.title))fail();continue;}
  const parsed=/^warlords:award:([1-9]\d*):(\d+):([1-9]\d*):(rank|coins)$/.exec(key);if(!parsed||Number(parsed[1])!==p.row.zone_id||Number(parsed[3])!==p.rid)fail();const start=Number(parsed[2]);let s=cache.get(start);if(!s){s=source(ctx.world,start);if(!s)fail();cache.set(start,s);}const receipt=read(ctx.world,s,p.rid,parsed[4] as Kind);if(!receipt||receipt.mailId!==id||ctx.world.now()<receipt.at)fail();
 }
}
