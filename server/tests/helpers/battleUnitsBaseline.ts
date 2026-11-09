// Frozen ourUnits algorithm from c98adc6. Test oracle only; never imported by production.
import { ANGER_INIT_BEFORE_BREAK, skillInfoOf, skillOf, toNum, attrOr } from '../../src/game/services/battleUnitConfig.ts';
import { atticEffects } from '../../src/game/services/heroAtticCombat.ts';
import { atticAttributes } from '../../src/game/services/heroAtticState.ts';
import { heroLinkConflict } from '../../src/game/services/heroLinkState.ts';
import { animalSoulAttack } from '../../src/game/services/animalSoulState.ts';
import { heroMethodEffects } from '../../src/game/services/heroMethodCombat.ts';
import { runeCombatOf } from '../../src/game/services/runeCombat.ts';
import { soulBookEffectsOf } from '../../src/game/services/soulBookCombat.ts';
import { soulBookFlat } from '../../src/game/services/soulBookState.ts';
import { dgnEffectiveHero, dgnMembership } from '../../src/game/services/dgnState.ts';
import type { GameContext } from '../../src/game/types.ts';
import type { Player } from '../../src/game/player.ts';
import { getFormationFor } from '../../src/game/modules/formation.ts';
import { currentHalo, findHero, getHeroes } from '../../src/game/services/heroState.ts';
import type { HeroEntity } from '../../src/game/services/heroState.ts';
import { titleAttrFlat } from '../../src/game/services/titleAttributes.ts';
import { heroAttrs, mergeFlat, teamTalentAuraOf, runeHandbookOf } from '../../src/game/services/fighting.ts';
import { battleTalentsOf } from '../../src/game/services/battleTalents.ts';
import { artifactAttrOf } from '../../src/game/services/artifactState.ts';
import { guildSkillPer, guildActiveLevelAttr } from '../../src/game/services/guildState.ts';
import { tacticsAttrOf, tacticsListOf } from '../../src/game/modules/tactics.ts';
import { horseHandbookOf } from '../../src/game/modules/horse.ts';
import { vipAttrFlat } from '../../src/game/services/vipAttributes.ts';
import { silkEffectsOf } from '../../src/game/services/jinnangSkills.ts';
import type { BattleUnit } from '../../src/game/services/battle.ts';


