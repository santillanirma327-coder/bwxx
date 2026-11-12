/** Observed original next-race expiry is durable. A later cold clock rollback must not revive a revoked honor. */
import {isDeepStrictEqual} from 'node:util';import type {World} from '../world.ts';import {Player} from '../player.ts';import type {TitleSave} from '../modules/title.ts';
import {readWarlordsAward,type WarlordsAward} from './warlordsAwards.ts';import {warlordsCombatHash} from './warlordsCombat.ts';import {WarlordsRulesError} from './warlordsRules.ts';import {syncTitleAttributes} from './titleAttributeSync.ts';import {pushLooks} from '../modules/role.ts';
interface Revoked {start:number;owner:number;id:number;expire:number;awardHash:string;at:number;previous?:unknown}
interface Honors {version:1;zone:number;observed:number;entries:Revoked[]}
export const warlordsHonorsKey=(zone:number)=>`warlords:honors:${zone}`;
const prefix=(zone:number)=>`warlords:honor-revoked:${zone}:`;
const receiptKey=(zone:number,r:Revoked)=>prefix(zone)+[r.start,r.owner,r.id].join(':');
const identity=(r:Pick<Revoked,'start'|'owner'|'id'>)=>[r.start,r.owner,r.id].join(':');
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const ids=new Set([3000005,3000011,3000012,3000013]);
const fail=():never=>{throw new WarlordsRulesError('逐鹿限时称号撤销来源异常，请保留原档修复');};
function read(world:World):Honors|undefined {
 const repo=world.deps.repo,zone=world.deps.config.zoneId,key=warlordsHonorsKey(zone),raw=repo.getGlobal(key),seal=repo.getGlobal(key+':seal'),markers=repo.db.all<{k:string;v:string}>('SELECT k,v FROM global_kv WHERE k LIKE ?',prefix(zone)+'%');
 if(raw===undefined){if(seal!==undefined||markers.length)fail();return;}let v:unknown;try{v=JSON.parse(raw);}catch{fail();}
 if(!object(v)||v.version!==1||v.zone!==zone||!integer(v.observed)||!Array.isArray(v.entries)||!v.entries.length||markers.length!==v.entries.length||seal!==warlordsCombatHash(v))fail();const seen=new Set<string>();
 for(const e of v.entries){if(!object(e)||!integer(e.start)||!integer(e.owner,1,Number.MAX_SAFE_INTEGER)||!ids.has(e.id)||!integer(e.expire,e.start+1)||!integer(e.at,e.expire,v.observed)||typeof e.awardHash!=='string'||!/^[a-f0-9]{64}$/.test(e.awardHash)||seen.has(identity(e as Revoked))||markers.find(m=>m.k===receiptKey(zone,e as Revoked))?.v!==warlordsCombatHash(e))fail();seen.add(identity(e as Revoked));}
 return structuredClone(v) as Honors;
}
function title(p:Player):TitleSave {
 const validate=(v:unknown)=>{if(v===undefined)return;if(!object(v)||v.owned!==undefined&&!object(v.owned))fail();for(const r of Object.values(v.owned??{}))if(!object(r)||!integer(r.expire,0,0xffffffff)||typeof r.permanent!=='boolean')fail();};
 const current=p.readValidated<TitleSave>('title',validate);p.assertModuleSource('title');const next=structuredClone(current??{owned:{}});next.owned??={};return next;
}
export function reconcileWarlordsHonors(world:World,options:{notify?:boolean}={}):number {
 const repo=world.deps.repo,zone=world.deps.config.zoneId,now=world.now(),old=read(world);if(!integer(now)||old&&now<old.observed)fail();
 const rows=repo.db.all<{k:string;v:string}>('SELECT k,v FROM global_kv WHERE k GLOB ? ORDER BY k',`warlords:award:${zone}:*:rank`),awards=new Map<string,{key:string;value:WarlordsAward;hash:string}>(),latest=new Map<string,number>();
 for(const row of rows){let v:any;try{v=JSON.parse(row.v);}catch{fail();}if(!object(v))fail();if(v.title===undefined)continue;
  if(v.zone!==zone||v.kind!=='rank'||!integer(v.start)||!integer(v.owner,1,Number.MAX_SAFE_INTEGER)||!object(v.title)||!ids.has(v.title.id)||!integer(v.title.expire,v.start+1)||row.k!==`warlords:award:${zone}:${v.start}:${v.owner}:rank`)fail();const hash=warlordsCombatHash(v);if(repo.getGlobal(row.k+':seal')!==hash||repo.getGlobal(row.k+':paid')!==hash)fail();
  awards.set(identity({start:v.start,owner:v.owner,id:v.title.id}),{key:row.k,value:v as WarlordsAward,hash});const key=[v.owner,v.title.id].join(':');latest.set(key,Math.max(latest.get(key)??0,v.title.expire));
 }
 for(const entry of old?.entries??[])if(awards.get(identity(entry))?.hash!==entry.awardHash)fail();
 const next:Honors=structuredClone(old??{version:1,zone,observed:now,entries:[]}),plans=new Map<number,{player:Player;modules:{title?:TitleSave;look?:any}}>(),added:Revoked[]=[];
 for(const {value:a,hash}of awards.values()){
  if(a.title!.expire>now)continue;const key=identity({start:a.start,owner:a.owner,id:a.title!.id}),existing=next.entries.find(e=>identity(e)===key);let entry=existing;
  if(!entry){const actual=readWarlordsAward(world,a.start,a.owner,'rank');if(!actual||warlordsCombatHash(actual)!==hash)fail();entry={start:a.start,owner:a.owner,id:a.title!.id,expire:a.title!.expire,awardHash:hash,at:now};next.entries.push(entry);added.push(entry);}
  if((latest.get([a.owner,a.title!.id].join(':'))??0)>entry.expire)continue;
  let plan=plans.get(a.owner);if(!plan){const row=repo.getRole(a.owner);if(!row||row.zone_id!==zone)fail();const p=world.getOnline?.(a.owner)?.player??world.createPlayer(row);if(p.rid!==a.owner||p.row.zone_id!==zone)fail();plan={player:p,modules:{}};plans.set(a.owner,plan);}
  const own=plan.modules.title??title(plan.player),rec=own.owned[entry.id];
  if(rec&&(rec.permanent||rec.expire<=entry.expire)){if(!existing)entry.previous=structuredClone(rec);delete own.owned[entry.id];plan.modules.title=own;}
  const validate=(v:unknown)=>{if(v===undefined)return;if(!object(v)||v.cur!==undefined&&!object(v.cur)||v.cur?.title!==undefined&&!integer(v.cur.title))fail();};
  const current=plan.modules.look??plan.player.readValidated<any>('look',validate);
  if(current?.cur?.title===entry.id){plan.player.assertModuleSource('look');plan.modules.look=structuredClone(current);plan.modules.look.cur.title=0;}
 }
 const changed=[...plans.values()].filter(p=>Object.keys(p.modules).length);if(!added.length&&!changed.length)return 0;next.observed=now;
 Player.commitModuleBatch(repo,changed,()=>{
  if(!isDeepStrictEqual(read(world),old))fail();for(const entry of next.entries)if(repo.getGlobal(awards.get(identity(entry))!.key)!==JSON.stringify(awards.get(identity(entry))!.value))fail();
  for(const entry of added)repo.setGlobal(receiptKey(zone,entry),warlordsCombatHash(entry));repo.setGlobal(warlordsHonorsKey(zone),JSON.stringify(next));repo.setGlobal(warlordsHonorsKey(zone)+':seal',warlordsCombatHash(next));read(world);
  for(const plan of changed)for(const [key,value]of Object.entries(plan.modules))if(!isDeepStrictEqual(repo.loadModule(plan.player.rid,key,undefined),value))fail();
 });
 if(options.notify!==false)for(const plan of changed){const session=world.getOnline?.(plan.player.rid);if(session?.player===plan.player&&!session.isClosed)try{if(plan.modules.look)pushLooks(session);syncTitleAttributes(session,{force:true});}catch(error){world.log.error(`逐鹿称号已撤销，界面通知待重试 rid=${plan.player.rid}: ${String(error)}`);}}
 return added.length;
}
