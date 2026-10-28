import type {Session} from '../session.ts';
import {HeroModule} from '../modules/hero.ts';
import {buildTitleList} from '../modules/title.ts';
import {pushRoleData} from '../modules/role.ts';
import {previewPlayer} from './previewPlayer.ts';
import {titleAttrBonus} from './titleAttributes.ts';

const snapshots = new WeakMap<Session, string>();

/** Update existing native snapshots after ownership changes or natural expiry, without saving derived defaults. */
export function syncTitleAttributes(session: Session, options: {force?: boolean; list?: boolean; notify?: boolean} = {}): boolean {
  const player = session.player, world = session.world;
  if (!player || session.isClosed || (world.getOnline && world.getOnline(player.rid) !== session)) return true;
  try {
    const signature = JSON.stringify([...titleAttrBonus(player, world.deps.data)].sort((a, b) => a[0] - b[0]));
    if (!snapshots.has(session) && !options.force) {snapshots.set(session, signature); return true;}
    if (!options.force && snapshots.get(session) === signature) return true;
    // A renewal can change list deadlines while leaving the sum unchanged. Any failed push must retry.
    snapshots.set(session, '');
    world.invalidateRank();
    if (options.notify !== false) world.notifyRoleProfileChanged(player.rid);
    const projected = Object.create(session);
    projected.player = previewPlayer(player);
    projected.send = (cmd: number, value: Record<string, unknown>) => session.send(cmd, value);
    if (options.list !== false) session.send(12211, {arr: buildTitleList(projected.player, world.deps.data)});
    new HeroModule().pushList(projected, false);
    pushRoleData(projected);
    snapshots.set(session, signature);
    return true;
  } catch (error) {
    world.log.error(`称号属性同步失败，将重试 rid=${player.rid}: ${String(error)}`);
    return false;
  }
}
