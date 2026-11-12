/** Read-only adaptation of the existing sealed ranked journal; no gallery index or live acknowledgement is created. */
import {Player} from '../player.ts';
import type {GameContext} from '../types.ts';
import {duanState} from './duanState.ts';
import {duanJournal,duanProfiles} from './duanHistory.ts';
import {duanMasterMatches,duanPublicMatch} from './duanRanking.ts';
import {duanRecordHash} from './duanMatches.ts';
import {VideoGalleryError} from './videoGalleryRules.ts';
import type {VideoPublication,VideoProfile} from './videoGalleryRecords.ts';
import {videoFighter,checkVideoFighter} from './videoGalleryRecords.ts';

export class VideoLegacyProjectionMissing extends VideoGalleryError {}
const fail=():never=>{throw new VideoGalleryError('段位录像权威来源异常');};
/** Internal source validation also supports old likes after an owner loses public qualification. */
export function rankedVideoRecord(ctx:GameContext,id:number):{publication:VideoPublication;record:Record<string,any>} {
  const p=ctx.session.player!,repo=p.repo,zone=p.row.zone_id,ref=repo.db.get<{rid:number}>('SELECT rid FROM battle_record WHERE zone_id=? AND id=?',zone,id);
  if(!ref)fail();const row=repo.getRole(ref.rid);if(!row||row.zone_id!==zone||!repo.listModules(ref.rid).includes('kfLol'))fail();
  const online=ctx.world.getOnline?.(ref.rid),owner=ref.rid===p.rid?p:online?.player&&!online.isClosed?online.player:new Player(repo,row,()=>ctx.world.now());
  const own={...ctx,session:{world:ctx.world,player:owner} as GameContext['session'],data:{sys_type:1}},state=duanState(own),period=[state,...state.archive].find(s=>s.battles?.some(b=>b.recordIds.includes(id)));
  if(!period)fail();const {battles,all}=duanJournal(own,period),battle=battles.find(b=>b.recordIds.includes(id));if(!battle)fail();
  const record=all.get(battle.nonce)![battle.recordIds.indexOf(id)],profiles=duanProfiles(record,battle);
  // Old WIP has no defender tier/role-level evidence. Do not invent data that native getDanInfo dereferences.
  if(!record.duanProfiles)throw new VideoLegacyProjectionMissing('旧段位录像缺少原生展示快照，请从原战绩回放');
  const fighters=record.role_list.map((role:Record<string,any>,i:number)=>{
    const brief=profiles[i];if(!brief||brief.role_id!==Number(role.id)||brief.name!==role.name||brief.zone_id!==zone||!Number.isInteger(brief.level)||brief.level<1||brief.level>22)fail();
    const profile:VideoProfile={lev:brief.lev,fc:brief.fc,rank:0,dan:brief.level,
      artifacts:role.ga_list.map((g:Record<string,any>)=>({base_id:g.base_id,lev:0,star:0,pos:g.id,change_status:g.change_lev}))};
    const result=videoFighter(role,profile);checkVideoFighter(result,i+1,role,true);return result;
  });
  return{publication:{version:1,zone,owner:ref.rid,id,at:battle.time,kind:6,hash:duanRecordHash(record),fighters,combatType:battle.kind},record};
}
/** Existing same-season top200 rule; gallery never turns an arbitrary foreign ranked ID public. */
export function rankedVideoVisible(ctx:GameContext,publication:VideoPublication):boolean {
  if(publication.owner===ctx.session.player!.rid)return true;
  try{return duanPublicMatch(ctx.world,publication.id,true).owner===publication.owner;}catch{return false;}
}
export function rankedVideoCandidates(ctx:GameContext,personal:boolean):number[] {
  const p=ctx.session.player!,repo=p.repo;
  if(personal){
    if(!repo.listModules(p.rid).includes('kfLol'))return[];
    const s=duanState({...ctx,data:{sys_type:1}});return[s,...s.archive].flatMap(period=>{
      const {battles}=duanJournal(ctx,period);return battles.flatMap(b=>b.recordIds);
    }).sort((a,b)=>b-a).slice(0,200);
  }
  // No ranked participants means no source and no dependency on a missing test-only season anchor.
  if(!repo.db.get('SELECT r.rid FROM role_module m JOIN role r ON r.rid=m.rid WHERE m.module=? AND r.zone_id=? LIMIT 1','kfLol',p.row.zone_id))return[];
  return duanMasterMatches(ctx.world).flatMap(m=>m.battle.recordIds).slice(0,200);
}
