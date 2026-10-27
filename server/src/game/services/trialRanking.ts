import type { World } from '../world.ts';
import { Player } from '../player.ts';
import { getDungeonSave } from './dungeonState.ts';
import { parseDescriptors } from './rewards.ts';
import { labelToAttr } from './attrs.ts';
import { pushMailList } from '../modules/mail.ts';

interface TrialRankDay { day: string; entries: { rid: number; best: number }[] }
const key = (world: World) => `trial:rankDay:${world.deps.config.zoneId}`;
const today = (world: World) => new Date((world.now() + 8 * 3600) * 1000).toISOString().slice(0, 10);

function snapshot(world: World): TrialRankDay['entries'] {
  return world.deps.repo.allRoles(world.deps.config.zoneId).map(row => {
    const player = world.getOnline(row.rid)?.player ?? new Player(world.deps.repo, row, () => world.now());
    return { rid: row.rid, best: getDungeonSave(player).trial.best };
  }).filter(row => Number.isSafeInteger(row.best) && row.best > 0);
}

/** Persist observed daily scores; never fabricate awards for unobserved dates. */
export function settleTrialRanking(world: World): void {
  const repo = world.deps.repo, day = today(world), storage = key(world);
  const raw = repo.getGlobal(storage);
  const current: TrialRankDay | undefined = raw ? JSON.parse(raw) : undefined;
  if (current && current.day >= day) return;
  const notices: number[] = [];
  repo.transaction(() => {
    const latest = repo.getGlobal(storage);
    const saved: TrialRankDay | undefined = latest ? JSON.parse(latest) : undefined;
    if (saved && saved.day >= day) return;
    if (saved) {
      const tiers = world.deps.data.records<{ min: number; max: number; award: unknown }>('trial_data', '4');
      if (!tiers.length) throw new Error('守卫荆州排行奖励配置缺失');
      const rows = saved.entries.filter(e => e.best > 0).sort((a, b) => b.best - a.best || a.rid - b.rid);
      rows.forEach((entry, index) => {
        const rank = index + 1, reward = tiers.find(t => rank >= t.min && rank <= t.max);
        if (!reward) return;
        const attach = { assets: [] as { type: number; val: number }[], items: [] as { base_id: number; bind: number; quantity: number }[] };
        for (const d of parseDescriptors(reward.award)) {
          if (d.type !== 'gain') continue;
          const quantity = Number(d.num);
          if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error('守卫荆州排行奖励数量无效');
          if (d.label === 'item') {
            if (!Number.isSafeInteger(d.base_id) || Number(d.base_id) <= 0) throw new Error('守卫荆州排行奖励道具无效');
            attach.items.push({ base_id: Number(d.base_id), bind: Number(d.bind ?? 1), quantity });
          } else {
            const type = labelToAttr(d.label);
            if (type === undefined) throw new Error(`守卫荆州排行奖励资源无效: ${d.label}`);
            attach.assets.push({ type, val: quantity });
          }
        }
        if (!attach.items.length && !attach.assets.length) throw new Error('守卫荆州排行奖励配置为空');
        const now = world.now();
        repo.addMail({ rid: entry.rid, title: `守卫荆州排行奖励 ${saved.day}`,
          content: `您在${saved.day}守卫荆州挑战关数排行榜中排名第${rank}名，最高通过${entry.best}关。`,
          sender: '系统', items: JSON.stringify(attach), created_at: now, expire_at: now + 30 * 86400 });
        notices.push(entry.rid);
      });
    }
    repo.setGlobal(storage, JSON.stringify({ day, entries: snapshot(world) }));
  });
  for (const rid of notices) {
    try { pushMailList(world, rid); }
    catch (error) { world.log.error(`守卫荆州排行邮件已保存，通知待重新拉取 rid=${rid}: ${String(error)}`); }
  }
}

/** Called inside the player transaction that saves a successful trial wave. */
export function recordTrialRanking(world: World, player: Player): void {
  const raw = world.deps.repo.getGlobal(key(world));
  if (!raw) return;
  const save: TrialRankDay = JSON.parse(raw);
  if (save.day !== today(world)) return;
  const best = getDungeonSave(player).trial.best;
  const entry = save.entries.find(e => e.rid === player.rid);
  if (entry) entry.best = Math.max(entry.best, best);
  else if (best > 0) save.entries.push({ rid: player.rid, best });
  world.deps.repo.setGlobal(key(world), JSON.stringify(save));
}
