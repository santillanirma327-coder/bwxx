/** Real ranked types 20/21. Detached projections never seed a saved team on read. */
import type {GameContext} from '../types.ts';
import type {DuanSave} from './duanState.ts';
import {assertHeroProgressState} from './heroProgressValidation.ts';
import {assertFormationProgressState} from './formationProgressValidation.ts';
import {heroLinkConflict} from './heroLinkState.ts';
import {previewPlayer} from './previewPlayer.ts';
import {getHeroes} from './heroState.ts';

type Teams=DuanSave['teams'];
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fail=():never=>{throw Error('段位赛布阵来源或武将归属异常');};

function reader(ctx:GameContext){
 const p=ctx.session.player!;assertHeroProgressState(p);assertFormationProgressState(p);
 return previewPlayer(p);
}
function check(ctx:GameContext,teams:Teams,view:ReturnType<typeof reader>):void {
 const roster=getHeroes(view).heroes,ids:number[]=[];
 for(const positions of Object.values(teams))for(const id of Object.values(positions)){
  if(roster.filter(h=>h.id===id&&Number.isSafeInteger(h.base_id)&&!!ctx.world.deps.data.record('hero_data','heroBase',h.base_id)).length!==1||ids.includes(id))fail();ids.push(id);
 }
 if(heroLinkConflict(ctx.world.deps.data,view,ids))throw Error('链接武将不能同时上阵');
}
export function duanTeams(ctx:GameContext,state:DuanSave):Teams {
 const view=reader(ctx),teams=structuredClone(state.teams);
 // An explicit empty team stays empty. Only absence uses the real main lineup.
 if(!Object.hasOwn(teams,'20')){
  teams['20']={};const positions=view.read<any>('formation')?.pos??{};
  for(const [pos,id]of Object.entries(positions))if(id!==0)teams['20'][pos]=id as number;
 }
 teams['21']??={};check(ctx,teams,view);return teams;
}
export function duanTeamEdit(ctx:GameContext,state:DuanSave,raw:unknown):Teams {
 if(state.match)throw Error('匹配中不能修改布阵');
 const teams=duanTeams(ctx,state),seen=new Set<number>();
 if(!Array.isArray(raw)||raw.length<1||raw.length>2)fail();
 for(const row of raw){
  if(!object(row)||![20,21].includes(row.type)||seen.has(row.type)||!Array.isArray(row.pos_list)||row.pos_list.length>6)fail();seen.add(row.type);
  const positions:Record<string,number>={};
  for(const entry of row.pos_list){
   if(!object(entry)||!Number.isInteger(entry.pos)||entry.pos<1||entry.pos>6||!Number.isSafeInteger(entry.id)||entry.id<1||entry.id>0x7fffffff||Object.hasOwn(positions,entry.pos))fail();positions[entry.pos]=entry.id;
  }
  teams[row.type]=positions;
 }
 if(!Object.keys(teams['20']).length)throw Error('请编辑您的第一支队伍');
 check(ctx,teams,reader(ctx));return teams;
}
export function duanTeamList(teams:Teams){return[20,21].map(type=>({type,pos_list:Object.entries(teams[type]??{}).map(([pos,id])=>({pos:Number(pos),id})).sort((a,b)=>a.pos-b.pos)}));}
