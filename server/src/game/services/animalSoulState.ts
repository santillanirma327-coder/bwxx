import type { GameData } from '../../data/configLoader.ts';
import type { Player } from '../player.ts';
import type { HeroEntity, HeroSave } from '../modules/hero.ts';
export interface AnimalSoulEntry { expire: number; hero_id: number; red: number }
export interface AnimalSoulSave { owned: Record<string, AnimalSoulEntry> }
export function animalSoulActive(entry: AnimalSoulEntry | undefined, now: number): boolean {
 return !!entry && Number.isSafeInteger(entry.expire) && entry.expire >= 0 && (entry.expire === 0 || entry.expire > now);
}
export function animalSoulId(data: GameData, player: Pick<Player, 'read'> & Partial<Pick<Player, 'now'>>, heroId: number): number {
 const entries = Object.entries(player.read?.<AnimalSoulSave>('animalSoul')?.owned ?? {});
 if (!entries.length) return 0;
 const now = player.now?.() ?? Math.floor(Date.now() / 1000);
 const matches = entries.filter(([id, e]) => e?.hero_id === heroId && animalSoulActive(e, now) && !!data.record('animal_soul_data', '2', id));
 return matches.length === 1 ? Number(matches[0][0]) : 0;
}
export function animalSoulEffective(data: GameData, p: Pick<Player, 'read'> & Partial<Pick<Player, 'now'>>, hero: HeroEntity): HeroEntity & { animal_soul_id: number; animal_soul_attack_per: number } {
 const field = Object.values(p.read?.<{ pos?: Record<string, number> }>('formation')?.pos ?? {}).includes(hero.id);
 return { ...hero, animal_soul_id: animalSoulId(data, p, hero.id), animal_soul_attack_per: field ? animalSoulAttack(data, p) : 0 };
}
/** Native lang13123 says deployed-hero attack; activation grants the team bonus, wear selects an appearance. */
export function animalSoulAttack(data: GameData, p: Pick<Player, 'read'> & Partial<Pick<Player, 'now'>>): number {
 const entries = Object.entries(p.read?.<AnimalSoulSave>('animalSoul')?.owned ?? {}); if (!entries.length) return 0;
 const now = p.now?.() ?? Math.floor(Date.now() / 1000);
 return entries.reduce((sum, [id, e]) => sum + (animalSoulActive(e, now) ? Number(data.record<any>('animal_soul_data', '2', id)?.attr?.[89]) || 0 : 0), 0);
}
/** Preserve worn references until an atomic expiry or explicit unwear removes them. */
export function animalSoulHeroIds(p: Pick<Player, 'read'>): Set<number> {
 return new Set(Object.values(p.read?.<AnimalSoulSave>('animalSoul')?.owned ?? {}).map(e => e?.hero_id).filter(id => Number.isSafeInteger(id) && id > 0));
}
export function animalSoulList(data: GameData, p: Pick<Player, 'read'>, now: number) {
 const heroes = p.read<HeroSave>('hero')?.heroes ?? [];
 return Object.entries(p.read<AnimalSoulSave>('animalSoul')?.owned ?? {}).filter(([id, e]) => !!data.record('animal_soul_data', '2', id) && animalSoulActive(e, now)).map(([id, e]) => {
  const h = heroes.find(h => h.id === e.hero_id);
  return { soul_id: Number(id), expire: e.expire, hero_id: h?.id ?? 0, base_id: h?.base_id ?? 0, red_dot_status: e.red === 1 ? 1 : 0 };
 }).sort((a, b) => a.soul_id - b.soul_id);
}