export function baselineOurUnits(
  ctx: GameContext,
  player: Player,
  assist?: { heroId?: number; pos?: number },
  formationSign = 1,
  positions?: Record<string, number>,
  extraHeroes: HeroEntity[] = []
): BattleUnit[] {
  const data = ctx.world.deps.data;
  const roster = [...getHeroes(player).heroes, ...extraHeroes];
  const pos = positions ?? getFormationFor(player, formationSign);
  const onField = new Set(Object.values(pos).map(Number));
  if(heroLinkConflict(data,player,[...onField,...(assist?.heroId?[assist.heroId]:[])]))return [];
  const teamAura = teamTalentAuraOf(data, roster.filter(h => onField.has(h.id)).map(h => dgnEffectiveHero(data, player, h)));
  const out: BattleUnit[] = [];
  
  const formationHalo = currentHalo(player, data, pos, extraHeroes);
  const guildPer = guildSkillPer(player, data);
  const halo = {
    hpPer: (formationHalo?.hpPer ?? 0) + guildPer.hpPer,
    dmgPer: (formationHalo?.dmgPer ?? 0) + guildPer.dmgPer,
    dmgReducePer: formationHalo?.dmgReducePer ?? 0,
  };
  const teamFlat = mergeFlat(artifactAttrOf(data, player), guildActiveLevelAttr(player, data), horseHandbookOf(data, player).flat, runeHandbookOf(data, player).flat, soulBookFlat(data, player), titleAttrFlat(player, data), vipAttrFlat(player, data));
  
  const haloDmgCut = Math.min(0.9, Math.max(0, (halo?.dmgReducePer ?? 0) / 1e4));
  
  const usedSlots = new Set<number>();
  
  const buildUnit = (hero: HeroEntity, slot: number): BattleUnit => {
    const dragonStatus = dgnMembership(data, player, hero.id).slot > 0 ? 1 : 0;
    hero = dgnEffectiveHero(data, player, hero);
    const base = (data.record<Record<string, unknown>>('hero_data', 'heroBase', hero.base_id) ?? {}) as Record<string, unknown>;
    const lev = Math.max(1, toNum(hero.lev));
    const star = Math.max(1, toNum(hero.star));
    
    const attrs = heroAttrs(data, {
      ...hero, halo, teamAura, attic_attrs:atticAttributes(data,player,Number(base.career??0),true), animal_soul_attack_per: animalSoulAttack(data, player),
      extraFlat: mergeFlat(teamFlat, tacticsAttrOf(player, data, hero.id)),
    }, base);
    
    const hpMax = attrOr(attrs, 11, 1600);
    const atk = attrOr(attrs, 13, 240);
    const defTotal = attrOr(attrs, 29, 80);
    const normalSkill = skillOf(base, 'normal_skill');
    const angerSkill = skillOf(base, 'anger_skill');
    
    const initialAnger = ANGER_INIT_BEFORE_BREAK + Math.max(0, Math.trunc(attrs.get(83) ?? 0));
    return {
      id: hero.id,
      dragon_vein_status: dragonStatus,
      base_id: hero.base_id,
      name: String(base.name ?? `武将${hero.base_id}`),
      lev,
      star,
      
      pos: slot,
      
      speed: attrOr(attrs, 33, 100),
      anger: initialAnger,
      hp: hpMax,
      hp_max: hpMax,
      
      hp_def: 0,
      atk,
      def: defTotal,
      
      spellDef: attrOr(attrs, 30, defTotal),
      
      critRateBonus: Math.round(attrs.get(77) ?? 0),
      antiCritBonus: Math.max(0, Math.round(attrs.get(78) ?? 0)),
      dealt: 0,
      healed: 0,
      angerAdded: 0,
      angerSpent: 0,
      stunCount: 0,
      palsyCount: 0,
      silenceCount: 0,
      buffs: new Map(),
      skipTurns: 0,
      controlled: false,
      shield: 0,
      openingShieldPct: hero.weapon_list.some(w =>
        w.base_id === Number(data.record<any>('hero_weapon_data', 'base_info', hero.base_id)?.weapon_id) &&
        Number(w.lev) >= 100) ? 20 : 0,
      invincible: false,
      
      dmgCut: haloDmgCut,
      sworn: 0,
      realm: toNum(base.realm),
      skin_id: 0,
      wake_lev: Math.max(0, Number(hero.wake_lev ?? 0)),
      soul_id: Number((hero as any).animal_soul_id) || 0,
      normal_skill: normalSkill,
      anger_skill: angerSkill,
      talents: battleTalentsOf(data, { ...hero, tactics_list: tacticsListOf(player, hero) }),
      soulBook: soulBookEffectsOf(data, player),
      runeCombat: runeCombatOf(data, hero),
      heroMethod: heroMethodEffects(data, player),
      heroAttic: atticEffects(data,player,Number(base.career??0)),
      silk: silkEffectsOf(data, hero.jinnang_list, hero.base_id, hero.lev),
      combatAttrs: attrs,
      normal_info: skillInfoOf(ctx, normalSkill),
      anger_info: skillInfoOf(ctx, angerSkill),
    };
  };

  for (const [posStr, heroId] of Object.entries(pos)) {
    const hero = roster.find(h => h.id === toNum(heroId));
    if (!hero) continue;
    
    let slot = toNum(posStr);
    if (!Number.isFinite(slot) || slot < 1 || slot > 6 || usedSlots.has(slot)) {
      slot = 1;
      while (usedSlots.has(slot) && slot <= 6) slot++;
      if (slot > 6) continue; // 6 个位置都满了，忽略多出来的
    }
    usedSlots.add(slot);
    out.push(buildUnit(hero, slot));
  }
  
  if (assist && Number(assist.heroId) > 0 && !out.some((u) => Number(u.id) === Number(assist.heroId))) {
    const helper = findHero(player, Number(assist.heroId));
    if (helper) {
      let slot = toNum(assist.pos);
      if (!Number.isFinite(slot) || slot < 1 || slot > 6 || usedSlots.has(slot)) {
        slot = 1;
        while (usedSlots.has(slot) && slot <= 6) slot++;
      }
      if (slot <= 6) {
        usedSlots.add(slot);
        out.push(buildUnit(helper, slot));
      }
    }
  }
  if (out.length === 0 && positions === undefined) {
    const first = getHeroes(player).heroes[0];
    if (first) out.push(buildUnit(first, 1));
  }
  return out.sort((a, b) => a.pos - b.pos);
}

