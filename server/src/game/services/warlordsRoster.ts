/** Immutable qualification evidence. Only the scheduler may freeze a newly observed original start. */
import {createHash} from 'node:crypto';
import {Player} from '../player.ts';import type {RoleRow,Repo} from '../../db/repo.ts';import type {World} from '../world.ts';import type {GameContext} from '../types.ts';
import {previewPlayer} from './previewPlayer.ts';import {warlordsTeam} from './warlordsTeams.ts';
import {WARLORDS_RULES,warlordsSchedule,WarlordsRulesError,warlordsCatalog,assertWarlordsPrizeCatalog,type WarlordsPrize} from './warlordsRules.ts';
import {assertArenaProgressState} from './arenaProgressValidation.ts';import {ourUnits,type BattleUnit} from './battle.ts';
import {getHeroes,currentHalo} from './heroState.ts';import {HeroModule} from '../modules/hero.ts';import {buildLooks} from '../modules/role.ts';
import {equippedArtifactsOf} from './artifactState.ts';import {fightCapacity} from './fighting.ts';
import {battleConfigOf,type BattleConfig} from '../../core/battleConfig.ts';

type Row=Record<string,any>;
type Packed=null|boolean|number|string|Packed[]|{[key:string]:Packed};
export interface WarlordsEntrant {rank:number;point:number;row:RoleRow;positions:Record<string,number>;units:Packed;artifacts:ReturnType<typeof equippedArtifactsOf>;halo:number;profile:Row}
export interface WarlordsRoster {version:1;zone:number;anchor:number;start:number;observed:number;status:'ready'|'insufficient';battle:BattleConfig;prizes:WarlordsPrize[];entrants:WarlordsEntrant[]}
interface Calendar {version:1;zone:number;anchor:number;observed:number;starts:number[];missed:number[]}
/** Local scheduler precision: one 30-second observation window; no retrospective qualification. */
export const WARLORDS_FREEZE_GRACE=30;
export const warlordsRosterKey=(zone:number,start:number)=>`warlords:roster:${zone}:${start}`;
export const warlordsCalendarKey=(zone:number)=>`warlords:calendar:${zone}`;
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fail=():never=>{throw new WarlordsRulesError('逐鹿资格来源异常，请保留原始赛事档案');};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export const warlordsRosterHash=(r:WarlordsRoster)=>hash(r);
/** Initial combat contains Maps. JSON must retain them rather than silently discard attributes. */
function pack(v:unknown):Packed {
 if(v===null||typeof v==='boolean'||typeof v==='string')return v;
 if(typeof v==='number'){if(!Number.isFinite(v))fail();return v;}
 if(v instanceof Map)return{$map:[...v].map(([k,value])=>[pack(k),pack(value)])};
 if(v instanceof Set)return{$set:[...v].map(pack)};
 if(Array.isArray(v))return v.map(pack);
 if(object(v)&&Object.getPrototypeOf(v)===Object.prototype){const result:Record<string,Packed>={};for(const [key,value]of Object.entries(v)){if(key.startsWith('$'))fail();if(value!==undefined)result[key]=pack(value);}return result;}
 fail();
}
function unpack(v:Packed):any {
 if(Array.isArray(v))return v.map(unpack);
 if(object(v)){if(Object.hasOwn(v,'$map')){if(Object.keys(v).length!==1||!Array.isArray(v.$map)||v.$map.some((r:any)=>!Array.isArray(r)||r.length!==2))fail();return new Map(v.$map.map((r:any)=>[unpack(r[0]),unpack(r[1])]));}
 if(Object.hasOwn(v,'$set')){if(Object.keys(v).length!==1||!Array.isArray(v.$set))fail();return new Set(v.$set.map(unpack));}
 const result:Row={};for(const [key,value]of Object.entries(v)){if(key.startsWith('$')||key==='__proto__')fail();result[key]=unpack(value);}return result;}
 if(v!==null&&!['string','boolean','number'].includes(typeof v)||typeof v==='number'&&!Number.isFinite(v))fail();return v;
}
export function warlordsFrozenUnits(e:WarlordsEntrant):BattleUnit[]{return unpack(e.units);}
function readSealed(repo:Repo,key:string):unknown {
 const raw=repo.getGlobal(key),seal=repo.getGlobal(key+':seal');if(raw===undefined){if(seal!==undefined)fail();return;}
 let value:unknown;try{value=JSON.parse(raw);}catch{fail();}if(seal!==hash(value))fail();return value;
}
function writeSealed(repo:Repo,key:string,value:unknown):void {repo.setGlobal(key,JSON.stringify(value));repo.setGlobal(key+':seal',hash(value));}
function calendar(repo:Repo,zone:number,anchor:number):Calendar|undefined {
 const v=readSealed(repo,warlordsCalendarKey(zone));if(v===undefined)return;
 if(!object(v)||v.version!==1||v.zone!==zone||v.anchor!==anchor||!integer(v.observed)||!Array.isArray(v.starts)||!Array.isArray(v.missed)||!v.starts.length&&!v.missed.length)fail();
 for(const list of [v.starts,v.missed])if(list.some((n:unknown,i:number)=>!integer(n)||n>v.observed||i>0&&n<=list[i-1]||warlordsSchedule(anchor,n).previous!==n))fail();
 if(v.missed.some((n:number)=>v.starts.includes(n)))fail();return v as Calendar;
}
function shape(v:unknown,zone:number,anchor:number,start:number):asserts v is WarlordsRoster {
 if(!object(v)||v.version!==1||v.zone!==zone||v.anchor!==anchor||v.start!==start||warlordsSchedule(anchor,start).previous!==start||!integer(v.observed,start,start+WARLORDS_FREEZE_GRACE)||!['ready','insufficient'].includes(v.status)||!Array.isArray(v.entrants)||v.entrants.length>128||v.status!==(v.entrants.length>=2?'ready':'insufficient'))fail();
 const battle=v.battle;if(!object(battle)||Object.keys(battle).sort().join(',')!=='critDamageMultiplier,critRateBase,damageScale,defenseReductionPerPoint,maxDefenseReduction,minDamage'||Object.values(battle).some(n=>typeof n!=='number'||!Number.isFinite(n)||n<0)||battle.maxDefenseReduction>1||battle.critRateBase>100)fail();
 assertWarlordsPrizeCatalog(v.prizes);
 const seen=new Set<number>();let previous=0;
 for(const e of v.entrants){
  if(!object(e)||!integer(e.rank,previous+1,128)||!integer(e.point,0,Number.MAX_SAFE_INTEGER)||!object(e.row)||!integer(e.row.rid,1,Number.MAX_SAFE_INTEGER)||seen.has(e.row.rid)||e.row.zone_id!==zone||!integer(e.row.lev,WARLORDS_RULES.openLevel,32767)||typeof e.row.name!=='string'||!object(e.positions)||!integer(e.halo)||!object(e.profile)||e.profile.role_id!==e.row.rid||e.profile.name!==e.row.name||e.profile.lev!==e.row.lev||e.profile.zone_id!==zone||!integer(e.profile.fc,1,0xffffffff)||!Array.isArray(e.profile.hero_list)||!Array.isArray(e.artifacts))fail();
  previous=e.rank;seen.add(e.row.rid);const units=warlordsFrozenUnits(e as WarlordsEntrant),ids=new Set<number>(),positions=new Set<number>();
  if(!Array.isArray(units)||!units.length||units.length>6||units.length!==Object.keys(e.positions).length||e.profile.hero_list.length!==units.length)fail();
  for(const u of units){if(!object(u)||!integer(u.id,1)||ids.has(u.id)||!integer(u.pos,1,6)||positions.has(u.pos)||e.positions[u.pos]!==u.id||!integer(u.base_id,1)||!integer(u.hp_max,1,Number.MAX_SAFE_INTEGER)||u.hp!==u.hp_max||!integer(u.atk,1,Number.MAX_SAFE_INTEGER)||!(u.combatAttrs instanceof Map)||!(u.buffs instanceof Map)||u.buffs.size||!e.profile.hero_list.some((h:Row)=>h.id===u.id&&h.base_id===u.base_id))fail();ids.add(u.id);positions.add(u.pos);}
 }
}
/** Always fresh SQL; reads never create an event, advance time or install a Player default. */
export function readWarlordsRoster(repo:Repo,zone:number,anchor:number,start:number):WarlordsRoster|undefined {
 if(!integer(zone,1)||!integer(anchor)||!integer(start))fail();const c=calendar(repo,zone,anchor),v=readSealed(repo,warlordsRosterKey(zone,start));
 if(v===undefined){if(c?.starts.includes(start))fail();return;}shape(v,zone,anchor,start);if(!c?.starts.includes(start))fail();return structuredClone(v);
}
export function warlordsRosterStarts(repo:Repo,zone:number,anchor:number):number[]{return [...(calendar(repo,zone,anchor)?.starts??[])];}
export function warlordsCalendarObserved(repo:Repo,zone:number,anchor:number):number|undefined{return calendar(repo,zone,anchor)?.observed;}
function entrant(world:World,p:Player,point:number,rank:number):WarlordsEntrant {
 const ctx={world,session:{player:p},cmd:0,data:{},reply(){}} as unknown as GameContext,positions=warlordsTeam(ctx);
 if(!Object.keys(positions).length)throw new WarlordsRulesError('逐鹿参赛者没有真实出战阵容');
 const view=previewPlayer(p,{formation:{pos:positions}}),data=world.deps.data,units=ourUnits(ctx,view,undefined,1,positions);
 if(units.length!==Object.keys(positions).length)fail();
 const fc=units.reduce((sum,u)=>sum+fightCapacity({...Object.fromEntries(u.combatAttrs??[]),11:u.hp_max,13:u.atk,29:u.def,30:u.spellDef}),0),hero=new HeroModule();
 const looks=buildLooks(view),figure=looks.find(v=>v.key===3);if(figure&&!data.record('figure_data','1',figure.val)){const models=data.records<Row>('figure_data','1');const match=units.map(u=>models.find(m=>m.base_id===u.base_id)).find(Boolean);if(!match)fail();figure.val=match.id;}
 const heroes=getHeroes(view).heroes,artifacts=equippedArtifactsOf(data,view),profile={role_id:p.rid,zone_id:p.row.zone_id,name:p.name,lev:p.lev,fc,looks,hero_list:units.map(u=>hero.heroToProto(heroes.find(h=>h.id===u.id)!,data,view)),pos_list:units.map(u=>({pos:u.pos,id:u.id})),ga_list:artifacts.map(a=>({base_id:a.base_id,lev:a.lev,star:a.star,change_status:a.change_lev})),win:0};
 return{rank,point,row:structuredClone(p.row),positions,units:pack(units),artifacts:structuredClone(artifacts),halo:currentHalo(view,data,positions)?.id??0,profile};
}
/** Atomic roster+calendar freeze. No wallet, personal preference or unrelated pending save is flushed. */
export function freezeWarlordsRoster(world:World):WarlordsRoster|undefined {
 const {repo,config}=world.deps,zone=config.zoneId,anchor=config.openTime,now=world.now(),start=warlordsSchedule(anchor,now).previous;
 if(!integer(zone,1))fail();
 return repo.transaction(()=>{
  const c=calendar(repo,zone,anchor);if(c&&now<c.observed)fail();if(start===undefined)return;
  const old=readWarlordsRoster(repo,zone,anchor,start);if(old)return old;
  if(c?.missed.includes(start))return;
  if(now>start+WARLORDS_FREEZE_GRACE){
   // A missed observation has no entrants or rewards. Retain its clock evidence so a later
   // rollback into the grace window cannot authorize a counterfeit historical roster.
   writeSealed(repo,warlordsCalendarKey(zone),{version:1,zone,anchor,observed:now,starts:c?.starts??[],missed:[...(c?.missed??[]),start]});calendar(repo,zone,anchor);return;
  }
  // Match the actual arena board's score/rid order, freshly read rather than a 30-second display cache.
  const sources=repo.allRoles(zone).map(row=>{
   const live=world.getOnline?.(row.rid)?.player,p=live??world.createPlayer(row);
   assertArenaProgressState(p);p.assertModuleSource('arena');const save=p.read<Row>('arena');return{p,point:save?.point??1000};
  }).sort((a,b)=>b.point-a.point||a.p.rid-b.p.rid).slice(0,WARLORDS_RULES.rosterMax);
  const entrants:WarlordsEntrant[]=[];
  for(const [i,{p,point}]of sources.entries()){
   if(p.lev<WARLORDS_RULES.openLevel)continue;
   try{entrants.push(entrant(world,p,point,i+1));}catch(error){world.log.error(`逐鹿资格冻结跳过不可战角色 rid=${p.rid}: ${String(error)}`);}
  }
  const next:WarlordsRoster={version:1,zone,anchor,start,observed:now,status:entrants.length>=2?'ready':'insufficient',battle:battleConfigOf(world.deps),prizes:warlordsCatalog(world.deps.data),entrants};shape(next,zone,anchor,start);
  writeSealed(repo,warlordsRosterKey(zone,start),next);writeSealed(repo,warlordsCalendarKey(zone),{version:1,zone,anchor,observed:now,starts:[...(c?.starts??[]),start],missed:c?.missed??[]});
  // Validate actual SQL after all writes while a failure can still roll back the whole freeze.
  return readWarlordsRoster(repo,zone,anchor,start);
 });
}
