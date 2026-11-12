/** A gallery publication is linked in the actual combat's transaction, never by a list query. */
import {createHash} from 'node:crypto';
import type {Repo} from '../../db/repo.ts';
import type {GameContext} from '../types.ts';
import type {Player} from '../player.ts';
import {previewPlayer} from './previewPlayer.ts';
import {computeFightCapacity} from '../modules/role.ts';
import {equippedArtifactsOf} from './artifactState.ts';
import {VideoGalleryError,videoCalendar,videoRecordId,type VideoFilter} from './videoGalleryRules.ts';
import {rankedVideoRecord,rankedVideoVisible,rankedVideoCandidates} from './videoGalleryRanked.ts';
import {warlordsVideoRecord,warlordsVideoCandidates,type WarlordsVideoRead} from './videoGalleryWarlords.ts';
import {hasWarlordsRecordReference} from './warlordsEvent.ts';

type Row=Record<string,any>;
export interface VideoProfile {lev:number;fc:number;rank:number;dan:number;artifacts:Row[]}
export interface VideoPublication {version:1;zone:number;owner:number;id:number;at:number;kind:2|3|4|6;hash:string;fighters:Row[];combatType?:number}
export const videoPublicationPrefix=(zone:number)=>`video:record:${zone}:`;
const sealKey=(zone:number,id:number)=>`video:record-seal:${zone}:${id}`;
export const videoHash=(record:unknown)=>createHash('sha256').update(JSON.stringify(record,(_k,v)=>typeof v==='bigint'?v.toString():v)).digest('hex');
const object=(v:unknown):v is Row=>!!v&&typeof v==='object'&&!Array.isArray(v);
const integer=(v:unknown,min=0,max=0x7fffffff):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const fail=():never=>{throw new VideoGalleryError('录像来源异常，请保留原始战报');};

/** Preview isolation keeps combat indexing from initializing unrelated live Player modules. */
export function videoProfile(ctx:GameContext,p:Player,rank=0):VideoProfile {
  const view=previewPlayer(p);
  return{lev:p.lev,fc:computeFightCapacity(view,ctx.world.deps.data),rank,dan:0,
    artifacts:equippedArtifactsOf(ctx.world.deps.data,view).map(a=>({base_id:a.base_id,lev:a.lev,star:a.star,pos:a.id,change_status:a.change_lev}))};
}

