/** Scoped formation persistence: real owned heroes, no main-formation changes and no unrelated Player flush. */
import {Player} from '../player.ts';import type {GameContext} from '../types.ts';import type {HeroSave} from '../modules/hero.ts';
import {WarlordsRulesError,WARLORDS_RULES} from './warlordsRules.ts';import {assertWarlordsPositions,warlordsPersonal} from './warlordsState.ts';
import {assertHeroProgressState} from './heroProgressValidation.ts';import {heroLinkConflict} from './heroLinkState.ts';
import {previewPlayer} from './previewPlayer.ts';import {assertFormationProgressState} from './formationProgressValidation.ts';
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fail=(msg='逐鹿阵容或武将归属异常'):never=>{throw new WarlordsRulesError(msg);};
export const WARLORDS_FORMATION_TYPE=13;
function owned(ctx:GameContext,positions:Record<string,number>):void {
  assertWarlordsPositions(positions);const p=ctx.session.player!;assertHeroProgressState(p);p.assertModuleSource('hero');
  const view=previewPlayer(p),heroes=view.read<HeroSave>('hero')?.heroes??[],ids=Object.values(positions);
  for(const id of ids)if(heroes.filter(h=>h.id===id&&!!ctx.world.deps.data.record('hero_data','heroBase',h.base_id)).length!==1)fail();
  if(heroLinkConflict(ctx.world.deps.data,view,ids))fail('链接武将不能同时上阵');
}
export function warlordsTeam(ctx:GameContext):Record<string,number>{
  const save=warlordsPersonal(ctx);let positions=structuredClone(save.positions);
  if(!Object.keys(positions).length){const p=ctx.session.player!;assertFormationProgressState(p);p.assertModuleSource('formation');positions=Object.fromEntries(Object.entries(p.read<{pos:Record<string,number>}>('formation')?.pos??{}).filter(([,id])=>id!==0));}
  owned(ctx,positions);return positions;
}
export function saveWarlordsTeam(ctx:GameContext,raw:unknown):Record<string,number>{
  const actor=ctx.session.player!;if(!Number.isSafeInteger(actor.lev)||actor.lev<WARLORDS_RULES.openLevel||actor.lev>32767||actor.row.zone_id!==ctx.world.deps.config.zoneId)fail('未达到本服逐鹿布阵开放条件');
  if(!Array.isArray(raw)||raw.length<1||raw.length>6)fail();const positions:Record<string,number>={};
  for(const entry of raw){if(!object(entry)||!Number.isInteger(entry.pos)||entry.pos<1||entry.pos>6||!Number.isSafeInteger(entry.id)||entry.id<1||entry.id>0x7fffffff||Object.hasOwn(positions,entry.pos))fail();positions[entry.pos]=entry.id;}
  owned(ctx,positions);const p=ctx.session.player!,save=warlordsPersonal(ctx),now=ctx.world.now();if(now<save.observed)fail('服务器时间早于已保存逐鹿阵容');
  save.positions=positions;save.observed=now;
  Player.commitModuleBatch(p.repo,[{player:p,modules:{warlords:save}}],()=>{owned(ctx,positions);});return structuredClone(positions);
}
/** Original shared editor query; bypasses the generic main/trial default construction entirely. */
export function warlordsFormationPacket(ctx:GameContext){
 if(ctx.data.sign!==undefined&&ctx.data.sign!==0)fail('逐鹿布阵标识无效');return{type:WARLORDS_FORMATION_TYPE,sign:0,pos_list:Object.entries(warlordsTeam(ctx)).map(([pos,id])=>({pos:Number(pos),id})).sort((a,b)=>a.pos-b.pos),assist_list:[],hp_list:[]};
}
