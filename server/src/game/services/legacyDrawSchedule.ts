import {readFileSync} from 'node:fs';
import type {World} from '../world.ts';
import type {Player} from '../player.ts';
const local=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/legacy-draw.json',import.meta.url),'utf8'));
export const LEGACY_PAID_EXP=Number(local.paidHeroExpPerDraw);
export const POINT_WISH_LIMIT=Number(local.wishLimit);
export function legacyDrawPeriod(world:World,kind:'point'|'jade'){
 const point=kind==='point',rows=world.deps.data.records<any>(point?'point_hero_data':'activity_jade_draw_data',point?'1':'2').sort((a,b)=>Number(point?a.term_id:a.id)-Number(point?b.term_id:b.id));
 const anchor=Date.parse(local[kind+'Anchor'])/1000,seconds=Number(local[kind+'PeriodDays'])*86400,index=Math.floor((world.now()-anchor)/seconds),start=anchor+index*seconds;
 const config=rows[((index%rows.length)+rows.length)%rows.length];if(!config)throw Error('抽奖活动期数配置缺失');
 return{config,start,end:start+seconds-1,id:Number(point?config.term_id:config.unique_id)};
}
export function legacyDrawOpen(world:World,p:Player,saved:any,kind:'point'|'jade',period=legacyDrawPeriod(world,kind)){
 if(Number(saved.term_start??0)>period.start)return false;
 if(kind==='jade')return p.lev>=Number(world.deps.data.records<any>('activity_jade_draw_data','1').find(r=>r.id===1)?.val);
 const row=(key:string)=>world.deps.data.records<any>('point_hero_data','6').find(r=>r.key===key)?.val;
 const open=Number(world.deps.config.openTime??0),day=Math.floor((world.now()+28800)/86400)-Math.floor((open+28800)/86400)+1;
 return p.lev>=Number(row('point_hero_role_lev'))&&(!open||day>=Number(row('point_hero_server_open_day')));
}
export function legacyDrawState(saved:any,kind:'point'|'jade',period:ReturnType<typeof legacyDrawPeriod>){
 if(saved.term_start===undefined||saved.term_start===period.start&&saved.term_id===period.id)return{...saved,term_start:period.start,term_id:period.id};
 // Free cooldown and paid daily quota belong to the player; only event progress changes.
 return{...saved,...(kind==='point'?{wish:0,had:{},remain:60,first_red:0}:{wish:{},total:0,claimed:[],first_red:0}),term_start:period.start,term_id:period.id};
}
