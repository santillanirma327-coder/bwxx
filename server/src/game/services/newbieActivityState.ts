/** Owned receipts and actual successful login dates. Queries never create durable defaults. */
import {isDeepStrictEqual} from 'node:util';
import type {Repo} from '../../db/repo.ts';
import type {Player} from '../player.ts';
import type {GameContext} from '../types.ts';
import {introDay,introEnd,introInt as int,introObject as object} from './newbieActivityRules.ts';
export interface IntroSave {
  version:1;owner:number;zone:number;created:number;end:number;observed:number;
  tasks:Record<string,{progress:number;claimed:boolean}>;logins:number[];extra:boolean;
}
const ids=[101,102,103],limits=[75,2,1],observations=new WeakMap<Player,number>();
const fail=():never=>{throw Error('新人活动存档来源异常，请保留原档修复');};
export function assertIntroSave(raw:unknown,previous?:unknown):void{
  if(raw!==undefined){
    if(!object(raw)||raw.version!==1||!int(raw.owner,1,Number.MAX_SAFE_INTEGER)||!int(raw.zone,1,0xffffffff)||
      !int(raw.created)||raw.end!==introEnd(raw.created)||!int(raw.observed,raw.created,Number.MAX_SAFE_INTEGER)||
      !object(raw.tasks)||Object.keys(raw.tasks).length!==3||typeof raw.extra!=='boolean'||!Array.isArray(raw.logins))fail();
    for(const [i,id] of ids.entries()){
      const task=raw.tasks[id];if(!object(task)||!int(task.progress,0,limits[i])||typeof task.claimed!=='boolean'||task.claimed&&task.progress!==limits[i])fail();
    }
    if(raw.logins.length>4||raw.logins.some((d:number,i:number)=>!int(d,introDay(raw.created),introDay(Math.min(raw.observed,raw.end-1)))||i>0&&d<=raw.logins[i-1]))fail();
    if(raw.tasks[102].progress!==Math.min(2,raw.logins.length)||raw.extra&&ids.some(id=>!raw.tasks[id].claimed))fail();
  }
  if(previous===undefined)return;
  assertIntroSave(previous);
  if(!object(raw)||!object(previous))fail();
  for(const key of ['version','owner','zone','created','end'])if(raw[key]!==previous[key])fail();
  if(raw.observed<previous.observed||previous.extra&&!raw.extra||previous.logins.some((d:number)=>!raw.logins.includes(d)))fail();
  for(const id of ids)if(raw.tasks[id].progress<previous.tasks[id].progress||previous.tasks[id].claimed&&!raw.tasks[id].claimed)fail();
}
export function installIntroValidator(repo:Repo):void{repo.setModuleValidator('newbieActivity',assertIntroSave);}
/** Runs before session takeover; an absent state does not reject unrelated historical virtual clocks. */
export function assertIntroSource(player:Player,repo:Repo):IntroSave|undefined{
  installIntroValidator(repo);
  const durable=repo.loadModule<IntroSave>(player.rid,'newbieActivity',undefined as any);
  if(durable===undefined&&repo.listModules(player.rid).includes('newbieActivity'))fail();
  assertIntroSave(durable);
  const pending=player.read<IntroSave>('newbieActivity');assertIntroSave(pending,durable);player.assertModuleSource('newbieActivity');
  const row=repo.getRole(player.rid);
  if(!row||row.zone_id!==player.row.zone_id||row.created_at!==player.row.created_at||!int(row.created_at))fail();
  for(const s of [durable,pending])if(s&&(s.owner!==player.rid||s.zone!==row.zone_id||s.created!==row.created_at))fail();
  return pending;
}
export function introState(ctx:GameContext):IntroSave{
  const p=ctx.session.player!,pending=assertIntroSource(p,ctx.world.deps.repo),now=ctx.world.now(),created=p.row.created_at;
  if(!int(now,created,Number.MAX_SAFE_INTEGER))fail();
  const save:IntroSave=pending?structuredClone(pending):{version:1,owner:p.rid,zone:p.row.zone_id,created,end:introEnd(created),observed:now,
    tasks:{101:{progress:0,claimed:false},102:{progress:0,claimed:false},103:{progress:0,claimed:false}},logins:[],extra:false};
  save.observed=Math.max(now,save.observed,observations.get(p)??0);observations.set(p,save.observed);assertIntroSave(save,pending);return save;
}
export const introActive=(save:IntroSave)=>save.observed<save.end;
export const introFinished=(save:IntroSave)=>Object.values(save.tasks).filter(t=>t.claimed).length;
export function introChanged(player:Player,save:IntroSave):boolean{return !isDeepStrictEqual(player.read('newbieActivity'),save);}
