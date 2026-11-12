/** Read-only kind3 adaptation of actual sealed local tournament journals. No gallery publication/default is forged. */
import type {GameContext} from '../types.ts';import {warlordsPublishedFromJournal,warlordsJournal,type WarlordsJournal} from './warlordsHistory.ts';import {warlordsRosterStarts} from './warlordsRoster.ts';
import {VideoGalleryError} from './videoGalleryRules.ts';import {videoFighter,checkVideoFighter,videoHash,type VideoPublication,type VideoProfile} from './videoGalleryRecords.ts';
const fail=():never=>{throw new VideoGalleryError('逐鹿录像权威来源异常');};
function local(ctx:GameContext):void {if(ctx.session.player?.row.zone_id!==ctx.world.deps.config.zoneId)fail();}
/** Request-local only. Callers discard this object at the end of one synchronous projection; no world/Player cache exists. */
export class WarlordsVideoRead {
 private ctx:GameContext;private journals=new Map<number,WarlordsJournal|undefined>();
 constructor(ctx:GameContext){this.ctx=ctx;}
 private journal(start:number):WarlordsJournal|undefined {
  if(!Number.isSafeInteger(start)||start<0)fail();if(!this.journals.has(start)){const j=warlordsJournal(this.ctx.world,start);if(this.journals.size>=4){const first=this.journals.keys().next().value;if(first!==undefined)this.journals.delete(first);}this.journals.set(start,j);}return this.journals.get(start);
 }
 record(id:number):{record:Record<string,any>;journal:WarlordsJournal}{
  const ctx=this.ctx;local(ctx);const row=ctx.world.deps.repo.getBattleRecord(ctx.session.player!.row.zone_id,id) as Record<string,any>|undefined,j=this.journal(row?.warlords?.spec?.start);if(!j)fail();return{record:warlordsPublishedFromJournal(ctx.world,j,id),journal:j};
 }
 candidates(personal:boolean):number[]{
  const ctx=this.ctx,p=ctx.session.player!,world=ctx.world,periods=warlordsRosterStarts(world.deps.repo,p.row.zone_id,world.deps.config.openTime).reverse(),ids:number[]=[];if(!periods.length)return[];local(ctx);
  for(const start of periods){const j=this.journal(start);if(!j)continue;const matches=[...j.event.history.flatMap(r=>r.matches),...(j.event.phase?.matches??[])];for(const m of matches)if(!personal||m.left===p.rid||m.right===p.rid)ids.push(...m.games.map(g=>g.recordId));if(ids.length>=200)break;}
  return ids.sort((a,b)=>b-a).slice(0,200);
 }
}
export function warlordsVideoRecord(ctx:GameContext,id:number,read=new WarlordsVideoRead(ctx)):{publication:VideoPublication;record:Record<string,any>} {
 local(ctx);const {record,journal}=read.record(id),fighters=record.role_list.map((role:Record<string,any>,i:number)=>{
  const e=journal.roster.entrants.find(e=>e.row.rid===Number(role.id)),brief=record.warlords.profiles[i];if(!e||brief.role_id!==e.row.rid||brief.name!==role.name)fail();
  // No tournament placement existed at battle start; do not backfill its eventual rank or confuse arena seed with tournament rank.
  const profile:VideoProfile={lev:brief.lev,fc:brief.fc,rank:0,dan:0,artifacts:e.artifacts.map(a=>({base_id:a.base_id,lev:a.lev,star:a.star,pos:a.id,change_status:a.change_lev}))},fighter=videoFighter(role,profile);checkVideoFighter(fighter,i+1,role);return fighter;
 });
 return{publication:{version:1,zone:journal.event.zone,owner:Number(record.role_list[0].id),id,at:record.start_time,kind:3,hash:videoHash(record),fighters,combatType:record.warlords.spec.stage},record};
}
export function warlordsVideoCandidates(ctx:GameContext,personal:boolean,read=new WarlordsVideoRead(ctx)):number[]{return read.candidates(personal);}
