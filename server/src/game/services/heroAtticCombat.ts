import type {GameData} from '../../data/configLoader.ts';import type {Player} from '../player.ts';import {atticEntries} from './heroAtticState.ts';
export interface AtticEffects {output?:number;control?:{fragile:number;damage:number};tank?:number;support?:{damage:number;chancePerAnger:number}}
/** 6101..6403 are talent IDs, not buff IDs. Decode only the original profession descriptions. */
export function atticEffects(data:GameData,p:Pick<Player,'read'> & {lev?:number},career:number):AtticEffects{
 const star=atticEntries(data,p).find(e=>e.id===career)?.star??0;if(star<3)return{};
 const row=data.record<any>('hero_attic_data','attic_star',career*100+star),desc=String(row?.desc??''),out:AtticEffects={};
 const output=/X=([\d.]+)\/实际攻击目标数量/.exec(desc),fragile=/伤害提升([\d.]+)%/.exec(desc),damage=/本次直接伤害的([\d.]+)%/.exec(desc),tank=/将([\d.]+)%的伤害吸收为屏障/.exec(desc),support=/同时提升([\d.]+)%的伤害/.exec(desc),chance=/怒气增加1点概率提升([\d.]+)%/.exec(desc);
 if(career===1&&output)out.output=+output[1];if(career===2&&fragile&&damage)out.control={fragile:+fragile[1],damage:+damage[1]};if(career===3&&tank)out.tank=+tank[1];if(career===4&&support&&chance)out.support={damage:+support[1],chancePerAnger:+chance[1]};return out;
}
export function atticRoll(source:number,target:number,round:number,serial:number,chance:number):boolean{let n=Math.imul(source,0x165667b1)^Math.imul(target,0xd3a2646c)^Math.imul(round,0xfd7046c5)^Math.imul(serial,0xb55a4f09);n^=n>>>16;n=Math.imul(n,0x85ebca6b);n^=n>>>13;n=Math.imul(n,0xc2b2ae35);n^=n>>>16;return(n>>>0)%10000<Math.max(0,Math.min(100,chance))*100;}
