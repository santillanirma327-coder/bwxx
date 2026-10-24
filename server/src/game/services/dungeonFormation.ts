import type { GameContext } from '../types.ts';
import type { Player } from '../player.ts';
import { getFormationFor } from '../modules/formation.ts';
import { findHero } from '../modules/hero.ts';
import { parseDescriptors } from './rewards.ts';

/** The configuration target is an embattle type, not a role attribute or rebirth level. */
export function dungeonTeam(ctx: GameContext, player: Player, conditions: unknown): Record<string, number> | undefined {
  const rule = parseDescriptors(conditions).find(c => c.label === 'realm' || c.label === 'realm_equal');
  if (!rule) return undefined;
  const type = Number(rule.target);
  const sign = type >= 16 && type <= 19 ? type - 9 : type >= 32 && type <= 35 ? type - 16 : 0;
  if (!sign) throw Error('副本阵容配置无效');
  const positions = getFormationFor(player, sign);
  const heroes = Object.entries(positions).map(([pos, id]) => {
    const hero = findHero(player, id);
    if (!hero || !Number.isInteger(Number(pos)) || Number(pos) < 1 || Number(pos) > 6) throw Error('副本阵容含无效武将');
    return hero;
  });
  if (!heroes.length) throw Error('请先布置副本出战阵容');
  if (new Set(heroes.map(h => h.id)).size !== heroes.length || new Set(heroes.map(h => h.base_id)).size !== heroes.length)
    throw Error('同名武将不能重复上阵');
  const realms = heroes.map(h => Number(ctx.world.deps.data.record<{realm:number}>('hero_data', 'heroBase', h.base_id)?.realm));
  if (rule.label === 'realm_equal') {
    const realm = Number(rule.target_value);
    if (realms.some(r => r !== realm)) throw Error('本副本只能上阵指定国家的武将');
  } else {
    const requirements = [...String(rule.target_value).matchAll(/\{\s*(\d+)\s*,\s*(\d+)\s*\}/g)];
    if (!requirements.length) throw Error('秘境国家人数配置无效');
    for (const [, country, count] of requirements) {
      if (realms.filter(r => r === Number(country)).length < Number(count)) {
        const name = ['', '魏国', '蜀国', '吴国', '群雄'][Number(country)] ?? `国家${country}`;
        throw Error(`需要上阵${name}武将${count}名`);
      }
    }
  }
  return positions;
}
