/** Type39 has six positions including one virtual source alias, never an inventory hero. */
import type {GameContext} from '../types.ts';
import {mirrorGate,mirrorSource,MIRROR_SLOT,type MirrorSave,type MirrorTeam,assertMirrorSave} from './duanMirrorState.ts';
import {assertHeroProgressState} from './heroProgressValidation.ts';
import {assertFormationProgressState} from './formationProgressValidation.ts';
import {previewPlayer} from './previewPlayer.ts';
import {getHeroes} from './heroState.ts';
import {currentHalo} from './heroState.ts';
import {heroLinkConflict} from './heroLinkState.ts';
import {projectHero} from './heroProjection.ts';
import {ourUnits} from './battleUnits.ts';
import {fightCapacity} from './fighting.ts';
import {isDeepStrictEqual} from 'node:util';
const fail=():never=>{throw Error('镜像布阵或武将归属异常');};
function reader(ctx:GameContext){const p=ctx.session.player!;assertHeroProgressState(p);assertFormationProgressState(p);return previewPlayer(p);}
export function mirrorTeam(ctx:GameContext):{save:MirrorSave;team:MirrorTeam;view:ReturnType<typeof reader>} {
 const event=mirrorGate(ctx),saved=mirrorSource(ctx),view=reader(ctx),roster=getHeroes(view).heroes;
 const save=structuredClone(saved??{version:1,events:{}}) as MirrorSave;
 let team=save.events[event.id];
 if(team&&(team.start!==event.start||team.end!==event.end||ctx.world.now()<team.observedAt))fail();
 team??={start:event.start,end:event.end,observedAt:ctx.world.now(),source:0};save.events[event.id]=team;
 if(team.source&&!roster.some(h=>h.id===team.source)){team.source=0;if(team.positions)for(const pos of Object.keys(team.positions))if(team.positions[pos]===MIRROR_SLOT)delete team.positions[pos];}
 const positions=team.positions??structuredClone(view.read<any>('formation')?.pos??{});
 // Ordinary removed heroes are also projected off the event team. Do not silently replace an empty saved team.
 team.positions=Object.fromEntries(Object.entries(positions).filter(([,id])=>id===MIRROR_SLOT?!!team.source:roster.some(h=>h.id===id)));
 check(ctx,team,view);return{save,team,view};
}
function check(ctx:GameContext,team:MirrorTeam,view:ReturnType<typeof reader>):void {
 const ids=Object.values(team.positions??{}),roster=getHeroes(view).heroes;
 if(ids.length>6||new Set(ids).size!==ids.length||Object.keys(team.positions??{}).some(pos=>!/^[1-6]$/.test(pos)))fail();
 const realIds=ids.map(id=>id===MIRROR_SLOT?team.source:id);
 for(const id of [...realIds,...(team.source?[team.source]:[])])if(!Number.isSafeInteger(id)||id<1||id>0x7fffffff||roster.filter(h=>h.id===id&&!!ctx.world.deps.data.record('hero_data','heroBase',h.base_id)).length!==1)fail();
 // Only the alias and its exact source may duplicate a base. Different real instances remain exclusive.
 const bases=new Set<number>();for(const id of ids.filter(id=>id!==MIRROR_SLOT)){const base=roster.find(h=>h.id===id)!.base_id;if(bases.has(base))fail();bases.add(base);}
 if(ids.includes(MIRROR_SLOT)&&ids.some(id=>id!==MIRROR_SLOT&&id!==team.source&&roster.find(h=>h.id===id)!.base_id===roster.find(h=>h.id===team.source)!.base_id))fail();
 if(heroLinkConflict(ctx.world.deps.data,view,realIds))throw Error('链接武将不能同时上阵');
}
function persist(ctx:GameContext,save:MirrorSave,team:MirrorTeam):void {
 team.observedAt=ctx.world.now();assertMirrorSave(save,mirrorSource(ctx));ctx.session.player!.set('kfLolMirror',save);
}
export function editMirrorSource(ctx:GameContext,cancel=false):void {
 if(ctx.data.id!==MIRROR_SLOT)fail();const {save,team,view}=mirrorTeam(ctx);
 const id=cancel?0:ctx.data.copy_id;if(typeof id!=='number'||!Number.isSafeInteger(id)||!cancel&&!getHeroes(view).heroes.some(h=>h.id===id))fail();
 team.source=id;if(!id)for(const pos of Object.keys(team.positions!))if(team.positions![pos]===MIRROR_SLOT)delete team.positions![pos];
 check(ctx,team,view);persist(ctx,save,team);
}
export function saveMirrorTeam(ctx:GameContext):void {
 if(ctx.data.type!==39||!Number.isInteger(ctx.data.sign)||Number(ctx.data.sign)<0||Number(ctx.data.sign)>255||!Array.isArray(ctx.data.list)||ctx.data.list.length>6)fail();
 const {save,team,view}=mirrorTeam(ctx),positions:Record<string,number>={};
 for(const e of ctx.data.list){if(!e||typeof e!=='object'||!Number.isInteger(e.pos)||e.pos<1||e.pos>6||Object.hasOwn(positions,e.pos)||!Number.isSafeInteger(e.id)||e.id!==MIRROR_SLOT&&e.id<1)fail();positions[e.pos]=e.id;}
 team.positions=positions;check(ctx,team,view);persist(ctx,save,team);
}
export function mirrorSlots(ctx:GameContext){if(ctx.data.type!==39)fail();const {team}=mirrorTeam(ctx);return{list:[{id:MIRROR_SLOT,hero_id:team.source,pos:Number(Object.keys(team.positions!).find(pos=>team.positions![pos]===MIRROR_SLOT)??0)}]};}
export function mirrorFormationPacket(ctx:GameContext){
 const {team,view}=mirrorTeam(ctx),roster=getHeroes(view).heroes;
 // pos_list resolves cached main-team hero.fc in the original controller. Project every
 // event member through its existing assist path instead, without replacing global hero rows.
 const assist_list=buildUnits(ctx,team,view).map(unit=>{
  const id=team.positions![String(unit.pos)],source=roster.find(h=>h.id===(id===MIRROR_SLOT?team.source:id))!;
  const fc=fightCapacity(Object.fromEntries(unit.combatAttrs??[]));
  if(!Number.isSafeInteger(fc)||fc<0||fc>0xffffffff)throw Error('镜像队伍战力超出协议范围');
  return{...projectHero(source,ctx.world.deps.data,view),fc,role_id:view.rid,role_name:view.name,id:source.id,pos:unit.pos,card_id:id===MIRROR_SLOT?MIRROR_SLOT:0,return_end_time:0};
 });
 return{type:39,sign:Number(ctx.data.sign)||0,pos_list:[],assist_list,hp_list:[]};
}
/** Login cleanup only touches an already saved active event, never creates defaults. */
export function pruneMirrorTeam(ctx:GameContext):void {
 const event=mirrorGate(ctx),before=mirrorSource(ctx);if(!before?.events[event.id])return;
 const {save,team}=mirrorTeam(ctx);if(!isDeepStrictEqual(save,before))ctx.session.player!.commitMutation(()=>persist(ctx,save,team));
}
/** Every build executes the full source pipeline twice; mutable combat state is never shared. */
export function mirrorUnits(ctx:GameContext){
 const {team,view}=mirrorTeam(ctx);return buildUnits(ctx,team,view);
}
export function mirrorCombatTeam(ctx:GameContext){
 const {team,view}=mirrorTeam(ctx),units=buildUnits(ctx,team,view);
 const positions=Object.fromEntries(Object.entries(team.positions!).map(([pos,id])=>[pos,id===MIRROR_SLOT?team.source:id]));
 return{team,view,units,positions,halo:currentHalo(view,ctx.world.deps.data,positions)?.id??0};
}
function buildUnits(ctx:GameContext,team:MirrorTeam,view:ReturnType<typeof reader>){
 let combatId=0x7fffffff;const roster=getHeroes(view).heroes;
 while(roster.some(h=>h.id===combatId))combatId--;
 return ourUnits(ctx,view,undefined,1,team.positions,[],team.source?{[MIRROR_SLOT]:{sourceId:team.source,combatId}}:{});
}
