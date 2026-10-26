/** Equipped-rune text passives. Values come from hero_rune_data#3, never inventory/books. */
import type {GameData} from '../../data/configLoader.ts';
export interface RuneCombatEffects {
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
