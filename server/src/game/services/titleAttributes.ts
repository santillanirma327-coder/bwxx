import type {Player} from '../player.ts';
import type {GameData} from '../../data/configLoader.ts';
import type {TitleSave, TitleRow} from '../modules/title.ts';

// designation_data uses legacy fixed-attribute IDs; its attr_txt names confirm this mapping.
const fixedIds: Readonly<Record<number, number>> = {111: 13, 112: 11, 113: 29, 114: 30};
type Reader = Partial<Pick<Player, 'read' | 'peek' | 'now'>>;

/** Effective ownership grants attributes; cosmetic wear does not add another copy. Never creates a save. */
export function titleAttrBonus(player: Reader, data: GameData): Map<number, number> {
  const out = new Map<number, number>();
  const save = player.read ? player.read<TitleSave>('title') : player.peek?.<TitleSave>('title');
  const now = player.now?.() ?? Math.floor(Date.now() / 1000);
  const owned = save?.owned;
  if (!owned) return out;
  // Empty JSON saves cannot contribute attributes. Keep non-enumerable and
  // inherited legacy records on the original lookup path; never cache absence.
  if (typeof owned === 'object' && Reflect.ownKeys(owned).length === 0) {
    const prototype = Object.getPrototypeOf(owned);
    if (prototype === Object.prototype || prototype === null) return out;
  }
  for (const row of data.records<TitleRow>('designation_data', '1')) {
    const rec = save?.owned?.[String(row.id)];
    if (!rec || (!rec.permanent && !(rec.expire > now)) || !row.attr || typeof row.attr !== 'object') continue;
    for (const [key, raw] of Object.entries(row.attr)) {
      const originalId = Number(key), value = Number(raw), id = fixedIds[originalId] ?? originalId;
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(value)) continue;
      out.set(id, (out.get(id) ?? 0) + value);
    }
  }
  return out;
}

export function titleAttrFlat(player: Reader, data: GameData): Record<string, number> {
  return Object.fromEntries(titleAttrBonus(player, data));
}
