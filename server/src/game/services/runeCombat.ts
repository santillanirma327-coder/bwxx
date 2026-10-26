/** Equipped-rune text passives. Values come from hero_rune_data#3, never inventory/books. */
import type {GameData} from '../../data/configLoader.ts';
export interface RuneCombatState { guardAt?:number;guardDamageEnd?:number;healAt?:number;revengeAt?:number;executeUses?:number;freeUses?:number;deathStacks?:number }
export interface RuneCombatEffects {
 lowInvincibility?: {below:number;rounds:number;damage:number;damageRounds:number;cooldown:number};
 onDamage?: {attackRatio:number;pct:number;executeBelow:number;executeChance:number;executeCap:number};
 allyDeathDamage?: number;
 lowHeal?: {below:number;self:number;ally:number;cooldown:number};
 naturalControlBypass?: {chance:number;freeChance:number;freeCap:number};
 revenge?: {below:number;count:number;pct:number;cooldown:number;death:number};
 teamSizeDamage?: {above:number;pct:number};
 highTargetCritical?: {above:number;chance:number;damage:number};
 lowSelfControlResist?: {below:number;pct:number};
 lowTargetHeal?: {below:number;pct:number};
 healthyHit?: {above:number;pct:number};
 normalAnger?: {after:number;receive:number};
 roundDamage?: {from:number;pct:number};
 roundCut?: {from:number;pct:number};
 openingAngerImmuneRounds?: number;
 lifeDefense?: {threshold:number;critical:number;cut:number};
 roundHeal?: {from:number;pct:number};
 barrierCriticalDefense?: {chance:number;damage:number};
}
export function runeCombatOf(data:GameData,hero:{rune_id?:unknown}):RuneCombatEffects {
 const raw=hero.rune_id;if(typeof raw!=='number'&&typeof raw!=='string')return {};
 const id=Number(raw);if(!Number.isSafeInteger(id)||id<1)return {};
 const row=data.record<any>('hero_rune_data','2',id),out:RuneCombatEffects={};
 if(typeof row?.skill!=='string')return out;
 for(const key of new Set(row.skill.split(',').filter(k=>/^\d+$/.test(k)))){
  const d=String(data.record<any>('hero_rune_data','3',key)?.desc??'').replace(/<[^>]*>/g,'');let m:RegExpMatchArray|null;

  if(key==='2001'&&(m=d.match(/^当自身生命小于([\d.]+)%时，会获得无敌状态，持续(\d+)回合，同时使自身伤害提升([\d.]+)%，持续(\d+)回合（冷却(\d+)回合）$/)))out.lowInvincibility={below:+m[1],rounds:+m[2],damage:+m[3],damageRounds:+m[4],cooldown:+m[5]};
  if(key==='2003'&&(m=d.match(/^对敌方造成伤害时，会对目标中攻击低于自己攻击([\d.]+)倍的目标额外造成自身攻击([\d.]+)%的间接伤害，如果伤害后目标生命小于([\d.]+)%，则有([\d.]+)%概率直接将其斩杀，斩杀效果每场战斗最多触发(\d+)次$/)))out.onDamage={attackRatio:+m[1],pct:+m[2],executeBelow:+m[3],executeChance:+m[4],executeCap:+m[5]};
  if(key==='2004'&&(m=d.match(/^己方武将被击杀后，自身伤害提升([\d.]+)%，可叠加$/)))out.allyDeathDamage=+m[1];
  if(key==='2005'&&(m=d.match(/^当自身生命小于([\d.]+)%时，会恢复自身([\d.]+)%生命，同时为己方生命百分比最低的1名武将恢复其([\d.]+)%生命（冷却(\d+)回合）$/)))out.lowHeal={below:+m[1],self:+m[2],ally:+m[3],cooldown:+m[4]};
  if(key==='2008'&&(m=d.match(/^自身行动时（不包括追加攻击），有([\d.]+)%概率无视自身的异常状态（沉默、麻痹、眩晕、混乱、沉睡）。当自身怒气不足时，有([\d.]+)%概率不消耗怒气直接施放技能，此效果每场战斗最多触发(\d+)次$/)))out.naturalControlBypass={chance:+m[1],freeChance:+m[2],freeCap:+m[3]};
  if(key==='2012'&&(m=d.match(/^当自身生命小于([\d.]+)%时，会对敌方随机(\d+)名武将造成其生命上限([\d.]+)%的伤害（冷却(\d+)回合）。自身死亡时，会对敌方攻击最高的1名武将造成其生命上限([\d.]+)%的伤害$/)))out.revenge={below:+m[1],count:+m[2],pct:+m[3],cooldown:+m[4],death:+m[5]};
  if(key==='2013'&&(m=d.match(/^当己方场上武将数量大于(\d+)时，自身伤害提升([\d.]+)%$/)))out.teamSizeDamage={above:+m[1],pct:+m[2]};
  if(key==='2014'&&(m=d.match(/^对敌方生命大于([\d.]+)%的目标造成伤害时，该次伤害自身暴击概率提升([\d.]+)%，暴击伤害提升([\d.]+)%$/)))out.highTargetCritical={above:+m[1],chance:+m[2],damage:+m[3]};
  if(key==='2015'&&(m=d.match(/^当自身生命小于([\d.]+)%时，自身受到异常状态（眩晕、沉默、麻痹、混乱、沉睡）的概率降低([\d.]+)%$/)))out.lowSelfControlResist={below:+m[1],pct:+m[2]};
  if(key==='2016'&&(m=d.match(/^为己方生命小于([\d.]+)%的武将恢复生命时，对其治疗量提升([\d.]+)%$/)))out.lowTargetHeal={below:+m[1],pct:+m[2]};
  if(key==='2017'&&(m=d.match(/^当自身生命大于([\d.]+)%时，自身命中概率提升([\d.]+)%$/)))out.healthyHit={above:+m[1],pct:+m[2]};
  if(key==='2018'&&(m=d.match(/^自身普攻后，自身怒气增加(\d+)点。自身受到普攻伤害时，自身怒气增加(\d+)点$/)))out.normalAnger={after:+m[1],receive:+m[2]};
  if(key==='2002'&&(m=d.match(/^战斗开始后，从第(\d+)回合开始，自身伤害提升([\d.]+)%$/)))out.roundDamage={from:+m[1],pct:+m[2]};
  if(key==='2006'&&(m=d.match(/^战斗开始后，从第(\d+)回合开始，自身免伤提升([\d.]+)%$/)))out.roundCut={from:+m[1],pct:+m[2]};
  if(key==='2007'&&(m=d.match(/^战斗开始后，前(\d+)回合自身免疫怒气减少效果$/)))out.openingAngerImmuneRounds=+m[1];
  if(key==='2009'&&(m=d.match(/^如果自身生命大于等于([\d.]+)%，则自身免暴伤提升([\d.]+)%，如果自身生命小于\1%，则自身免伤提升([\d.]+)%$/)))out.lifeDefense={threshold:+m[1],critical:+m[2],cut:+m[3]};
  if(key==='2010'&&(m=d.match(/^战斗开始后，从第(\d+)回合开始，每次整体回合结束后，恢复自身([\d.]+)%生命$/)))out.roundHeal={from:+m[1],pct:+m[2]};
  if(key==='2011'&&(m=d.match(/^自身拥有吸收伤害护盾时，自身抗暴概率提升([\d.]+)%，免暴伤提升([\d.]+)%$/)))out.barrierCriticalDefense={chance:+m[1],damage:+m[2]};
 }
 return out;
}