export function videoFighter(role:Row,profile:VideoProfile):Row {
  if(!object(role)||!Array.isArray(role.hero_list))fail();
  return{zone_id_1:role.zone_id,role_id_1:Number(role.id),name_1:role.name,lev_1:profile.lev,dan:profile.dan,fc_1:profile.fc,
    group_1:role.group,rank_1:profile.rank,
    hero_list_1:role.hero_list.map((h:Row)=>({pos:h.pos,base_id:h.base_id,skin_id:h.skin_id,lev:h.lev,star:h.star,wake_lev:h.wake_lev,dragon_vein_status:h.dragon_vein_status})),
    ga_list_1:structuredClone(profile.artifacts)};
}
export function checkVideoFighter(f:unknown,group:number,recordRole:Row,unknownArtifactLevel=false):void {
  if(!object(f)||!object(recordRole)||f.group_1!==group||f.zone_id_1!==recordRole.zone_id||f.role_id_1!==Number(recordRole.id)||f.name_1!==recordRole.name||
    typeof f.name_1!=='string'||Buffer.byteLength(f.name_1)>65535||!integer(f.zone_id_1)||!integer(f.role_id_1,0,Number.MAX_SAFE_INTEGER)||
    !integer(f.lev_1,0,32767)||!integer(f.dan,0,32767)||!integer(f.fc_1,0,0xffffffff)||!integer(f.rank_1,0,65535)||
    !Array.isArray(f.hero_list_1)||!f.hero_list_1.length||f.hero_list_1.length>6||!Array.isArray(f.ga_list_1)||f.ga_list_1.length>6||
    !Array.isArray(recordRole.hero_list)||f.hero_list_1.length!==recordRole.hero_list.length)fail();
  const positions=new Set<number>();
  for(const [i,h]of f.hero_list_1.entries()){
    if(!object(h)||!integer(h.pos,1,6)||positions.has(h.pos)||!integer(h.base_id,1)||!integer(h.skin_id,0,255)||!integer(h.lev,1,32767)||
      !integer(h.star,0,255)||!integer(h.wake_lev,0,255)||!integer(h.dragon_vein_status,0,255))fail();positions.add(h.pos);
    for(const key of ['pos','base_id','skin_id','lev','star','wake_lev','dragon_vein_status'])if(h[key]!==recordRole.hero_list[i][key])fail();
  }
  const artifactPositions=new Set<number>();
  for(const a of f.ga_list_1){
    if(!object(a)||!integer(a.base_id,1)||!integer(a.lev,unknownArtifactLevel?0:1,32767)||!integer(a.star,0,127)||!integer(a.pos,1,6)||artifactPositions.has(a.pos)||!integer(a.change_status,0,1))fail();artifactPositions.add(a.pos);
  }
  const ids=(recordRole.ga_list??[]).map((a:Row)=>a.base_id).sort((a:number,b:number)=>a-b);
  if(JSON.stringify(ids)!==JSON.stringify(f.ga_list_1.map((a:Row)=>a.base_id).sort((a:number,b:number)=>a-b)))fail();
}
export function validateVideoPublication(repo:Repo,zone:number,id:number,value:unknown):{publication:VideoPublication;record:Row} {
  if(!object(value)||value.version!==1||value.zone!==zone||value.id!==id||!integer(value.owner,1,Number.MAX_SAFE_INTEGER)||!integer(value.at)||
    ![2,4].includes(value.kind)||typeof value.hash!=='string'||!/^[a-f0-9]{64}$/.test(value.hash)||!Array.isArray(value.fighters)||value.fighters.length!==2)fail();
  const row=repo.db.get<{rid:number}>('SELECT rid FROM battle_record WHERE zone_id=? AND id=?',zone,id),record=repo.getBattleRecord(zone,id) as Row|undefined;
  if(!row||row.rid!==value.owner||!record||videoHash(record)!==value.hash||record.type!==(value.kind===4?2:7)||
    !Array.isArray(record.role_list)||record.role_list.length!==2||Number(record.role_list[0].id)!==value.owner||
    !integer(record.round,1,32767)||!integer(record.max_round,record.round,32767)||![0,1].includes(record.result)||!Array.isArray(record.round_list)||!record.round_list.length)fail();
  value.fighters.forEach((f:unknown,i:number)=>checkVideoFighter(f,i+1,record.role_list[i]));
  if(value.fighters.some((f:Row)=>f.zone_id_1!==zone))fail();
  return{publication:structuredClone(value) as VideoPublication,record};
}
/** Call only inside saveBattleRecord's link / the owning settlement transaction. */
export function publishVideoRecord(ctx:GameContext,id:number,record:Row,kind:2|4,profiles:[VideoProfile,VideoProfile]):void {
  const p=ctx.session.player!,key=videoPublicationPrefix(p.row.zone_id)+videoRecordId(id);
  if(p.repo.getGlobal(key)!==undefined||p.repo.getGlobal(sealKey(p.row.zone_id,id))!==undefined)fail();videoCalendar(ctx.world.now());
  const publication:VideoPublication={version:1,zone:p.row.zone_id,owner:p.rid,id,at:ctx.world.now(),kind,hash:videoHash(record),fighters:record.role_list.map((r:Row,i:number)=>videoFighter(r,profiles[i]))};
  validateVideoPublication(p.repo,p.row.zone_id,id,publication);p.repo.setGlobal(key,JSON.stringify(publication));p.repo.setGlobal(sealKey(p.row.zone_id,id),videoHash(publication));
}
export function videoRecord(ctx:GameContext,id:number,read?:WarlordsVideoRead) {
  if(hasWarlordsRecordReference(ctx.world,id))return warlordsVideoRecord(ctx,id,read);
  const p=ctx.session.player!,raw=p.repo.getGlobal(videoPublicationPrefix(p.row.zone_id)+id);
  if(raw===undefined){
    const record=p.repo.getBattleRecord(p.row.zone_id,id);if(record?.type===18&&!record.mirror)return rankedVideoRecord(ctx,id);
    if(record&&(record.type===11||record.warlords))return warlordsVideoRecord(ctx,id,read);
    throw new VideoGalleryError('录像不存在或未公开');
  }
  let value:unknown;try{value=JSON.parse(raw);}catch{fail();}
  if(p.repo.getGlobal(sealKey(p.row.zone_id,id))!==videoHash(value))fail();
  return validateVideoPublication(p.repo,p.row.zone_id,id,value);
}
export function videoVisible(ctx:GameContext,pub:VideoPublication):boolean {return pub.kind!==6||rankedVideoVisible(ctx,pub);}
/** New actual duels/arena battles are public within their zone. Legacy unindexed battles stay private. */
export function videoMatchesFilter(ctx:GameContext,filter:VideoFilter,pub:VideoPublication,stored:readonly number[]):boolean {
  const p=ctx.session.player!,c=filter.condition,now=ctx.world.now();
  if(pub.at>now)return false;
  if(filter.kind===7)return pub.fighters.some(f=>f.role_id_1===p.rid);
  if(filter.kind===8)return stored.includes(pub.id);
  if(filter.kind===1){const w=videoCalendar(now);return pub.at>=w.weekStart&&pub.at<w.nextWeek;}
  if(filter.kind!==pub.kind)return false;
  if(c.type==='all')return true;
  if(c.type==='level')return pub.fighters.some(f=>f.lev_1>=c.min&&f.lev_1<=c.max);
  if(c.type==='rank')return pub.fighters.some(f=>f.rank_1>=c.min&&f.rank_1<=c.max);
  if(c.type==='stage')return pub.kind===3&&pub.combatType===c.stage;
  return false;
}
export function videoCandidates(ctx:GameContext,kind:number,read?:WarlordsVideoRead):number[] {
  const p=ctx.session.player!,personal=kind===7;
  if(kind===3)return warlordsVideoCandidates(ctx,false,read);
  if(kind===5)return[];
  if(kind===6)return rankedVideoCandidates(ctx,false);
  const normal=p.repo.db.all<{id:number}>('SELECT b.id FROM battle_record b JOIN global_kv k ON k.k=? || b.id WHERE b.zone_id=?'+
    (kind===2||kind===4?' AND json_extract(k.v,\'$.kind\')=?':'')+
    (personal?' AND (b.rid=? OR CAST(json_extract(b.data,\'$.role_list[1].id\') AS INTEGER)=?)':'')+' ORDER BY b.id DESC LIMIT 200',
    videoPublicationPrefix(p.row.zone_id),p.row.zone_id,...(kind===2||kind===4?[kind]:[]),...(personal?[p.rid,p.rid]:[])).map(r=>r.id);
  if(kind===2||kind===4)return normal;
  return [...new Set([...normal,...rankedVideoCandidates(ctx,personal),...warlordsVideoCandidates(ctx,personal,read)])].sort((a,b)=>b-a).slice(0,200);
}
