/** Owned local tournament preferences. Query projection never installs defaults or rewrites legacy evidence. */
import {isDeepStrictEqual} from 'node:util';
import type {Repo} from '../../db/repo.ts';import type {GameContext} from '../types.ts';import type {Player} from '../player.ts';
import {WarlordsRulesError} from './warlordsRules.ts';
type Row=Record<string,any>;
export interface WarlordsSave {version:1;owner:number;zone:number;observed:number;positions:Record<string,number>;worship?:{day:number;positions:number[]};legacy?:unknown;metadata?:unknown}
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=():never=>{throw new WarlordsRulesError('逐鹿个人存档来源异常，请保留原档修复');};
export function assertWarlordsPositions(raw:unknown):asserts raw is Record<string,number>{
  if(!object(raw)||Object.keys(raw).length>6)fail();const ids=new Set<number>();
  for(const [pos,id]of Object.entries(raw)){if(!/^[1-6]$/.test(pos)||!integer(id,1)||ids.has(id))fail();ids.add(id);}
}
function legacy(raw:Row):void {
  if(raw.version!==undefined)fail();assertWarlordsPositions(raw.emb);
  for(const field of ['join','joinCount','win','worshiped'])if(raw[field]!==undefined&&!integer(raw[field]))fail();
  if(raw.guess!==undefined&&(!Array.isArray(raw.guess)||raw.guess.some((v:unknown)=>!object(v))))fail();
  if(raw.worshipDay!==undefined&&(typeof raw.worshipDay!=='string'||raw.worshipDay!==''&&!/^\d{4}-\d{2}-\d{2}$/.test(raw.worshipDay)))fail();
  if(raw.worshipPos!==undefined&&(!Array.isArray(raw.worshipPos)||new Set(raw.worshipPos).size!==raw.worshipPos.length||raw.worshipPos.some((v:unknown)=>!integer(v,1,128))))fail();
}
export function assertWarlordsSave(raw:unknown,previous?:unknown):void {
  if(raw!==undefined){
    if(!object(raw))fail();
    if(raw.version===undefined)legacy(raw);
    else {
      if(raw.version!==1||!integer(raw.owner,1,Number.MAX_SAFE_INTEGER)||!integer(raw.zone,1)||!integer(raw.observed))fail();assertWarlordsPositions(raw.positions);
      if(raw.worship!==undefined){const q=raw.worship;if(!object(q)||!integer(q.day,0,Math.floor((raw.observed+28800)/86400))||!Array.isArray(q.positions)||q.positions.length>4||new Set(q.positions).size!==q.positions.length||q.positions.some((n:unknown)=>!integer(n,1,4)))fail();}
      if(raw.legacy!==undefined){if(!object(raw.legacy))fail();legacy(raw.legacy);}
    }
  }
  if(previous===undefined)return;assertWarlordsSave(previous);if(!object(raw)||!object(previous))fail();
  if(previous.version===1){
    if(raw.version!==1||raw.owner!==previous.owner||raw.zone!==previous.zone||raw.observed<previous.observed||!isDeepStrictEqual(raw.legacy,previous.legacy))fail();
    if(previous.worship&&(!raw.worship||raw.worship.day<previous.worship.day||raw.worship.day===previous.worship.day&&previous.worship.positions.some((n:number)=>!raw.worship.positions.includes(n))))fail();
  }else if(raw.version===1){if(!isDeepStrictEqual(raw.legacy,previous))fail();}
  else if(!isDeepStrictEqual(raw,previous))fail();
}
export function installWarlordsValidator(repo:Repo):void {repo.setModuleValidator('warlords',assertWarlordsSave);}
function bound(raw:unknown,p:Player):void {if(object(raw)&&(raw.owner!==undefined&&raw.owner!==p.rid||raw.zone!==undefined&&raw.zone!==p.row.zone_id))fail();}
export function assertWarlordsSource(p:Player):{durable:unknown;pending:unknown}{
  const repo=p.repo;installWarlordsValidator(repo);const durable=repo.loadModule(p.rid,'warlords',undefined);
  if(durable===undefined&&repo.listModules(p.rid).includes('warlords'))fail();assertWarlordsSave(durable);bound(durable,p);
  const pending=p.read('warlords');assertWarlordsSave(pending,durable);bound(pending,p);p.assertModuleSource('warlords');return{durable,pending};
}
/** Legacy guesses/join totals are retained as audit only; they do not become real tournament outcomes. */
export function warlordsPersonal(ctx:GameContext):WarlordsSave {
  const p=ctx.session.player!,{pending}=assertWarlordsSource(p),now=ctx.world.now();if(!integer(now))fail();
  if(pending===undefined)return{version:1,owner:p.rid,zone:p.row.zone_id,observed:now,positions:{}};
  const raw=pending as Row;if(raw.version===1)return structuredClone(raw) as WarlordsSave;
  return{version:1,owner:p.rid,zone:p.row.zone_id,observed:now,positions:structuredClone(raw.emb),legacy:structuredClone(raw),
    ...(Object.hasOwn(raw,'metadata')?{metadata:structuredClone(raw.metadata)}:{})};
}
