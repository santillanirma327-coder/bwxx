import type {Player} from '../player.ts';
import type {LookSave} from '../modules/look.ts';
import type {TitleSave} from '../modules/title.ts';

export const EXPIRED_LOOK_DEFAULTS = {title: 0, frame: 10000000, bubble: 20000001} as const;
export type ExpiringLook = keyof typeof EXPIRED_LOOK_DEFAULTS;
type LookReader = Partial<Pick<Player, 'read' | 'peek' | 'now'>>;

function read<T>(player: LookReader, module: string): T | undefined {
  return player.read ? player.read<T>(module) : player.peek?.<T>(module);
}

/** Only an explicit elapsed timer invalidates a legacy current value; permanent ownership wins. */
export function expiredCurrentLooks(player: LookReader): Partial<Record<ExpiringLook, number>> {
  const look = read<LookSave>(player, 'look'), resets: Partial<Record<ExpiringLook, number>> = {};
  if (!look?.cur) return resets;
  const now = player.now?.() ?? Math.floor(Date.now() / 1000);
  for (const kind of Object.keys(EXPIRED_LOOK_DEFAULTS) as ExpiringLook[]) {
    const id = Number(look.cur[kind] ?? 0);
    if (!id || id === EXPIRED_LOOK_DEFAULTS[kind]) continue;
    let expire: number;
    if (kind === 'title') {
      const title = read<TitleSave>(player, 'title')?.owned?.[String(id)];
      if (!title || title.permanent) continue;
      expire = Number(title.expire);
    } else {
      if (look.owned?.[kind]?.includes(id)) continue;
      expire = Number(look.expire?.[kind]?.[String(id)] ?? 0);
    }
    if (Number.isFinite(expire) && expire > 0 && expire <= now) resets[kind] = EXPIRED_LOOK_DEFAULTS[kind];
  }
  return resets;
}

/** Shared by role/profile/chat/rank projections; never edits ownership, current slots or SQL. */
export function effectiveCurrentLooks(player: LookReader): Record<string, number> {
  const look = read<LookSave>(player, 'look');
  const cur = look ? look.cur ?? {} : {title: 0, frame: 10000000, head: 100001, figure: 0, bubble: 20000001};
  return {...cur, ...expiredCurrentLooks(player)};
}
