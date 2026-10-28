import type {Session} from '../session.ts';
import {HeroModule} from '../modules/hero.ts';
import {pushRoleData, pushLooks} from '../modules/role.ts';
import {previewPlayer} from './previewPlayer.ts';
import {vipLevelReadOnly} from './vipAttributes.ts';

const snapshots = new WeakMap<Session, string>();

/** Refresh native heroes, power and badge after a committed VIP change; retry sends without saving defaults. */
export function syncVipAttributes(session: Session, options: {force?: boolean} = {}): boolean {
  const player = session.player, world = session.world;
  if (!player || session.isClosed || (world.getOnline && world.getOnline(player.rid) !== session)) return true;
  try {
    const signature = String(vipLevelReadOnly(player));
    if (!snapshots.has(session) && !options.force) {snapshots.set(session, signature); return true;}
    if (!options.force && snapshots.get(session) === signature) return true;
    // Keep a failed forced push pending even if the current level was already known.
    snapshots.set(session, '');
    world.invalidateRank?.();
    world.notifyRoleProfileChanged?.(player.rid);
    const projected = Object.create(session);
    projected.player = previewPlayer(player);
    projected.send = (cmd: number, value: Record<string, unknown>) => session.send(cmd, value);
    new HeroModule().pushList(projected, false);
    pushRoleData(projected);
    pushLooks(projected);
    snapshots.set(session, signature);
    return true;
  } catch (error) {
    world.log.error(`VIP属性同步失败，将重试 rid=${player.rid}: ${String(error)}`);
    return false;
  }
}
