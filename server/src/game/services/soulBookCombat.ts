import type { GameData } from '../../data/configLoader.ts';
import type { Player } from '../player.ts';
import { soulBookView, soulSkill } from './soulBookState.ts';
/** Percentages read from the original skill descriptions; encoded attrs 150..154 are identifiers. */
export interface SoulBookEffects {
  deathHeal?: number; deathBarrier?: number;
  hitCutChance?: number; hitCut?: number; hitBarrierChance?: number; hitBarrier?: number;
  naturalHpOutput?: number; naturalHpOther?: number;
  skillBarrier?: number; skillStrike?: number;
}
export function soulBookEffectsOf(data:GameData,player:Pick<Player,'read'>):SoulBookEffects {
  const out:SoulBookEffects={};
  for(const g of soulBookView(data,player).group_list)for(const skill of g.skill_list){
    const row=soulSkill(data,g.group_id,skill.skill_id,skill.step);if(!row)continue;const desc=String(row.desc??'');let m:RegExpMatchArray|null;
    if(skill.skill_id===2&&(m=desc.match(/回复自身([\d.]+)%最大生命，并附加([\d.]+)%屏障/))){out.deathHeal=+m[1];out.deathBarrier=+m[2];}
    if(skill.skill_id===4&&(m=desc.match(/([\d.]+)%概率使本次受到的直接伤害降低([\d.]+)%，并有([\d.]+)%概率附加([\d.]+)%屏障/))){out.hitCutChance=+m[1];out.hitCut=+m[2];out.hitBarrierChance=+m[3];out.hitBarrier=+m[4];}
    if(skill.skill_id===6&&(m=desc.match(/输出武将为([\d.]+)%，其他武将为([\d.]+)%/))){out.naturalHpOutput=+m[1];out.naturalHpOther=+m[2];}
    if(skill.skill_id===7&&(m=desc.match(/生命上限([\d.]+)%的屏障/)))out.skillBarrier=+m[1];
    if(skill.skill_id===8&&(m=desc.match(/自身攻击力([\d.]+)%的间接伤害/)))out.skillStrike=+m[1];
  }
  return out;
}
