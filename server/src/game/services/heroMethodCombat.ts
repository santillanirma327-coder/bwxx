import type {GameData} from '../../data/configLoader.ts';
import type {Player} from '../player.ts';
import {methodList} from './heroMethodState.ts';

export interface HeroMethodEffects {
  guard?: {cut:number; cutPerDead:number; damage:number; damagePerDead:number};
  weaken?: {cut:number; evasion:number};
  borrow?: {chance:number; damage:number; hp:number};
}

/** These 113xx values identify method skills, not skill_buff_data records.
 * Decode only the original descriptions; absent/changed rows grant no invented effect. */
export function heroMethodEffects(data:GameData,player:Pick<Player,'read'> & {lev?:number}):HeroMethodEffects {
  const out:HeroMethodEffects={};
  for(const progress of methodList(data,player)) {
    if(!progress.star)continue;
    const row=data.record<any>('hero_method_data','4',progress.id*100+progress.star);
    if(row?.id!==progress.id||row.star!==progress.star)continue;
    const desc=String(row.dec??'');
    if(progress.id===1) {
      const cut=/受到的伤害降低([\d.]+)%\+\(([\d.]+)%\*N\)/.exec(desc);
      const damage=/造成的伤害增加([\d.]+)%\+\(([\d.]+)%\*N\)/.exec(desc);
      if(cut)out.guard={cut:+cut[1],cutPerDead:+cut[2],damage:+(damage?.[1]??0),damagePerDead:+(damage?.[2]??0)};
    }else if(progress.id===2) {
      const cut=/伤害减免降低([\d.]+)%/.exec(desc),evasion=/闪避概率降低([\d.]+)%/.exec(desc);
      if(cut)out.weaken={cut:+cut[1],evasion:+(evasion?.[1]??0)};
    }else if(progress.id===3) {
      const chance=/有([\d.]+)%概率/.exec(desc),damage=/该次伤害([\d.]+)%/.exec(desc),hp=/生命上限([\d.]+)%/.exec(desc);
      if(chance&&damage)out.borrow={chance:+chance[1],damage:+damage[1],hp:+(hp?.[1]??0)};
    }
  }
  return out;
}

/** Independent deterministic stream: adding a method must not reroll other passives. */
export function methodBorrowRoll(sourceId:number,targetId:number,round:number,serial:number,chance:number):boolean {
  let seed=Math.imul(sourceId,0x9e3779b1)^Math.imul(targetId,0x85ebca6b)^Math.imul(round,0xc2b2ae35)^Math.imul(serial,0x27d4eb2d);
  seed^=seed>>>16;seed=Math.imul(seed,0x85ebca6b);seed^=seed>>>13;seed=Math.imul(seed,0xc2b2ae35);seed^=seed>>>16;
  return (seed>>>0)%10000<Math.max(0,Math.min(100,chance))*100;
}
