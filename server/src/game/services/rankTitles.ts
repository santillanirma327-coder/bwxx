import type {World} from '../world.ts';
import type {Session} from '../session.ts';
import {Player} from '../player.ts';
import {buildTitleList, type TitleSave, type TitleRow} from '../modules/title.ts';
import type {LookSave} from '../modules/look.ts';
import {pushLooks, pushRoleData} from '../modules/role.ts';
import {previewPlayer} from './previewPlayer.ts';

// designation_data.type is a source ID, not RankConst.RankType.
const rules = [{source: 43, field: 'fc', count: 10, positive: false},
  {source: 24, field: 'arenaPoint', count: 1, positive: false},
  {source: 20, field: 'runningMan', count: 1, positive: true}] as const;

function qualification(world: World) {
  const rows = world.deps.data.records<TitleRow>('designation_data', '1');
  const entries = world.rankEntries().filter(e => e.player.row.zone_id === world.deps.config.zoneId);
  return rules.flatMap(rule => {
    const row = rows.find(r => Number(r.type) === rule.source);
    if (!row) return [];
    // The normal ranking uses descending score, ascending rid, and excludes zero tower floors.
    const sorted = entries.filter(e => Number.isFinite(e[rule.field]) && (!rule.positive || e[rule.field] > 0))
      .sort((a, b) => b[rule.field] - a[rule.field] || a.player.rid - b.player.rid);
    return [{row, eligible: new Set(sorted.slice(0, rule.count).map(e => e.player.rid))}];
  });
}

/** A wear request checks the current unique qualification without awarding or renewing anything. */
export function uniqueRankTitleAllowed(world: World, player: Player, id: number): boolean {
  const row = world.deps.data.record<TitleRow>('designation_data', '1', id);
  if (!row || Number(row.is_unique) !== 1 || !rules.some(rule => rule.source === Number(row.type))) return true;
  return qualification(world).find(q => Number(q.row.id) === id)?.eligible.has(player.rid) ?? false;
}

interface Plan {
  player: Player;
  title?: TitleSave;
  look?: LookSave;
  grants: boolean;
  profileChanged: boolean;
}

/** Reconcile all unique holders atomically; timed awards are renewed only for the active/requesting players. */
export function settleRankTitles(world: World, focus: readonly Player[], querySession?: Session): boolean {
  const plans = new Map<number, Plan>(), focused = new Map(focus.map(p => [p.rid, p]));
  try {
    const sources = qualification(world), now = world.now();
    const actors = world.deps.repo.allRoles(world.deps.config.zoneId).map(row => {
      const candidate = focused.get(row.rid) ?? world.getOnline?.(row.rid)?.player;
      return candidate?.row.zone_id === row.zone_id && candidate.rid === row.rid ? candidate
        : world.createPlayer?.(row) ?? new Player(world.deps.repo, row, () => world.now());
    });
    const planFor = (player: Player): Plan => {
      let plan = plans.get(player.rid);
      if (!plan) {plan = {player, grants: false, profileChanged: false}; plans.set(player.rid, plan);}
      return plan;
    };
    const titleFor = (plan: Plan): TitleSave => {
      if (!plan.title) {
        const existing = plan.player.read<TitleSave>('title');
        if (existing && (!existing.owned || typeof existing.owned !== 'object' || Array.isArray(existing.owned))) throw Error('称号存档无效');
        plan.title = structuredClone(existing ?? {owned: {}});
      }
      return plan.title;
    };
    for (const player of actors) for (const {row, eligible} of sources) {
      const id = Number(row.id), unique = Number(row.is_unique) === 1;
      if (!unique && !focused.has(player.rid)) continue;
      const previous = plans.get(player.rid)?.title ?? player.read<TitleSave>('title');
      const rec = previous?.owned?.[String(id)];
      if (eligible.has(player.rid)) {
        const alive = !!rec && (rec.permanent || rec.expire > now);
        if (alive) continue;
        const seconds = Number(row.time ?? 0), expire = seconds > 0 ? now + seconds : 0;
        if (!Number.isSafeInteger(seconds) || seconds < 0 || !Number.isSafeInteger(expire) || expire > 0xffffffff) throw Error('称号期限超出协议范围');
        const plan = planFor(player);
        titleFor(plan).owned[String(id)] = {expire, permanent: seconds === 0};
        plan.grants = true;
        if (Number(player.read<LookSave>('look')?.cur?.title) === id) plan.profileChanged = true;
      } else if (unique) {
        if (rec) delete titleFor(planFor(player)).owned[String(id)];
        const look = player.read<LookSave>('look');
        if (Number(look?.cur?.title) === id) {
          const plan = planFor(player);
          plan.look = structuredClone(plan.look ?? look!);
          plan.look.cur.title = 0;
          plan.profileChanged = true;
        }
      }
    }
    Player.commitModuleBatch(world.deps.repo, [...plans.values()].map(plan => ({player: plan.player,
      modules: {...(plan.title ? {title: plan.title} : {}), ...(plan.look ? {look: plan.look} : {})},
      // Newly granted qualification must not outlive the pending progress that earned it.
      includePending: plan.grants})));
  } catch (error) {
    world.log.error(`榜单称号保存失败，将重试: ${String(error)}`);
    return false;
  }
  if (!plans.size) return true;
  world.invalidateRank();
  for (const plan of plans.values()) {
    if (plan.profileChanged) world.notifyRoleProfileChanged(plan.player.rid);
    const online = world.getOnline?.(plan.player.rid);
    const session = online?.player === plan.player ? online : querySession?.player === plan.player ? querySession : undefined;
    if (!session || session.isClosed) continue;
    try {
      const projected = Object.create(session);
      projected.player = previewPlayer(plan.player);
      projected.send = (cmd: number, value: Record<string, unknown>) => session.send(cmd, value);
      if (session !== querySession) session.send(12211, {arr: buildTitleList(projected.player, world.deps.data)});
      if (plan.profileChanged) pushLooks(projected);
      pushRoleData(projected);
    } catch (error) {world.log.error(`称号已保存，但本人同步失败 rid=${plan.player.rid}: ${String(error)}`);}
  }
  return true;
}
