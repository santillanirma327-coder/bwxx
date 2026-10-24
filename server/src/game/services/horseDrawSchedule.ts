import {readFileSync} from 'node:fs';
import type {World} from '../world.ts';
import type {Player} from '../player.ts';
const local=JSON.parse(readFileSync(new URL('../../../data/local-gameplay/horse-draw.json',import.meta.url),'utf8'));
export const HORSE_PAID_GRASS=Number(local.paidGrassPerDraw);
export function horseDrawSchedule(world:World){
 const terms=world.deps.data.records<any>('horse_draw_data','1').sort((a,b)=>a.term_id-b.term_id);
 const anchor=Date.parse(local.weeklyAnchor)/1000,week=Math.floor((world.now()-anchor)/(7*86400)),start=anchor+week*7*86400;
 const config=terms[((week%terms.length)+terms.length)%terms.length];if(!config)throw Error('马庄期数配置缺失');
 return{config,start,end:start+7*86400-1};
}
export function horseDrawOpen(world:World,p:Player,saved:any,period=horseDrawSchedule(world)){
 const row=(key:string)=>Number(world.deps.data.records<any>('horse_draw_data','6').find(r=>r.key===key)?.val);
 const openTime=Number(world.deps.config.openTime??0),openDay=Math.floor((world.now()+28800)/86400)-Math.floor((openTime+28800)/86400)+1;
 return p.lev>=row('horse_draw_role_lev')&&(!openTime||openDay>=row('horse_draw_server_open_day'))&&Number(saved.term_start??0)<=period.start;
}
export function horseDrawState(saved:any,period:ReturnType<typeof horseDrawSchedule>){
 if(saved.term_start===undefined||saved.term_start===period.start&&saved.term_id===period.config.term_id)return{...saved,term_start:period.start,term_id:period.config.term_id};
 return{...saved,total:0,claimed:[],term_start:period.start,term_id:period.config.term_id};
}
