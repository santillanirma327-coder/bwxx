/** Real local standings and immutable end-of-season legends. No simulated players or current-roster history. */
import {isDeepStrictEqual} from 'node:util';
import type {World} from '../world.ts';import type {GameContext} from '../types.ts';
import {Player} from '../player.ts';import type {TitleSave} from '../modules/title.ts';
import {duanState,type DuanSave,type DuanSnapshot} from './duanState.ts';
import {duanWindow} from './duanRules.ts';import {duanJournal,duanProfiles} from './duanHistory.ts';
import type {DuanBattle} from './duanState.ts';
import {duanRecordHash} from './duanMatches.ts';import {syncTitleAttributes} from './titleAttributeSync.ts';
export interface DuanRankEntry {rid:number;zone_id:number;name:string;lev:number;level:number;point:number;fc:number;looks:{key:number;val:number;str:string}[];rank:number;at:number}
export interface DuanLegend {season:number;cutoff:number;areaId:1;entries:DuanRankEntry[];awards:{rid:number;id:number;expire:number}[]}
interface Legends {version:1;zone:number;anchor:number;boards:DuanLegend[]}
interface Source {player:Player;ctx:GameContext;state:DuanSave}
const honors=[3000103,3000210,3000210,3000409,3000409,3000409],seconds=1814399;
const fail=():never=>{throw Error('段位赛排行或赛末称号来源异常，请保留原档修复');};
const key=(world:World)=>`duan:legends:${world.deps.config.zoneId}`;
const paidPrefix=(world:World)=>`duan:legend-paid:${world.deps.config.zoneId}:`;
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown,min=0,max=0xffffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const compare=(a:DuanRankEntry,b:DuanRankEntry)=>b.level-a.level||b.point-a.point||a.at-b.at||a.rid-b.rid;
function readAll(world:World):Legends {
 const repo=world.deps.repo,raw=repo.getGlobal(key(world)),paid=repo.db.all<{k:string;v:string}>('SELECT k,v FROM global_kv WHERE k LIKE ?',paidPrefix(world)+'%');
 if(raw===undefined){if(paid.length)fail();return{version:1,zone:world.deps.config.zoneId,anchor:world.deps.config.openTime,boards:[]};}
 let value:Legends;try{value=JSON.parse(raw);}catch{fail();}
 if(!object(value)||value.version!==1||value.zone!==world.deps.config.zoneId||value.anchor!==world.deps.config.openTime||!Array.isArray(value.boards)||paid.length!==value.boards.length)fail();
 const ids=new Set<number>();
 for(const board of value.boards){
  if(!object(board)||!integer(board.season,1,65535)||ids.has(board.season)||!integer(board.cutoff,1)||board.areaId!==1||!Array.isArray(board.entries)||!board.entries.length||board.entries.length>6||!Array.isArray(board.awards)||board.awards.length!==board.entries.length)fail();ids.add(board.season);
  const window=duanWindow(value.anchor,board.cutoff-1);if(window.id!==board.season||window.end!==board.cutoff)fail();
  const rids=new Set<number>();for(const [index,e]of board.entries.entries()){
   if(!object(e)||!integer(e.rid,1,Number.MAX_SAFE_INTEGER)||rids.has(e.rid)||e.zone_id!==value.zone||typeof e.name!=='string'||!integer(e.lev,0,32767)||!integer(e.level,1,22)||!integer(e.point,0,32767)||!integer(e.fc)||!integer(e.at,window.start,window.end-1)||e.rank!==index+1||!Array.isArray(e.looks)||e.looks.some(l=>!object(l)||!integer(l.key,0,0x7fffffff)||!integer(l.val,0,0x7fffffff)||typeof l.str!=='string'))fail();rids.add(e.rid);
   const award=board.awards[index];if(!object(award)||award.rid!==e.rid||award.id!==honors[index]||award.expire!==board.cutoff+seconds||!integer(award.expire))fail();
   if(index&&compare(board.entries[index-1],e)>0)fail();
  }
  if(paid.find(p=>p.k===paidPrefix(world)+board.season)?.v!==duanRecordHash(board))fail();
 }
 return structuredClone(value);
}
function sources(world:World):Source[] {
 const {repo,config}=world.deps;
 return repo.db.all<{rid:number}>("SELECT m.rid FROM role_module m JOIN role r ON r.rid=m.rid WHERE m.module='kfLol' AND r.zone_id=? ORDER BY m.rid",config.zoneId).map(({rid})=>{
  const row=repo.getRole(rid);if(!row)fail();const online=world.getOnline?.(rid),player=online?.player&&!online.isClosed?online.player:world.createPlayer?.(row)??new Player(repo,row,()=>world.now());
  const ctx={world,session:online?.player===player?online:{player,world},cmd:14301,data:{sys_type:1},reply(){}} as GameContext;
  return{player,ctx,state:duanState(ctx)};
 });
}
function entries(sources:Source[],season:number):DuanRankEntry[] {
 const result:DuanRankEntry[]=[];
 for(const source of sources){
  const period=[source.state,...source.state.archive].find(s=>s.season.id===season);if(!period)continue;
  const {battles,all}=duanJournal(source.ctx,period);const b=battles.at(-1);if(!b)continue;
  const profile=duanProfiles(all.get(b.nonce)![0],b)[0],fc=(profile.teamFcs as number[]|undefined)?.reduce((sum,n)=>sum+n,0)??profile.fc;
  if(!integer(fc)||!integer(profile.lev,0,32767))fail();
  result.push({rid:source.player.rid,zone_id:source.player.row.zone_id,name:profile.name,lev:profile.lev,level:period.progress.level,point:period.progress.point,fc,looks:profile.looks,rank:0,at:b.time});
 }
 return result.sort(compare).map((e,index)=>({...e,rank:index+1}));
}
/** Qualification requires an actual committed challenge. Ties use last result time, then rid (local policy). */
export function duanStandings(world:World):DuanRankEntry[] {const season=duanWindow(world.deps.config.openTime,world.now()).id;return entries(sources(world),season);}
export function duanPanelRank(world:World,rid:number):number {try{const rank=duanStandings(world).find(e=>e.rid===rid)?.rank??0;return rank<=255?rank:0;}catch(error){world.log.error(`段位名次暂不可用，保留实战与其他面板通知: ${String(error)}`);return 0;}}
/** 2019-12-12 announcement: same-region top200. The latest3 per participant is a bounded local display policy. */
export function duanMasterMatches(world:World):{id:number;owner:number;battle:DuanBattle;records:Record<string,any>[];ranks:Map<number,number>}[]{
 const all=sources(world),season=duanWindow(world.deps.config.openTime,world.now()).id,ranked=entries(all,season),ranks=new Map(ranked.map(e=>[e.rid,e.rank]));
 return ranked.slice(0,200).flatMap(e=>{const source=all.find(s=>s.player.rid===e.rid)!,period=[source.state,...source.state.archive].find(s=>s.season.id===season)!;const {battles,all:records}=duanJournal(source.ctx,period);return battles.slice(-3).map(battle=>({id:battle.recordIds[0],owner:e.rid,battle,records:records.get(battle.nonce)!,ranks}));}).sort((a,b)=>b.battle.time-a.battle.time||b.id-a.id);
}
/** An already displayed older link remains valid while its owner is within the same-season top200. */
export function duanPublicMatch(world:World,id:number,encounter=false){
 const all=sources(world),season=duanWindow(world.deps.config.openTime,world.now()).id,qualified=new Set(entries(all,season).slice(0,200).map(e=>e.rid));
 for(const source of all){if(!qualified.has(source.player.rid))continue;const period=[source.state,...source.state.archive].find(s=>s.season.id===season);if(!period)continue;const battle=period.battles?.find(b=>encounter?b.recordIds.includes(id):b.recordIds[0]===id);if(!battle)continue;const {all:records}=duanJournal(source.ctx,period);return{battle,records:records.get(battle.nonce)!,owner:source.player.rid};}
 throw Error('大师录像不存在或当前未公开');
}
/** Published top200 references remain hash-checked and read-only; arbitrary foreign ranked IDs remain private. */
export function duanMasterRecord(ctx:GameContext,id:number):Record<string,unknown> {
 const match=duanPublicMatch(ctx.world,id,true);
 const record=match.records[match.battle.recordIds.indexOf(id)];return{...record,type:101,record_type:0,is_skip:0};
}
export function readDuanLegend(world:World,season:number):DuanLegend|undefined {return readAll(world).boards.find(b=>b.season===season);}
function titleSource(p:Player):TitleSave {
 const validate=(v:unknown)=>{if(v===undefined)return;if(!object(v)||v.owned!==undefined&&!object(v.owned))fail();for(const [id,rec]of Object.entries(v.owned??{})){if(!/^[1-9]\d*$/.test(id)||!object(rec)||!integer(rec.expire)||typeof rec.permanent!=='boolean')fail();}};
 const durable=p.repo.loadModule(p.rid,'title',undefined);if(durable===undefined&&p.repo.listModules(p.rid).includes('title'))fail();validate(durable);
 const pending=p.read<TitleSave>('title');validate(pending);p.assertModuleSource('title');const next=structuredClone(pending??{owned:{}});next.owned??={};return next;
}
/** Every winner's title and both durable legend/payment journals share one transaction. */
export function settleDuanLegends(world:World):number {
 const old=readAll(world),all=sources(world),now=world.now(),periods=new Map<number,DuanSnapshot>();
 for(const source of all)for(const period of [...source.state.archive,source.state])if(period.season.end<=now&&!old.boards.some(b=>b.season===period.season.id))periods.set(period.season.id,period);
 if(!periods.size)return 0;
 const boards:DuanLegend[]=[];const plans=new Map<number,{player:Player;modules:{title:TitleSave}}>();
 for(const [season,period]of [...periods].sort((a,b)=>a[0]-b[0])){
  if(all.some(s=>s.state.season.id===season&&s.state.match&&s.state.match.prepared.records[0].start_time<period.season.end))throw Error('请先结算赛末待结算比赛');
  const ranked=entries(all,season).slice(0,6);if(!ranked.length)continue;
  for(const id of new Set(honors)){const row=world.deps.data.record<{id:number;time:number}>('designation_data','1',id);if(!row||row.id!==id||row.time!==seconds)fail();}
  const board:DuanLegend={season,cutoff:period.season.end,areaId:1,entries:ranked,awards:ranked.map((e,i)=>({rid:e.rid,id:honors[i],expire:period.season.end+seconds}))};
  for(const award of board.awards){if(!integer(award.expire))fail();if(award.expire<=now)continue;const p=all.find(s=>s.player.rid===award.rid)!.player;let plan=plans.get(p.rid);if(!plan){plan={player:p,modules:{title:titleSource(p)}};plans.set(p.rid,plan);}const owned=plan.modules.title.owned,previous=owned[String(award.id)];owned[String(award.id)]={expire:Math.max(previous?.expire??0,award.expire),permanent:previous?.permanent??false};}
  boards.push(board);
 }
 if(!boards.length)return 0;
 Player.commitModuleBatch(world.deps.repo,[...plans.values()],()=>{
  if(!isDeepStrictEqual(readAll(world),old))fail();
  const fresh=sources(world);for(const board of boards)if(!isDeepStrictEqual(entries(fresh,board.season).slice(0,6),board.entries))fail();
  world.deps.repo.setGlobal(key(world),JSON.stringify({...old,boards:[...old.boards,...boards]}));
  for(const board of boards)world.deps.repo.setGlobal(paidPrefix(world)+board.season,duanRecordHash(board));
  readAll(world);
 });
 for(const plan of plans.values()){const session=world.getOnline?.(plan.player.rid);if(session?.player===plan.player&&!session.isClosed)try{syncTitleAttributes(session,{force:true});}catch(error){world.log.error(`段位赛称号已保存，通知待重试: ${String(error)}`);}}
 return boards.length;
}
export function duanLegendQuery(ctx:GameContext,detail:boolean){
 const season=ctx.data.season_id,current=duanWindow(ctx.world.deps.config.openTime,ctx.world.now()).id;
 if(!integer(season,1,current)||detail&&ctx.data.area_id!==1)fail();const board=readDuanLegend(ctx.world,season);
 return detail?{season_id:season,area_id:1,rank_list:board?.entries.map(e=>({zone_id:e.zone_id,role_id:e.rid,name:e.name,lev:e.lev,level:e.level,fc:e.fc,looks:e.looks}))??[]}:{season_id:season,max_area_id:board?1:0};
}
