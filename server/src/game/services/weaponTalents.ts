import type { GameData } from '../../data/configLoader.ts';

export interface WeaponTalentInput { base_id: number; weapon_list?: unknown }

/** Only the owner's equipped exclusive weapon can activate its milestone. */
export function weaponTalentDesc(data: GameData, hero: WeaponTalentInput): string {
  const weaponId = Number(data.record<any>('hero_weapon_data', 'base_info', hero.base_id)?.weapon_id);
  const row = data.record<any>('hero_weapon_data', 'strengthen_talent', weaponId);
  if (!weaponId || !row || !Array.isArray(hero.weapon_list)) return '';
  return hero.weapon_list.some(w => Number(w?.base_id) === weaponId && Number(w?.lev) >= Number(row.lev))
    ? String(row.desc).replace(/<[^>]*>/g, '').replace(/^【[^】]*】/, '') : '';
}

export function weaponTalentAttrs(data: GameData, hero: WeaponTalentInput): Record<string, number> {
  const d = weaponTalentDesc(data, hero); const attrs: Record<string, number> = {};
  for (const [pattern, id] of [[/^技能治疗量提升([\d.]+)%/, '99'],
    [/^技能伤害提升([\d.]+)%/, '98'], [/^被治疗时，治疗量提升([\d.]+)%/, '85']] as const) {
    const m = d.match(pattern); if (m) attrs[id] = +m[1] * 100;
  }
  return attrs;
}
