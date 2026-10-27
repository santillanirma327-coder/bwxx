import type {GameContext,ModuleRegistrar} from '../types.ts';
import type {HeroSave} from '../modules/hero.ts';
import {storedLinkedIds} from './heroLinkState.ts';
import { animalSoulHeroIds } from './animalSoulState.ts';
/** Protocol guards run before any cost, dirty state, or preview default is created. */
export function heroLinkGuard(reg:ModuleRegistrar):ModuleRegistrar{return{on:(cmd,fn)=>reg.on(cmd,ctx=>{if(!denyHeroLinkAction(ctx))return fn(ctx);})};}
export function denyHeroLinkAction(ctx:GameContext):boolean{
 const p=ctx.session.player;if(!p)return false;const cmd=ctx.cmd,ids=cmd===20012&&Array.isArray(ctx.data.ids)?ctx.data.ids.map((v:any)=>Number(v?.id)):[Number(ctx.data.hero_id??ctx.data.id)];
 const growth=[20004,20005,20006,20008,20015].includes(cmd),destructive=[20012,20016,20048,30303,30304].includes(cmd),shared=[20010,20011,20020,20021,20022,20040,20041,20042,20043,20065].includes(cmd);
 if(!growth&&!destructive&&!shared)return false;const linked=storedLinkedIds(p),heroes=p.read<HeroSave>('hero')?.heroes??[];
 if(destructive&&cmd!==20016&&ids.some(id=>animalSoulHeroIds(p).has(id))){ctx.session.send(cmd,{res:0,msg:'请先卸下武将佩戴的兽灵',id:ids[0],hero_id:ids[0],lev:0,stage:0,base_id:0});return true;}
 const denied=ids.find(id=>{const h=heroes.find(v=>v.id===id);if(!h)return false;const magic=ctx.world.deps.data.record<any>('hero_data','heroBase',h.base_id)?.realm===5;return destructive&&(magic||linked.has(id))||growth&&magic||shared&&magic&&linked.has(id);});
 if(denied===undefined)return false;
 ctx.session.send(cmd,{res:0,msg:destructive?'魔武将及链接中的武将不能重生、献祭或转换':'魔武将的成长与共享装备请在链接对象上培养',id:denied,hero_id:denied,pos:Number(ctx.data.pos)||0,lev:0,stage:0,star:0,base_id:0,new_lev:0,attr_list:[]});return true;
}
